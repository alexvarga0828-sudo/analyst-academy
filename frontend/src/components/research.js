import { useEffect, useState } from "react";

// Research results are precomputed by the backend scripts (backtest.py,
// verify_filings.py, ...) into frontend/public/research/*.json, so the same
// files serve both the server build and the static web version.
const cache = {};

export function useResearch(name) {
  const [state, setState] = useState(() => cache[name] || { data: null, missing: false, loading: true });
  useEffect(() => {
    if (cache[name]) return;
    let alive = true;
    fetch(`./research/${name}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data) => {
        cache[name] = { data, missing: false, loading: false };
        alive && setState(cache[name]);
      })
      .catch(() => {
        cache[name] = { data: null, missing: true, loading: false };
        alive && setState(cache[name]);
      });
    return () => {
      alive = false;
    };
  }, [name]);
  return state;
}
