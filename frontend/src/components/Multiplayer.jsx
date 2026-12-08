import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { pct } from "../format.js";
import { getBackend, clientId, checkName } from "../multiplayer/backend.js";
import { today, dailyIds, dailyNumber, shareLine } from "../multiplayer/daily.js";

const NAME_KEY = "aa_display_name";
const loadName = () => {
  try {
    return localStorage.getItem(NAME_KEY) || "";
  } catch {
    return "";
  }
};
const storeName = (n) => {
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* storage blocked: the name lives for this visit only */
  }
};

/** Resolves the live backend once (Supabase, artifact store, or null = single-player). */
export function useBackend() {
  const [state, setState] = useState({ loading: true, backend: null });
  useEffect(() => {
    let live = true;
    getBackend().then((b) => live && setState({ loading: false, backend: b }));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

function NameField({ name, setName }) {
  const chk = name ? checkName(name) : null;
  return (
    <label className="mp-name">
      <span className="small"><b>Display name</b> <span className="muted">(shown on leaderboards; no email or password)</span></span>
      <input
        className="input"
        value={name}
        maxLength={20}
        placeholder="e.g. ValueHunter"
        onChange={(e) => {
          setName(e.target.value);
          if (checkName(e.target.value).ok) storeName(checkName(e.target.value).name);
        }}
      />
      {chk && !chk.ok && <span className="tiny neg-text">{chk.error}</span>}
    </label>
  );
}

/** Play intro: daily challenge, rooms, class codes, leaderboard. */
export function MultiplayerPanel({ onStart, busy }) {
  const { loading, backend } = useBackend();
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState(null);
  const [made, setMade] = useState(null);
  const [board, setBoard] = useState(false);
  const day = today();
  const nameOk = checkName(name).ok;

  const ids = async () => (await api.cardIds()).ids;
  const startDaily = async () => {
    setMsg(null);
    try {
      onStart({ mode: "daily", code: day, ids: dailyIds(day, await ids()) });
    } catch (e) {
      setMsg(e.message);
    }
  };
  const create = async (kind) => {
    setMsg(null);
    if (!nameOk) return setMsg("Pick a display name first.");
    try {
      const all = await ids();
      const pick = [...all].sort(() => Math.random() - 0.5).slice(0, 10);
      const c = await backend.createDeck(kind, checkName(name).name, pick);
      setMade({ kind, code: c, ids: pick });
    } catch (e) {
      setMsg(e.message);
    }
  };
  const join = async () => {
    setMsg(null);
    try {
      const d = await backend.getDeck(code.trim());
      if (!d) return setMsg("No game with that code.");
      onStart({ mode: d.kind, code: d.code, ids: d.card_ids });
    } catch (e) {
      setMsg(e.message);
    }
  };

  return (
    <section className="panel mp-panel">
      <h3>Play with others</h3>
      <p className="tiny muted">
        {loading ? "Checking for the multiplayer server…" : backend ? backend.label : "Multiplayer server not reachable: single-player only. The daily challenge still works, without crowd votes or a leaderboard."}
      </p>
      <div className="mp-grid">
        <div className="mp-box">
          <b>Daily challenge #{dailyNumber(day)}</b>
          <span className="small muted">Same 10 cards for everyone today ({day}, UTC). See how the crowd voted after each call, then share your result.</span>
          <button className="btn btn-primary" onClick={startDaily} disabled={busy}>Play today's 10</button>
        </div>
        <div className="mp-box">
          <b>Head-to-head or class</b>
          <span className="small muted">Make a 6-character code; everyone who joins gets the same 10 cards in the same order.</span>
          <div className="mp-row">
            <button className="btn" onClick={() => create("room")} disabled={!backend || busy}>New room</button>
            <button className="btn" onClick={() => create("class")} disabled={!backend || busy} title="Teachers: a class code with its own leaderboard">New class code</button>
          </div>
          <div className="mp-row">
            <input className="input mp-code" value={code} maxLength={6} placeholder="CODE" onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <button className="btn" onClick={join} disabled={!backend || busy || code.trim().length !== 6}>Join</button>
          </div>
        </div>
      </div>
      {backend && <NameField name={name} setName={setName} />}
      {made && (
        <div className="callout small">
          {made.kind === "class" ? "Class" : "Room"} code <b className="mp-bigcode">{made.code}</b>. Share it, then{" "}
          <button className="linklike" onClick={() => onStart({ mode: made.kind, code: made.code, ids: made.ids })}>play it yourself</button>.
          {made.kind === "class" && " Students join with this code; the class leaderboard only shows players who used it."}
        </div>
      )}
      {msg && <div className="alert alert-error small">{msg}</div>}
      {backend && (
        <>
          <button className="linklike small" onClick={() => setBoard((b) => !b)}>{board ? "Hide" : "Show"} the global leaderboard</button>
          {board && <Leaderboard backend={backend} scope="global" />}
        </>
      )}
    </section>
  );
}

export function Leaderboard({ backend, scope, code, refresh = 0 }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    backend.leaderboard(scope, code, clientId()).then((d) => live && setData(d), (e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [backend, scope, code, refresh]);
  if (err) return <div className="alert alert-error small">{err}</div>;
  if (!data) return <div className="small muted">Loading leaderboard…</div>;
  const title = scope === "global" ? "Global leaderboard (players with 10+ cards)" : scope === "daily" ? `Today's daily #${dailyNumber(code)}` : `${scope === "class" ? "Class" : "Room"} ${code}`;
  return (
    <div className="mp-board">
      <div className="small"><b>{title}</b> · {data.players} player{data.players === 1 ? "" : "s"}</div>
      {data.rows.length === 0 ? (
        <p className="small muted">No scores yet.</p>
      ) : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th className="num">#</th><th>Name</th><th className="num">Accuracy</th><th className="num">Cards</th><th>Date</th></tr></thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={i}>
                <td className="num">{r.rank}</td>
                <td>{r.name}</td>
                <td className="num">{pct(r.accuracy, 0)}</td>
                <td className="num">{r.cards}</td>
                <td className="small">{r.date ? new Date(r.date).toLocaleDateString() : ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {data.me && <p className="small">Your rank: <b>{data.me.rank}</b> of {data.players} ({pct(data.me.accuracy, 0)} over {data.me.cards} cards).</p>}
    </div>
  );
}

/** Shown under the card after a call in the daily challenge. */
export function CrowdVotes({ counts, yourCall }) {
  if (!counts) return null;
  const total = ["buy", "hold", "sell"].reduce((s, k) => s + (counts[k] || 0), 0);
  if (!total) return null;
  return (
    <div className="crowd panel">
      <div className="tiny muted">How {total} player{total === 1 ? "" : "s"} called this card today (you included)</div>
      {["sell", "hold", "buy"].map((k) => (
        <div key={k} className="crowd-row">
          <span className={`crowd-label ${k === yourCall ? "crowd-you" : ""}`}>{k}{k === yourCall ? " (you)" : ""}</span>
          <span className="crowd-bar"><span className={`crowd-fill crowd-${k}`} style={{ width: `${((counts[k] || 0) / total) * 100}%` }} /></span>
          <span className="crowd-n">{pct((counts[k] || 0) / total, 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** End of a round: post the score, show the share line / room comparison / leaderboard. */
export function MultiplayerResults({ session, results }) {
  const { loading, backend } = useBackend();
  const [name, setName] = useState(loadName);
  const [status, setStatus] = useState(null); // null | posting | {ok} | {error}
  const [copied, setCopied] = useState(false);
  const [room, setRoom] = useState(null);
  const nameOk = checkName(name).ok;
  const line = session.mode === "daily" ? shareLine(session.code, results) : null;

  const post = async () => {
    setStatus("posting");
    try {
      const r = await backend.submit({
        clientId: clientId(),
        name: checkName(name).name,
        mode: session.mode,
        code: session.code,
        calls: results.map((x) => ({ id: x.id, call: x.your_call })),
        right: results.filter((x) => x.is_right).length,
        cards: results.length,
      });
      setStatus({ ok: true, right: r.right, cards: r.cards });
      if (session.mode === "room" || session.mode === "class") setRoom(await backend.roomResults(session.code));
    } catch (e) {
      setStatus({ error: /invalid_argument|not_granted/.test(String(e.message || e.code)) ? "This page is view-only for you, so scores can't be posted." : e.message || "Could not post the score." });
    }
  };

  // Post automatically when a valid name is already saved.
  useEffect(() => {
    if (backend && nameOk && status === null) post();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (session.mode === "solo" && !backend) return null;
  return (
    <section className="panel mp-results">
      <h3>{session.mode === "daily" ? `Daily challenge #${dailyNumber(session.code)}` : session.mode === "solo" ? "Leaderboard" : `${session.mode === "class" ? "Class" : "Room"} ${session.code}`}</h3>
      {line && (
        <div className="share">
          <code className="share-line">{line}</code>
          <button className="btn btn-sm" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        </div>
      )}
      {loading && <p className="small muted">Connecting…</p>}
      {!loading && !backend && session.mode !== "solo" && <p className="small muted">Multiplayer server not reachable, so this round was saved on this device only.</p>}
      {backend && status === null && (
        <div className="mp-row">
          <NameField name={name} setName={setName} />
          <button className="btn btn-primary" disabled={!nameOk} onClick={post}>Post my score</button>
        </div>
      )}
      {status === "posting" && <p className="small muted">Posting…</p>}
      {status && status.error && <div className="alert alert-error small">{status.error}</div>}
      {status && status.ok && (
        <p className="small">Posted: {status.right}/{status.cards} {backend.kind === "supabase" ? "(re-scored on the server)" : ""}.</p>
      )}
      {room && room.length > 0 && <RoomTable rows={room} results={results} />}
      {backend && status && status.ok && (
        <Leaderboard backend={backend} scope={session.mode === "solo" ? "global" : session.mode} code={session.mode === "solo" ? null : session.code} refresh={1} />
      )}
    </section>
  );
}

function RoomTable({ rows, results }) {
  const right = Object.fromEntries(results.map((r) => [r.id, r.correct_call]));
  const label = (r, i) => (r.ticker ? r.ticker : `#${i + 1}`);
  return (
    <div className="table-wrap">
      <table className="data-table tiny-table">
        <thead>
          <tr><th>Player</th><th className="num">Right</th>{results.map((r, i) => <th key={r.id} className="num">{label(r, i)}</th>)}</tr>
        </thead>
        <tbody>
          <tr className="row-sum"><td>Right answer</td><td></td>{results.map((r) => <td key={r.id} className="num">{r.correct_call}</td>)}</tr>
          {rows.map((p, k) => {
            const calls = Object.fromEntries((p.calls || []).map((c) => [c.id, c.call]));
            return (
              <tr key={k}>
                <td>{p.name}</td>
                <td className="num">{p.right}/{p.cards}</td>
                {results.map((r) => (
                  <td key={r.id} className={`num ${calls[r.id] === right[r.id] ? "pos-text" : "neg-text"}`}>{calls[r.id] || "—"}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
