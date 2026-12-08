import React, { useMemo, useState } from "react";
import { api } from "../api.js";
import { count, money, niceDate, pct, price } from "../format.js";
import RangeInput from "./RangeInput.jsx";
import ResultsView from "./ResultsView.jsx";
import CapmSteps from "./CapmSteps.jsx";
import MultiplesCheck from "./MultiplesCheck.jsx";
import FinancialsPanel from "./FinancialsPanel.jsx";
import SensitivityGrid from "./SensitivityGrid.jsx";
import FootballField from "./FootballField.jsx";

// Raw inputs the DCF needs. `unit` is what the user types when editing.
const RAW_FIELDS = [
  { key: "revenue", label: "Revenue (latest fiscal year)", kind: "money" },
  { key: "fcf", label: "Free cash flow (latest fiscal year)", kind: "money" },
  { key: "total_debt", label: "Total debt", kind: "money" },
  { key: "cash", label: "Cash & short-term investments", kind: "money" },
  { key: "shares", label: "Shares outstanding", kind: "shares" },
  { key: "price", label: "Share price", kind: "price" },
];

const fmt = (kind, v) => (kind === "money" ? money(v, 2) : kind === "shares" ? count(v) : price(v));
// Users type money and shares in millions; price in dollars.
const toInput = (kind, v) => (v === null || v === undefined ? "" : kind === "price" ? String(+v.toFixed(2)) : String(+(v / 1e6).toFixed(1)));
const fromInput = (kind, s) => {
  if (s === "" || s === null) return null;
  const n = parseFloat(String(s).replace(/,/g, ""));
  if (Number.isNaN(n)) return null;
  return kind === "price" ? n : n * 1e6;
};

const STEPS = [
  {
    key: "revenue_growth",
    title: "Revenue growth",
    min: -0.2, max: 0.4,
    text:
      "How fast the company's sales grow each year for the next five years. Revenue is the starting point for every cash flow in the model, and growth compounds, so a few points here make a big difference by year five. The default range comes from how fast this company actually grew in recent years.",
    history: "growth_history",
  },
  {
    key: "fcf_margin",
    title: "Free cash flow margin",
    min: -0.2, max: 0.6,
    text:
      "Free cash flow (FCF) is the cash left after running the business and paying for new equipment and buildings (capital expenditures). The margin is FCF as a share of revenue: how many cents of each sales dollar the owners could actually take out. The default range uses the company's own recent margins.",
    history: "margin_history",
  },
  {
    key: "wacc",
    title: "WACC (discount rate)",
    min: 0.04, max: 0.15,
    text:
      "The weighted average cost of capital is the yearly return investors demand for the risk of owning the business. We use it to translate future cash into today's dollars: a higher WACC makes future cash worth less today, so fair value drops. Below it is built step by step from CAPM (cost of equity), the company's cost of debt, and how much of the company is funded by each.",
  },
  {
    key: "terminal_growth",
    title: "Terminal growth",
    min: 0, max: 0.05, step: 0.0025,
    text:
      "After year 5 we assume cash flow grows forever at a slow, steady rate. This 'terminal value' is often more than half of the total, so keep it modest: roughly long-run inflation plus a little real growth (2–3%). It must stay below WACC, or the formula says the company is worth infinity.",
  },
];

/**
 * pkg: { name, ticker, fields, history, growth_history, margin_history, defaults, missing, notes }
 * context: "learn" | "play"   (play hides dates so the decision date stays secret)
 */
export default function DcfPanel(props) {
  const [forceDcf, setForceDcf] = useState(false);
  const { pkg } = props;
  if (pkg.model === "financials" && pkg.financials && !forceDcf) {
    return (
      <>
        <FinancialsPanel {...props} />
        <p className="small muted center">
          <button className="linklike" onClick={() => setForceDcf(true)}>Show the regular FCF DCF anyway</button>{" "}
          (for comparison; it is the wrong tool for a bank).
        </p>
      </>
    );
  }
  return <DcfModel {...props} />;
}

function DcfModel({ pkg, context = "learn", onSimulated, initialRanges }) {
  const isPlay = context === "play";
  const [normalized, setNormalized] = useState(false);
  const [values, setValues] = useState(() =>
    Object.fromEntries(RAW_FIELDS.map((f) => [f.key, pkg.fields[f.key]?.value ?? null]))
  );
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(RAW_FIELDS.map((f) => [f.key, toInput(f.kind, pkg.fields[f.key]?.value)]))
  );
  const [editing, setEditing] = useState(false);
  const [ranges, setRanges] = useState(() => {
    if (initialRanges?.revenue_growth) return initialRanges;
    const d = pkg.defaults;
    return Object.fromEntries(STEPS.map((s) => [s.key, { low: d[s.key].low, mode: d[s.key].mode, high: d[s.key].high }]));
  });
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);

  const missing = RAW_FIELDS.filter((f) => values[f.key] === null || values[f.key] === undefined);
  const netDebt = (values.total_debt ?? 0) - (values.cash ?? 0);
  const lastMargin = values.revenue && values.fcf !== null ? values.fcf / values.revenue : null;
  const tgWarn = ranges.terminal_growth.high >= ranges.wacc.low;
  const tgImpossible = ranges.terminal_growth.low >= ranges.wacc.high;

  const updateDraft = (f, s) => {
    setDrafts((d) => ({ ...d, [f.key]: s }));
    setValues((v) => ({ ...v, [f.key]: fromInput(f.kind, s) }));
    setResult(null);
  };

  const resetDefaults = () => {
    const d = pkg.defaults;
    setRanges(Object.fromEntries(STEPS.map((s) => [s.key, { low: d[s.key].low, mode: d[s.key].mode, high: d[s.key].high }])));
    setResult(null);
    setNormalized(false);
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await api.simulate({
        revenue: values.revenue,
        net_debt: netDebt,
        shares: values.shares,
        price: values.price,
        ranges,
        n: 10000,
      });
      setResult(res);
      onSimulated?.(res, ranges);
      setTimeout(() => document.getElementById(`results-${pkg.ticker || "play"}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  const historyChips = (key) => {
    const h = pkg[key] || [];
    if (!h.length) return <span className="muted small">No history available for this company.</span>;
    const labels = key === "growth_history" ? (pkg.history || []).slice(1) : (pkg.history || []).filter((x) => x.fcf !== null && x.revenue);
    return (
      <div className="chips">
        {h.map((v, i) => (
          <span key={i} className="chip" title={labels[i]?.end}>
            <b>{isPlay ? labels[i]?.end || `Y${i + 1}` : (labels[i]?.end || "").slice(0, 4) || `Y${i + 1}`}</b> {pct(v)}
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="dcf">
      {/* ---------------- raw numbers ---------------- */}
      <section className="panel">
        <div className="panel-head">
          <h3>
            <span className="step-num">0</span> The raw numbers{" "}
            {pkg.name && <span className="muted">· {pkg.name}{pkg.ticker ? ` (${pkg.ticker})` : ""}</span>}
          </h3>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing((e) => !e)}>
            {editing ? "Done editing" : "Edit numbers"}
          </button>
        </div>
        <p className="muted small">
          {isPlay
            ? "These are the figures an investor could see on the decision date: the latest annual report and balance sheet filed before that day, and that day's share price. Dates are hidden until the reveal."
            : "Pulled automatically so you can check them against the company's annual report (10-K). Money and shares are entered in millions when you edit."}
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Value</th>
                {!isPlay && <th>As of</th>}
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {RAW_FIELDS.map((f) => {
                const fl = pkg.fields[f.key] || {};
                const isMissing = values[f.key] === null || values[f.key] === undefined;
                const showInput = editing || isMissing;
                return (
                  <tr key={f.key} className={isMissing ? "row-missing" : ""}>
                    <td>{f.label}</td>
                    <td className="num">
                      {showInput ? (
                        <span className="edit-cell">
                          <input
                            inputMode="decimal"
                            className="num-input"
                            value={drafts[f.key]}
                            placeholder={isMissing ? "Enter" : ""}
                            onChange={(e) => updateDraft(f, e.target.value)}
                          />
                          <span className="unit">{f.kind === "price" ? "$" : f.kind === "shares" ? "M sh" : "$M"}</span>
                        </span>
                      ) : (
                        fmt(f.kind, values[f.key])
                      )}
                    </td>
                    {!isPlay && <td className="small">{fl.date ? niceDate(fl.date) : "—"}</td>}
                    <td className="small">
                      {isMissing && fl.value == null ? (
                        <span className="warn-text">Missing from {fl.source || "data source"}. Enter it from the 10-K.</span>
                      ) : (
                        <>
                          {fl.source}
                          {fl.detail && <div className="muted tiny">{fl.detail}</div>}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pkg.notes?.length > 0 && (
          <ul className="notes">
            {pkg.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}
        {lastMargin !== null && (
          <p className="small muted">
            Latest FCF margin: <b>{pct(lastMargin)}</b> (free cash flow ÷ revenue).
          </p>
        )}
      </section>

      {/* ---------------- steps ---------------- */}
      {STEPS.map((s, i) => (
        <section className="panel" key={s.key}>
          <h3>
            <span className="step-num">{i + 1}</span> {s.title}
          </h3>
          <p>{s.text}</p>
          {s.history && (
            <div className="history">
              <span className="small muted">
                {s.key === "revenue_growth" ? "Past yearly growth:" : "Past FCF margins:"}
              </span>
              {historyChips(s.history)}
            </div>
          )}
          {s.key === "fcf_margin" && pkg.negative_fcf && pkg.normalized_margin && (
            <div className={`callout ${normalized ? "callout-warn" : "callout-info"}`}>
              <p>
                <b>Negative free cash flow.</b> The latest year's FCF margin is {pct(pkg.last_fcf_margin)}. With the
                default range (this company's own history, including that year) the DCF may say the stock is worth
                little or nothing, even if the negative year came from a one-off spending burst.
              </p>
              <label className="check">
                <input type="checkbox" checked={normalized} onChange={(e) => {
                  const on = e.target.checked;
                  setNormalized(on);
                  const src = on ? pkg.normalized_margin : pkg.defaults.fcf_margin;
                  setRanges((r) => ({ ...r, fcf_margin: { low: src.low, mode: src.mode, high: src.high } }));
                  setResult(null);
                }} />{" "}
                Use a normalized margin instead: {pct(pkg.normalized_margin.low)} to {pct(pkg.normalized_margin.high)},
                most likely {pct(pkg.normalized_margin.mode)} ({pkg.normalized_margin.basis.replace("Normalized: ", "")}).
              </label>
              {normalized && (
                <p className="warn-text small">
                  Warning: you are assuming the latest negative year is temporary. That is a judgment call, not data. If
                  the spending is permanent, this overstates the value.
                </p>
              )}
            </div>
          )}
          {s.key === "wacc" && <CapmSteps capm={pkg.capm} context={context} />}
          <RangeInput
            value={ranges[s.key]}
            min={s.min}
            max={s.max}
            step={s.step}
            onChange={(v) => {
              setRanges((r) => ({ ...r, [s.key]: v }));
              setResult(null);
            }}
          />
          <p className="tiny muted">
            {s.key === "fcf_margin" && normalized ? `Using: ${pkg.normalized_margin.basis}.` : `Default: ${pkg.defaults[s.key].basis}.`}
          </p>
          {s.key === "terminal_growth" && tgWarn && !tgImpossible && (
            <p className="warn-text small">
              Some draws will have terminal growth ≥ WACC. Those are invalid, so they'll be skipped and re-drawn.
            </p>
          )}
          {s.key === "terminal_growth" && tgImpossible && (
            <p className="error-text small">Terminal growth is always above WACC with these ranges. Lower it or raise WACC.</p>
          )}
        </section>
      ))}

      <section className="panel">
        <h3>
          <span className="step-num">5</span> Net debt
        </h3>
        <p>
          Total debt minus cash. The DCF values the whole business, but lenders get paid before shareholders, so we
          subtract what's owed and add back spare cash. What's left is the equity, and dividing it by shares
          outstanding gives fair value per share.
        </p>
        <div className="equation">
          <span>{money(values.total_debt, 2)}</span>
          <span className="op">−</span>
          <span>{money(values.cash, 2)}</span>
          <span className="op">=</span>
          <b>{money(netDebt, 2)}</b>
          <span className="muted small">{netDebt < 0 ? "(net cash: more cash than debt, which adds to value)" : "net debt"}</span>
        </div>
        <div className="formula small">
          Fair value per share = (PV of 5 years of FCF + PV of terminal value − net debt) ÷ shares
        </div>
      </section>

      <div className="run-bar">
        {missing.length > 0 && (
          <span className="warn-text small">Fill in: {missing.map((m) => m.label.split(" (")[0]).join(", ")}</span>
        )}
        <button className="btn btn-ghost" onClick={resetDefaults}>
          Reset ranges
        </button>
        <button
          className="btn btn-primary btn-lg"
          disabled={running || missing.length > 0 || tgImpossible || !(values.shares > 0)}
          onClick={run}
        >
          {running ? "Simulating…" : "Run 10,000 simulations"}
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      <div id={`results-${pkg.ticker || "play"}`}>
        {result && <ResultsView result={result} priceLabel={isPlay ? "Decision-date price" : "Current price"} />}
      </div>
      {result && ranges.terminal_growth.mode < ranges.wacc.mode && (
        <SensitivityGrid kind="dcf" ranges={ranges} px={values.price}
          priceLabel={isPlay ? "decision-date price" : "current price"}
          inputs={{ revenue: values.revenue, net_debt: netDebt, shares: values.shares }} />
      )}
      {result && <FootballField pkg={{ ...pkg, fields: { ...pkg.fields, net_debt: { value: netDebt }, shares: { value: values.shares }, price: { value: values.price } } }} result={result} isPlay={isPlay} />}
      <MultiplesCheck m={pkg.multiples} result={result} isPlay={isPlay} />
    </div>
  );
}
