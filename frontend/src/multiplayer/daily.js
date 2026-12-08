// Daily challenge: the same 10 cards for everyone on a date, picked by sorting
// md5("<YYYY-MM-DD>:<card id>") ascending. supabase/schema.sql (aa_daily_ids)
// uses the identical rule, so the server can check a daily submission.
import { md5 } from "./md5.js";

export const DAILY_SIZE = 10;
const LAUNCH = Date.UTC(2026, 11, 1); // daily #1 = 2026-12-01 (UTC)

export function today() {
  return new Date().toISOString().slice(0, 10); // UTC date, same for everyone
}

export function dailyNumber(day) {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - LAUNCH) / 86400000) + 1;
}

export function dailyIds(day, allIds, size = DAILY_SIZE) {
  return allIds
    .map((id) => ({ id, k: md5(`${day}:${id}`) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .slice(0, size)
    .map((x) => x.id);
}

/** e.g. "Analyst Academy #8 — 7/10 🟩🟩🟥…" (results in play order). */
export function shareLine(day, results) {
  const right = results.filter((r) => r.is_right).length;
  const squares = results.map((r) => (r.is_right ? "🟩" : "🟥")).join("");
  return `Analyst Academy #${dailyNumber(day)} — ${right}/${results.length} ${squares}`;
}
