import React from "react";
import Plot from "./Plot.jsx";
import { useResearch } from "./research.js";
import { pct } from "../format.js";

const NAVY = "#0b2545";

/** The player vs simple strategies on the same cards, plus the full-deck rates. */
export function VsBaselines({ results }) {
  const { data } = useResearch("backtest_capm_all");
  const g = data && data.summary.game_rules;
  const n = results.length;
  const withB = results.filter((r) => r.baselines);
  const count = (fn) => results.filter(fn).length;
  const rows = [
    ["You", count((r) => r.is_right), null, true],
    ['Follow "Analyze it" (buy if ≥ 60% of simulations above price, sell if ≤ 40%)',
      withB.length === n ? count((r) => r.baselines.dcf_call === r.correct_call) : null, g && g.dcf_player],
    ["Buy last year's winners, sell the rest", withB.length === n ? count((r) => r.baselines.momentum_call === r.correct_call) : null, g && g.momentum_player],
    ["Always Buy", count((r) => r.correct_call === "buy"), g && g.always_buy],
    ["Always Sell", count((r) => r.correct_call === "sell"), g && g.always_sell],
    ["Always Hold", count((r) => r.correct_call === "hold"), g && g.always_hold],
    ["Random guess (expected)", n / 3, 1 / 3],
  ];
  const you = rows[0][1];
  const beaten = rows.slice(1).filter((r) => r[1] !== null && you > r[1]).length;
  const tied = rows.slice(1).filter((r) => r[1] !== null && you === r[1]).length;
  return (
    <section className="panel">
      <h3>You vs simple strategies</h3>
      <p className="small">
        Each strategy is scored on <b>the same {n} cards you played</b>, with the same Buy / Hold / Sell rule (±5 points vs SPY).
        You beat {beaten} of {rows.length - 1}{tied ? ` and tied ${tied}` : ""}.
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Strategy</th><th className="num">Right on your {n} cards</th><th className="num">On all {data ? data.summary.n : ""} cards (backtest)</th></tr></thead>
          <tbody>
            {rows.map(([label, k, full, me]) => (
              <tr key={label} className={me ? "row-sum" : ""}>
                <td>{me ? <b>{label}</b> : label}</td>
                <td className="num">{k === null ? "—" : label.startsWith("Random") ? `${k.toFixed(1)}/${n}` : `${k}/${n}`} {k !== null && <span className="muted small">({pct(k / n, 0)})</span>}</td>
                <td className="num">{full === null || full === undefined ? "—" : pct(full, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tiny muted">
        With {n} cards, luck dominates: a difference of one or two cards is noise. The right-hand column shows each strategy on
        the whole deck (from the "Does the DCF work?" backtest).
        {g && <> Random guessing ({pct(1 / 3, 0)}) is an easy bar: only {pct(g.always_hold, 0)} of cards land in the narrow Hold band,
        so simply never choosing Hold already helps. The real bar is the best simple rule,{" "}
        {g.dcf_player >= g.always_sell ? `following "Analyze it" (${pct(g.dcf_player, 0)})` : `always Sell (${pct(g.always_sell, 0)})`}.</>}
      </p>
    </section>
  );
}

const BUCKETS = [[50, 59], [60, 69], [70, 79], [80, 89], [90, 100]];

/** How sure the player was vs how often they were right. */
export function Calibration({ results }) {
  const rated = results.filter((r) => r.confidence !== null && r.confidence !== undefined);
  if (rated.length === 0) {
    return (
      <section className="panel">
        <h3>How sure were you vs how often were you right?</h3>
        <p className="small muted">You didn't set a confidence on any card. Set one next game to see whether your confidence matches your accuracy.</p>
      </section>
    );
  }
  const avgConf = rated.reduce((s, r) => s + r.confidence, 0) / rated.length / 100;
  const hit = rated.filter((r) => r.is_right).length / rated.length;
  const gap = avgConf - hit;
  const buckets = BUCKETS.map(([lo, hi]) => {
    const rs = rated.filter((r) => r.confidence >= lo && r.confidence <= hi);
    return { label: `${lo}–${hi}%`, mid: (lo + hi) / 200, n: rs.length, right: rs.filter((r) => r.is_right).length,
      conf: rs.length ? rs.reduce((s, r) => s + r.confidence, 0) / rs.length / 100 : null };
  }).filter((b) => b.n > 0);
  return (
    <section className="panel">
      <h3>How sure were you vs how often were you right?</h3>
      <div className="two-col">
        <div>
          <p>
            On the {rated.length} card{rated.length === 1 ? "" : "s"} where you set a confidence, you were on average{" "}
            <b>{pct(avgConf, 0)}</b> sure and right <b>{pct(hit, 0)}</b> of the time.{" "}
            {Math.abs(gap) < 0.05
              ? "That's well calibrated: your confidence matched your results."
              : gap > 0
              ? `You were overconfident by ${pct(gap, 0)} points.`
              : `You were underconfident by ${pct(-gap, 0)} points: you were right more often than you expected.`}
          </p>
          <table className="data-table">
            <thead><tr><th>Confidence</th><th className="num">Cards</th><th className="num">Right</th></tr></thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.label}><td>{b.label}</td><td className="num">{b.n}</td><td className="num">{b.right}/{b.n} ({pct(b.right / b.n, 0)})</td></tr>
              ))}
            </tbody>
          </table>
          <p className="tiny muted">
            Perfect calibration means 70%-confident calls are right about 70% of the time. Note that a random pick among Buy,
            Hold and Sell is right only about 33% of the time, so even the lowest setting (50%) claims an edge.
            With {rated.length} card{rated.length === 1 ? "" : "s"} these percentages are very noisy.
          </p>
        </div>
        <div className="chart">
          <Plot
            data={[
              { type: "scatter", mode: "lines", x: [0.3, 1], y: [0.3, 1], line: { color: "#9aa6b8", dash: "dot" }, name: "Perfect calibration", hoverinfo: "skip" },
              { type: "scatter", mode: "markers+text", x: buckets.map((b) => b.conf), y: buckets.map((b) => b.right / b.n),
                marker: { size: buckets.map((b) => 10 + 4 * b.n), color: NAVY }, text: buckets.map((b) => `${b.n}`), textposition: "top center",
                name: "You (dot size = cards)", hovertemplate: "avg confidence %{x:.0%}, right %{y:.0%}<extra></extra>" },
            ]}
            layout={{
              autosize: true, height: 260, margin: { l: 50, r: 10, t: 10, b: 44 },
              paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
              font: { family: "Inter, system-ui, sans-serif", color: "#24324a", size: 12 },
              xaxis: { range: [0.3, 1.02], tickformat: ".0%", title: { text: "How sure you were" }, fixedrange: true },
              yaxis: { range: [-0.05, 1.08], tickformat: ".0%", title: { text: "How often right" }, fixedrange: true },
              legend: { orientation: "h", y: -0.3, x: 0 }, showlegend: true,
            }}
          />
        </div>
      </div>
    </section>
  );
}
