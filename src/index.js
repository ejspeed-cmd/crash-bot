import 'dotenv/config';
import http                 from 'http';
import { BotController }    from './bot.js';
import { TelegramController } from './telegram.js';
import { log }              from './notify.js';

const {
  BC_EMAIL,
  BC_PASSWORD,
  STRATEGY            = 'quarter-balance',
  BASE_BET            = '100',
  CASH_OUT_AT         = '2.00',
  QB_INTERVAL_MINUTES = '5',
  MULTIPLIER          = '2',
  MAX_BET             = '50000',
  PORT                = '3000',
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
} = process.env;

if (!BC_EMAIL || !BC_PASSWORD) {
  console.error('BC_EMAIL and BC_PASSWORD must be set in .env');
  process.exit(1);
}

// ── Keep-alive HTTP server (Render + UptimeRobot) ─────────────────────────────
const bot = new BotController({
  email:            BC_EMAIL,
  password:         BC_PASSWORD,
  strategy:         STRATEGY,
  baseBet:          BASE_BET,
  cashOutAt:        CASH_OUT_AT,
  intervalMinutes:  QB_INTERVAL_MINUTES,
  multiplier:       MULTIPLIER,
  maxBet:           MAX_BET,
});

// Connect socket immediately so data collection starts on boot
bot.autoConnect().catch(() => {});

http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(
    `crash-bot | running=${bot.running} | strategy=${bot.strategyName} | ` +
    `rounds=${bot.roundsPlayed} | pnl=NGN ${bot.sessionPnl.toFixed(2)} | ` +
    `${new Date().toISOString()}`
  );
}).listen(Number(PORT), () => log(`[server] Listening on :${PORT}`));

// ── Telegram controller ───────────────────────────────────────────────────────
let tg = null;

if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
  tg = new TelegramController({ token: TELEGRAM_BOT_TOKEN, chatId: TELEGRAM_CHAT_ID, bot });

  // Forward round results to Telegram
  bot.onResult = async ({ won, pnl, rate, roundsPlayed, sessionPnl }) => {
    const isBalanceStrategy = Boolean(bot.balanceStrat);
    const lines = [
      `${won ? '✅ WIN' : '❌ LOSS'} @ ${rate?.toFixed(2) ?? '?'}x`,
      `Bet: NGN ${bot.lastBetAmount.toFixed(2)}`,
      `PnL: NGN ${pnl.toFixed(2)}`,
      `Session PnL: NGN ${sessionPnl.toFixed(2)}`,
      `Rounds: ${roundsPlayed}`,
    ];
    if (isBalanceStrategy && bot.balanceStrat) {
      lines.push(`Balance: NGN ${bot.balanceStrat.balance.toFixed(2)}`);
      lines.push(`Next bet: NGN ${bot.balanceStrat.computeBet().toFixed(2)}`);
    }
    await tg.send(lines.join('\n'));
  };

  bot.onCookiesExpired = async () => {
    await tg.send(
      `⚠️ <b>Cookies expired</b>\n\n` +
      `The bot has stopped betting.\n` +
      `Log in to bc.game, export your cookies using Cookie Editor, ` +
      `and send the <code>cookies.json</code> file here.\n` +
      `Then send /start to resume.`
    );
  };

  bot.onMilestone = async ({ milestone, balance, ruined, streakCount, episode, bankruptcies }) => {
    if (ruined) {
      await tg.send(
        `🤖 <b>AI: Episode ${episode - 1} ruined</b>\n\n` +
        `Bankruptcy #${bankruptcies} — the virtual bankroll dropped below 10%.\n` +
        `A new episode has started with a fresh NGN 1,000 stake.\n` +
        `Send /ai for full agent status.`
      );
      return;
    }
    const streak = streakCount >= 3
      ? `\n🔥 <b>${streakCount} milestones in a row!</b>`
      : '';
    await tg.send(
      `🤖 <b>AI hit ${milestone}× target</b>${streak}\n\n` +
      `Episode ${episode} · Virtual balance: <b>NGN ${Number(balance).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</b>\n` +
      `Send /ai for full agent status.`
    );
  };

  tg.startPolling();
  log('[tg] Telegram controller active — send /help to get started');

  // Send startup message
  tg.send(
    `🤖 <b>Crash Bot Online</b>\n\n` +
    `Strategy: <b>${STRATEGY}</b>\n` +
    `Send /start to begin betting or /help for all commands.`
  ).catch(() => {});
} else {
  log('[tg] No Telegram config — running headless. Set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID to enable control.');

  // Auto-start if no Telegram control
  bot.start().catch(err => {
    log(`[bot] Start error: ${err.message}`);
    process.exit(1);
  });
}

// ── Graceful shutdown ─────────────────────────────────────────────────────────
process.on('SIGTERM', () => {
  log('[process] SIGTERM received');
  bot.stop();
  tg?.send('⚠️ Bot received shutdown signal (SIGTERM)').catch(() => {});
  setTimeout(() => process.exit(0), 2000);
});

process.on('uncaughtException', async (err) => {
  log(`[process] Uncaught exception: ${err.message}`);
  await tg?.send(`🚨 Uncaught error: ${err.message}`);
  process.exit(1);
});
