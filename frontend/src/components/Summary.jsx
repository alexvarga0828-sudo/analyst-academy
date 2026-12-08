import React from "react";
import { pct } from "../format.js";
import { VsBaselines, Calibration } from "./Benchmarks.jsx";
import ScoreHistory from "./ScoreHistory.jsx";

const acc = (rs) => (rs.length ? rs.filter((r) => r.is_right).length / rs.length : null);
const frac = (rs) => `${rs.filter((r) => r.is_right).length}/${rs.length}`;

export default function Summary({ results, onAgain, saved, extra }) {
  const n = results.length;
  const right = results.filter((r) => r.is_right).length;
  const score = Math.round(results.reduce((s, r) => s + r.points, 0) * 10) / 10;
  let best = 0;
  let cur = 0;
  results.forEach((r) => {
    cur = r.is_right ? cur + 1 : 0;
    best = Math.max(best, cur);
  });

  // accuracy by sector
  const bySector = {};
  results.forEach((r) => (bySector[r.sector] = [...(bySector[r.sector] || []), r]));
  const sectors = Object.entries(bySector).sort((a, b) => acc(b[1]) - acc(a[1]) || b[1].length - a[1].length);

  const analyzed = results.filter((r) => r.analyzed);
  const notAnalyzed = results.filter((r) => !r.analyzed);

  const byCall = ["buy", "hold", "sell"].map((c) => [c, results.filter((r) => r.your_call === c)]);
  const actual = ["buy", "hold", "sell"].map((c) => [c, results.filter((r) => r.correct_call === c).length]);

  // Did the DCF's verdict agree with the outcome?
  const dcfFollowed = analyzed.filter((r) => r.prob_undervalued !== null && r.prob_undervalued !== undefined);

  const patterns = [];
  if (analyzed.length && notAnalyzed.length) {
    const a = acc(analyzed);
    const b = acc(notAnalyzed);
    patterns.push(
      a > b
        ? `Analyze it helped: you were right ${pct(a, 0)} of the time after running the DCF vs ${pct(b, 0)} without it.`
        : a < b
        ? `Running the DCF didn't help this game: ${pct(a, 0)} right with it vs ${pct(b, 0)} without. Check which assumptions you set too high or low.`
        : `You scored the same with and without the DCF (${pct(a, 0)}).`
    );
  } else if (!analyzed.length) {
    patterns.push("You never used Analyze it. Try it next game and see whether the DCF improves your calls.");
  } else {
    patterns.push(`You analyzed every card and were right ${pct(acc(analyzed), 0)} of the time.`);
  }
  if (sectors.length > 1) {
    const [bestS, bestR] = sectors[0];
    const [worstS, worstR] = sectors[sectors.length - 1];
    if (acc(bestR) !== acc(worstR))
      patterns.push(`Strongest sector: ${bestS} (${frac(bestR)}). Weakest: ${worstS} (${frac(worstR)}).`);
  }
  const buys = results.filter((r) => r.your_call === "buy").length;
  const actualBuys = results.filter((r) => r.correct_call === "buy").length;
  if (buys >= n * 0.7 && actualBuys < buys) patterns.push(`You said Buy ${buys} times, but only ${actualBuys} cards actually beat the market by 5+ points. Most stocks don't.`);
  const holds = results.filter((r) => r.correct_call === "hold").length;
  if (holds && !results.some((r) => r.your_call === "hold")) patterns.push(`${holds} card(s) were Holds (within 5 points of SPY), and you never chose Hold.`);
  const conf = results.filter((r) => r.confidence);
  if (conf.length >= 3) {
    const avg = (rs) => rs.reduce((s, r) => s + r.confidence, 0) / rs.length;
    const cr = conf.filter((r) => r.is_right);
    const cw = conf.filter((r) => !r.is_right);
    if (cr.length && cw.length && Math.abs(avg(cr) - avg(cw)) < 2.5)
      patterns.push(`Your confidence didn't separate right from wrong calls (about ${avg(cr).toFixed(0)}% either way). Try saving high confidence for cards where you have a clear reason.`);
    else if (cr.length && cw.length)
      patterns.push(
        avg(cr) > avg(cw)
          ? `Your confidence was well placed: on average ${avg(cr).toFixed(0)}% when right vs ${avg(cw).toFixed(0)}% when wrong.`
          : `Watch your confidence: you averaged ${avg(cw).toFixed(0)}% on wrong calls vs ${avg(cr).toFixed(0)}% on right ones.`
      );
  }
  if (dcfFollowed.length >= 2) {
    const agree = dcfFollowed.filter((r) => (r.prob_undervalued >= 0.5) === (r.excess_return > 0)).length;
    patterns.push(`Your DCF pointed the right way (above or below SPY) on ${agree} of ${dcfFollowed.length} analyzed cards.`);
  }

  return (
    <div className="summary">
      <div className="page-head">
        <h1>Game summary</h1>
        <p className="lead">{n} cards played. Here's how your calls held up against what actually happened.</p>
      </div>
      <div className="tiles">
        <div className="tile tile-hero">
          <div className="tile-label">Accuracy</div>
          <div className="tile-value">{pct(right / n, 0)}</div>
          <div className="tile-sub">{right} of {n} calls right</div>
        </div>
        <div className="tile">
          <div className="tile-label">Score</div>
          <div className="tile-value">{score}</div>
          <div className="tile-sub">max possible {n * 20}</div>
        </div>
        <div className="tile">
          <div className="tile-label">Best streak</div>
          <div className="tile-value">{best}</div>
          <div className="tile-sub">correct in a row</div>
        </div>
      </div>

      {(() => {
        const wb = results.filter((r) => r.baselines);
        if (!wb.length) return null;
        const m = wb.filter((r) => r.baselines.dcf_call === r.correct_call).length;
        const k = wb.length;
        const youK = wb.filter((r) => r.is_right).length;
        return (
          <div className={`callout ${youK > m ? "" : "callout-warn"}`}>
            <b>You vs. the model:</b> {k < n ? <>on the {k} of {n} cards the model could value, </> : null}you got <b>{youK}/{k}</b>;
            following Analyze it's default settings on the same cards would have got <b>{m}/{k}</b>; random guessing
            averages <b>{(k / 3).toFixed(1)}/{k}</b>.{" "}
            {youK > m ? "You beat the model this round." : youK === m ? "A tie with the model." : "The model beat you this round."}{" "}
            Over 10 cards a gap of one or two is mostly luck.
          </div>
        );
      })()}
      {extra}
      <VsBaselines results={results} />
      <Calibration results={results} />

      <section className="panel">
        <h3>Patterns</h3>
        <ul className="patterns">
          {patterns.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      </section>

      <div className="two-col">
        <section className="panel">
          <h3>Accuracy by sector</h3>
          <table className="data-table">
            <tbody>
              {sectors.map(([s, rs]) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td className="num">{frac(rs)}</td>
                  <td className="num"><div className="mini-bar"><div style={{ width: `${acc(rs) * 100}%` }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel">
          <h3>Did Analyze it help?</h3>
          <table className="data-table">
            <tbody>
              <tr><td>With the DCF</td><td className="num">{analyzed.length ? `${frac(analyzed)} (${pct(acc(analyzed), 0)})` : "not used"}</td></tr>
              <tr><td>Without</td><td className="num">{notAnalyzed.length ? `${frac(notAnalyzed)} (${pct(acc(notAnalyzed), 0)})` : "—"}</td></tr>
            </tbody>
          </table>
          <h4>Your calls vs. the right calls</h4>
          <table className="data-table">
            <thead><tr><th></th><th className="num">You chose</th><th className="num">Right</th><th className="num">Actual</th></tr></thead>
            <tbody>
              {byCall.map(([c, rs], i) => (
                <tr key={c}>
                  <td className={`call-${c}`}><b>{c.toUpperCase()}</b></td>
                  <td className="num">{rs.length}</td>
                  <td className="num">{rs.filter((r) => r.is_right).length}</td>
                  <td className="num">{actual[i][1]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="panel">
        <h3>Every card</h3>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Company</th><th>Date</th><th className="num">Stock</th><th className="num">SPY</th><th>Call</th><th>Right</th><th className="num">Pts</th></tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.ticker}</b> <span className="muted small">{r.name}</span>{r.analyzed && <span className="chip tiny">DCF</span>}</td>
                  <td className="small">{r.decision_date}</td>
                  <td className="num">{pct(r.stock_return, 1, true)}</td>
                  <td className="num">{pct(r.spy_return, 1, true)}</td>
                  <td className={`call-${r.your_call}`}>{r.your_call.toUpperCase()}</td>
                  <td>{r.is_right ? "✓" : `✗ ${r.correct_call.toUpperCase()}`}</td>
                  <td className="num">{r.points > 0 ? "+" : ""}{r.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <button className="btn btn-primary btn-lg btn-block" onClick={onAgain}>Play another 10 cards</button>
      <ScoreHistory refreshKey={saved} />
    </div>
  );
}
