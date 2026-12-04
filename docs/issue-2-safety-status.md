# Issue #2: zero-stake testing safety status

## Implemented in this branch

- The bot defaults to `BOT_MODE=disabled`.
- Starting the betting controller requires both `BOT_MODE=live` and `ALLOW_LIVE_BETS=true`.
- The WebSocket bet-placement method has its own guard, so a caller cannot accidentally place a live bet through the socket without the explicit opt-in.
- Headless startup no longer starts the betting engine automatically.
- `npm test` runs Node's built-in test runner. The safety tests cover the disabled default, demo mode rejection, missing second opt-in, and explicit live opt-in.

## Important limitation

This change is a safety baseline, not completion of the requested strategy evaluation. The repository does not currently contain a verified public zero-stake/demo adapter. Do not treat `BOT_MODE=demo` as a working demo mode: it is intentionally rejected by the live socket guard. No real-money wagers were placed as part of this work.

The issue owner previously said offline-only testing is insufficient. Before claiming the issue complete, the maintainer must identify an accepted public zero-stake environment and its access/integration requirements. Then the strategy, consecutive-loss limits, fixed test set, baseline comparison, drawdown/loss report, and demo-adapter integration tests can be implemented against that environment.

## Run the safety tests

```sh
npm test
```

The tests are local unit tests; they do not establish strategy profitability or validate a third-party demo environment.
