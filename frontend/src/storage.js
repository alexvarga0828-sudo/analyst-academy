// Score storage behind one small interface, so the online backend (Supabase,
// see multiplayer.js) can plug in without touching the game:
//
//   saveScore(session)        -> stores one finished round (always locally; remotely too if a backend is set)
//   getHistory()              -> this browser's past rounds, oldest first
//   getLeaderboard(opts)      -> online leaderboard if a backend is reachable, else this browser's best rounds
//
// localStorage can be missing or throw (private windows, blocked storage,
// embedded previews), so every access is wrapped and an in-memory copy keeps
// the current visit working without it.

const KEY = "aa_history_v1";
const MAX = 200;
let memory = [];
let remote = null; // { saveScore, getLeaderboard } from multiplayer.js, or null

function readLocal() {
  try {
    const raw = window.localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return null; // storage unavailable
  }
}

function writeLocal(list) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function storageAvailable() {
  return readLocal() !== null;
}

export function setRemote(adapter) {
  remote = adapter;
}

export function hasRemote() {
  return !!remote;
}

/**
 * session: { mode, played_at, cards, right, score, best_streak, model_right,
 *            model_n, random_expected, calls: [{ id, call, correct_call, dcf_call }] }
 */
export async function saveScore(session) {
  const s = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...session };
  const list = readLocal();
  const next = [...(list ?? memory), s].slice(-MAX);
  memory = next;
  writeLocal(next);
  let remoteResult = null;
  if (remote) {
    try {
      remoteResult = await remote.saveScore(s);
    } catch (e) {
      remoteResult = { error: e.message || "Couldn't reach the online leaderboard" };
    }
  }
  return { saved: s, stored: list !== null ? "browser" : "this visit only", remote: remoteResult };
}

export async function getHistory() {
  const list = readLocal();
  return list ?? memory;
}

export async function getLeaderboard(opts = {}) {
  if (remote) {
    try {
      return { source: "online", ...(await remote.getLeaderboard(opts)) };
    } catch (e) {
      // fall through to local
      opts = { ...opts, error: e.message };
    }
  }
  const list = await getHistory();
  const rows = [...list]
    .filter((s) => s.cards > 0)
    .sort((a, b) => b.right / b.cards - a.right / a.cards || b.cards - a.cards)
    .slice(0, 20)
    .map((s) => ({ name: "You", accuracy: s.right / s.cards, cards: s.cards, date: s.played_at }));
  return { source: "local", rows, error: opts.error || null };
}

export function clearHistory() {
  memory = [];
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
