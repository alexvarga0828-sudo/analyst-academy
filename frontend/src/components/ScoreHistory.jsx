import React, { useEffect, useState } from "react";
import { getHistory, storageAvailable, clearHistory } from "../storage.js";
import { pct, niceDate } from "../format.js";
import Plot from "./Plot.jsx";

const NAVY = "#0b2545";
const BLUE = "#3a6ea5";
const GRAY = "#8a96a8";

/** Personal history: accuracy per round vs the model and random guessing. */
export default function ScoreHistory({ refreshKey }) {
  const [hist, setHist] = useState(null);
  useEffect(() => {
    getHistory().then(setHist);
  }, [refreshKey]);
  if (!hist) return null;
  const persistent = storageAvailable();
  if (!hist.length)
    return (
      <section className="panel" style={{ marginTop: 16 }}>
        <h3>Your history</h3>
        <p className="small muted">No finished rounds yet. Finish a round of 10 cards and it will show up here.</p>
      </section>
    );

  const x = hist.map((_, i) => i + 1);
  const you = hist.map((s) => s.right / s.cards);
  const model = hist.map((s) => (s.model_n ? s.model_right / s.model_n : null));
  const totals = hist.reduce(
    (a, s) => ({ cards: a.cards + s.cards, right: a.right + s.right, mr: a.mr + (s.model_right || 0), mn: a.mn + (s.model_n || 0) }),
    { cards: 0, right: 0, mr: 0, mn: 0 }
  );
  const bestStreak = Math.max(...hist.map((s) => s.best_streak || 0));
  const narrow = typeof window !== "undefined" && window.innerWidth < 560;

  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <h3>Your history</h3>
      <div className="tiles tiles-5">
        <div className="tile"><div className="tile-label">Rounds</div><div className="tile-value">{hist.length}</div></div>
        <div className="tile"><div className="tile-label">Cards played</div><div className="tile-value">{totals.cards}</div></div>
        <div className="tile"><div className="tile-label">Your accuracy</div><div className="tile-value">{pct(totals.right / totals.cards, 0)}</div></div>
        <div className="tile"><div className="tile-label">The model, same cards</div><div className="tile-value">{totals.mn ? pct(totals.mr / totals.mn, 0) : "—"}</div></div>
        <div className="tile"><div className="tile-label">Best streak</div><div className="tile-value">{bestStreak}</div></div>
      </div>
      <div className="chart">
        <Plot
          data={[
            { x, y: you, type: "scatter", mode: "lines+markers", name: "You", line: { color: NAVY, width: 2 }, marker: { size: 8 },
              hovertemplate: "Round %{x}: you %{y:.0%}<extra></extra>" },
            { x, y: model, type: "scatter", mode: "lines+markers", name: "The model (Analyze it)", line: { color: BLUE, width: 2, dash: "dot" }, marker: { size: 8 },
              hovertemplate: "Round %{x}: model %{y:.0%}<extra></extra>" },
            { x: [0.5, hist.length + 0.5], y: [1 / 3, 1 / 3], type: "scatter", mode: "lines", name: "Random guess (1 in 3)",
              line: { color: GRAY, width: 1.5, dash: "dash" }, hoverinfo: "skip" },
          ]}
          layout={{
            height: narrow ? 260 : 300,
            margin: { l: 48, r: 12, t: 10, b: narrow ? 70 : 50 },
            xaxis: { title: { text: "Round", font: { size: 12 } }, dtick: 1, range: [0.5, hist.length + 0.5], gridcolor: "#eef1f5" },
            yaxis: { title: { text: "Right", font: { size: 12 } }, tickformat: ".0%", range: [0, 1.05], gridcolor: "#eef1f5" },
            legend: { orientation: "h", y: narrow ? -0.35 : -0.22, font: { size: 11 } },
            plot_bgcolor: "#fff", paper_bgcolor: "#fff", font: { family: "Inter, system-ui, sans-serif", color: "#1f2a3d" },
          }}
        />
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Round</th><th>Date</th><th className="num">Right</th><th className="num">Model</th><th className="num">Score</th><th className="num">Best streak</th></tr></thead>
          <tbody>
            {[...hist].reverse().slice(0, 10).map((s, i) => (
              <tr key={s.id}>
                <td>{hist.length - i}{s.mode && s.mode !== "solo" ? <span className="tag">{s.mode}</span> : null}</td>
                <td className="small">{niceDate((s.played_at || "").slice(0, 10))}</td>
                <td className="num">{s.right}/{s.cards}</td>
                <td className="num">{s.model_n ? `${s.model_right}/${s.model_n}` : "—"}</td>
                <td className="num">{s.score}</td>
                <td className="num">{s.best_streak}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tiny muted">
        {persistent ? "Saved in this browser only." : "Your browser isn't letting this page store data, so history lasts until you close the tab."}{" "}
        "The model" is what you would have scored by following Analyze it's default settings on the same cards (buy if ≥ 60% of
        simulations are above the price, sell if ≤ 40%, else hold). Random guessing gets 1 in 3 right on average.{" "}
        {persistent && <button className="linklike" onClick={() => { clearHistory(); setHist([]); }}>Clear history</button>}
      </p>
    </section>
  );
}
