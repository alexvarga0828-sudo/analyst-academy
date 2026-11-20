const missing = (v) => v === null || v === undefined || Number.isNaN(v);

export function money(v, digits = 1) {
  if (missing(v)) return "—";
  const a = Math.abs(v);
  const s = v < 0 ? "-" : "";
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(digits)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(digits)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(digits)}M`;
  return `${s}$${a.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

export function count(v) {
  if (missing(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  return v.toLocaleString();
}

export function price(v) {
  if (missing(v)) return "—";
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function pct(v, digits = 1, signed = false) {
  if (missing(v)) return "—";
  const s = signed && v > 0 ? "+" : "";
  return `${s}${(v * 100).toFixed(digits)}%`;
}

export function ratio(v, digits = 1, suffix = "x") {
  if (missing(v)) return "n/m";
  return `${v.toFixed(digits)}${suffix}`;
}

export function niceDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
