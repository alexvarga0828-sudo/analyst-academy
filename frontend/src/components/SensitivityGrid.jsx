import React from "react";
import { dcf, justifiedPbValue } from "../static/engine.js";
import { pct, price } from "../format.js";

// Diverging scale: blue = fair value above the price (the app's "undervalued"
// blue), red = below, neutral grey near the price. Text stays in ink colors.
const BLUE = [58, 110, 165];
const RED = [185, 28, 28];
const NEUTRAL = [241, 243, 246];
const MAX_MIX = 0.5; // cap the tint so dark text stays readable
const FULL_AT = 0.5; // a 50% gap from the price gets the full tint

function cellColor(v, px) {
  if (v == null || !px) return `rgb(${NEUTRAL})`;
  const d = v / px - 1;
  const t = Math.min(Math.abs(d) / FULL_AT, 1) * MAX_MIX;
  const c = d >= 0 ? BLUE : RED;
  return `rgb(${NEUTRAL.map((n, i) => Math.round(n + (c[i] - n) * t)).join(",")})`;
}

const steps = (mid) => [-0.01, -0.005, 0, 0.005, 0.01].map((s) => Math.round((mid + s) * 1e4) / 1e4);

/**
 * 5x5 sensitivity of fair value per share: discount rate (rows) x long-run
 * growth (columns), +/-1 point in 0.5-point steps around the base case. Every
 * other input stays at its "most likely" value.
 *   kind="dcf":        WACC x terminal growth, FCF DCF
 *   kind="financials": cost of equity x long-run growth, justified P/B
 */
export default function SensitivityGrid({ kind = "dcf", ranges, inputs, px, priceLabel = "current price" }) {
  const fin = kind === "financials";
  const rKey = fin ? "cost_of_equity" : "wacc";
  const gKey = fin ? "growth" : "terminal_growth";
  const rs = steps(ranges[rKey].mode);
  const gs = steps(ranges[gKey].mode);
  const value = (r, g) => {
    if (g >= r || r <= 0) return null;
    try {
      return fin
        ? justifiedPbValue(inputs.bvps, ranges.roe.mode, g, r)
        : dcf(inputs.revenue, ranges.revenue_growth.mode, ranges.fcf_margin.mode, r, g, inputs.net_debt, inputs.shares);
    } catch {
      return null;
    }
  };
  const rLabel = fin ? "Cost of equity" : "WACC";
  const rLow = fin ? "cost of equity" : "WACC";
  const gLabel = fin ? "Long-run growth" : "Terminal growth";

  return (
    <section className="panel">
      <h3>Sensitivity: {rLabel} × {gLabel.toLowerCase()}</h3>
      <p className="small muted">
        Fair value per share at the base case ({fin ? `ROE ${pct(ranges.roe.mode)}` : `growth ${pct(ranges.revenue_growth.mode)}, FCF margin ${pct(ranges.fcf_margin.mode)}`}),
        moving {rLow} and {gLabel.toLowerCase()} by up to 1 point each way. The outlined cell is your
        base case. <span className="sg-key sg-key-up" /> above the {priceLabel} ({price(px)}),{" "}
        <span className="sg-key sg-key-down" /> below it; darker means further away. "—" means growth ≥ the discount rate
        (no finite value).
      </p>
      <div className="table-wrap">
        <table className="sens-grid">
          <thead>
            <tr>
              <th className="sg-corner">{rLabel} ↓ · {gLabel} →</th>
              {gs.map((g) => <th key={g} className="num">{pct(g)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rs.map((r, i) => (
              <tr key={r}>
                <th className="num">{pct(r)}</th>
                {gs.map((g, j) => {
                  const v = value(r, g);
                  const base = i === 2 && j === 2;
                  const diff = v != null && px ? v / px - 1 : null;
                  return (
                    <td
                      key={g}
                      className={`num ${base ? "sg-base" : ""}`}
                      style={{ background: cellColor(v, px) }}
                      title={v == null ? "Growth ≥ discount rate" : `${rLabel} ${pct(r)}, ${gLabel} ${pct(g)}: ${price(v)}${diff != null ? ` (${pct(diff, 0, true)} vs price)` : ""}`}
                    >
                      {v == null ? "—" : price(v)}
                      {diff != null && <div className="tiny">{pct(diff, 0, true)}</div>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
