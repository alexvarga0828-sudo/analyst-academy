import BacktestBanner from "../components/BacktestBanner.jsx";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import DcfPanel from "../components/DcfPanel.jsx";
import SwipeCard from "../components/SwipeCard.jsx";
import Summary from "../components/Summary.jsx";
import ScoreHistory from "../components/ScoreHistory.jsx";
import { saveScore } from "../storage.js";
import { useResearch } from "../components/research.js";
import { MultiplayerPanel, MultiplayerResults, CrowdVotes } from "../components/Multiplayer.jsx";
import { getBackend, clientId } from "../multiplayer/backend.js";

const ROUNDS = 10;

function loadBlind() {
  try {
    return localStorage.getItem("aa_blind") === "1";
  } catch {
    return false;
  }
}
function saveBlind(v) {
  try {
    localStorage.setItem("aa_blind", v ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
}

export default function PlayPage({ go }) {
  const bt = useResearch("backtest");
  const dr = bt.data?.summary?.decision_date_range;
  const [phase, setPhase] = useState("intro"); // intro | loading | playing | summary
  const [blind, setBlind] = useState(loadBlind);
  const [deck, setDeck] = useState([]);
  const [idx, setIdx] = useState(0);
  const [analyses, setAnalyses] = useState({});
  const [committed, setCommitted] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [results, setResults] = useState([]);
  const [confOn, setConfOn] = useState(false);
  const [conf, setConf] = useState(75);
  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const [error, setError] = useState(null);

  const card = deck[idx];
  const [session, setSession] = useState({ mode: "solo" });
  const [crowd, setCrowd] = useState({});

  const start = async (blindMode = blind, sess = session) => {
    setPhase("loading");
    setError(null);
    setSession(sess);
    setCrowd({});
    try {
      const d = await api.deck(blindMode, ROUNDS, sess.ids || null);
      setDeck(d.cards);
      setIdx(0);
      setAnalyses({});
      setResults([]);
      setCommitted(null);
      setReveal(null);
      setPhase("playing");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e.message);
      setPhase("intro");
    }
  };

  const toggleBlind = () => {
    const v = !blind;
    setBlind(v);
    saveBlind(v);
    if (phase === "playing") start(v);
  };

  const commit = useCallback(
    async (call) => {
      if (!card || committed || reveal) return;
      setCommitted(call);
      const a = analyses[card.id];
      try {
        const r = await api.reveal(card.id, {
          call,
          confidence: confOn ? conf : null,
          analyzed: !!a,
          assumed_growth: a ? a.ranges.revenue_growth : null,
          prob_undervalued: a ? a.prob : null,
        });
        setReveal(r);
        setResults((rs) => [...rs, { ...r, sector: card.sector, prob_undervalued: a?.prob ?? null }]);
        if (session.mode === "daily") {
          getBackend()
            .then((b) => b && b.dailyVote(clientId(), session.code, card.id, call))
            .then((counts) => counts && setCrowd((c) => ({ ...c, [card.id]: counts })))
            .catch(() => {});
        }
      } catch (e) {
        setError(e.message);
        setCommitted(null);
      }
    },
    [card, committed, reveal, analyses, confOn, conf, session]
  );

  const [savedKey, setSavedKey] = useState(0);
  const sessionRef = React.useRef(session);
  sessionRef.current = session;
  const finishRound = useCallback(async (rs) => {
    let best = 0, cur = 0;
    rs.forEach((r) => { cur = r.is_right ? cur + 1 : 0; best = Math.max(best, cur); });
    const wb = rs.filter((r) => r.baselines);
    await saveScore({
      mode: sessionRef.current.mode,
      code: sessionRef.current.code || null,
      played_at: new Date().toISOString(),
      cards: rs.length,
      right: rs.filter((r) => r.is_right).length,
      score: Math.round(rs.reduce((s, r) => s + r.points, 0) * 10) / 10,
      best_streak: best,
      model_right: wb.filter((r) => r.baselines.dcf_call === r.correct_call).length,
      model_n: wb.length,
      random_expected: rs.length / 3,
      calls: rs.map((r) => ({ id: r.id, call: r.your_call, correct_call: r.correct_call, dcf_call: r.baselines?.dcf_call ?? null })),
    });
    setSavedKey((k) => k + 1);
  }, []);

  const next = useCallback(() => {
    if (idx + 1 >= deck.length) {
      finishRound(results);
      setPhase("summary");
      window.scrollTo(0, 0);
      return;
    }
    setIdx(idx + 1);
    setCommitted(null);
    setReveal(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [idx, deck.length, results, finishRound]);

  // Arrow keys: ← Sell, ↑ Hold, → Buy. Enter = next card after the reveal.
  useEffect(() => {
    if (phase !== "playing" || analyzeOpen) return;
    const onKey = (e) => {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (!reveal && !committed) {
        const map = { ArrowRight: "buy", ArrowLeft: "sell", ArrowUp: "hold" };
        if (map[e.key]) {
          e.preventDefault();
          commit(map[e.key]);
        }
      } else if (reveal && (e.key === "Enter" || e.key === "ArrowRight") && el?.tagName !== "BUTTON") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, analyzeOpen, reveal, committed, commit, next]);

  // Lock page scroll behind the analysis sheet.
  useEffect(() => {
    document.body.style.overflow = analyzeOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [analyzeOpen]);

  const stats = useMemo(() => {
    const right = results.filter((r) => r.is_right).length;
    let streak = 0;
    for (let i = results.length - 1; i >= 0 && results[i].is_right; i--) streak++;
    const score = results.reduce((s, r) => s + r.points, 0);
    return { right, streak, score: Math.round(score * 10) / 10, n: results.length };
  }, [results]);

  const blindToggle = (
    <label className="toggle">
      <input type="checkbox" checked={blind} onChange={toggleBlind} />
      <span className="toggle-track" />
      <span>
        <b>Blind mode</b>
        <span className="tiny muted block">Hide name & ticker until the reveal{phase === "playing" ? " (starts a new game)" : ""}</span>
      </span>
    </label>
  );

  if (phase === "intro" || phase === "loading") {
    return (
      <div className="page">
        <div className="page-head">
          <h1>Play: Swipe Cards</h1>
          <p className="lead">
            Each card is a real large US company on a <b>secret date{dr ? ` between ${dr[0].slice(0, 4)} and ${dr[1].slice(0, 4)}` : ""}</b>. You only see what an
            investor knew that day. Decide whether it beat the market over the next 12 months.
          </p>
        </div>
        <div className="panel how">
          <div className="how-grid">
            <div><span className="how-key key-sell">← Swipe left</span><b>Sell</b><span className="small muted">It will trail SPY by more than 5 points</span></div>
            <div><span className="how-key key-hold">↑ Swipe up</span><b>Hold</b><span className="small muted">Within 5 points of SPY either way</span></div>
            <div><span className="how-key key-buy">Swipe right →</span><b>Buy</b><span className="small muted">It will beat SPY by more than 5 points</span></div>
          </div>
          <ul className="small rules">
            <li>On a computer: drag with the mouse, use the arrow keys, or tap the buttons.</li>
            <li><b>Analyze it</b> opens the DCF with that company's numbers as of the decision date, nothing later.</li>
            <li>Scoring: +10 for a right call. Set a confidence and it scales: at 100% you earn +20 if right but lose 10 if wrong.</li>
            <li>{ROUNDS} cards per game, then a summary of your strengths and blind spots.</li>
          </ul>
          <BacktestBanner compact go={go} />
          {blindToggle}
          <button className="btn btn-primary btn-lg btn-block" onClick={() => start(blind, { mode: "solo" })} disabled={phase === "loading"}>
            {phase === "loading" ? "Shuffling…" : "Deal the cards"}
          </button>
          {error && <div className="alert alert-error">{error}</div>}
        </div>
        <MultiplayerPanel busy={phase === "loading"} onStart={(sess) => start(blind, sess)} />
        <ScoreHistory refreshKey={savedKey} />
      </div>
    );
  }

  if (phase === "summary") {
    return (
      <div className="page">
        <Summary results={results} onAgain={() => start(blind, { mode: "solo" })} saved={savedKey}
          extra={<MultiplayerResults session={session} results={results} />} />
      </div>
    );
  }

  return (
    <div className="page play-page">
      <div className="scorebar">
        <div><span className="sb-label">Score</span><span className="sb-val">{stats.score}</span></div>
        <div><span className="sb-label">Accuracy</span><span className="sb-val">{stats.n ? `${Math.round((stats.right / stats.n) * 100)}%` : "—"}</span></div>
        <div><span className="sb-label">Streak</span><span className="sb-val">{stats.streak}</span></div>
        <div><span className="sb-label">Card</span><span className="sb-val">{idx + 1}/{deck.length}</span></div>
      </div>
      <div className="stack">
        {deck[idx + 1] && <div className="ghost-card" aria-hidden="true" />}
        {card && (
          <SwipeCard
            key={card.id}
            card={card}
            blind={blind}
            roundLabel={`Card ${idx + 1} of ${deck.length}`}
            committed={committed}
            reveal={reveal}
            analysis={analyses[card.id]}
            confOn={confOn}
            conf={conf}
            setConfOn={setConfOn}
            setConf={setConf}
            onCommit={commit}
            onAnalyze={() => setAnalyzeOpen(true)}
            onNext={next}
            isLast={idx + 1 >= deck.length}
          />
        )}
      </div>

      {!reveal && (
        <div className="call-buttons">
          <button className="btn btn-sell" onClick={() => commit("sell")} disabled={!!committed}>Sell</button>
          <button className="btn btn-hold" onClick={() => commit("hold")} disabled={!!committed}>Hold</button>
          <button className="btn btn-buy" onClick={() => commit("buy")} disabled={!!committed}>Buy</button>
        </div>
      )}
      {reveal && session.mode === "daily" && <CrowdVotes counts={crowd[card?.id]} yourCall={committed} />}
      {error && <div className="alert alert-error">{error}</div>}
      <div className="play-settings">{blindToggle}</div>

      <details className="panel glossary">
        <summary>What do these numbers mean?</summary>
        <dl>
          <dt>P/E ratio</dt><dd>Share price ÷ earnings per share (latest fiscal year). A P/E of 25 means you pay $25 for each $1 of yearly profit. High P/E usually means investors expect fast growth.</dd>
          <dt>Revenue growth</dt><dd>How much sales grew in the latest fiscal year.</dd>
          <dt>Profit margin</dt><dd>Net income ÷ revenue: cents of profit per dollar of sales.</dd>
          <dt>Debt / equity</dt><dd>Total debt ÷ shareholders' equity. Measures leverage. "n/m" (not meaningful) means equity is negative, often because of large share buybacks.</dd>
          <dt>Free cash flow</dt><dd>Cash from operations minus capital spending. The cash the business actually generates for its owners.</dd>
          <dt>12-month return</dt><dd>How the stock did over the year <em>before</em> the decision date (momentum).</dd>
        </dl>
      </details>

      {analyzeOpen && card && (
        <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && setAnalyzeOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Analyze it">
            <div className="sheet-head">
              <div>
                <div className="tiny muted">Analyze it · historical snapshot</div>
                <b>{blind ? `Mystery Company · ${card.sector}` : `${card.name} (${card.ticker})`}</b>
              </div>
              <button className="btn btn-primary btn-sm" onClick={() => setAnalyzeOpen(false)}>
                Back to card
              </button>
            </div>
            <div className="sheet-body">
              <DcfPanel
                key={card.id}
                pkg={card.dcf}
                context="play"
                initialRanges={analyses[card.id]?.ranges}
                onSimulated={(res, ranges) =>
                  setAnalyses((a) => ({ ...a, [card.id]: { prob: res.prob_undervalued, median: res.median, ranges } }))
                }
              />
              {analyses[card.id] && (
                <button className="btn btn-primary btn-lg btn-block" onClick={() => setAnalyzeOpen(false)}>
                  Back to the card to make your call
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
