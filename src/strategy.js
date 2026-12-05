export class StrategyManager {
  constructor(config) {
    this.config = config;
    this.isSafeMode = process.env.SAFE_TEST_MODE === 'true';
  }

  computeBet(currentBalance, history) {
    let bet = this._calculate(currentBalance, history);
    // Enforce zero-stake if safe mode is enabled
    return this.isSafeMode ? 0 : Math.min(bet, this.config.maxBet);
  }

  _calculate(balance, history) {
    // Strategy logic implementation
    return this.config.baseBet;
  }

  validateStrategy(data) {
    // Simulation logic for backtesting
    return data.map(round => ({ ...round, simulated: true }));
  }
}