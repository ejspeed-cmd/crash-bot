/**
 * Regenerate the local, zero-stake strategy report.
 *
 * Usage:
 *   npm run simulate
 *   npm run simulate -- --rounds=200000 --seed=7
 *
 * This script never connects to BC Game or any betting service.
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  SIMULATION_DEFAULTS,
  runEvaluation,
  renderMarkdownReport,
} from '../src/simulation.js';

const here      = path.dirname(fileURLToPath(import.meta.url));
const reportsDir = path.resolve(here, '..', 'reports');

const cli = Object.fromEntries(
  process.argv.slice(2)
    .filter(arg => arg.startsWith('--') && arg.includes('='))
    .map(arg => {
      const [key, ...rest] = arg.slice(2).split('=');
      return [key, rest.join('=')];
    }),
);

function numberOption(name, fallback) {
  if (cli[name] === undefined) return fallback;
  const value = Number(cli[name]);
  if (!Number.isFinite(value)) throw new Error(`--${name} must be a number`);
  return value;
}

const options = {
  rounds:              numberOption('rounds', SIMULATION_DEFAULTS.rounds),
  seed:                numberOption('seed', SIMULATION_DEFAULTS.seed),
  houseEdge:           numberOption('house-edge', SIMULATION_DEFAULTS.houseEdge),
  cashOutAt:           numberOption('cash-out', SIMULATION_DEFAULTS.cashOutAt),
  startingBankroll:    numberOption('bankroll', SIMULATION_DEFAULTS.startingBankroll),
  baseBet:             numberOption('base-bet', SIMULATION_DEFAULTS.baseBet),
  multiplier:          numberOption('multiplier', SIMULATION_DEFAULTS.multiplier),
  maxBet:              numberOption('max-bet', SIMULATION_DEFAULTS.maxBet),
  maxConsecutiveLosses: numberOption('max-losses', SIMULATION_DEFAULTS.maxConsecutiveLosses),
};

const result = runEvaluation(options);
const markdown = renderMarkdownReport(result);

fs.mkdirSync(reportsDir, { recursive: true });
fs.writeFileSync(
  path.join(reportsDir, 'strategy-evaluation.json'),
  `${JSON.stringify(result, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(reportsDir, 'strategy-evaluation.md'),
  markdown,
);

console.log(markdown);
console.log('Wrote reports/strategy-evaluation.{json,md}');
