// JavaScript port of backend/engine.py, used by the static (no-server) build.
// Same formulas, same outputs; see engine.py for the documented math.

export const INPUT_NAMES = ["revenue_growth", "fcf_margin", "wacc", "terminal_growth"];
export const INPUT_LABELS = {
  revenue_growth: "Revenue growth",
  fcf_margin: "FCF margin",
  wacc: "WACC (discount rate)",
  terminal_growth: "Terminal growth",
};
const YEARS = 5;

export function dcf(revenue, g, m, r, tg, netDebt, shares) {
  if (!(shares > 0)) throw new Error("shares must be a positive number");
  if (tg >= r) throw new Error("terminal growth must be below WACC");
  let pv = 0;
  let fcf = 0;
  for (let t = 1; t <= YEARS; t++) {
    fcf = revenue * (1 + g) ** t * m;
    pv += fcf / (1 + r) ** t;
  }
  const pvTerminal = (fcf * (1 + tg)) / (r - tg) / (1 + r) ** YEARS;
  return (pv + pvTerminal - netDebt) / shares;
}

export function dcfBreakdown(revenue, g, m, r, tg, netDebt, shares) {
  const years = [];
  let pvSum = 0;
  for (let t = 1; t <= YEARS; t++) {
    const rev = revenue * (1 + g) ** t;
    const fcf = rev * m;
    const df = 1 / (1 + r) ** t;
    pvSum += fcf * df;
    years.push({ year: t, revenue: rev, fcf, discount_factor: df, pv_fcf: fcf * df });
  }
  const terminal = (years[YEARS - 1].fcf * (1 + tg)) / (r - tg);
  const pvTerminal = terminal / (1 + r) ** YEARS;
  const ev = pvSum + pvTerminal;
  const equity = ev - netDebt;
  return {
    years,
    pv_fcf_total: pvSum,
    terminal_value: terminal,
    pv_terminal: pvTerminal,
    enterprise_value: ev,
    net_debt: netDebt,
    equity_value: equity,
    shares,
    fair_value_per_share: equity / shares,
    terminal_share_of_value: ev ? pvTerminal / ev : null,
  };
}

// Triangular distribution by inverse CDF (same as numpy's triangular).
function triangular(low, mode, high) {
  if (high - low < 1e-12) return mode;
  const u = Math.random();
  const c = (mode - low) / (high - low);
  return u < c
    ? low + Math.sqrt(u * (high - low) * (mode - low))
    : high - Math.sqrt((1 - u) * (high - low) * (high - mode));
}

function percentile(sorted, p) {
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function sensitivity(revenue, netDebt, shares, ranges) {
  const base = Object.fromEntries(INPUT_NAMES.map((k) => [k, ranges[k].mode]));
  const val = (x) => dcf(revenue, x.revenue_growth, x.fcf_margin, x.wacc, x.terminal_growth, netDebt, shares);
  const baseValue = val(base);
  const out = INPUT_NAMES.map((k) => {
    const v = {};
    let note = null;
    for (const side of ["low", "high"]) {
      const x = { ...base, [k]: ranges[k][side] };
      if (x.terminal_growth >= x.wacc) {
        x.terminal_growth = x.wacc - 0.0025;
        note = "capped terminal growth just below WACC for this bar";
      }
      v[side] = val(x);
    }
    return {
      input: k,
      label: INPUT_LABELS[k],
      low_input: ranges[k].low,
      high_input: ranges[k].high,
      value_at_low: v.low,
      value_at_high: v.high,
      swing: Math.abs(v.high - v.low),
      base_value: baseValue,
      note,
    };
  });
  return out.sort((a, b) => b.swing - a.swing);
}

function histogram(sorted, bins = 50) {
  let lo = percentile(sorted, 1);
  let hi = percentile(sorted, 99);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const counts = new Array(bins).fill(0);
  const w = (hi - lo) / bins;
  let clippedLow = 0;
  let clippedHigh = 0;
  for (const v of sorted) {
    if (v < lo) clippedLow++;
    if (v > hi) clippedHigh++;
    const c = Math.min(Math.max(v, lo), hi);
    counts[Math.min(bins - 1, Math.floor((c - lo) / w))]++;
  }
  const edges = Array.from({ length: bins + 1 }, (_, i) => lo + i * w);
  return { counts, edges, clipped_low: clippedLow, clipped_high: clippedHigh };
}

export function monteCarlo({ revenue, net_debt: netDebt, shares, price, ranges, n = 10000 }) {
  for (const k of INPUT_NAMES) {
    const r = ranges[k];
    if (!(r.low <= r.mode && r.mode <= r.high)) throw new Error(`${INPUT_LABELS[k]}: need low <= most likely <= high`);
  }
  if (ranges.terminal_growth.low >= ranges.wacc.high)
    throw new Error("Every possible draw has terminal growth >= WACC. Lower terminal growth or raise WACC.");
  if (!(shares > 0)) throw new Error("Shares outstanding must be a positive number.");

  const values = new Float64Array(n);
  let skipped = 0;
  let filled = 0;
  let tries = 0;
  while (filled < n) {
    if (++tries > n * 50) throw new Error("Too many invalid draws (terminal growth >= WACC). Widen the gap between them.");
    const g = triangular(ranges.revenue_growth.low, ranges.revenue_growth.mode, ranges.revenue_growth.high);
    const m = triangular(ranges.fcf_margin.low, ranges.fcf_margin.mode, ranges.fcf_margin.high);
    const r = triangular(ranges.wacc.low, ranges.wacc.mode, ranges.wacc.high);
    const tg = triangular(ranges.terminal_growth.low, ranges.terminal_growth.mode, ranges.terminal_growth.high);
    if (!(tg < r - 1e-9)) { skipped++; continue; }
    values[filled++] = dcf(revenue, g, m, r, tg, netDebt, shares);
  }
  let mean = 0;
  let above = 0;
  for (const v of values) { mean += v; if (price && v > price) above++; }
  mean /= n;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const b = ranges;
  const res = {
    n,
    median: percentile(sorted, 50),
    p10: percentile(sorted, 10),
    p90: percentile(sorted, 90),
    mean,
    prob_undervalued: price ? above / n : null,
    price: price ?? null,
    skipped_draws: skipped,
    base_value: dcf(revenue, b.revenue_growth.mode, b.fcf_margin.mode, b.wacc.mode, b.terminal_growth.mode, netDebt, shares),
    sensitivity: sensitivity(revenue, netDebt, shares, ranges),
    histogram: histogram(sorted),
  };
  if (b.terminal_growth.mode < b.wacc.mode)
    res.breakdown = dcfBreakdown(revenue, b.revenue_growth.mode, b.fcf_margin.mode, b.wacc.mode, b.terminal_growth.mode, netDebt, shares);
  return res;
}

// Port of engine.default_ranges
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
export function defaultRanges(growthHist, marginHist) {
  const fromHist = (hist, fallback, loB, hiB, minWidth) => {
    const h = (hist || []).filter((v) => v !== null && Number.isFinite(v));
    if (!h.length) return { ...fallback, basis: "No history available - generic default" };
    const s = [...h].sort((a, b) => a - b);
    const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    let lo = clamp(s[0], loB, hiB);
    const md = clamp(med, loB, hiB);
    let hi = clamp(s[s.length - 1], loB, hiB);
    if (hi - lo < minWidth) { lo = md - minWidth / 2; hi = md + minWidth / 2; }
    lo = Math.min(lo, md); hi = Math.max(hi, md);
    const r4 = (x) => Math.round(x * 1e4) / 1e4;
    return { low: r4(lo), mode: r4(md), high: r4(hi), basis: `Min / median / max of the last ${h.length} years` };
  };
  return {
    revenue_growth: fromHist(growthHist, { low: 0, mode: 0.04, high: 0.08 }, -0.2, 0.4, 0.04),
    fcf_margin: fromHist(marginHist, { low: 0.05, mode: 0.1, high: 0.15 }, -0.2, 0.6, 0.03),
    wacc: { low: 0.07, mode: 0.085, high: 0.1, basis: "Typical range for a large US company" },
    terminal_growth: { low: 0.015, mode: 0.025, high: 0.03, basis: "Long-run inflation-plus-real-growth range" },
  };
}
