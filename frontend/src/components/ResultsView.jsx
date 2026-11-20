import React from "react";
import { money, pct, price } from "../format.js";
import Plot from "./Plot.jsx";

const NAVY = "#0b2545";
const BLUE = "#3a6ea5";
const GREEN = "#15803d";
const RED = "#b91c1c";
const GRAY = "#c3ccd9";

const fmtInput = (key, v) => pct(v);

export default function ResultsView({ result, priceLabel = "Current price" }) {
  const { histogram: h, price: px, median, p10, p90, prob_undervalued: prob, sensitivity, skipped_draws } = result;

  const mids = h.counts.map((_, i) => (h.edges[i] + h.edges[i + 1]) / 2);
  const width = h.edges[1] - h.edges[0];
  const colors = mids.map((m) => (px && m > px ? BLUE : GRAY));
  const maxCount = Math.max(...h.counts);

  const shapes = [];
  const annotations = [];
  if (px) {
    shapes.push({ type: "line", x0: px, x1: px, y0: 0, y1: 1, yref: "paper", line: { color: RED, width: 2.5, dash: "dash" } });
    annotations.push({ x: px, y: 1, yref: "paper", text: `${priceLabel}: ${price(px)}`, showarrow: false, xanchor: "left", yanchor: "bottom", font: { color: RED, size: 12 }, xshift: 4 });
  }
  shapes.push({ type: "line", x0: median, x1: median, y0: 0, y1: 0.9, yref: "paper", line: { color: NAVY, width: 2 } });
  annotations.push({ x: median, y: 0.9, yref: "paper", text: `Median ${price(median)}`, showarrow: false, xanchor: "right", yanchor: "bottom", font: { color: NAVY, size: 12 }, xshift: -4 });

  // Tornado: largest swing on top (plotly draws the first category at the bottom).
  const tor = [...sensitivity].reverse();
  const base = sensitivity[0]?.base_value ?? 0;
  const tLabels = tor.map((s) => `${s.label}<br><span style="font-size:11px">${fmtInput(s.input, s.low_input)} → ${fmtInput(s.input, s.high_input)}</span>`);

  const verdict =
    prob === null || prob === undefined
      ? null
      : prob >= 0.65
      ? "Most of the simulated futures say the stock is worth more than its price: it looks undervalued under your assumptions."
      : prob <= 0.35
      ? "Most of the simulated futures say the stock is worth less than its price: it looks overvalued under your assumptions."
      : "The simulations are split. Under your assumptions the price looks roughly fair.";

  return (
    <section className="panel results">
      <h3>Results: 10,000 simulated futures</h3>
      <div className="tiles">
        <div className="tile tile-hero">
          <div className="tile-label">Probability undervalued</div>
          <div className="tile-value">{prob === null || prob === undefined ? "—" : pct(prob, 0)}</div>
          <div className="tile-sub">share of runs where fair value &gt; {priceLabel.toLowerCase()}</div>
        </div>
        <div className="tile">
          <div className="tile-label">Median fair value</div>
          <div className="tile-value">{price(median)}</div>
          <div className="tile-sub">
            {px ? `${pct(median / px - 1, 0, true)} vs ${price(px)}` : "per share"}
          </div>
        </div>
        <div className="tile">
          <div className="tile-label">10th–90th percentile</div>
          <div className="tile-value tile-value-sm">
            {price(p10)} – {price(p90)}
          </div>
          <div className="tile-sub">80% of runs land in this range</div>
        </div>
      </div>
      {verdict && <p className="verdict">{verdict}</p>}
      {skipped_draws > 0 && (
        <p className="small muted">
          {skipped_draws.toLocaleString()} invalid draws (terminal growth ≥ WACC) were skipped and re-drawn.
        </p>
      )}

      <h4>Where the fair values landed</h4>
      <p className="small muted">
        Each bar counts simulations that produced a fair value in that range. Blue bars are above the price
        (undervalued), gray bars below.
        {(h.clipped_low > 0 || h.clipped_high > 0) && " The most extreme 1% on each side are folded into the edge bars."}
      </p>
      <div className="chart">
        <Plot
          data={[
            {
              type: "bar",
              x: mids,
              y: h.counts,
              width: width * 0.95,
              marker: { color: colors },
              hovertemplate: "$%{x:.2f}: %{y} runs<extra></extra>",
            },
          ]}
          layout={{
            autosize: true,
            height: 300,
            margin: { l: 44, r: 12, t: 28, b: 44 },
            shapes,
            annotations,
            bargap: 0,
            xaxis: { title: { text: "Fair value per share ($)" }, tickprefix: "$", zeroline: false, fixedrange: true },
            yaxis: { title: { text: "Runs" }, range: [0, maxCount * 1.18], fixedrange: true },
            paper_bgcolor: "rgba(0,0,0,0)",
            plot_bgcolor: "rgba(0,0,0,0)",
            font: { family: "Inter, system-ui, sans-serif", color: "#24324a" },
          }}
          config={{ displayModeBar: false, responsive: true }}
          useResizeHandler
          style={{ width: "100%" }}
        />
      </div>

      <h4>Which assumption matters most?</h4>
      <p className="small muted">
        Starting from your "most likely" case ({price(base)} per share), each bar moves one input to its low and high
        value while holding the others fixed. Longer bars mean that assumption deserves the most thought.
      </p>
      <div className="chart">
        <Plot
          data={[
            {
              type: "bar",
              orientation: "h",
              name: "Input at its low",
              y: tLabels,
              x: tor.map((s) => s.value_at_low - base),
              base: base,
              marker: { color: "#8fb3d9" },
              customdata: tor.map((s) => s.value_at_low),
              hovertemplate: "At low: $%{customdata:.2f}<extra></extra>",
            },
            {
              type: "bar",
              orientation: "h",
              name: "Input at its high",
              y: tLabels,
              x: tor.map((s) => s.value_at_high - base),
              base: base,
              marker: { color: NAVY },
              customdata: tor.map((s) => s.value_at_high),
              hovertemplate: "At high: $%{customdata:.2f}<extra></extra>",
            },
          ]}
          layout={{
            autosize: true,
            height: 290,
            barmode: "overlay",
            margin: { l: 130, r: 16, t: 10, b: 60 },
            shapes: [{ type: "line", x0: base, x1: base, y0: 0, y1: 1, yref: "paper", line: { color: "#24324a", width: 1.5 } }],
            xaxis: { title: { text: "Fair value per share ($)" }, tickprefix: "$", fixedrange: true },
            yaxis: { fixedrange: true, automargin: true },
            legend: { orientation: "h", y: -0.32, x: 0 },
            paper_bgcolor: "rgba(0,0,0,0)",
            plot_bgcolor: "rgba(0,0,0,0)",
            font: { family: "Inter, system-ui, sans-serif", color: "#24324a", size: 12 },
          }}
          config={{ displayModeBar: false, responsive: true }}
          useResizeHandler
          style={{ width: "100%" }}
        />
      </div>
      {sensitivity.some((s) => s.note) && (
        <p className="tiny muted">Note: one bar capped terminal growth just below WACC so it could be drawn.</p>
      )}

      {result.breakdown && (
        <details className="breakdown">
          <summary>Show the math for the "most likely" case</summary>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Year</th>
                  <th className="num">Revenue</th>
                  <th className="num">FCF</th>
                  <th className="num">Discount factor</th>
                  <th className="num">Present value</th>
                </tr>
              </thead>
              <tbody>
                {result.breakdown.years.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num">{money(y.revenue)}</td>
                    <td className="num">{money(y.fcf)}</td>
                    <td className="num">{y.discount_factor.toFixed(3)}</td>
                    <td className="num">{money(y.pv_fcf)}</td>
                  </tr>
                ))}
                <tr className="row-sum">
                  <td colSpan={4}>Present value of 5 years of FCF</td>
                  <td className="num">{money(result.breakdown.pv_fcf_total)}</td>
                </tr>
                <tr>
                  <td colSpan={4}>
                    Terminal value {money(result.breakdown.terminal_value)}, discounted to today (
                    {pct(result.breakdown.terminal_share_of_value, 0)} of total)
                  </td>
                  <td className="num">{money(result.breakdown.pv_terminal)}</td>
                </tr>
                <tr>
                  <td colSpan={4}>= Enterprise value</td>
                  <td className="num">{money(result.breakdown.enterprise_value)}</td>
                </tr>
                <tr>
                  <td colSpan={4}>− Net debt</td>
                  <td className="num">{money(result.breakdown.net_debt)}</td>
                </tr>
                <tr>
                  <td colSpan={4}>= Equity value</td>
                  <td className="num">{money(result.breakdown.equity_value)}</td>
                </tr>
                <tr className="row-sum">
                  <td colSpan={4}>÷ Shares → fair value per share</td>
                  <td className="num">{price(result.breakdown.fair_value_per_share)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
