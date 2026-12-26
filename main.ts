// Hourly Solana reversal bot (agent-fun/bars-replay/v1), deterministic, long-only.
//
// Strategy: every 12 hourly bars, rank the universe by trailing 24h return and
// hold the 3 largest fallers (mean-reversion), sized by inverse 24h realized
// volatility. Total target exposure is volatility/trend scaled: 75% of equity
// when the universe mean 24h return is positive, 70% otherwise (the 25%
// per-symbol cap makes 75% the ceiling for 3 holdings anyway, so at least a
// quarter of equity always sits in cash as a drawdown buffer). Exits are sold
// first; entries are bought on the next bar once the sale proceeds are cash,
// so buys never depend on unsettled funds. A holding down 7% from cost is
// exited at the next hourly check. No randomness, clock, or network:
// the same bars always produce the same orders.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 24; // bars for return + volatility
const REBALANCE_EVERY = 12; // bars between rebalances
const HOLDINGS = 3;
const EXPOSURE_UP_BPS = 7500n; // mean 24h return > 0
const EXPOSURE_DOWN_BPS = 7000n;
const STOP_LOSS_BPS = 700n; // exit a holding down 7% from cost, checked hourly
const MAX_SLIPPAGE_BPS = 200;
const MIN_TRADE_BPS = 50n; // ignore top-ups below 0.5% of equity (fee churn)

const history = new Map<string, (bigint | null)[]>();
let nextRebalance = Number.POSITIVE_INFINITY;
let entering: { symbol: string; weightBps: bigint }[] | null = null;

function ret24(symbol: string, seq: number): number | null {
  const h = history.get(symbol);
  if (!h) return null;
  const now = h[seq];
  const then = h[seq - LOOKBACK];
  if (now === null || now === undefined || then === null || then === undefined || then === 0n) return null;
  return Number(now) / Number(then) - 1;
}

function vol24(symbol: string, seq: number): number {
  const h = history.get(symbol) ?? [];
  let sumSq = 0;
  let n = 0;
  for (let i = seq - LOOKBACK + 1; i <= seq; i++) {
    const a = h[i - 1];
    const b = h[i];
    if (a === null || a === undefined || b === null || b === undefined || a === 0n) continue;
    const r = Math.log(Number(b) / Number(a));
    sumSq += r * r;
    n++;
  }
  return n > 0 ? Math.sqrt(sumSq / n) : 0.01;
}

function targets(state: BarsState, seq: number): { symbol: string; weightBps: bigint }[] {
  const scored: { symbol: string; ret: number; vol: number }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const ret = ret24(symbol, seq);
    if (ret !== null && state.close(symbol) !== null) {
      scored.push({ symbol, ret, vol: Math.max(vol24(symbol, seq), 1e-4) });
    }
  }
  if (scored.length === 0) return [];
  const meanRet = scored.reduce((a, x) => a + x.ret, 0) / scored.length;
  const exposure = meanRet > 0 ? EXPOSURE_UP_BPS : EXPOSURE_DOWN_BPS;
  // Largest 24h fallers first; universe order breaks ties (stable sort).
  scored.sort((a, b) => a.ret - b.ret);
  const picked = scored.slice(0, Math.min(HOLDINGS, state.hello.caps.max_open_positions));
  const invSum = picked.reduce((a, x) => a + 1 / x.vol, 0);
  const capBps = BigInt(state.hello.caps.max_weight_bps);
  return picked.map((x) => {
    const raw = BigInt(Math.round((Number(exposure) * (1 / x.vol)) / invSum));
    return { symbol: x.symbol, weightBps: raw < capBps ? raw : capBps };
  });
}

function buys(state: BarsState, want: { symbol: string; weightBps: bigint }[]): BuyInput[] {
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const orders: BuyInput[] = [];
  let cashLeft = state.cash;
  for (const { symbol, weightBps } of want) {
    if (state.close(symbol) === null) continue;
    const targetValue = (weightBps * state.equity) / BPS;
    const held = state.value(symbol, state.positions.get(symbol)?.qty ?? 0n);
    let need = targetValue - held;
    if (need <= (MIN_TRADE_BPS * state.equity) / BPS) continue;
    const room = state.weightRoom(symbol);
    if (need > room) need = room;
    if (need > cashLeft) need = cashLeft;
    if (need < minNotional) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: need, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cashLeft -= need;
  }
  return orders.slice(0, state.hello.caps.max_orders_per_bar);
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(LOOKBACK, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      closes.push(state.close(symbol));
      history.set(symbol, closes);
    }
    if (state.warmingUp) return [];
    if (entering !== null) {
      const orders = buys(state, entering);
      entering = null;
      return orders;
    }
    const stopped: OrderInput[] = [...state.positions]
      .filter(([symbol, p]) => p.cost > 0n && state.value(symbol, p.qty) * BPS < p.cost * (BPS - STOP_LOSS_BPS))
      .map(([symbol, p]) => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    if (stopped.length > 0) return stopped;
    if (batch.seq < nextRebalance) return [];
    nextRebalance = batch.seq + REBALANCE_EVERY;
    const want = targets(state, batch.seq);
    const wantSet = new Set(want.map((w) => w.symbol));
    const sells: OrderInput[] = [...state.positions]
      .filter(([symbol]) => !wantSet.has(symbol))
      .map(([symbol, p]) => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    if (sells.length === 0) return buys(state, want);
    entering = want;
    return sells;
  },
});
