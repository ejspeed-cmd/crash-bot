/**
 * BC Game WebSocket client.
 *
 * Handles:
 *   - Connection + ping/pong keepalive (EIO3 uses "2"/"3")
 *   - Namespace subscriptions
 *   - Incoming frame parsing
 *   - Outgoing bet placement
 *   - Auto-reconnect on disconnect
 */

import WebSocket from 'ws';
import { buildTwiceBet, buildSubscribe, parseFrame, decodeProto } from './proto.js';
import { getWsToken } from './auth.js';
import { log } from './notify.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';

const PING_INTERVAL = 4500; // server sends every 5000ms
const BASE_DELAY    = 2000;
const MAX_DELAY     = 30000;

export class CrashSocket {
  constructor({ cookie, zeroStakeOnly = false, onRoundState, onRoundStart, onRoundEnd, onBetConfirmed, onProgress }) {
    this.cookie         = cookie;
    this.zeroStakeOnly  = Boolean(zeroStakeOnly);
    this.onRoundState   = onRoundState;
    this.onRoundStart   = onRoundStart;
    this.onRoundEnd     = onRoundEnd;
    this.onBetConfirmed = onBetConfirmed;
    this.onProgress     = onProgress;

    this.ws             = null;
    this.pingTimer      = null;
    this.reconnectDelay = BASE_DELAY;
    this.seq            = 1;
    this.connected      = false;

    this.currentGameId  = 0;
    this.roundPhase     = 'waiting';
  }

  async connect() {
    // Fresh token pair on every connection attempt — tokens are single-use
    let p, t;
    try {
      const tokens = await getWsToken(this.cookie);
      p = tokens.p;
      t = tokens.t;
    } catch (err) {
      log(`[ws] Token fetch failed: ${err.message} — retrying in ${this.reconnectDelay}ms`);
      setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, MAX_DELAY);
      return;
    }

    const url = `wss://socketv4.bc.game/socket.io/?Accept-Language=en&p=${p}&t=${t}&EIO=3&transport=websocket`;
    log(`[ws] p=${p.slice(0,20)}… t=${t.slice(0,20)}…`);

    this.ws = new WebSocket(url, {
      headers: {
        'Origin':     'https://bc.game',
        'User-Agent': UA,
        'Cookie':     this.cookie,
      },
    });

    this.ws.on('open', () => this._onOpen());
    this.ws.on('message', (data) => this._onMessage(data));
    this.ws.on('close', (code, reason) => this._onClose(code, reason));
    this.ws.on('error', (err) => log(`[ws] Error: ${err.message}`));
  }

  _onOpen() {
    log('[ws] Connected');
    this.connected      = true;
    this.reconnectDelay = BASE_DELAY;

    // EIO3 keepalive
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send('2');
    }, PING_INTERVAL);

    // Subscribe to namespaces
    setTimeout(() => this._subscribe(), 500);
  }

  _subscribe() {
    const send = (buf) => this.ws.send(buf);

    // Simple namespace joins (short form)
    send(buildSubscribe('/user'));
    send(buildSubscribe('/game-support'));
    send(buildSubscribe('/bet/log'));

    setTimeout(() => {
      send(buildSubscribe('/g/cm'));
      send(buildSubscribe('/multi/g/cm'));

      // Join game channel
      setTimeout(() => {
        send(buildSubscribe('/g/cm', 'join'));

        // Subscribe to my bets feed with page size
        const myBetsExtra = Buffer.from([0x0a, 0x00, 0x10, 0xc8, 0x01]);
        send(buildSubscribe('/bet/log', 'mybets', myBetsExtra));
      }, 300);
    }, 300);
  }

  _onMessage(raw) {
    // EIO3 pong
    if (raw.toString() === '3') return;
    // EIO3 server ping → respond
    if (raw.toString() === '2') { this.ws.send('3'); return; }
    // EIO3 initial handshake
    if (raw.toString().startsWith('0{')) return;

    if (!Buffer.isBuffer(raw)) raw = Buffer.from(raw);
    if (raw[0] !== 0x04) return;

    const frame = parseFrame(raw);
    if (!frame) return;
    const { ns, event, proto } = frame;

    if (ns === '/g/cm') {
      if (event === 'pg') {
        // Multiplier ticking up during flight
        const fields = decodeProto(proto);
        const mult   = (fields[1] ?? 0) / 100;
        const gameId = fields[2] ?? 0;
        this.onProgress?.({ mult, gameId });
        return;
      }

      if (event === 'pr') {
        const fields      = decodeProto(proto);
        const gameId      = fields[1] ?? 0;
        const prepareTime = fields[3] ?? 0;
        // Set phase BEFORE callback so placeBet() guard passes
        this.roundPhase    = 'betting';
        this.currentGameId = gameId;
        log(`[ws] pr gameId=${gameId} prepareTime=${prepareTime} phase=betting`);
        this.onRoundState?.({ gameId, prepareTime, phase: 'betting' });
        return;
      }

      if (event === 'st') {
        const fields  = decodeProto(proto);
        const gameId  = fields[1] ?? 0;
        // Ignore st for a game that already ended (server sometimes sends st after ed)
        if (gameId === this.currentGameId && this.roundPhase === 'ended') {
          log(`[ws] st gameId=${gameId} ignored — already ended`);
          return;
        }
        this.roundPhase    = 'flying';
        this.currentGameId = gameId;
        log(`[ws] st gameId=${gameId}`);
        this.onRoundStart?.({ gameId });
        return;
      }

      if (event === 'ed') {
        // Round ended
        const fields = decodeProto(proto);
        const gameId = fields[1] ?? 0;
        const rate   = (fields[6] ?? 0) / 100; // final multiplier
        this.roundPhase = 'ended';
        log(`[ws] 'ed' gameId=${gameId} rate=${rate}x`);
        this.onRoundEnd?.({ gameId, rate });
        return;
      }

      if (event === 'tb') {
        // My bet confirmed — fires within ~100ms of placing the bet
        const fields = decodeProto(proto);
        const gameId = fields[1] ?? 0;
        const amount = parseFloat(fields[3] ?? '0');
        log(`[ws] tb confirmed gameId=${gameId} amount=${amount}`);
        this.onBetConfirmed?.({ gameId, amount });
        return;
      }
    }

    if (ns === '/bet/log' && event === 'bet') {
      // Settlement confirmation — fires after round ends, fields differ from tb
      // field 1 = betId (string), field 6 = currency, field 7 = amount, field 8 = payout
      const fields  = decodeProto(proto);
      const betId   = fields[1] ?? '';
      const amount  = parseFloat(fields[7] ?? '0');
      log(`[ws] bet/log settled betId=${betId} amount=${amount}`);
    }
  }

  _onClose(code, reason) {
    log(`[ws] Closed: ${code} ${reason}`);
    this.connected = false;
    clearInterval(this.pingTimer);

    // Reconnect with backoff
    log(`[ws] Reconnecting in ${this.reconnectDelay}ms…`);
    setTimeout(() => {
      this.connect();
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, MAX_DELAY);
    }, this.reconnectDelay);
  }

  forceReconnect() {
    log('[ws] Force reconnect for fresh token');
    clearInterval(this.pingTimer);
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.terminate();
      this.ws = null;
    }
    this.roundPhase     = 'waiting';
    this.reconnectDelay = BASE_DELAY;
    this.connect();
  }

  placeBet({ amount, currency = 'NGNFIAT', cashOutMultiplier = 2.0 }) {
    // Final safety barrier: in zero-stake mode no bet frame is ever sent,
    // regardless of what a strategy or caller asks for.
    if (this.zeroStakeOnly) {
      log(`[ws] ZERO_STAKE_ONLY — blocked live bet of ${amount} ${currency}; no frame sent`);
      return false;
    }
    if (this.ws?.readyState !== WebSocket.OPEN) {
      log('[ws] Cannot place bet — not connected');
      return false;
    }
    if (this.roundPhase !== 'betting') {
      log(`[ws] Cannot place bet — phase="${this.roundPhase}" gameId=${this.currentGameId}`);
      return false;
    }

    const frame = buildTwiceBet({
      gameId:          this.currentGameId,
      currency,
      amount,
      cashOutMultiplier,
      seq:             this.seq++,
    });

    this.ws.send(frame);
    log(`[ws] Bet placed: ${amount} ${currency} @ ${cashOutMultiplier}x`);
    return true;
  }

  get phase()  { return this.roundPhase; }
  get gameId() { return this.currentGameId; }
}
