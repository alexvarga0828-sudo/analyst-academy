import React from "react";
import { money, pct } from "../format.js";

const p2 = (v) => pct(v, 2);

/** CAPM -> WACC, one line per step, with the actual numbers. */
export default function CapmSteps({ capm, context }) {
  if (!capm) {
    return (
      <p className="tiny muted">
        No CAPM inputs for this company (missing price history or filings), so the generic 7–10% range is used.
      </p>
    );
  }
  const c = capm;
  const kdNote = c.kd_raw !== null && c.kd_raw !== undefined && Math.abs(c.kd_raw - c.kd) > 1e-6;
  return (
    <div className="capm">
      <div className="capm-title">How this company's WACC is built (CAPM)</div>
      <table className="calc capm-table">
        <tbody>
          <tr>
            <td>1. Risk-free rate (r<sub>f</sub>)</td>
            <td>10-year US Treasury yield {context === "play" ? "on the decision date" : `on ${c.rf_date || "the latest close"}`}</td>
            <td className="num"><b>{p2(c.rf)}</b></td>
          </tr>
          <tr>
            <td>2. Beta (β)</td>
            <td>
              Slope of the stock's {c.beta_n} monthly returns against SPY{context === "play" ? " (5 years up to the decision date)" : c.beta_window ? ` (${c.beta_window[0]} to ${c.beta_window[1]})` : ""};
              standard error ±{c.beta_se.toFixed(2)}
            </td>
            <td className="num"><b>{c.beta.toFixed(2)}</b></td>
          </tr>
          <tr>
            <td>3. Equity risk premium</td>
            <td><span className="warn-text">Assumption, not data</span>: same for every company and date</td>
            <td className="num"><b>{p2(c.erp)}</b></td>
          </tr>
          <tr className="row-sum">
            <td>Cost of equity K<sub>e</sub></td>
            <td>r<sub>f</sub> + β × ERP = {p2(c.rf)} + {c.beta.toFixed(2)} × {p2(c.erp)}</td>
            <td className="num"><b>{p2(c.ke)}</b></td>
          </tr>
          <tr>
            <td>4. Pre-tax cost of debt K<sub>d</sub></td>
            <td>
              {c.interest !== null && c.debt_value ? <>Interest expense ÷ total debt = {money(c.interest)} ÷ {money(c.debt_value)}{kdNote ? ` = ${p2(c.kd_raw)}, held at ${p2(c.kd)}` : ""}</> : "No debt or no interest line (weight is zero when debt is zero)"}
            </td>
            <td className="num"><b>{p2(c.kd)}</b></td>
          </tr>
          <tr>
            <td>5. Tax rate t</td>
            <td>
              {c.tax_expense !== null && c.pretax_income > 0 && Math.abs(c.tax_expense / c.pretax_income - c.tax_rate) < 1e-6
                ? <>Income tax ÷ pre-tax income = {money(c.tax_expense)} ÷ {money(c.pretax_income)}</>
                : "Statutory rate (the filing's effective rate wasn't usable)"}
            </td>
            <td className="num"><b>{p2(c.tax_rate)}</b></td>
          </tr>
          <tr className="row-sum">
            <td>After-tax K<sub>d</sub></td>
            <td>K<sub>d</sub> × (1 − t): interest is tax-deductible</td>
            <td className="num"><b>{p2(c.kd_after_tax)}</b></td>
          </tr>
          <tr>
            <td>6. Weights</td>
            <td>Equity = price × shares = {money(c.equity_value)}; debt = {money(c.debt_value)} (book value)</td>
            <td className="num">E {pct(c.weight_equity, 1)} · D {pct(c.weight_debt, 1)}</td>
          </tr>
          <tr className="row-sum capm-wacc">
            <td>WACC</td>
            <td>{pct(c.weight_equity, 1)} × {p2(c.ke)} + {pct(c.weight_debt, 1)} × {p2(c.kd_after_tax)}</td>
            <td className="num"><b>{p2(c.wacc)}</b></td>
          </tr>
        </tbody>
      </table>
      <p className="tiny muted">
        Range used below: β ± 1 standard error ({c.beta_range[0].toFixed(2)} to {c.beta_range[1].toFixed(2)}) gives WACC {p2(c.wacc_range.low)} to {p2(c.wacc_range.high)}.
        {c.notes && c.notes.length > 0 && <> Notes: {c.notes.join(" ")}</>}
      </p>
    </div>
  );
}
