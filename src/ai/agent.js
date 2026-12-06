import fs   from 'fs';
import path from 'path';
import { log } from '../notify.js';

const QTABLE_FILE = path.resolve('./data/qtable.json');

const ACTIONS    = ['skip', 'small', 'medium', 'large'];
const BET_SIZES  = { skip: 0, small: 0.01, medium: 0.02, large: 0.05 };
const CASH_OUT   = 2.0;

const ALPHA         = 0.1;
const GAMMA         = 0.9;
const EPSILON_START = 1.0;
const EPSILON_MIN   = 0.05;
const EPSILON_DECAY = 0.9995;

const MILESTONES = [2, 4, 8];

export class CrashAgent {
  constructor({ startingBalance = 1000 } = {}) {
    this.startBalance  = startingBalance;
    this.balance       = startingBalance;
    this.epsilon       = EPSILON_START;
    this.qtable        = {};
    this.roundsPlayed  = 0;
    this.milestonesHit = [];
    this.streakCount   = 0;
    this.maxBalance    = startingBalance;
    this.lastState     = null;
    this.lastAction    = null;
    this.lastBet       = 0;
    this.bankruptcies  = 0;
    this.episodes      = 1;
  }

  // ── State discretisation ────────────────────────────────────────────────────
  // history must contain ONLY completed rounds — never the round being bet on

  _stateKey(history) {
    if (history.length < 10) return 'cold';

    const rates   = history.slice(0, 20).map(r => r.rate);
    const last5   = rates.slice(0, 5);
    const avg5    = last5.reduce((a, b) => a + b, 0) / last5.length;
    const low10   = rates.slice(0, 10).filter(r => r < 2).length;

    let streak = 0;
    for (const r of rates) {
      if (r < 2) streak++;
      else break;
    }

    const balRatio = this.balance / this.startBalance;

    const avgBin    = avg5 < 1.5 ? 0 : avg5 < 3 ? 1 : avg5 < 7 ? 2 : 3;
    const lowBin    = low10 <= 2 ? 0 : low10 <= 5 ? 1 : low10 <= 7 ? 2 : 3;
    const streakBin = Math.min(streak, 4);
    const balBin    = balRatio < 0.5 ? 0 : balRatio < 1 ? 1 : balRatio < 2 ? 2 : balRatio < 4 ? 3 : 4;

    return `${avgBin}_${lowBin}_${streakBin}_${balBin}`;
  }

  _getQ(key) {
    if (!this.qtable[key]) {
      this.qtable[key] = { skip: 0, small: 0, medium: 0, large: 0 };
    }
    return this.qtable[key];
  }

  // ── Action selection ─────────────────────────────────────────────────────────
  // Called when the betting window opens (pr), BEFORE the round's result exists.
  // history contains only completed rounds at this point.

  act(history) {
    if (history.length < 10) {
      this.lastAction = null;
      return null;
    }

    const state = this._stateKey(history);
    this.lastState = state;

    let action;
    if (Math.random() < this.epsilon) {
      action = ACTIONS[Math.floor(Math.random() * ACTIONS.length)];
    } else {
      const q = this._getQ(state);
      action  = Object.entries(q).sort((a, b) => b[1] - a[1])[0][0];
    }

    this.lastAction = action;
    this.lastBet     = BET_SIZES[action] * this.balance;
    return { action, betSize: this.lastBet };
  }

  // ── Learning ─────────────────────────────────────────────────────────────────
  // Called when the round ends (ed). nextHistory is the post-round history
  // INCLUDING the round just settled — used only for the next-state value.

  learn(rate, nextHistory) {
    if (!this.lastAction) return null;

    const won = this.lastAction !== 'skip' && rate >= CASH_OUT;
    const pnl  = this.lastAction === 'skip' ? 0 : won ? this.lastBet : -this.lastBet;

    this.balance    = Math.max(0, this.balance + pnl);
    this.maxBalance = Math.max(this.maxBalance, this.balance);
    this.roundsPlayed++;

    // Reward = actual simulated net profit/loss, normalised to starting balance.
    // Skip = 0. No milestone bonuses, no skip penalties, no multiplier bonuses.
    const reward = pnl / this.startBalance;

    // Milestone tracking — display/reporting only, NOT part of the reward
    const prevMultiple = Math.floor((this.balance - pnl) / this.startBalance);
    const currMultiple = Math.floor(this.balance / this.startBalance);
    let milestone      = null;

    if (currMultiple > prevMultiple && MILESTONES.includes(currMultiple)) {
      this.streakCount++;
      milestone = currMultiple;
      this.milestonesHit.push({ multiple: currMultiple, balance: this.balance, roundsPlayed: this.roundsPlayed, episode: this.episodes });
    }

    // Ruin — explicit episode boundary, not a silent reset
    let ruined = false;
    if (this.balance < this.startBalance * 0.10) {
      ruined            = true;
      this.bankruptcies++;
      this.episodes++;
      this.streakCount  = 0;
      this.balance      = this.startBalance;
      this.maxBalance   = Math.max(this.maxBalance, 0);
      log(`[AI] Episode ${this.episodes - 1} ruined (bankruptcy #${this.bankruptcies}) — starting episode ${this.episodes}`);
    }

    // Q-update
    const nextState = this._stateKey(nextHistory ?? []);
    const qNow      = this._getQ(this.lastState);
    const qNext     = this._getQ(nextState);
    const maxNext   = Math.max(...Object.values(qNext));
    qNow[this.lastAction] += ALPHA * (reward + GAMMA * maxNext - qNow[this.lastAction]);

    this.epsilon = Math.max(EPSILON_MIN, this.epsilon * EPSILON_DECAY);

    const result = { won, pnl, reward, balance: this.balance, milestone, ruined, streakCount: this.streakCount, episode: this.episodes };

    this.lastAction = null;  // consumed — don't learn twice off one action
    return result;
  }

  // ── Persistence ──────────────────────────────────────────────────────────────

  save(file = QTABLE_FILE) {
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      qtable:        this.qtable,
      epsilon:       this.epsilon,
      balance:       this.balance,
      startBalance:  this.startBalance,
      maxBalance:    this.maxBalance,
      roundsPlayed:  this.roundsPlayed,
      milestonesHit: this.milestonesHit,
      streakCount:   this.streakCount,
      bankruptcies:  this.bankruptcies,
      episodes:      this.episodes,
    }));
  }

  load() {
    try {
      if (!fs.existsSync(QTABLE_FILE)) return false;
      const data         = JSON.parse(fs.readFileSync(QTABLE_FILE, 'utf8'));
      this.qtable        = data.qtable        ?? {};
      this.epsilon       = data.epsilon       ?? EPSILON_START;
      this.balance       = data.balance       ?? this.startBalance;
      this.startBalance  = data.startBalance  ?? this.startBalance;
      this.maxBalance    = data.maxBalance    ?? this.balance;
      this.roundsPlayed  = data.roundsPlayed  ?? 0;
      this.milestonesHit = data.milestonesHit ?? [];
      this.streakCount   = data.streakCount   ?? 0;
      this.bankruptcies  = data.bankruptcies  ?? 0;
      this.episodes      = data.episodes      ?? 1;
      return true;
    } catch {
      return false;
    }
  }

  // ── Status summary ────────────────────────────────────────────────────────

  summary() {
    const stateCount = Object.keys(this.qtable).length;
    const ratio      = (this.balance / this.startBalance).toFixed(2);
    const pct        = ((1 - this.epsilon) * 100).toFixed(1);
    const lastMile   = this.milestonesHit.at(-1);
    return {
      balance:       this.balance,
      startBalance:  this.startBalance,
      ratio,
      maxBalance:    this.maxBalance,
      roundsPlayed:  this.roundsPlayed,
      epsilon:       this.epsilon,
      exploitPct:    pct,
      stateCount,
      streakCount:   this.streakCount,
      milestonesHit:  this.milestonesHit.length,
      lastMilestone: lastMile ? `${lastMile.multiple}x at round ${lastMile.roundsPlayed}` : 'none',
      episodes:      this.episodes,
      bankruptcies:  this.bankruptcies,
    };
  }
}
