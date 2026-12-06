import fs from 'fs';
import path from 'path';
import { CrashAgent } from './agent.js';

// Usage: node src/ai/replay.mjs <rounds.jsonl> [--episodes 3]
// Trains on the first 80% (chronological), tests on the last 20% with a frozen policy.
// Writes the trained table to data/qtable-replay.json (never touches the live qtable).

const args = process.argv.slice(2);
const inputFile = args[0];
const episodes = parseInt((args.find(a => a.startsWith('--episodes=')) ?? '--episodes=1').split('=')[1], 10);

if (!inputFile || !fs.existsSync(inputFile)) {
  console.error('Usage: node src/ai/replay.mjs <rounds.jsonl> [--episodes=N]');
  process.exit(1);
}

const rounds = fs.readFileSync(inputFile, 'utf8')
  .trim().split('\n')
  .map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && typeof r.rate === 'number' && r.rate > 0);

console.log(`Loaded ${rounds.length} rounds from ${inputFile}`);

const splitIdx   = Math.floor(rounds.length * 0.8);
const trainRounds = rounds.slice(0, splitIdx);
const testRounds  = rounds.slice(splitIdx);
console.log(`Train: ${trainRounds.length} rounds · Test: ${testRounds.length} rounds (chronological split)`);

// ── Training phase ────────────────────────────────────────────────────────────

const agent = new CrashAgent({ startingBalance: 1000 });
const actionCounts = { skip: 0, small: 0, medium: 0, large: 0 };

for (let ep = 0; ep < episodes; ep++) {
  let hist = [];
  for (const r of trainRounds) {
    const pick = agent.act(hist);
    if (pick) actionCounts[pick.action]++;
    const nextHist = [{ gameId: r.gameId, rate: r.rate }, ...hist].slice(0, 50);
    agent.learn(r.rate, nextHist);
    hist = nextHist;
  }
  if (ep < episodes - 1) {
    // subsequent passes resume from the saved balance — reset for a clean episode
    agent.balance = agent.startBalance;
    agent.streakCount = 0;
    agent.episodes++;
  }
  console.log(`Episode ${ep + 1}/${episodes} done — balance ${agent.balance.toFixed(2)}, bankruptcies ${agent.bankruptcies}`);
}

// ── Test phase (frozen policy, no learning) ───────────────────────────────────

function runFrozen(agentInstance, roundsToTest) {
  // Start from the tail of the training data as initial history
  let hist = trainRounds.slice(-50).map(r => ({ gameId: r.gameId, rate: r.rate }));
  let balance = agentInstance.startBalance;
  const counts = { skip: 0, small: 0, medium: 0, large: 0 };
  const SIZES = { skip: 0, small: 0.01, medium: 0.02, large: 0.05 };

  for (const r of roundsToTest) {
    const state = agentInstance._stateKey(hist);
    const q = agentInstance._getQ(state);
    const action = Object.entries(q).sort((a, b) => b[1] - a[1])[0][0];
    counts[action]++;
    const bet = SIZES[action] * balance;
    const won = action !== 'skip' && r.rate >= 2.0;
    const pnl = action === 'skip' ? 0 : won ? bet : -bet;
    balance = Math.max(0, balance + pnl);
    hist.unshift({ gameId: r.gameId, rate: r.rate });
    if (hist.length > 50) hist.pop();
    if (balance === 0) break;
  }
  return { balance, counts };
}

const SIZES = { skip: 0, small: 0.01, medium: 0.02, large: 0.05 };
function runBaseline(action, roundsToTest, seedHist) {
  let hist = [...seedHist];
  let balance = 1000;
  for (const r of roundsToTest) {
    const bet = SIZES[action] * balance;
    const won = action !== 'skip' && r.rate >= 2.0;
    const pnl = action === 'skip' ? 0 : won ? bet : -bet;
    balance = Math.max(0, balance + pnl);
    hist.unshift({ gameId: r.gameId, rate: r.rate });
    if (hist.length > 50) hist.pop();
    if (balance === 0) break;
  }
  return balance;
}

const seedHist = trainRounds.slice(-50).map(r => ({ gameId: r.gameId, rate: r.rate }));
const frozen = runFrozen(agent, testRounds);
const baseSkip  = runBaseline('skip',   testRounds, seedHist);
const baseSmall = runBaseline('small',  testRounds, seedHist);
const baseMed   = runBaseline('medium', testRounds, seedHist);
const baseLarge = runBaseline('large',  testRounds, seedHist);

// ── Report ─────────────────────────────────────────────────────────────────────

const winRate = testRounds.filter(r => r.rate >= 2).length / testRounds.length;
console.log('\n=== OUT-OF-SAMPLE TEST (frozen policy, last 20% of data) ===');
console.log(`Rounds ≥ 2x in test set: ${(winRate * 100).toFixed(1)}%`);
console.log(`Agent policy result:      NGN ${frozen.balance.toFixed(2)}  (${(frozen.balance / 10).toFixed(1)}% of start)`);
console.log(`  action mix: ${JSON.stringify(frozen.counts)}`);
console.log(`Baseline always-skip:     NGN ${baseSkip.toFixed(2)}`);
console.log(`Baseline always-small:    NGN ${baseSmall.toFixed(2)}`);
console.log(`Baseline always-medium:   NGN ${baseMed.toFixed(2)}`);
console.log(`Baseline always-large:    NGN ${baseLarge.toFixed(2)}`);
console.log(`\nAgent episodes: ${agent.episodes} · bankruptcies: ${agent.bankruptcies}`);
console.log(`Q-table states: ${Object.keys(agent.qtable).length} · epsilon: ${agent.epsilon.toFixed(3)}`);

const out = path.resolve('./data/qtable-replay.json');
agent.save(out);
console.log(`\nSaved trained table to ${out}`);
