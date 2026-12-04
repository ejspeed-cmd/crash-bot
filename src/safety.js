/**
 * Explicit opt-in guard for any real-money bet placement.
 * Demo/simulation adapters must not reuse the live socket.
 */
export function assertLiveBettingEnabled({ mode = 'disabled', allowLiveBets = false } = {}) {
  if (mode !== 'live' || allowLiveBets !== true) {
    throw new Error(
      'Live betting is disabled. Use a dedicated zero-stake demo adapter for testing; ' +
      'real-money betting requires BOT_MODE=live and ALLOW_LIVE_BETS=true.'
    );
  }
}
