export class BotController {
  constructor(config) {
    this.config = config;
    this.running = false;
    this.isSafeMode = process.env.SAFE_TEST_MODE === 'true';
  }

  async placeBet() {
    if (!this.running) return;
    const amount = this.isSafeMode ? 0 : this.config.baseBet;
    console.log(`[bot] Placing ${this.isSafeMode ? 'DEMO' : 'REAL'} bet: ${amount}`);
    // API call logic...
  }
}