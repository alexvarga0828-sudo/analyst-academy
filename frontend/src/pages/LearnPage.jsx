import React, { useState } from "react";
import { api } from "../api.js";
import DcfPanel from "../components/DcfPanel.jsx";

const EXAMPLES = ["AAPL", "KO", "NKE", "COST", "JNJ"];

export default function LearnPage() {
  const [ticker, setTicker] = useState("");
  const [pkg, setPkg] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = async (t) => {
    const sym = (t ?? ticker).trim().toUpperCase();
    if (!sym) return;
    setTicker(sym);
    setLoading(true);
    setError(null);
    setPkg(null);
    try {
      setPkg(await api.learn(sym));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Learn: value a company with a DCF</h1>
        <p className="lead">
          A discounted cash flow (DCF) model asks one question: <em>how much cash will this business produce, and what is
          that cash worth today?</em> Pick a company, set a range for each assumption, and run 10,000 simulations to see
          how likely it is that the stock is worth more than its price.
        </p>
      </div>

      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <label htmlFor="ticker" className="sr-only">Ticker symbol</label>
        <input
          id="ticker"
          value={ticker}
          onChange={(e) => setTicker(e.target.value.toUpperCase())}
          placeholder="Ticker, e.g. AAPL"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck="false"
        />
        <button className="btn btn-primary" disabled={loading || !ticker.trim()}>
          {loading ? "Loading…" : "Load company"}
        </button>
      </form>
      <div className="examples">
        <span className="small muted">Try:</span>
        {EXAMPLES.map((t) => (
          <button key={t} className="chip chip-btn" onClick={() => load(t)}>
            {t}
          </button>
        ))}
      </div>

      {loading && <div className="loading">Pulling the latest annual report and price…</div>}
      {error && <div className="alert alert-error">{error}</div>}
      {pkg && <DcfPanel key={pkg.ticker} pkg={pkg} context="learn" />}
    </div>
  );
}
