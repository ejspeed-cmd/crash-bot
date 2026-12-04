# BC Game Crash Bot

Automated betting bot for BC Game Crash. Runs as a lightweight Node.js process — no browser needed.

## Setup

```bash
cp .env.example .env
# Edit .env with your credentials and strategy
npm install
npm start
```

## Strategies

| Strategy | Description |
|---|---|
| `quarter-balance` | Bets ¼ of balance every N minutes, auto cash-out at 2× |
| `fifth-balance` | Bets ⅕ of tracked balance, at least 5 minutes after the previous bet |
| `capped-recovery` | Experimental: multiplies after losses, resets after a loss-run cap. Disabled by default |
| `fixed` | Same bet every round |
| `martingale` | Doubles on loss, resets on win |
| `anti-martingale` | Doubles on win, resets on loss |
| `fibonacci` | Fibonacci sequence on losses |
| `labouchere` | Cancellation sequence system |

## Experimental `capped-recovery` strategy

`capped-recovery` is implemented but **not enabled by default** (`STRATEGY=quarter-balance`).
It is a capped loss-recovery progression, not a guaranteed-profit system.

**Rules and assumptions**

- Cash-out rule: uses the configured `CASH_OUT_AT` target (default `2.00x`). A round is a
  win when the final multiplier is at or above that target.
- Stake rule: start at `BASE_BET`. After a loss, multiply the next stake by `MULTIPLIER`,
  never exceeding `MAX_BET`.
- Loss-run limit: after `MAX_CONSECUTIVE_LOSSES` losses in a row (default `3`), the
  progression resets to `BASE_BET` on the next round. This caps stake escalation; it
  does not stop losses or make future rounds more likely to win.
- Outcomes are assumed to be independent. Recovery staking therefore cannot change the
  game's underlying expected value and can increase total exposure and drawdown.

**Zero-stake evaluation**

Testing is local and reproducible; it does not connect to BC Game or place wagers:

```bash
npm test
npm run simulate
```

`npm run simulate` uses a fixed seed, a fixed 100,000-round dataset, and virtual currency
only. It compares `capped-recovery` against a flat-fixed baseline with the same base bet
and cash-out target. The generated report is committed at
[`reports/strategy-evaluation.md`](reports/strategy-evaluation.md), with the raw metrics in
[`reports/strategy-evaluation.json`](reports/strategy-evaluation.json). A captured
`npm test` run is in [`reports/test-log.txt`](reports/test-log.txt).

The report includes sample size, parameters, return, drawdown/loss metrics, and limitations.
On the committed fixed sample the strategy had a **worse net PnL and a larger drawdown**
than the baseline, while staking substantially more. Its slightly less-negative ROI is a
denominator effect, not evidence of an edge. Real crash-game outcomes are uncertain and any
strategy may lose money.

As an additional safety barrier, set `ZERO_STAKE_ONLY=true` to make the live bot refuse
every bet at both the controller and socket layers. The zero-stake tests verify that no bet
frame is sent in this mode.

## Telegram Control

The bot is fully controlled from Telegram once `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set.

### Commands

| Command | Description |
|---|---|
| `/start` | Start betting |
| `/stop` | Stop betting (stays connected) |
| `/status` | Current state, strategy, PnL, next bet |
| `/balance` | Live NGN balance from BC Game |
| `/history` | Last 5 bets with result |
| `/strategy <name> [params]` | Switch strategy on the fly |
| `/cashout <multiplier>` | Change auto cash-out target |
| `/help` | Full command list |

### Strategy examples via Telegram

```
/strategy quarter-balance         — ¼ balance every 5 min
/strategy fifth-balance           — ⅕ balance, at least 5 min between bets
/strategy fixed 200               — NGN 200 every round
/strategy martingale 100 2 5000   — base=100, 2× on loss, max=5000
/strategy capped-recovery 100 2 5000 3 — base=100, 2× on loss, max=5000, reset after 3 losses
/strategy fibonacci 50            — Fibonacci starting at NGN 50
```

### Setup Telegram bot

1. Message [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token
2. Message [@userinfobot](https://t.me/userinfobot) → copy your chat ID
3. Add both to `.env`

If Telegram is **not** configured the bot auto-starts on launch (headless mode).

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `BC_EMAIL` | — | Your BC Game email |
| `BC_PASSWORD` | — | Your BC Game password |
| `STRATEGY` | `quarter-balance` | Strategy name |
| `BASE_BET` | `100` | Base bet in NGN |
| `CASH_OUT_AT` | `2.00` | Auto cash-out multiplier |
| `QB_INTERVAL_MINUTES` | `5` | Interval for quarter-balance |
| `MULTIPLIER` | `2` | Win/loss/recovery multiplier |
| `MAX_BET` | `50000` | Max bet cap in NGN |
| `MAX_CONSECUTIVE_LOSSES` | `3` | `capped-recovery`: losses before resetting to base |
| `ZERO_STAKE_ONLY` | `false` | Block every live bet (use local simulation instead) |
| `TELEGRAM_BOT_TOKEN` | — | Optional |
| `TELEGRAM_CHAT_ID` | — | Optional |
