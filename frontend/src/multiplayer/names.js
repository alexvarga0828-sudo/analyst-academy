// Display-name rules, shared by every backend. The Supabase functions apply
// the same checks again on the server (aa_clean_name in supabase/schema.sql).
import BANNED from "./banned_words.json";

export const NAME_MIN = 2;
export const NAME_MAX = 20;

/** Returns { ok, name, error }. */
export function checkName(raw) {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) return { ok: false, error: `Use ${NAME_MIN}–${NAME_MAX} characters.` };
  if (!/^[A-Za-z0-9 _.\-]+$/.test(name)) return { ok: false, error: "Letters, numbers, spaces, _ . - only." };
  // Fold common look-alike digits, then drop everything that isn't a letter, so "b1tch" or "f.u.c.k" are caught.
  const squashed = name.toLowerCase().replace(/[013457]/g, (d) => ({ 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" })[d]).replace(/[^a-z]/g, "");
  if (BANNED.some((w) => squashed.includes(w))) return { ok: false, error: "Please choose a different name." };
  return { ok: true, name };
}
