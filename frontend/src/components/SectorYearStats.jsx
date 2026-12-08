import React from "react";
import { pct } from "../format.js";

const p2 = (p) => (p < 0.001 ? "< 0.001" : p.toFixed(2));

/** Per-sector and per-year hit rates from backtest.json (summary.by_sector / by_year). */
export default function SectorYearStats({ s }) {
  if (!s.by_sector) return null;
  const sectors = Object.entries(s.by_sector).sort((a, b) => b[1].rate - a[1].rate || b[1].n - a[1].n);
  const years = Object.entries(s.by_year || {});
  const maxN = Math.max(...sectors.map(([, h]) => h.n));
  const anySig = sectors.filter(([, h]) => h.p_vs_coin < 0.05);
  return (
    <section className="panel">
      <h3>By sector and by year</h3>
      <p className="small">
        The same test split by sector and by decision year. <b>Read these with care:</b> with about {maxN} cards per sector
        one card moves a sector's hit rate by about {Math.round(100 / maxN)} percentage points, and every 95% interval below is wide.{" "}
        {anySig.length === 0
          ? "No sector is significantly different from a coin flip."
          : `${anySig.map(([k, h]) => `${k} (${h.rate < 0.5 ? "below" : "above"} 50%)`).join(", ")} ${anySig.length === 1 ? "has" : "have"} p < 0.05 on its own, but with ${sectors.length} sectors tested, about one false positive in twenty tests is expected by chance.`}
      </p>
      <div className="two-col">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Sector</th><th className="num">n</th><th className="num">Hits</th><th className="num">Hit rate</th><th className="num">95% CI</th><th className="num">p</th></tr></thead>
            <tbody>
              {sectors.map(([k, h]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td className="num">{h.n}</td>
                  <td className="num">{h.hits}</td>
                  <td className="num">{pct(h.rate, 0)}</td>
                  <td className="num small">{pct(h.ci95[0], 0)}–{pct(h.ci95[1], 0)}</td>
                  <td className="num small">{p2(h.p_vs_coin)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Decision year</th><th className="num">n</th><th className="num">Hit rate</th><th className="num">Beat SPY</th></tr></thead>
            <tbody>
              {years.map(([y, h]) => (
                <tr key={y}>
                  <td>{y}</td>
                  <td className="num">{h.n}</td>
                  <td className="num">{pct(h.rate, 0)} <span className="muted tiny">({h.hits})</span></td>
                  <td className="num">{h.n_beat_spy}/{h.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {s.by_model && (
        <p className="small muted">
          By model: {Object.entries(s.by_model).map(([m, h]) => `${m === "financials" ? "justified P/B (banks, insurers, brokers)" : "FCF DCF"} ${h.hits}/${h.n} (${pct(h.rate, 0)})`).join("; ")}.
        </p>
      )}
    </section>
  );
}
