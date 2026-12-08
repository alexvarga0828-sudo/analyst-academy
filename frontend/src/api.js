async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  } catch {
    throw new Error("Can't reach the Analyst Academy server. Is the backend running?");
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const d = body && body.detail;
    const msg = d ? (typeof d === "string" ? d : d.map?.((x) => x.msg).join("; ") || JSON.stringify(d)) : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return body;
}

import { staticApi } from "./static/staticApi.js";

const serverApi = {
  isStatic: false,
  learn: (ticker) => request(`/api/learn/${encodeURIComponent(ticker)}`),
  simulate: (payload) => request("/api/simulate", { method: "POST", body: JSON.stringify(payload) }),
  simulateFinancials: (payload) => request("/api/simulate_financials", { method: "POST", body: JSON.stringify(payload) }),
  deck: (blind, size = 10, ids = null) => request(`/api/play/deck?size=${size}&blind=${blind}${ids ? `&ids=${ids.join(",")}` : ""}`),
  cardIds: () => request("/api/play/ids"),
  reveal: (id, payload) => request(`/api/play/reveal/${id}`, { method: "POST", body: JSON.stringify(payload) }),
  datacheckList: () => request("/api/datacheck/play"),
  datacheckCard: (id) => request(`/api/datacheck/play/${id}`),
};

// VITE_STATIC=1 builds a no-server version (engine + data run in the browser).
export const api = import.meta.env.VITE_STATIC ? staticApi : serverApi;
