import React from "react";
import Plot from "./Plot.jsx";
import { price } from "../format.js";

const NAVY = "#0b2545";
const BLUE = "#3a6ea5";
const SOFT = "#8fb0d6";
const RED = "#b91c1c";

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

// Implied value per share from each peer's multiple, applied to this company.
function peerRange(peers, key, toPrice) {
  const vals = peers.map((p) => p[key]).filter((m) => m != null && Number.isFinite(m) && m > 0)
    .map(toPrice).filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return null;
  const quart = vals.length >= 4;
  return {
    low: quart ? quantile(vals, 0.25) : vals[0],
    high: quart ? quantile(vals, 0.75) : vals[vals.length - 1],
    mid: quantile(vals, 0.5),
    n: vals.length,
    basis: quart ? "middle half of peers (25th–75th pct)" : "lowest–highest peer",
  };
}

/**
 * Football field: ranges of value per share from each method, with the price
 * as a vertical line. Every bar is computed from numbers already in the
 * package (Monte Carlo result, peer multiples, 52-week prices).
 */
export default function FootballField({ pkg, result, isPlay }) {
  const px = pkg.fields.price?.value;
  const m = pkg.multiples;
  const shares = pkg.fields.shares?.value;
  const netDebt = pkg.fields.net_debt?.value ?? ((pkg.fields.total_debt?.value || 0) - (pkg.fields.cash?.value || 0));
  const fin = result?.model === "financials";
  const rows = [];
  if (result) {
    rows.push({ label: fin ? "P/B model" : "DCF Monte Carlo", sub: "10th–90th percentile of 10,000 runs",
      low: result.p10, high: result.p90, mid: result.median, color: NAVY });
    if (fin && result.ddm) rows.push({ label: "Dividend discount model", sub: "10th–90th percentile, same draws",
      low: result.ddm.p10, high: result.ddm.p90, mid: result.ddm.median, color: BLUE });
  }
  if (m?.peers?.length && m.own) {
    const ev = !fin && m.own.ebitda > 0 && shares
      ? peerRange(m.peers, "ev_ebitda", (x) => (x * m.own.ebitda - netDebt) / shares) : null;
    if (ev) rows.push({ label: "Peer EV/EBITDA", sub: `${ev.basis}, n = ${ev.n}`, ...ev, color: BLUE });
    const pe = m.own.eps > 0 ? peerRange(m.peers, "pe", (x) => x * m.own.eps) : null;
    if (pe) rows.push({ label: "Peer P/E", sub: `${pe.basis}, n = ${pe.n}`, ...pe, color: BLUE });
  }
  const hi52 = pkg.fields.high_52w?.value, lo52 = pkg.fields.low_52w?.value;
  if (hi52 && lo52) rows.push({ label: "52-week price range", sub: isPlay ? "closing prices, year to the decision date" : "closing prices, last 12 months", low: lo52, high: hi52, color: SOFT });
  if (rows.length < 2) return null;

  const r = [...rows].reverse(); // plotly draws the first category at the bottom
  const cats = r.map((x) => `<b>${x.label}</b><br><span style="font-size:11px">${x.sub}</span>`);
  const allX = rows.flatMap((x) => [x.low, x.high]).concat(px ? [px] : []);
  const xmin = Math.min(...allX), xmax = Math.max(...allX);
  const pad = (xmax - xmin) * 0.08 || 1;
  const narrow = typeof window !== "undefined" && window.innerWidth < 560;

  const data = [
    {
      type: "bar", orientation: "h", y: cats, base: r.map((x) => x.low), x: r.map((x) => x.high - x.low),
      marker: { color: r.map((x) => x.color), line: { width: 0 } }, width: 0.5,
      hovertemplate: r.map((x) => `${x.label}: ${price(x.low)} – ${price(x.high)}${x.mid != null ? ` (median ${price(x.mid)})` : ""}<extra></extra>`),
      showlegend: false,
    },
    {
      type: "scatter", mode: "markers", y: r.filter((x) => x.mid != null).map((x) => cats[r.indexOf(x)]),
      x: r.filter((x) => x.mid != null).map((x) => x.mid),
      marker: { color: "#fff", size: 9, line: { color: NAVY, width: 2 } }, hoverinfo: "skip", showlegend: false,
    },
  ];
  const shapes = px ? [{ type: "line", x0: px, x1: px, y0: 0, y1: 1, yref: "paper", line: { color: RED, width: 2.5, dash: "dash" } }] : [];
  const annotations = px ? [{ x: px, y: 1, yref: "paper", text: `${isPlay ? "Decision-date price" : "Current price"} ${price(px)}`, showarrow: false, yanchor: "bottom", font: { color: RED, size: 12 } }] : [];

  return (
    <section className="panel">
      <h3>Football field: value per share by method</h3>
      <p className="small muted">
        Each bar is a range of value per share ($) from a different method; the dot is the middle (median). The dashed
        line is the price. Peer bars apply each peer's multiple (same sector, same date) to this company's
        {fin ? " EPS" : " EBITDA or EPS"}. Where bars overlap the price, the methods can't tell you the stock is mispriced.
      </p>
      <div className="chart">
        <Plot
          data={data}
          layout={{
            height: 70 + rows.length * (narrow ? 70 : 62),
            margin: { l: narrow ? 120 : 200, r: 16, t: 28, b: 40 },
            xaxis: { title: { text: "Value per share ($)", font: { size: 12 } }, range: [xmin - pad, xmax + pad], tickprefix: "$", zeroline: false, gridcolor: "#eef1f5" },
            yaxis: { automargin: true, tickfont: { size: narrow ? 10 : 12 } },
            shapes, annotations, bargap: 0.4, plot_bgcolor: "#fff", paper_bgcolor: "#fff",
            font: { family: "Inter, system-ui, sans-serif", color: "#1f2a3d" },
          }}
        />
      </div>
      <p className="tiny muted">
        Sources: Monte Carlo from your ranges above; peer multiples from SEC filings and Yahoo prices on the same date
        (see the multiples check); 52-week range from Yahoo Finance daily closes.
      </p>
    </section>
  );
}
