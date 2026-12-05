import fs   from 'fs';
import fs   from 'fs';
import path from 'path';
import { log } from '../notify.js';

const QTABLE_FILE = path.resolve('./data/qtable.json');

const ACTIONS    = ['skip', 'small', 'medium', 'large'];
const BET_SIZES  = { skip: 0, small: 0.10, medium: 0.25, large: 0.50 };
const CASH_OUT   = 2.0;

const ALPHA         = 0.1;
const GAMMA         = 0.9;
const EPSILON_START = 1.0;
const EPSILON_MIN   = 0.05;
const EPSILON_DECAY = 0.9995;

// Milestone targets as multiples of starting balance
const MILESTONES = [2, 4, 8];

export class CrashAgent {
  constructor({ startingBalance = 1000 } = {}) {
    this.startBalance  = startingBalance;
    this.balance       = startingBalance;
    this.epsilon       = EPSILON_START;
    this.qtable        = {};
    this.roundsPlayed  = 0;
    this.milestonesHit = [];   // e.g. [2, 4]
    this.streakCount   = 0;    // consecutive milestones in a row
    this.maxBalance    = startingBalance;
    this.lastState     = null;
    this.lastAction    = null;
    this.lastBet       = 0;
    this._skipStreak   = 0;    // consecutive skips — force bet after _maxSkips
    this._maxSkips     = 8;    // never skip more than 8 in a row during training
  }

  // ── State discretisation ────────────────────────────────────────────────────

  _stateKey(history) {
    if (history.length < 10) return 'cold';

    const rates   = history.slice(0, 20).map(r => r.rate);
    const last5   = rates.slice(0, 5);
    const avg5    = last5.reduce((a, b) => a + b, 0) / last5.length;
    const low10   = rates.slice(0, 10).filter(r => r < 2).length;

    // Streak of consecutive rounds below 2x ending at history[0]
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

  // ── Policy ──────────────────────────────────────────────────────────────────

  act(history) {
    const state = this._stateKey(history);
    this.lastState = state;

    let action;
    // Force a bet if we've been skipping too long — ensures betting Q-values
    // get updated and the agent doesn't converge on "always skip"
    const forceBet = this._skipStreak >= this._maxSkips;

    if (!forceBet && Math.random() < this.epsilon) {
      action = ACTIONS[Math.floor(Math.random() * ACTIONS.length)];
    } else if (forceBet) {
      // Pick the best non-skip action the agent knows
      const q       = this._getQ(state);
      const betting = Object.entries(q).filter(([a]) => a !== 'skip');
      action        = betting.sort((a, b) => b[1] - a[1])[0][0];
    } else {
      const q = this._getQ(state);
      action  = Object.entries(q).sort((a, b) => b[1] - a[1])[0][0];
    }

    this._skipStreak = action === 'skip' ? this._skipStreak + 1 : 0;
    this.lastAction  = action;
    this.lastBet     = BET_SIZES[action] * this.balance;
    return { action, betSize: this.lastBet };
  }

  // ── Learning ─────────────────────────────────────────────────────────────────

  learn(rate, nextHistory) {
    const won    = this.lastAction !== 'skip' && rate >= CASH_OUT;
    const pnl    = this.lastAction === 'skip' ? 0 : won ? this.lastBet : -this.lastBet;
    const before = this.balance;

    this.balance    = Math.max(0, this.balance + pnl);
    this.maxBalance = Math.max(this.maxBalance, this.balance);
    this.roundsPlayed++;

    // ── Reward ───────────────────────────────────────────────────────────────
    let reward = 0;

    if (this.lastAction === 'skip') {
      // Penalise skipping proportional to what was missed
      // Skipping a 10x round costs more than skipping a 1.1x
      const missed = rate >= CASH_OUT ? Math.min(rate / CASH_OUT, 5) : 0;
      reward = -0.1 - missed * 0.2;
    } else if (won) {
      // Reward proportional to multiplier — big wins matter more
      reward = 1 + Math.min(rate / CASH_OUT, 5) * 0.3;
    } else {
      // Penalise loss proportional to bet size relative to balance
      const betFraction = this.lastBet / Math.max(this.balance, 1);
      reward = -1 - betFraction * 2;
    }

    // Milestone detection
    const prevMultiple = Math.floor(before / this.startBalance);
    const currMultiple = Math.floor(this.balance / this.startBalance);
    let milestone      = null;

    if (currMultiple > prevMultiple && MILESTONES.includes(currMultiple)) {
      this.streakCount++;
      milestone = currMultiple;
      this.milestonesHit.push({ multiple: currMultiple, balance: this.balance, roundsPlayed: this.roundsPlayed });
      reward += this.streakCount >= 3 ? 15 : 5;
    }

    // Ruin — below 10% of start
    const ruined = this.balance < this.startBalance * 0.10;
    if (ruined) {
      reward           -= 20;
      this.streakCount  = 0;
      // Reset virtual balance so the agent can keep training
      this.balance      = this.startBalance;
      this._skipStreak  = 0;
      log('[AI] Virtual balance wiped — resetting to start');
    }

    // ── Q-update ─────────────────────────────────────────────────────────────
    const nextState = this._stateKey(nextHistory ?? []);
    const qNow      = this._getQ(this.lastState);
    const qNext     = this._getQ(nextState);
    const maxNext   = Math.max(...Object.values(qNext));
    qNow[this.lastAction] += ALPHA * (reward + GAMMA * maxNext - qNow[this.lastAction]);

    // Decay exploration
    this.epsilon = Math.max(EPSILON_MIN, this.epsilon * EPSILON_DECAY);

    return { won, pnl, reward, balance: this.balance, milestone, ruined, streakCount: this.streakCount };
  }

  // ── Persistence ──────────────────────────────────────────────────────────────

  save() {
    const dir = path.dirname(QTABLE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(QTABLE_FILE, JSON.stringify({
      qtable:        this.qtable,
      epsilon:       this.epsilon,
      balance:       this.balance,
      startBalance:  this.startBalance,
      maxBalance:    this.maxBalance,
      roundsPlayed:  this.roundsPlayed,
      milestonesHit: this.milestonesHit,
      streakCount:   this.streakCount,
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
      this._skipStreak   = 0; // reset on load — always start fresh
      return true;
    } catch {
      return false;
    }
  }

  // ── Status summary ────────────────────────────────────────────────────────

  summary() {
    const stateCount  = Object.keys(this.qtable).length;
    const ratio       = (this.balance / this.startBalance).toFixed(2);
    const pct         = ((1 - this.epsilon) * 100).toFixed(1);
    const lastMile    = this.milestonesHit.at(-1);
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
      milestonesHit: this.milestonesHit.length,
      lastMilestone: lastMile ? `${lastMile.multiple}x at round ${lastMile.roundsPlayed}` : 'none',
    };
  }
}
