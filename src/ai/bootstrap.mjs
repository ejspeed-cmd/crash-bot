import fs from 'fs';

// Significance check for the frozen-policy result:
// keep the agent's action sequence fixed, shuffle the test-set rates,
// and see where the real outcome lands in the shuffled distribution.

const inputFile = process.argv[2];
const rounds = fs.readFileSync(inputFile, 'utf8')
  .trim().split('\n')
  .map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && r.rate > 0);

const splitIdx = Math.floor(rounds.length * 0.8);
const trainRounds = rounds.slice(0, splitIdx);
const testRounds  = rounds.slice(splitIdx);
const seedHist = trainRounds.slice(-50).map(r => r.rate);

// Reconstruct the frozen policy's action sequence using the qtable-replay
// the same way replay.mjs did
const qtable = JSON.parse(fs.readFileSync('./data/qtable-replay.json', 'utf8')).qtable;

const SIZES = { skip: 0, small: 0.01, medium: 0.02, large: 0.05 };

function stateKey(hist, balRatio) {
  const rates = hist.slice(0, 20);
  if (hist.length < 10) return 'cold';
  const last5 = rates.slice(0, 5);
  const avg5  = last5.reduce((a, b) => a + b, 0) / last5.length;
  const low10 = rates.slice(0, 10).filter(r => r < 2).length;
  let streak = 0;
  for (const r of rates) { if (r < 2) streak++; else break; }
  const avgBin = avg5 < 1.5 ? 0 : avg5 < 3 ? 1 : avg5 < 7 ? 2 : 3;
  const lowBin = low10 <= 2 ? 0 : low10 <= 5 ? 1 : low10 <= 7 ? 2 : 3;
  const sb = Math.min(streak, 4);
  const balBin = balRatio < 0.5 ? 0 : balRatio < 1 ? 1 : balRatio < 2 ? 2 : balRatio < 4 ? 3 : 4;
  return `${avgBin}_${lowBin}_${sb}_${balBin}`;
}

function pickAction(key) {
  const q = qtable[key] ?? { skip: 0, small: 0, medium: 0, large: 0 };
  return Object.entries(q).sort((a, b) => b[1] - a[1])[0][0];
}

function runSequence(rates, actions, startBalance) {
  let balance = startBalance;
  let hist = [...seedHist];
  const out = [];
  for (let i = 0; i < rates.length; i++) {
    const balRatio = balance / startBalance;
    const key = stateKey(hist, balRatio);
    const action = actions ? actions[i] : pickAction(key);
    out.push(action);
    const bet = SIZES[action] * balance;
    const won = action !== 'skip' && rates[i] >= 2.0;
    balance = Math.max(0, balance + (action === 'skip' ? 0 : won ? bet : -bet));
    hist.unshift(rates[i]);
    if (hist.length > 50) hist.pop();
    if (balance <= 0) break;
  }
  return { balance, actions: out };
}

// Real run (agent picks actions online, same as the frozen test)
const real = runSequence(testRounds.map(r => r.rate), null, 1000);

// Bootstrap: same action sequence, shuffled rates
const N = 500;
const shuffled = [];
for (let n = 0; n < N; n++) {
  const rates = testRounds.map(r => r.rate);
  for (let i = rates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rates[i], rates[j]] = [rates[j], rates[i]];
  }
  shuffled.push(runSequence(rates, real.actions, 1000).balance);
}

shuffled.sort((a, b) => a - b);
const realBalance = real.balance;
const below = shuffled.filter(b => b < realBalance).length;
const pValue = below / N;

const mean = shuffled.reduce((a, b) => a + b, 0) / N;
console.log(`Agent action mix: ${JSON.stringify(real.actions.reduce((m, a) => (m[a] = (m[a] ?? 0) + 1, m), {}))}`);
console.log(`Real outcome:        NGN ${realBalance.toFixed(2)}`);
console.log(`Shuffled mean:       NGN ${mean.toFixed(2)}`);
console.log(`Shuffled median:    NGN ${shuffled[Math.floor(N / 2)].toFixed(2)}`);
console.log(`Shuffled 5-95%:     NGN ${shuffled[Math.floor(N * 0.05)].toFixed(2)} — NGN ${shuffled[Math.floor(N * 0.95)].toFixed(2)}`);
console.log(`Percentile of real outcome: ${below}/${N} = ${(pValue * 100).toFixed(1)}%`);
console.log(pValue < 0.05
  ? '→ Statistically significant at p < 0.05 — the policy may contain real signal'
  : '→ NOT significant — the out-of-sample gain is consistent with luck');
