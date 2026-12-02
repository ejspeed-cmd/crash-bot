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
| `fixed` | Same bet every round |
| `martingale` | Doubles on loss, resets on win |
| `anti-martingale` | Doubles on win, resets on loss |
| `fibonacci` | Fibonacci sequence on losses |
| `labouchere` | Cancellation sequence system |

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
| `MULTIPLIER` | `2` | Win/loss multiplier |
| `MAX_BET` | `50000` | Max bet cap in NGN |
| `TELEGRAM_BOT_TOKEN` | — | Optional |
| `TELEGRAM_CHAT_ID` | — | Optional |
