import React from "react";
import { price as fmtPrice, ratio, pct } from "../format.js";

/** P/E and EV/EBITDA vs a peer group, and whether multiples agree with the DCF. */
export default function MultiplesCheck({ m, result, isPlay }) {
  if (!m) return null;
  const px = m.own.price;
  const verdict = (implied) => (implied === null || implied === undefined ? null : implied > px ? "undervalued" : "overvalued");
  const evSays = verdict(m.implied_price_ev_ebitda);
  const peSays = verdict(m.implied_price_pe);
  const multSays = evSays || peSays;
  const dcfSays = result ? (result.prob_undervalued > 0.5 ? "undervalued" : "overvalued") : null;
  const disagree = dcfSays && multSays && dcfSays !== multSays;
  const peers = [...m.peers].sort((a, b) => (b.ev_ebitda ?? -1) - (a.ev_ebitda ?? -1));

  return (
    <section className="panel">
      <h3><span className="step-num">✓</span> Cross-check with multiples</h3>
      <p>
        A DCF builds value from the company's own cash flows. Multiples ask a different question: what are similar companies
        selling for? We compare this company's P/E (price ÷ earnings per share) and EV/EBITDA (enterprise value ÷ operating
        profit before depreciation) with the median of {m.peers.length} same-sector peers{isPlay ? " on the same date" : ""}.
      </p>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th></th><th className="num">P/E</th><th className="num">EV/EBITDA</th></tr></thead>
          <tbody>
            <tr><td><b>{m.own.ticker || "This company"}</b></td><td className="num">{ratio(m.own.pe)}</td><td className="num">{ratio(m.own.ev_ebitda)}</td></tr>
            <tr className="row-sum"><td>Peer median</td><td className="num">{ratio(m.peer_median_pe)} <span className="tiny muted">({m.n_peers_pe})</span></td><td className="num">{ratio(m.peer_median_ev_ebitda)} <span className="tiny muted">({m.n_peers_ev})</span></td></tr>
            <tr>
              <td>Price implied by peer median</td>
              <td className="num">{fmtPrice(m.implied_price_pe)}{peSays && <div className={`tiny ${peSays === "undervalued" ? "pos-text" : "neg-text"}`}>{peSays}</div>}</td>
              <td className="num">{fmtPrice(m.implied_price_ev_ebitda)}{evSays && <div className={`tiny ${evSays === "undervalued" ? "pos-text" : "neg-text"}`}>{evSays}</div>}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="tiny muted">
        P/E-implied price = peer median P/E × EPS ({fmtPrice(m.own.eps)}). EV/EBITDA-implied price = (peer median × EBITDA − net debt) ÷ shares.
        EBITDA basis: {m.own.ebitda_basis}. Price used: {fmtPrice(px)}. Negative-earnings peers are left out of the medians.
      </p>
      <details className="small">
        <summary>Peers ({m.peers.length})</summary>
        <div className="chips" style={{ marginTop: 8 }}>
          {peers.map((p) => (
            <span className="chip" key={p.ticker}>{p.ticker}: P/E {ratio(p.pe)} · EV/EBITDA {ratio(p.ev_ebitda)}</span>
          ))}
        </div>
      </details>

      {result && multSays && (
        <div className={`callout ${disagree ? "callout-warn" : ""}`} style={{ marginTop: 12 }}>
          {disagree ? (
            <>
              <b>The DCF and multiples disagree.</b> The DCF says <b>{dcfSays}</b> ({pct(result.prob_undervalued, 0)} of simulations above the price),
              but peers' {evSays ? "EV/EBITDA" : "P/E"} says <b>{multSays}</b>. That usually means one of two things: your DCF assumptions
              (growth, margin, WACC) differ from what the market expects for this kind of company, or the whole peer group is
              priced high or low. Multiples only tell you whether a stock is cheap <i>relative to peers</i>, not whether the peers are fairly priced.
            </>
          ) : (
            <>
              <b>The DCF and multiples agree:</b> both say <b>{dcfSays}</b>. Two methods built on different information
              pointing the same way is more convincing than either alone, though it is still not a guarantee.
            </>
          )}
        </div>
      )}
      {!result && <p className="small muted">Run the simulation to see whether the DCF agrees with the multiples.</p>}
    </section>
  );
}
