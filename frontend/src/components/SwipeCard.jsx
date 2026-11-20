import React, { useRef, useState } from "react";
import { money, niceDate, pct, price, ratio } from "../format.js";

const COMMIT_X = 110; // px of horizontal drag to commit Buy/Sell
const COMMIT_Y = 100; // px of upward drag to commit Hold
const LABELS = { buy: "BUY", sell: "SELL", hold: "HOLD" };

/** Which call a drag is heading toward, and how close (0..1+) it is to committing. */
function dragIntent(dx, dy) {
  if (-dy > Math.abs(dx) && dy < 0) return { call: "hold", progress: -dy / COMMIT_Y };
  if (dx > 0) return { call: "buy", progress: dx / COMMIT_X };
  if (dx < 0) return { call: "sell", progress: -dx / COMMIT_X };
  return { call: null, progress: 0 };
}

function Metric({ label, value, hint }) {
  return (
    <div className="metric" title={hint}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
    </div>
  );
}

export default function SwipeCard({
  card,
  blind,
  roundLabel,
  committed,
  reveal,
  analysis,
  confOn,
  conf,
  setConfOn,
  setConf,
  onCommit,
  onAnalyze,
  onNext,
  isLast,
}) {
  const [drag, setDrag] = useState({ dx: 0, dy: 0, active: false });
  const start = useRef(null);
  const flipped = !!reveal;
  const locked = !!committed || flipped;

  const onPointerDown = (e) => {
    if (locked) return;
    if (e.target.closest("button, input, label, a, select, .no-drag")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ dx: 0, dy: 0, active: true });
  };
  const onPointerMove = (e) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDrag({ dx: e.clientX - start.current.x, dy: e.clientY - start.current.y, active: true });
  };
  const onPointerUp = (e) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    start.current = null;
    const { call, progress } = dragIntent(drag.dx, drag.dy);
    if (call && progress >= 1) {
      // Hold the card where it was released for a beat, then flip.
      setDrag((d) => ({ ...d, active: false }));
      onCommit(call);
      requestAnimationFrame(() => setDrag({ dx: 0, dy: 0, active: false }));
    } else {
      setDrag({ dx: 0, dy: 0, active: false }); // snap back
    }
  };

  const intent = committed ? { call: committed, progress: 1 } : dragIntent(drag.dx, drag.dy);
  const p = Math.min(intent.progress, 1);
  const rotate = drag.dx / 14;
  const outer = {
    transform: `translate(${drag.dx}px, ${Math.min(drag.dy, 40)}px) rotate(${rotate}deg)`,
    transition: drag.active ? "none" : "transform 0.35s cubic-bezier(.2,.8,.2,1)",
  };

  const m = card.metrics;
  const title = blind ? "Mystery Company" : card.name;

  return (
    <div className="card-stage">
      <div
        className={`swipe-card ${drag.active ? "dragging" : ""}`}
        style={outer}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div className={`card-inner ${flipped ? "flipped" : ""}`}>
          {/* ---------------- FRONT ---------------- */}
          <div className="face front" aria-hidden={flipped}>
            {intent.call && p > 0.05 && (
              <div
                className={`stamp stamp-${intent.call}`}
                style={{ opacity: Math.max(0.15, p), transform: `translate(-50%, -50%) scale(${0.6 + 0.6 * p}) rotate(${intent.call === "buy" ? -12 : intent.call === "sell" ? 12 : 0}deg)` }}
              >
                {LABELS[intent.call]}
              </div>
            )}
            <div className="card-top">
              <span className="pill">{roundLabel}</span>
              <span className="pill pill-sector">{card.sector}</span>
            </div>
            <div className="card-title">
              <h2>{title}</h2>
              {!blind && <span className="ticker">{card.ticker}</span>}
            </div>
            <div className="card-price">
              <span className="price-big">{price(m.price)}</span>
              <span className="muted small">share price on the decision date</span>
            </div>
            <div className="metrics">
              <Metric label="P/E ratio" value={ratio(m.pe)} hint="Price ÷ earnings per share. How many dollars you pay for $1 of yearly profit." />
              <Metric label="Revenue growth" value={pct(m.revenue_growth, 1, true)} hint="Sales growth in the latest fiscal year." />
              <Metric label="Profit margin" value={pct(m.profit_margin)} hint="Net income ÷ revenue." />
              <Metric label="Debt / equity" value={ratio(m.debt_to_equity, 2)} hint="Total debt ÷ shareholders' equity. Higher = more leverage. n/m means equity is negative." />
              <Metric label="Free cash flow" value={money(m.fcf)} hint="Operating cash flow minus capital spending, latest fiscal year." />
              <Metric label="12-month return" value={pct(m.trailing_12m_return, 1, true)} hint="Total return over the 12 months BEFORE the decision date." />
            </div>

            <div className="card-actions no-drag">
              <button className="btn btn-outline btn-block" onClick={onAnalyze} disabled={locked}>
                {analysis ? "Re-open analysis" : "Analyze it: run the DCF"}
              </button>
              {analysis && (
                <div className="analysis-chip">
                  Your DCF: <b>{pct(analysis.prob, 0)}</b> chance undervalued · median {price(analysis.median)}
                </div>
              )}
              <div className="confidence">
                <label className="check">
                  <input type="checkbox" checked={confOn} onChange={(e) => setConfOn(e.target.checked)} disabled={locked} />
                  <span>Set confidence</span>
                </label>
                {confOn && (
                  <div className="conf-slider">
                    <input
                      type="range"
                      min={50}
                      max={100}
                      step={5}
                      value={conf}
                      onChange={(e) => setConf(+e.target.value)}
                      disabled={locked}
                      aria-label="Confidence"
                    />
                    <b>{conf}%</b>
                  </div>
                )}
                {confOn && (
                  <div className="tiny muted">
                    Right: +{(10 * conf / 50).toFixed(0)} pts · Wrong: {conf === 50 ? "0" : `−${(10 * (conf - 50) / 50).toFixed(0)}`} pts
                  </div>
                )}
              </div>
            </div>
            <div className="swipe-hint" aria-hidden="true">
              <span>← Sell</span>
              <span>↑ Hold</span>
              <span>Buy →</span>
            </div>
          </div>

          {/* ---------------- BACK ---------------- */}
          <div className="face back" aria-hidden={!flipped}>
            {reveal && <Back reveal={reveal} blind={blind} onNext={onNext} isLast={isLast} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Back({ reveal: r, blind, onNext, isLast }) {
  const max = Math.max(Math.abs(r.stock_return), Math.abs(r.spy_return), 0.05);
  const bar = (v) => ({ width: `${(Math.abs(v) / max) * 50}%`, [v >= 0 ? "left" : "right"]: "50%" });
  const diffPts = (r.excess_return * 100).toFixed(1);
  const why =
    r.correct_call === "buy"
      ? `It beat SPY by ${diffPts} points (more than 5), so the right call was BUY.`
      : r.correct_call === "sell"
      ? `It trailed SPY by ${Math.abs(diffPts)} points (more than 5), so the right call was SELL.`
      : `It was within 5 points of SPY (${r.excess_return >= 0 ? "+" : ""}${diffPts}), so the right call was HOLD.`;
  return (
    <div className="back-content">
      <div className={`banner ${r.is_right ? "banner-right" : "banner-wrong"}`}>
        <span>{r.is_right ? "CORRECT" : "WRONG"}</span>
        <span className="banner-pts">
          {r.points > 0 ? "+" : ""}
          {r.points} pts
        </span>
      </div>
      <div className="card-title">
        <h2>{r.name}</h2>
        <span className="ticker">{r.ticker}</span>
      </div>
      {blind && <div className="tiny muted">Blind mode: revealed after your call</div>}
      <div className="reveal-date">
        Decision date <b>{niceDate(r.decision_date)}</b> · results through {niceDate(r.end_date)}
      </div>

      <div className="ret-compare">
        <div className="ret-row">
          <span className="ret-label">{r.ticker}</span>
          <div className="ret-track">
            <div className={`ret-bar ${r.stock_return >= 0 ? "pos" : "neg"}`} style={bar(r.stock_return)} />
            <div className="ret-zero" />
          </div>
          <span className={`ret-val ${r.stock_return >= 0 ? "pos-text" : "neg-text"}`}>{pct(r.stock_return, 1, true)}</span>
        </div>
        <div className="ret-row">
          <span className="ret-label">SPY</span>
          <div className="ret-track">
            <div className="ret-bar spy" style={bar(r.spy_return)} />
            <div className="ret-zero" />
          </div>
          <span className="ret-val">{pct(r.spy_return, 1, true)}</span>
        </div>
        <div className="tiny muted">Total return over the next 12 months, dividends included.</div>
      </div>

      <p className="small">
        You said <b className={`call-${r.your_call}`}>{r.your_call.toUpperCase()}</b>
        {r.confidence ? ` with ${r.confidence}% confidence` : ""}. {why}
      </p>
      {r.growth_sentence && <p className="small growth-note">{r.growth_sentence}</p>}
      <button className="btn btn-primary btn-block btn-lg" onClick={onNext} autoFocus>
        {isLast ? "See your results" : "Next card"}
      </button>
    </div>
  );
}
