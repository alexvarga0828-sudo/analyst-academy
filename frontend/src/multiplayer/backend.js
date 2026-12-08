// Multiplayer backends. Every adapter exposes the same methods, so the UI does
// not care which one is live:
//
//   submit({ clientId, name, mode, code, calls, right, cards }) -> { right, cards }
//   leaderboard(scope, code, clientId)  -> { rows: [{ name, accuracy, cards, date, rank }], me, players }
//   createDeck(kind, name, cardIds)     -> code (6 characters)
//   getDeck(code)                       -> { code, kind, card_ids, created_by } | null
//   roomResults(code)                   -> [{ name, right, cards, calls, date }]
//   dailyVote(clientId, day, cardId, call) -> { buy, hold, sell } counts
//
// 1. Supabase (self-hosted setups): keys come from multiplayer-config.json at
//    runtime, never from the source code. Scores are re-computed on the server
//    from the stored answer key (supabase/schema.sql).
// 2. The claude.ai artifact store (the published artifact): shared with people
//    who can open the page. No server code runs there, so scores are computed
//    in the browser and only checked for shape; each person can only write
//    their own record.
// 3. None: single-player only (local history still works).
import { checkName } from "./names.js";

const TIMEOUT_MS = 8000;
const withTimeout = (p, ms = TIMEOUT_MS) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

// ------------------------------------------------------------ client id
const ID_KEY = "aa_client_id";
let memId = null;
export function clientId() {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    memId = memId || crypto.randomUUID();
    return memId;
  }
}

// ------------------------------------------------------------ Supabase
function supabaseAdapter(cfg) {
  const base = cfg.supabaseUrl.replace(/\/+$/, "");
  const key = cfg.supabaseAnonKey;
  const headers = { "Content-Type": "application/json", apikey: key };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // legacy JWT anon keys
  const rpc = async (fn, args) => {
    const res = await withTimeout(fetch(`${base}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args) }));
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error((body && (body.message || body.hint)) || `Server error (${res.status})`);
    return body;
  };
  return {
    kind: "supabase",
    label: "Online (Supabase): scores are checked on the server",
    async submit({ clientId: c, name, mode, code, calls }) {
      const r = await rpc("submit_score", { p_client: c, p_name: name, p_mode: mode, p_code: code || null, p_calls: calls.map(({ id, call }) => ({ id, call })) });
      return { right: r.right, cards: r.cards };
    },
    leaderboard: (scope, code, c) => rpc("get_leaderboard", { p_scope: scope, p_code: code || null, p_client: c }),
    createDeck: (kind, name, ids) => rpc("create_deck", { p_kind: kind, p_name: name, p_card_ids: ids }),
    getDeck: (code) => rpc("get_deck", { p_code: code }),
    roomResults: (code) => rpc("room_results", { p_code: code }),
    dailyVote: async (c, day, cardId, call) => (await rpc("daily_vote", { p_client: c, p_day: day, p_card: cardId, p_call: call })) || {},
    ping: () => rpc("get_leaderboard", { p_scope: "global", p_code: null, p_client: clientId() }),
  };
}

// ------------------------------------------------------------ artifact store
// Layout (rules declared when the artifact is published):
//   players/<viewer id>  { name, right, cards, accuracy, last, lastSubmit, entries: { <KEY>: { right, cards, calls, date, kind } } }
//   votes/<viewer id>    { day, calls: { <card id>: call } }
//   decks/<CODE>         { kind, card_ids, created_by, created_at }
// KEY is the room/class code, or "DAILY-<YYYY-MM-DD>".
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
const entryKey = (mode, code) => (mode === "daily" ? `DAILY-${code}` : String(code || "").toUpperCase());

function artifactAdapter(db, uid) {
  const me = db.doc(`players/${uid}`);
  const allPlayers = async () => (await withTimeout(db.collection("players").limit(1000).get())).docs.map((d) => ({ id: d.id, ...d.data() }));
  const rank = (list, mine) => {
    const sorted = list.sort((a, b) => b.accuracy - a.accuracy || b.cards - a.cards);
    let rk = 0, prev = null;
    sorted.forEach((x, i) => {
      const k = `${x.accuracy}|${x.cards}`;
      if (k !== prev) rk = i + 1;
      prev = k;
      x.rank = rk;
    });
    const m = sorted.find(mine);
    return {
      rows: sorted.slice(0, 20).map(({ name, accuracy, cards, date, rank: r }) => ({ name, accuracy, cards, date, rank: r })),
      me: m ? { rank: m.rank, accuracy: m.accuracy, cards: m.cards } : null,
      players: sorted.length,
    };
  };
  return {
    kind: "artifact",
    label: "Online: shared with everyone who can open this page (scores are computed in your browser)",
    async submit({ name, mode, code, calls, right, cards }) {
      const snap = await withTimeout(me.get());
      const cur = snap.exists ? snap.data() : { right: 0, cards: 0, entries: {} };
      const now = Date.now();
      if (cur.lastSubmit && now - cur.lastSubmit < 20000) throw new Error("Please wait a few seconds between submissions.");
      const key = entryKey(mode, code);
      const entries = { ...(cur.entries || {}) };
      if (mode !== "solo" && entries[key]) throw new Error("You already played this one.");
      if (mode !== "solo") {
        entries[key] = { right, cards, calls: calls.map(({ id, call }) => ({ id, call })), date: new Date(now).toISOString(), kind: mode };
        const keys = Object.keys(entries).sort((a, b) => (entries[a].date < entries[b].date ? -1 : 1));
        while (keys.length > 40) delete entries[keys.shift()]; // keep the document small
      }
      const tr = (cur.right || 0) + right, tc = (cur.cards || 0) + cards;
      await withTimeout(me.set({ name, right: tr, cards: tc, accuracy: tr / tc, last: new Date(now).toISOString(), lastSubmit: now, entries }));
      return { right, cards };
    },
    async leaderboard(scope, code) {
      const ps = await allPlayers();
      if (scope === "global") {
        return rank(ps.filter((p) => p.cards >= 10).map((p) => ({ id: p.id, name: p.name, accuracy: p.accuracy, cards: p.cards, date: p.last })), (x) => x.id === uid);
      }
      const key = entryKey(scope, code);
      return rank(
        ps.filter((p) => p.entries && p.entries[key]).map((p) => {
          const e = p.entries[key];
          return { id: p.id, name: p.name, accuracy: e.right / e.cards, cards: e.cards, date: e.date };
        }),
        (x) => x.id === uid
      );
    },
    async createDeck(kind, name, ids) {
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const ref = db.doc(`decks/${code}`);
        if ((await withTimeout(ref.get())).exists) continue;
        await withTimeout(ref.set({ kind, card_ids: ids, created_by: name, created_at: new Date().toISOString() }));
        return code;
      }
      throw new Error("Could not create a code; try again.");
    },
    async getDeck(code) {
      const c = String(code || "").toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(c)) return null;
      const s = await withTimeout(db.doc(`decks/${c}`).get());
      return s.exists ? { code: c, ...s.data() } : null;
    },
    async roomResults(code) {
      const key = entryKey("room", code);
      return (await allPlayers())
        .filter((p) => p.entries && p.entries[key])
        .map((p) => ({ name: p.name, ...p.entries[key] }))
        .sort((a, b) => b.right - a.right || (a.date < b.date ? -1 : 1));
    },
    async dailyVote(_c, day, cardId, call) {
      const ref = db.doc(`votes/${uid}`);
      const s = await withTimeout(ref.get());
      const cur = s.exists && s.data().day === day ? s.data().calls || {} : {};
      if (!cur[cardId]) await withTimeout(ref.set({ day, calls: { ...cur, [cardId]: call } }));
      const all = await withTimeout(db.collection("votes").where("day", "==", day).limit(1000).get());
      const out = { buy: 0, hold: 0, sell: 0 };
      all.docs.forEach((d) => {
        const v = (d.data().calls || {})[cardId];
        if (v in out) out[v] += 1;
      });
      return out;
    },
  };
}

// ------------------------------------------------------------ discovery
let pending = null;
export function getBackend() {
  if (!pending) pending = discover().catch(() => null);
  return pending;
}

async function discover() {
  // 1. Supabase, if a config file sits next to the page.
  try {
    const res = await withTimeout(fetch("multiplayer-config.json", { cache: "no-store" }), 4000);
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && cfg.supabaseUrl && cfg.supabaseAnonKey && !/YOUR-/.test(cfg.supabaseUrl + cfg.supabaseAnonKey)) {
        const a = supabaseAdapter(cfg);
        await a.ping(); // unreachable -> fall through to single-player
        return a;
      }
    }
  } catch {
    /* no config or unreachable */
  }
  // 2. The claude.ai artifact store, when the page runs as a published artifact.
  try {
    const use = typeof window !== "undefined" && window.claude && window.claude.use;
    if (use) {
      const [db, user] = await withTimeout(Promise.all([window.claude.use("db"), window.claude.use("user")]), 15000);
      const uid = db && user ? await user.id() : null;
      if (db && uid) return artifactAdapter(db, uid);
    }
  } catch {
    /* not in an artifact, or no access */
  }
  return null;
}

export { checkName };
