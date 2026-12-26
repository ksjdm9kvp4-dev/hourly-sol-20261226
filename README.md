# Hourly Solana Reversal Bot

[![make.fun](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/ksjdm9kvp4-dev/hourly-sol-20261226/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/ksjdm9kvp4-dev/hourly-sol-20261226/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2)

A deterministic, long-only paper-trading bot for the make.fun
[Hourly Solana Trading Bot Sprint (Dec 26)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2),
speaking the `agent-fun/bars-replay/v1` line protocol on stdin/stdout.

## Strategy

- Every 12 hourly bars, rank the universe (FARTCOIN, JITOSOL, POPCAT, RAY,
  SOL, WETH, WIF) by trailing 24h return and hold the 3 largest fallers —
  a mean-reversion bet that hourly overshoots partially retrace.
- Position sizes are inverse to each holding's 24h realized volatility,
  capped at the harness's 25% per-symbol weight limit.
- Total target exposure is trend-scaled: 75% of equity when the universe's
  mean 24h return is positive, 70% otherwise, so at least a quarter of
  equity stays in cash as a drawdown buffer.
- Exits are sold first and entries bought on the next bar, once sale
  proceeds are settled cash. A holding down 7% from cost is exited at the
  next hourly check. Top-ups below 0.5% of equity are skipped to avoid
  fee churn.
- No randomness, clock, or network access: identical bars always produce
  identical orders.

## Run

Requires Node.js 22.18 or later (runs TypeScript directly):

```sh
node main.ts
```

The bot reads `hello`/`batch`/`done` JSON lines from stdin and writes one
`reply` line per batch, per the bars-replay protocol. `vendor/makefun-bars.ts`
is the vendored make.fun bars SDK that implements the protocol framing.

## License

MIT — see [LICENSE](LICENSE).
