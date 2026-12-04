/**
 * BotController — the core betting engine.
 *
 * Keeps all mutable state in one place so the Telegram controller
 * can start/stop/reconfigure it without touching the socket.
 */

import { loadCookies, getBalance, validateCookies } from './auth.js';
import { CrashSocket }                         from './socket.js';
import { createStrategy, FifthBalanceStrategy, QuarterBalanceStrategy } from './strategy.js';
import { log }                                 from './notify.js';

export class BotController {
  constructor(config) {
    this.email      = config.email;
    this.password   = config.password;

    // Runtime state
    this.running       = false;
    this.cookie        = null;
    this.socket        = null;
    this.balanceStrat  = null;
    this.genStrat      = null;
    this.strategyName  = config.strategy ?? 'quarter-balance';
    this.cashOutAt     = parseFloat(config.cashOutAt ?? '2.0');
    this.pendingBet       = false;
    this.pendingBetGameId = 0;
    this.lastBetAmount = 0;
    this.roundsPlayed  = 0;
    this.sessionPnl    = 0;
    this.history       = []; // last 20 rounds { won, amount, gameId, rate }
    this.zeroStakeOnly = config.zeroStakeOnly === true
      || config.zeroStakeOnly === 'true'
      || config.zeroStakeOnly === '1';

    // Strategy params (defaults, overridable via /strategy command)
    this._stratConfig = {
      type:                 config.strategy ?? 'quarter-balance',
      baseBet:              parseFloat(config.baseBet ?? '100'),
      multiplier:           parseFloat(config.multiplier ?? '2'),
      maxBet:               parseFloat(config.maxBet ?? '50000'),
      maxConsecutiveLosses: parseInt(config.maxConsecutiveLosses ?? '3', 10),
    };

    // Notify callbacks (set by index.js)
    this.onResult = null;
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  async start() {
    if (this.running) throw new Error('Already running');

    // Load cookies from session file
    const session = loadCookies();
    if (!session?.cookie) throw new Error('No cookies set. Send /setcookies from Telegram first.');

    this.cookie = session.cookie;

    // Validate session is alive
    const user = await validateCookies(this.cookie);
    if (!user) throw new Error('Cookies are invalid or expired. Send /setcookies with fresh cookies.');

    const balance = await getBalance(this.cookie);
    log(`[bot] Logged in as: ${user.name ?? user.email} | Balance: NGN ${balance}`);

    this._buildStrategy(balance);

    // Reset session counters
    this.pendingBet       = false;
    this.pendingBetGameId = 0;
    this.lastBetAmount    = 0;
    this.roundsPlayed  = 0;
    this.sessionPnl    = 0;
    this.running       = true;

    // Connect socket if needed
    if (!this.socket) {
      this.socket = this._buildSocket();
      this.socket.connect();
    }

    // Start QB timer
    if (this.balanceStrat) {
      this.balanceStrat.startTimer(() => this._onBalanceWindow());
    }

    // Periodic cookie health check every 30 minutes
    this._startCookieWatcher();

    if (this.zeroStakeOnly) {
      log('[bot] ZERO_STAKE_ONLY enabled — live bets are blocked; use `npm run simulate` for strategy evaluation');
    }

    log('[bot] Started');
  }

  stop() {
    this.running = false;
    this.balanceStrat?.stop();
    clearInterval(this._cookieWatcher);
    log('[bot] Stopped (socket stays connected)');
  }

  updateStrategy(config) {
    this.strategyName = config.type;
    Object.assign(this._stratConfig, config);
    // Will take effect on next start()
    log(`[bot] Strategy updated to: ${config.type}`);
  }

  async fetchBalance() {
    const session = loadCookies();
    if (!session?.cookie) throw new Error('No cookies set. Send /setcookies first.');
    return getBalance(session.cookie);
  }

  async fetchHistory() {
    const res  = await fetch('https://bc.game/api/game/bet/multi/history', {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie':       this.cookie,
        'Origin':       'https://bc.game',
        'Referer':      'https://bc.game/',
      },
      body: JSON.stringify({ gameUrl: 'crash', page: 1, pageSize: 10 }),
    });
    const json = await res.json();
    return (json.data?.list ?? []).map(e => {
      const detail = JSON.parse(e.gameDetail ?? '{}');
      const rate   = parseFloat(detail.rate ?? '0');
      return { gameId: e.gameId, betAmount: e.betAmount, rate, won: rate >= this.cashOutAt };
    });
  }

  // ── Internal ────────────────────────────────────────────────────────────────

  _buildStrategy(currentBalance) {
    const c = this._stratConfig;

    if (c.type === 'quarter-balance' || c.type === 'fifth-balance') {
      const Strategy = c.type === 'fifth-balance' ? FifthBalanceStrategy : QuarterBalanceStrategy;
      this.balanceStrat = new Strategy({
        startingBalance: currentBalance,
        cashOutAt:       this.cashOutAt,
      });
      this.genStrat = null;
    } else {
      this.balanceStrat = null;
      this.genStrat = createStrategy({
        type:                 c.type,
        baseBet:              c.baseBet,
        multiplier:           c.multiplier,
        maxBet:               c.maxBet,
        maxConsecutiveLosses: c.maxConsecutiveLosses,
      });
    }

    this.strategyName = c.type;
    log(`[bot] Strategy: ${c.type}`);
  }

  _buildSocket() {
    return new CrashSocket({
      cookie:         this.cookie,
      zeroStakeOnly: this.zeroStakeOnly,

      onRoundState: ({ gameId }) => {
        const wr = this.balanceStrat?.windowReady;
        const bw = this.balanceStrat?.betThisWindow;
        log(`[round] pr gameId=${gameId} running=${this.running} pendingBet=${this.pendingBet} windowReady=${wr} betThisWindow=${bw}`);
        this.pendingBet       = false;
        this.pendingBetGameId = 0;

        if (!this.running) return;

        if (this.balanceStrat) {
          if (this.balanceStrat.windowReady && !this.balanceStrat.betThisWindow) {
            this._placeBalanceBet();
          } else {
            log(`[round] skipping bet — windowReady=${wr} betThisWindow=${bw}`);
          }
        } else {
          this._placeGenBet();
        }
      },

      onRoundStart: ({ gameId }) => {
        log(`[round] Flying — gameId=${gameId}`);
      },

      onRoundEnd: async ({ gameId, rate }) => {
        log(`[round] Ended — gameId=${gameId} rate=${rate}x`);

        if (!this.pendingBet) return;

        if (gameId !== this.pendingBetGameId) {
          log(`[round] Ignoring ed for gameId=${gameId} — pending bet is for gameId=${this.pendingBetGameId}`);
          return;
        }

        const won = rate >= this.cashOutAt;
        const pnl = won
          ? this.lastBetAmount * (this.cashOutAt - 1)
          : -this.lastBetAmount;

        this.roundsPlayed++;
        this.sessionPnl += pnl;
        this.history.unshift({ gameId, won, amount: this.lastBetAmount, pnl, rate });
        if (this.history.length > 20) this.history.pop();

        log(`[round] ${won ? 'WIN' : 'LOSS'} | bet=${this.lastBetAmount} rate=${rate}x pnl=${pnl.toFixed(2)}`);

        if (this.balanceStrat) {
          const state = this.balanceStrat.recordResult(won);
          log(`[balance] balance=${state.balance.toFixed(2)} streak=${state.consecWins}`);
        } else if (this.genStrat) {
          this.lastBetAmount = this.genStrat.nextBet(won);
        }

        this.pendingBet       = false;
        this.pendingBetGameId = 0;
        this.onResult?.({ won, pnl, gameId, rate, roundsPlayed: this.roundsPlayed, sessionPnl: this.sessionPnl });
      },

      onBetConfirmed: ({ gameId, amount }) => {
        log(`[bet] Confirmed gameId=${gameId} amount=${amount}`);
      },

      onProgress: () => {},
    });
  }

  _onBalanceWindow() {
    if (!this.running) return;
    log('[balance] Window fired — reconnecting for fresh token');
    // Always reconnect before betting. The socket may be alive but the
    // server-side session token expires after a few minutes of inactivity.
    // windowReady stays true; onRoundState will place the bet on the next pr.
    this.socket?.forceReconnect();
  }

  _placeBalanceBet() {
    log(`[balance] _placeBalanceBet called — betThisWindow=${this.balanceStrat?.betThisWindow} windowReady=${this.balanceStrat?.windowReady} phase=${this.socket?.phase}`);
    if (this.zeroStakeOnly) { log('[balance] ZERO_STAKE_ONLY — bet blocked'); return; }
    if (!this.balanceStrat || this.balanceStrat.betThisWindow) return;
    const amount = this.balanceStrat.computeBet();
    if (amount <= 0) { log('[balance] balance too low — skipping'); return; }

    const placed = this.socket.placeBet({ amount, cashOutMultiplier: this.cashOutAt });
    if (placed) {
      this.balanceStrat.recordBet(amount);
      this.lastBetAmount  = amount;
      this.pendingBet     = true;
      this.pendingBetGameId = this.socket.gameId;
    }
  }

  _placeGenBet() {
    if (this.zeroStakeOnly) { log('[bot] ZERO_STAKE_ONLY — bet blocked'); return; }
    if (!this.genStrat) return;

    const amount = this.lastBetAmount > 0
      ? this.lastBetAmount
      : (this.genStrat.computeBet?.() ?? this._stratConfig.baseBet);
    if (!(amount > 0)) { log('[bot] Strategy returned no stake — skipping round'); return; }

    const placed = this.socket.placeBet({ amount, cashOutMultiplier: this.cashOutAt });
    if (placed) {
      this.lastBetAmount    = amount;
      this.pendingBet       = true;
      this.pendingBetGameId = this.socket.gameId;
    }
  }

  async _checkResult(gameId) {
    try {
      const res  = await fetch('https://bc.game/api/game/bet/multi/history', {
        method:  'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cookie':       this.cookie,
          'Origin':       'https://bc.game',
          'Referer':      'https://bc.game/',
        },
        body: JSON.stringify({ gameUrl: 'crash', page: 1, pageSize: 5 }),
      });
      const json  = await res.json();
      const entry = (json.data?.list ?? []).find(e => e.gameId === String(gameId));
      if (!entry) return false;
      const rate  = parseFloat(JSON.parse(entry.gameDetail ?? '{}').rate ?? '0');
      return rate >= this.cashOutAt;
    } catch (e) {
      log(`[result] check failed: ${e.message}`);
      return false;
    }
  }

  _startCookieWatcher() {
    clearInterval(this._cookieWatcher);
    // Check every 30 minutes — alert if cookies have expired
    this._cookieWatcher = setInterval(async () => {
      try {
        const user = await validateCookies(this.cookie);
        if (!user) {
          log('[bot] ⚠️ Cookies expired — stopping bot');
          this.stop();
          this.onCookiesExpired?.();
        }
      } catch {
        // network blip — don't stop, try again next interval
      }
    }, 30 * 60 * 1000);
  }
}
