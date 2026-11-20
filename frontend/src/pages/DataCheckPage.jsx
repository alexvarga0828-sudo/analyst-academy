import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { count, money, niceDate, pct, price, ratio } from "../format.js";

const LABELS = {
  revenue: ["Revenue (latest fiscal year)", "money"],
  revenue_prev: ["Revenue (prior fiscal year)", "money"],
  revenue_growth: ["Revenue growth", "pct"],
  net_income: ["Net income", "money"],
  profit_margin: ["Profit margin", "pct"],
  operating_cash_flow: ["Operating cash flow", "money"],
  capex: ["Capital expenditures", "money"],
  fcf: ["Free cash flow", "money"],
  eps_diluted: ["Diluted EPS", "price"],
  pe: ["P/E ratio", "ratio"],
  shares: ["Shares (diluted / outstanding)", "count"],
  total_debt: ["Total debt", "money"],
  cash: ["Cash & short-term investments", "money"],
  net_debt: ["Net debt", "money"],
  equity: ["Shareholders' equity", "money"],
  debt_to_equity: ["Debt / equity", "ratio"],
  price: ["Share price", "price"],
  trailing_12m_return: ["Trailing 12-month return", "pct"],
};

const show = (kind, v) =>
  kind === "money" ? money(v, 2) : kind === "pct" ? pct(v, 2) : kind === "ratio" ? ratio(v, 2) : kind === "count" ? count(v) : price(v);

function FieldTable({ fields, decisionDate }) {
  const keys = Object.keys(fields);
  return (
    <div className="table-wrap">
      <table className="data-table check-table">
        <thead>
          <tr>
            <th>Field</th>
            <th className="num">Value</th>
            <th>Period / date</th>
            <th>Filed</th>
            <th>Source</th>
            {decisionDate && <th>Before date?</th>}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const f = fields[k];
            const [label, kind] = LABELS[k] || [k, "money"];
            const ok =
              !decisionDate || f.value === null || ((!f.date || f.date <= decisionDate) && (!f.filed || f.filed < decisionDate));
            return (
              <tr key={k} className={f.value === null ? "row-missing" : ""}>
                <td>{label}</td>
                <td className="num">{f.value === null ? <span className="warn-text">missing</span> : show(kind, f.value)}</td>
                <td className="small">{f.date || "—"}</td>
                <td className="small">{f.filed || "—"}</td>
                <td className="small">
                  {f.source}
                  {f.detail && <div className="tiny muted">{f.detail}</div>}
                  {f.url && (
                    <a className="tiny" href={f.url} target="_blank" rel="noreferrer">
                      Open SEC filing ↗
                    </a>
                  )}
                </td>
                {decisionDate && <td className={ok ? "pos-text" : "neg-text"}>{ok ? "✓" : "✗ after"}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function HistoryTable({ history }) {
  if (!history?.length) return null;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Fiscal year end</th>
            <th className="num">Revenue</th>
            <th className="num">FCF</th>
            <th className="num">FCF margin</th>
            {history[0].filed !== undefined && <th>Filed</th>}
          </tr>
        </thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.end}>
              <td>{h.end}</td>
              <td className="num">{money(h.revenue, 2)}</td>
              <td className="num">{money(h.fcf, 2)}</td>
              <td className="num">{h.fcf !== null && h.revenue ? pct(h.fcf / h.revenue) : "—"}</td>
              {h.filed !== undefined && <td className="small">{h.filed}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CurrentCheck() {
  const [ticker, setTicker] = useState("");
  const [pkg, setPkg] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const load = async (e) => {
    e?.preventDefault();
    if (!ticker.trim()) return;
    setLoading(true);
    setError(null);
    setPkg(null);
    try {
      setPkg(await api.learn(ticker.trim()));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <form className="search" onSubmit={load}>
        <input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder="Ticker, e.g. MSFT" autoCapitalize="characters" />
        <button className="btn btn-primary" disabled={loading || !ticker.trim()}>{loading ? "Loading…" : "Check data"}</button>
      </form>
      {error && <div className="alert alert-error">{error}</div>}
      {pkg && (
        <section className="panel">
          <h3>{pkg.name} ({pkg.ticker}): Learn-mode inputs</h3>
          <p className="small muted">
            Compare each value with the company's latest 10-K on{" "}
            <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${pkg.ticker}&type=10-K`} target="_blank" rel="noreferrer">
              SEC EDGAR ↗
            </a>
            . Yahoo's “Total Debt” includes lease obligations; its FCF is operating cash flow minus capital expenditures.
          </p>
          <FieldTable fields={pkg.fields} />
          {pkg.notes?.length > 0 && <ul className="notes">{pkg.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          <h4>History used for the default ranges</h4>
          <HistoryTable history={pkg.history} />
        </section>
      )}
    </>
  );
}

function PlayCheck() {
  const [list, setList] = useState([]);
  const [id, setId] = useState("");
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.datacheckList().then(setList).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!id) return;
    setCard(null);
    api.datacheckCard(id).then(setCard).catch((e) => setError(e.message));
  }, [id]);
  const D = card?.decision_date;
  return (
    <>
      <div className="alert alert-warn">
        Spoiler warning: this shows each Play card's company, decision date and what happened next.
      </div>
      <select className="select" value={id} onChange={(e) => setId(e.target.value)}>
        <option value="">Choose a Play card…</option>
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            #{c.id} {c.ticker}: {c.name} ({c.sector})
          </option>
        ))}
      </select>
      {error && <div className="alert alert-error">{error}</div>}
      {card && (
        <>
          <section className="panel">
            <h3>
              #{card.id} {card.name} ({card.ticker}) · decision date {niceDate(D)}
            </h3>
            <p className="small muted">
              SEC filer: {card.sec_name}, CIK {card.cik}.{" "}
              <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${card.cik}&type=10-K&dateb=${D.replaceAll("-", "")}`} target="_blank" rel="noreferrer">
                10-K filings before this date ↗
              </a>
              <br />
              Rule: every value must be dated on or before {D}, and filed before it.
            </p>
            <FieldTable fields={card.snapshot.fields} decisionDate={D} />
            <h4>History used for the default ranges (all filed before {D})</h4>
            <HistoryTable history={card.snapshot.history} />
          </section>
          <section className="panel">
            <h3>Reveal data (after the decision date; only shown after a call)</h3>
            <table className="data-table">
              <tbody>
                <tr><td>Window</td><td>{card.reveal.start_date} → {card.reveal.end_date}</td></tr>
                <tr><td>{card.ticker} total return</td><td>{pct(card.reveal.stock_return_12m, 2, true)}</td></tr>
                <tr><td>SPY total return</td><td>{pct(card.reveal.spy_return_12m, 2, true)}</td></tr>
                <tr><td>Difference</td><td>{pct(card.reveal.excess_return, 2, true)}</td></tr>
                <tr>
                  <td>Actual next-year revenue growth</td>
                  <td>
                    {pct(card.reveal.next_year_revenue_growth.value, 2)}{" "}
                    <span className="tiny muted">{card.reveal.next_year_revenue_growth.detail}</span>{" "}
                    {card.reveal.next_year_revenue_growth.url && (
                      <a className="tiny" href={card.reveal.next_year_revenue_growth.url} target="_blank" rel="noreferrer">filing ↗</a>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="tiny muted">Returns use Yahoo Finance adjusted closes (dividends reinvested).</p>
          </section>
        </>
      )}
    </>
  );
}

export default function DataCheckPage() {
  const [tab, setTab] = useState("current");
  return (
    <div className="page">
      <div className="page-head">
        <h1>Data check</h1>
        <p className="lead">
          Every number the models use, with its date and source, so you can spot-check it against the company's SEC
          filings. Good analysts always verify their inputs.
        </p>
      </div>
      <div className="segmented">
        <button className={tab === "current" ? "active" : ""} onClick={() => setTab("current")}>Any ticker (latest data)</button>
        <button className={tab === "play" ? "active" : ""} onClick={() => setTab("play")}>Play dataset</button>
      </div>
      {tab === "current" ? <CurrentCheck /> : <PlayCheck />}
    </div>
  );
}
