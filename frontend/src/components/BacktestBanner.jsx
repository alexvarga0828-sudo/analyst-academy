import React from "react";
import { useResearch } from "./research.js";
import { pct } from "../format.js";

const p3 = (p) => (p === null || p === undefined ? "—" : p < 0.001 ? "< 0.001" : p.toFixed(2));

/**
 * The backtest headline, read from research/backtest.json (never hard-coded),
 * so it updates whenever backtest.py is re-run.
 * compact: one-paragraph version for the landing views.
 */
export default function BacktestBanner({ compact = false, go }) {
  const { data, missing } = useResearch("backtest");
  if (missing || !data) return null;
  const s = data.summary;
  const d = s.dcf;
  const sig = d.p_vs_coin < 0.05;
  const base = [
    ['always "beats SPY"', s.always_beats_spy],
    ['never "beats SPY"', s.never_beats_spy],
    ["momentum (last year's winners)", s.momentum],
  ];
  const headline = (
    <>
      <b>Does the model work? Backtest:</b> the DCF signal was right on <b>{d.hits} of {d.n}</b> historical cards
      ({pct(d.rate)}; 95% CI {pct(d.ci95[0], 0)}–{pct(d.ci95[1], 0)}; p = {p3(d.p_vs_coin)} vs a coin flip).{" "}
      {sig ? (
        <>That is statistically better than a coin flip at the 5% level.</>
      ) : (
        <>That is <b>not distinguishable from a coin flip</b>.</>
      )}
    </>
  );
  const why = (
    <>
      {!sig && (
        <>
          With {d.n} cards, the DCF would need {s.min_hits_for_significance} hits to clear the usual bar. And a DCF is a
          tool for estimating long-run value, not a signal for timing the next 12 months: over one year, prices move mostly
          on news and the market.
        </>
      )}
    </>
  );

  if (compact) {
    return (
      <div className="bt-banner">
        <p>
          {headline} {why}{" "}
          Simple rules: {base.map(([l, h], i) => (
            <span key={l}>{l} {pct(h.rate)}{i < base.length - 1 ? ", " : "."}</span>
          ))}{" "}
          {go && <button className="linklike" onClick={() => go("dcf-test")}>See the full backtest →</button>}
        </p>
      </div>
    );
  }
  return (
    <div className="bt-banner bt-banner-full">
      <p>{headline}</p>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Rule</th><th className="num">Hits</th><th className="num">Hit rate</th><th className="num">95% CI</th><th className="num">p vs coin flip</th></tr></thead>
          <tbody>
            <tr className="row-sum"><td>DCF signal (default model)</td><td className="num">{d.hits}/{d.n}</td><td className="num">{pct(d.rate)}</td><td className="num">{pct(d.ci95[0], 0)}–{pct(d.ci95[1], 0)}</td><td className="num">{p3(d.p_vs_coin)}</td></tr>
            {base.map(([l, h]) => (
              <tr key={l}><td>{l.charAt(0).toUpperCase() + l.slice(1)}</td><td className="num">{h.hits}/{h.n}</td><td className="num">{pct(h.rate)}</td><td className="num">{pct(h.ci95[0], 0)}–{pct(h.ci95[1], 0)}</td><td className="num">{p3(h.p_vs_coin)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        <b>In plain English:</b>{" "}
        {sig
          ? "the signal clears the usual statistical bar, but with this many cards that can still be luck; check the robustness table."
          : `this result is what you would expect from guessing. The sample is small (n = ${d.n}), and the confidence interval runs from ${pct(d.ci95[0], 0)} to ${pct(d.ci95[1], 0)}, wide enough to include both a useless model and a decent one.`}{" "}
        {why}
      </p>
      {go && <button className="btn btn-ghost btn-sm" onClick={() => go("dcf-test")}>Full backtest, tests and robustness →</button>}
    </div>
  );
}
