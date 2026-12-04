/**
 * Betting strategy implementations.
 * Each strategy exposes:
 *   - nextBet(won: bool) → number  — compute next bet amount
 *   - reset()                       — reset to initial state
 */

/**
 * Experimental capped-recovery strategy.
 *
 * On a loss the stake is multiplied by `multiplier`, but after
 * `maxConsecutiveLosses` losses in a row the progression resets to the base
 * stake. This caps how far one losing run can escalate the stake; it does not
 * change the underlying game's expected value or guarantee a profit.
 */
export class CappedRecoveryStrategy {
  constructor({
    baseBet,
    multiplier = 2,
    maxBet = 50000,
    maxConsecutiveLosses = 3,
  }) {
    if (!Number.isFinite(baseBet) || baseBet <= 0) {
      throw new Error('baseBet must be a positive number');
    }
    if (!Number.isFinite(multiplier) || multiplier < 1) {
      throw new Error('multiplier must be at least 1');
    }
    if (!Number.isFinite(maxBet) || maxBet <= 0) {
      throw new Error('maxBet must be a positive number');
    }
    if (!Number.isInteger(maxConsecutiveLosses) || maxConsecutiveLosses < 1) {
      throw new Error('maxConsecutiveLosses must be a positive integer');
    }

    this.baseBet             = baseBet;
    this.multiplier          = multiplier;
    this.maxBet              = maxBet;
    this.maxConsecutiveLosses = maxConsecutiveLosses;

    this.reset();
  }

  _clamp(n) {
    return Math.min(Math.max(n, 10), this.maxBet);
  }

  reset() {
    this.currentBet       = this._clamp(this.baseBet);
    this.consecutiveLosses = 0;
  }

  computeBet() {
    return this.currentBet;
  }

  nextBet(won) {
    if (won) {
      this.consecutiveLosses = 0;
      this.currentBet        = this._clamp(this.baseBet);
    } else {
      this.consecutiveLosses += 1;

      if (this.consecutiveLosses >= this.maxConsecutiveLosses) {
        // Losing-run limit reached: stop escalating and start over at base.
        this.consecutiveLosses = 0;
        this.currentBet        = this._clamp(this.baseBet);
      } else {
        this.currentBet = this._clamp(this.currentBet * this.multiplier);
      }
    }

    return this.currentBet;
  }
}

export function createStrategy(config) {
  const { type, baseBet, multiplier = 2, maxBet = 50000, labList = [1,2,3,4] } = config;

  if (type === 'capped-recovery') {
    return new CappedRecoveryStrategy({
      baseBet,
      multiplier,
      maxBet,
      maxConsecutiveLosses: config.maxConsecutiveLosses,
    });
  }

  let currentBet = baseBet;
  let fibSeq     = [1, 1];
  let lab        = [...labList];

  function clamp(n) { return Math.min(Math.max(n, 10), maxBet); }

  function reset() {
    currentBet = baseBet;
    fibSeq     = [1, 1];
    lab        = [...labList];
  }

  function nextBet(won) {
    switch (type) {
      case 'fixed':
        return baseBet;

      case 'martingale':
        currentBet = won ? baseBet : clamp(currentBet * multiplier);
        return currentBet;

      case 'anti-martingale':
        currentBet = won ? clamp(currentBet * multiplier) : baseBet;
        return currentBet;

      case 'fibonacci': {
        if (won) { fibSeq = [1, 1]; }
        else { fibSeq.push(fibSeq[fibSeq.length - 1] + fibSeq[fibSeq.length - 2]); }
        return clamp(baseBet * fibSeq[fibSeq.length - 1]);
      }

      case 'labouchere': {
        if (!lab.length) lab = [...labList];
        const bet = lab.length === 1
          ? lab[0] * baseBet
          : (lab[0] + lab[lab.length - 1]) * baseBet;
        lab = won ? lab.slice(1, -1) : [...lab, lab[0] + (lab[lab.length - 1] ?? 0)];
        return clamp(bet);
      }

      default:
        return baseBet;
    }
  }

  return { nextBet, reset };
}

export class QuarterBalanceStrategy {
  constructor({ startingBalance, cashOutAt = 2.0 }) {
    this.balance        = startingBalance;
    this.cashOutAt      = cashOutAt;
    this.consecWins     = 0;
    this.lastBet        = 0;
    this.windowReady    = false;
    this.betThisWindow  = false;
    this._timer         = null;
    this._onWindow      = null;
  }

  computeBet() {
    const raw = Math.floor((this.balance / 4) * 100) / 100;
    return Math.max(raw, 10);
  }

  startTimer(onWindow) {
    this._onWindow     = onWindow;
    this.windowReady   = true;
    this.betThisWindow = false;
    this._scheduleNext();
  }

  _msUntilNextSlot() {
    const now          = new Date();
    const minsIntoSlot = now.getMinutes() % 5;
    const elapsed      = (minsIntoSlot * 60 + now.getSeconds()) * 1000 + now.getMilliseconds();
    // Target is 10 seconds before the next 5-minute mark
    const slotMs       = 5 * 60 * 1000;
    const offset       = slotMs - 10_000;
    const delay        = ((offset - elapsed) % slotMs + slotMs) % slotMs;
    return delay === 0 ? slotMs : delay;
  }

  _scheduleNext() {
    clearTimeout(this._timer);
    const delay  = this._msUntilNextSlot();
    this._timer  = setTimeout(() => {
      this.windowReady   = true;
      this.betThisWindow = false;
      if (this._onWindow) this._onWindow();
    }, delay);
    const fireAt = new Date(Date.now() + delay);
    const hh = String(fireAt.getHours()).padStart(2, '0');
    const mm = String(fireAt.getMinutes()).padStart(2, '0');
    const ss = String(fireAt.getSeconds()).padStart(2, '0');
    console.log(`[QB] Next window at ${hh}:${mm}:${ss} (in ${(delay / 1000).toFixed(1)}s)`);
  }

  recordBet(amount) {
    this.lastBet       = amount;
    this.betThisWindow = true;
    this.windowReady   = false;
  }

  recordResult(won) {
    if (won) {
      this.balance    += this.lastBet * (this.cashOutAt - 1);
      this.consecWins += 1;
    } else {
      this.balance    = Math.max(0, this.balance - this.lastBet);
      this.consecWins = 0;
    }
    this._scheduleNext();
    return { balance: this.balance, consecWins: this.consecWins, won };
  }

  stop() {
    clearTimeout(this._timer);
  }
}

export class FifthBalanceStrategy extends QuarterBalanceStrategy {
  startTimer(onWindow) {
    this._onWindow = onWindow;
    this.windowReady = true;
    this.betThisWindow = false;
  }

  recordBet(amount) {
    super.recordBet(amount);
    this._lastBetAt = Date.now();
  }

  computeBet() {
    return Math.floor(Math.max(this.balance, 0) / 5 * 100) / 100;
  }

  _scheduleNext() {
    clearTimeout(this._timer);
    if (!this._lastBetAt) return;

    const intervalMs = 5 * 60 * 1000;
    const delay = Math.max(0, intervalMs - (Date.now() - this._lastBetAt));
    this._timer = setTimeout(() => {
      this.windowReady = true;
      this.betThisWindow = false;
      this._onWindow?.();
    }, delay);

    const fireAt = new Date(Date.now() + delay);
    const hh = String(fireAt.getHours()).padStart(2, '0');
    const mm = String(fireAt.getMinutes()).padStart(2, '0');
    const ss = String(fireAt.getSeconds()).padStart(2, '0');
    console.log(`[FB] Next window at ${hh}:${mm}:${ss} (in ${(delay / 1000).toFixed(1)}s)`);
  }
}
