import React, { useState } from "react";
import { api } from "../api.js";
import { count, money, niceDate, pct, price } from "../format.js";
import RangeInput from "./RangeInput.jsx";
import ResultsView from "./ResultsView.jsx";
import CapmSteps from "./CapmSteps.jsx";
import SensitivityGrid from "./SensitivityGrid.jsx";
import FootballField from "./FootballField.jsx";

const STEPS = [
  {
    key: "roe",
    title: "Return on equity (ROE)",
    min: -0.1, max: 0.4,
    text:
      "ROE is net income divided by shareholders' equity (book value): how many cents of profit the bank earns on each dollar the owners have put in. A bank that earns more than its cost of equity creates value and deserves to trade above book; one that earns less should trade below. The default range is this company's own ROE in recent years.",
  },
  {
    key: "growth",
    title: "Long-run growth (g)",
    min: 0, max: 0.05, step: 0.0025,
    text:
      "How fast book value and earnings grow forever. Like terminal growth in a DCF it must stay below the cost of equity, so keep it modest (roughly inflation plus a little real growth).",
  },
  {
    key: "cost_of_equity",
    title: "Cost of equity (r)",
    min: 0.04, max: 0.16,
    text:
      "The return shareholders demand for owning the stock, from CAPM: risk-free rate + beta × equity risk premium. We use the cost of equity, not WACC, because a bank's debt is part of its business, not a separate claim to weigh in.",
  },
];

/** Justified P/B + two-stage DDM panel for banks, insurers and brokers. */
export default function FinancialsPanel({ pkg, context = "learn", onSimulated, initialRanges }) {
  const isPlay = context === "play";
  const fin = pkg.financials;
  const [ranges, setRanges] = useState(() => {
    if (initialRanges?.roe) return initialRanges;
    const d = fin.defaults;
    return Object.fromEntries(STEPS.map((s) => [s.key, { low: d[s.key].low, mode: d[s.key].mode, high: d[s.key].high }]));
  });
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const px = pkg.fields.price?.value;
  const impossible = ranges.growth.low >= ranges.cost_of_equity.high;
  const warn = ranges.growth.high >= ranges.cost_of_equity.low;
  const f = pkg.fields;

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await api.simulateFinancials({ bvps: fin.bvps, dps: fin.dps, payout: fin.payout, price: px, ranges, n: 10000 });
      setResult(res);
      onSimulated?.(res, ranges);
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  const rows = [
    ["Shareholders' equity (book value)", money(f.equity?.value, 2), f.equity],
    ["Shares outstanding", count(f.shares?.value), f.shares],
    ["Book value per share (BVPS)", price(fin.bvps), { source: "Calculated", detail: "Equity ÷ shares" }],
    ["Dividends paid (latest year)", f.dividends?.value != null ? money(f.dividends.value, 2) : "—", f.dividends],
    ["Dividends per share", fin.dps != null ? price(fin.dps) : "—", { source: "Calculated", detail: "Dividends ÷ shares" }],
    ["Payout ratio (median)", fin.payout != null ? pct(fin.payout) : "—", { source: "Calculated", detail: "Dividends ÷ net income, median of history" }],
    ["Share price", price(px), f.price],
  ];
  const b = result?.fin_breakdown;

  return (
    <div className="dcf">
      <div className="callout callout-info">
        <b>Why a different model?</b> {fin.why} Payment networks like Visa and Mastercard don't lend from their
        balance sheets, so they keep the regular DCF.
      </div>

      <section className="panel">
        <h3>
          <span className="step-num">0</span> The raw numbers{" "}
          {pkg.name && <span className="muted">· {pkg.name}{pkg.ticker ? ` (${pkg.ticker})` : ""}</span>}
        </h3>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Item</th><th className="num">Value</th>{!isPlay && <th>As of</th>}<th>Source</th></tr></thead>
            <tbody>
              {rows.map(([label, v, fl]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{v}</td>
                  {!isPlay && <td className="small">{fl?.date ? niceDate(fl.date) : "—"}</td>}
                  <td className="small">{fl?.source}{fl?.detail && <div className="muted tiny">{fl.detail}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tiny muted">
          Book equity is total stockholders' equity as filed; for banks with preferred stock it includes the preferred,
          which slightly overstates common book value.
        </p>
      </section>

      {STEPS.map((s, i) => (
        <section className="panel" key={s.key}>
          <h3><span className="step-num">{i + 1}</span> {s.title}</h3>
          <p>{s.text}</p>
          {s.key === "roe" && (
            <div className="history">
              <span className="small muted">Past ROE:</span>
              <div className="chips">
                {fin.roe_history.length ? fin.roe_history.map((v, j) => <span key={j} className="chip"><b>Y{j + 1}</b> {pct(v)}</span>)
                  : <span className="muted small">No history available.</span>}
              </div>
            </div>
          )}
          {s.key === "cost_of_equity" && pkg.capm && (
            <details className="breakdown">
              <summary>How the cost of equity is built (CAPM)</summary>
              <CapmSteps capm={pkg.capm} context={context} />
            </details>
          )}
          <RangeInput value={ranges[s.key]} min={s.min} max={s.max} step={s.step}
            onChange={(v) => { setRanges((r) => ({ ...r, [s.key]: v })); setResult(null); }} />
          <p className="tiny muted">Default: {fin.defaults[s.key].basis}.</p>
          {s.key === "cost_of_equity" && warn && !impossible && (
            <p className="warn-text small">Some draws have growth ≥ cost of equity; they are skipped and re-drawn.</p>
          )}
          {s.key === "cost_of_equity" && impossible && (
            <p className="error-text small">Growth is always above the cost of equity with these ranges.</p>
          )}
        </section>
      ))}

      <section className="panel">
        <h3><span className="step-num">4</span> The formulas</h3>
        <div className="formula small">Justified P/B = (ROE − g) ÷ (r − g) &nbsp;→&nbsp; Fair value per share = BVPS × justified P/B</div>
        <div className="formula small">
          Cross-check, two-stage DDM: dividends grow at ROE × (1 − payout) (held between 0% and 10%) for 5 years, then at g
          forever, discounted at r.
        </div>
      </section>

      <div className="run-bar">
        <button className="btn btn-primary btn-lg" disabled={running || impossible} onClick={run}>
          {running ? "Simulating…" : "Run 10,000 simulations"}
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      {result && (
        <>
          <ResultsView result={result} priceLabel={isPlay ? "Decision-date price" : "Current price"} />
          <SensitivityGrid kind="financials" ranges={ranges} inputs={{ bvps: fin.bvps }} px={px}
            priceLabel={isPlay ? "decision-date price" : "current price"} />
          <FootballField pkg={pkg} result={result} isPlay={isPlay} />
          <section className="panel">
            <h3>Cross-check: dividend discount model</h3>
            {result.ddm ? (
              <p>
                On the same 10,000 draws, the two-stage DDM gives a median of <b>{price(result.ddm.median)}</b> (10th–90th
                percentile {price(result.ddm.p10)}–{price(result.ddm.p90)}) versus <b>{price(result.median)}</b> from P/B.
                {result.ddm.median < result.median * 0.75 &&
                  " The DDM is much lower: it only counts dividends, so a bank that returns cash through buybacks or keeps it as capital looks cheaper to the DDM than it is."}
              </p>
            ) : (
              <p className="muted">No dividend in the latest annual report, so the DDM cross-check can't be run.</p>
            )}
            {b && (
              <div className="table-wrap">
                <table className="data-table">
                  <tbody>
                    <tr><td>Base case: (ROE {pct(b.roe)} − g {pct(b.growth)}) ÷ (r {pct(b.cost_of_equity)} − g {pct(b.growth)})</td><td className="num">P/B {b.justified_pb.toFixed(2)}×</td></tr>
                    <tr><td>× BVPS {price(b.bvps)}</td><td className="num"><b>{price(b.pb_value)}</b></td></tr>
                    {b.ddm_value != null && (
                      <>
                        <tr><td>DDM stage-1 dividend growth = ROE × (1 − payout {pct(b.payout)}), held to 0–10%</td><td className="num">{pct(b.ddm_stage1_growth)}</td></tr>
                        <tr><td>PV of 5 years of dividends</td><td className="num">{price(b.ddm_pv_stage1)}</td></tr>
                        <tr><td>PV of dividends after year 5</td><td className="num">{price(b.ddm_pv_terminal)}</td></tr>
                        <tr className="row-sum"><td>DDM value per share (base case)</td><td className="num">{price(b.ddm_value)}</td></tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
