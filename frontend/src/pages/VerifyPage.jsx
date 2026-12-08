import React, { useState } from "react";
import Plot from "../components/Plot.jsx";
import { useResearch } from "../components/research.js";
import { money, count, pct } from "../format.js";

const NAVY = "#0b2545";
const RED = "#b91c1c";

const isShares = (field) => /shares/i.test(field);
const fmt = (field, v) => (v === null || v === undefined ? "—" : isShares(field) ? count(v) : money(v, 2));
const diffText = (d) => (d === null || d === undefined ? "—" : Math.abs(d) < 0.00005 ? "0.00%" : pct(d, 2, true));

function MatchCell({ row }) {
  if (row.status === "unverified") return <td className="warn-cell">Unverified</td>;
  if (row.status === "info") return <td className="muted small">Not scored</td>;
  return row.match ? <td className="ok-cell">Yes</td> : <td className="bad-cell">No</td>;
}

function CompanyTable({ card }) {
  return (
    <div className="table-wrap">
      <table className="data-table verify-table">
        <thead>
          <tr>
            <th>Field</th>
            <th>Filing / period</th>
            <th className="num">App value</th>
            <th className="num">10-K / 10-Q value</th>
            <th className="num">% diff</th>
            <th>Match</th>
          </tr>
        </thead>
        <tbody>
          {card.rows.map((r) => (
            <tr key={r.field} className={r.status === "info" ? "row-info" : ""}>
              <td>
                {r.field}
                <div className="tiny muted code">{r.concept}</div>
              </td>
              <td className="small">
                {r.document_url ? (
                  <a href={r.document_url} target="_blank" rel="noreferrer">{r.form || "filing"}</a>
                ) : (r.form || "—")}{" "}
                {r.period}
              </td>
              <td className="num">{fmt(r.field, r.app_value)}</td>
              <td className="num">
                {fmt(r.field, r.filing_value)}
                <div className="tiny muted">printed: {r.printed || r.note || "—"}</div>
              </td>
              <td className="num">{r.status === "checked" || r.status === "info" ? diffText(r.pct_diff) : "—"}</td>
              <MatchCell row={r} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OracleChart({ hist }) {
  return (
    <Plot
      data={[
        {
          type: "bar",
          x: hist.map((h) => "FY " + h.end.slice(0, 4)),
          y: hist.map((h) => h.fcf / 1e9),
          marker: { color: hist.map((h) => (h.fcf < 0 ? RED : NAVY)) },
          text: hist.map((h) => money(h.fcf)),
          textposition: "auto",
          insidetextanchor: "middle",
          hovertemplate: "%{x}: %{text}<extra></extra>",
        },
      ]}
      layout={{
        autosize: true,
        height: 260,
        margin: { l: 50, r: 10, t: 24, b: 40 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: "Inter, system-ui, sans-serif", color: "#24324a", size: 12 },
        yaxis: { title: { text: "Free cash flow ($B)" }, zeroline: true, zerolinecolor: "#5d6b82", fixedrange: true },
        xaxis: { fixedrange: true },
      }}
    />
  );
}

export default function VerifyPage() {
  const { data, missing, loading } = useResearch("verification");
  const [pick, setPick] = useState(0);
  const [showAll, setShowAll] = useState(false);
  if (loading) return <div className="page"><div className="loading">Loading the verification results…</div></div>;
  if (missing) return <div className="page"><div className="alert alert-error">Verification results not found. Run <code>python verify_filings.py</code> in the backend folder.</div></div>;

  const s = data.summary;
  const cards = data.cards;
  const card = cards[pick];
  const orcl = data.oracle_latest;
  const ofcf = orcl.rows.find((r) => r.field.startsWith("Free cash flow"));
  const oocf = orcl.rows.find((r) => r.field === "Operating cash flow");
  const ocap = orcl.rows.find((r) => r.field === "Capital expenditures");
  const orev = orcl.rows.find((r) => r.field === "Revenue");
  const orclCard = cards.find((c) => c.ticker === "ORCL");
  const orclCardFcf = orclCard && orclCard.rows.find((r) => r.field.startsWith("Free cash flow"));
  const yvs = data.yahoo_vs_sec.filter((r) => r.field !== "all");
  const sameCount = yvs.filter((r) => r.explained === "Same number").length;
  const scored = cards.flatMap((c) => c.rows).filter((r) => r.status === "checked");
  const allExact = scored.length > 0 && scored.every((r) => r.pct_diff === 0);
  const shareGaps = cards.flatMap((c) => c.rows).filter((r) => r.status === "info").map((r) => Math.abs(r.pct_diff))
    .concat(yvs.filter((r) => r.field === "Shares" && r.pct_diff !== null).map((r) => Math.abs(r.pct_diff)));
  const maxShareGap = shareGaps.length ? Math.max(...shareGaps) : null;
  const unexplained = yvs.filter((r) => r.explained && r.explained.startsWith("Unexplained"));

  return (
    <div className="page research">
      <div className="page-head">
        <h1>How we verified the data</h1>
        <p className="lead">
          For {cards.length} Play cards across {new Set(cards.map((c) => c.sector)).size} sectors we opened the actual SEC filing each
          number came from and compared it with what the app uses. The numbers are read straight out of the filing document
          (its inline-XBRL tags), not retyped by hand.
        </p>
      </div>

      <div className="verdict-box">
        <div className="verdict-title">
          {s.matches} of {s.values_checked} values match the filing
          {s.mismatches.length ? `; ${s.mismatches.length} do not` : ""}
          {s.unverified.length ? `; ${s.unverified.length} could not be verified` : ""}.
        </div>
        <p>
          Tolerance: a value matches if it is within {pct(s.tolerance, 1)} of the filing.{" "}
          {allExact ? "Every checked value is in fact identical to the filing. " : ""}Getting there took {data.fixes.length} fixes to the data pipeline, all exposed by this check
          (listed below).
        </p>
      </div>

      {(s.new_card_sample || s.identity_check) && (
        <section className="panel">
          <h3>Checking the expanded deck</h3>
          {s.new_card_sample && (
            <p className="small">
              <b>Random sample of new cards.</b> Of the {s.new_card_sample.new_cards} cards added in the expansion, a seeded random
              {" "}{pct(s.new_card_sample.share, 0)} sample ({s.new_card_sample.sampled} cards, seed {s.new_card_sample.seed}) was checked
              field by field against the filings, plus {s.new_card_sample.financials_extra.length} extra financials cards for the
              P/B inputs ({s.new_card_sample.financials_extra.join(", ")}): {s.new_card_sample.matches} of {s.new_card_sample.values_checked} values
              match. Sampled: {s.new_card_sample.tickers.join(", ")}.
            </p>
          )}
          {s.identity_check && (
            <p className="small">
              <b>Identity check on every card.</b> {s.identity_check.rule}. {s.identity_check.ok} of {s.identity_check.cards} cards pass
              {s.identity_check.mismatch.length ? `, ${s.identity_check.mismatch.length} fail (${s.identity_check.mismatch.join(", ")})` : ", none fail"}
              {s.identity_check.unverified.length ? `, and ${s.identity_check.unverified.join(", ")} could not be checked (the filing reports no usable public float)` : ""}.
              It caught one real error, listed under "Bugs this check caught" below.
            </p>
          )}
        </section>
      )}

      <section className="panel">
        <h3>Field-by-field comparison</h3>
        <div className="chips" style={{ marginBottom: 10 }}>
          {cards.map((c, i) => (
            <button key={c.ticker} className={`chip chip-btn ${i === pick ? "chip-on" : ""}`} onClick={() => setPick(i)}>
              {c.ticker}
            </button>
          ))}
        </div>
        <p className="small muted">
          <b>{card.name}</b> ({card.sector}), Play card dated {card.decision_date}. Annual figures come from the latest 10-K
          filed before that date; debt and cash from the latest balance sheet (10-K or 10-Q) filed before it.
        </p>
        <CompanyTable card={card} />
        <p className="tiny muted">
          "Printed" is the number exactly as it appears in the filing, with the filing's own unit. Click the form name to
          open the document on sec.gov.
        </p>
      </section>

      <section className="panel">
        <h3>Bugs this check caught</h3>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Card</th><th>Field</th><th className="num">Before</th><th className="num">After (matches filing)</th><th>Cause and fix</th></tr></thead>
            <tbody>
              {data.fixes.map((f) => (
                <tr key={f.ticker + f.field}>
                  <td><b>{f.ticker}</b><div className="tiny muted">{f.card_date}</div></td>
                  <td>{f.field}</td>
                  <td className="num bad-cell">{money(f.before, 2)}</td>
                  <td className="num ok-cell">{money(f.after, 2)}</td>
                  <td className="small">{f.cause} <i>Fix:</i> {f.fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted">
          After the fixes we rebuilt the affected cards at their original decision dates; no other card changed, the no-look-ahead
          check still passes, and the "Does the DCF work?" backtest was re-run on the corrected data.
        </p>
      </section>

      <section className="panel">
        <h3>Oracle's negative free cash flow: real, not a bug</h3>
        <div className="two-col">
          <div>
            <p>
              Learn shows Oracle with {money(ofcf.app_value)} of free cash flow on {money(orev.app_value)} of revenue for the
              fiscal year ending {ofcf.period}. Oracle's 10-K for that year reports operating cash flow of{" "}
              <b>{oocf.printed}</b> and capital expenditures of <b>{ocap.printed}</b>:
            </p>
            <p className="calc">
              {money(oocf.filing_value, 3)} − {money(ocap.filing_value, 3)} = <b>{money(ofcf.filing_value, 3)}</b>
            </p>
            <p>
              That matches the app {ofcf.match ? "exactly" : "only approximately"}
              {orcl.yahoo ? ` and Yahoo Finance's figure (${money(orcl.yahoo.yahoo_fcf, 3)})` : ""}. Capital spending was
              larger than the cash the business generated, so free cash flow went negative. The number is right. For valuation it
              is a warning sign about the model, not the data: a DCF that assumed this year's{" "}
              {pct(ofcf.app_value / orev.app_value, 1)} FCF margin forever would give a negative value, so the app's default
              margin range uses the minimum, median and maximum of Oracle's past years instead of the latest year alone.
              (<a href={ofcf.document_url} target="_blank" rel="noreferrer">10-K on sec.gov</a>)
            </p>
            {orclCardFcf && (
              <p className="small muted">
                The Play card for Oracle is a different year: it uses the 10-K for the fiscal year ending {orclCardFcf.period},
                where FCF was {money(orclCardFcf.app_value, 3)} (also verified above).
              </p>
            )}
          </div>
          <div className="chart"><OracleChart hist={orcl.history} /></div>
        </div>
      </section>

      <section className="panel">
        <h3>Learn vs Play: one data source now</h3>
        <p>
          Before this check, <b>Learn</b> took its numbers from Yahoo Finance and <b>Play</b> from SEC filings, so the same
          company could show different "debt" or "shares" in the two modes. <b>Learn now uses the same SEC pipeline as Play</b>;
          Yahoo Finance supplies only the latest share price, and it fills a field only when the SEC data lacks it (the app
          says so when that happens). We kept Yahoo's figures to compare the two sources on the same fiscal year:
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Company</th><th>Field</th><th className="num">Yahoo</th><th className="num">SEC</th><th className="num">Diff</th><th>Why they differ</th></tr></thead>
            <tbody>
              {yvs.filter((r) => showAll || r.explained !== "Same number").map((r) => (
                <tr key={r.ticker + r.field}>
                  <td><b>{r.ticker}</b><div className="tiny muted">FY {r.fiscal_year_end}</div></td>
                  <td>{r.field}</td>
                  <td className="num">{fmt(r.field, r.yahoo_value)}</td>
                  <td className="num">{fmt(r.field, r.sec_value)}</td>
                  <td className="num">{diffText(r.pct_diff)}</td>
                  <td className={`small ${r.explained === "Same number" ? "ok-cell" : r.explained && r.explained.startsWith("Unexplained") ? "warn-cell" : ""}`}>{r.explained}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show only the differences" : `Show all ${yvs.length} comparisons (including the ${sameCount} identical ones)`}
        </button>
        <p className="small muted">
          {sameCount} of {yvs.length} comparisons are the same number. The explanations are not guesses: the script searches
          that year's 10-K for a line item equal to the gap, or adds the filing's lease liabilities to our debt figure and
          checks it equals Yahoo's. {unexplained.length} gap{unexplained.length === 1 ? " is" : "s are"} labelled{" "}
          <i>unexplained</i> because no single filing line accounts for {unexplained.length === 1 ? "it" : "them"}.
        </p>
      </section>

      <section className="panel">
        <h3>What this does and does not prove</h3>
        <ul className="reasons">
          <li>
            <b>Proves:</b> the pipeline picked the right company, filing, fiscal period and line item, used only filings
            published before each decision date, and did the arithmetic (FCF, debt totals) correctly.
          </li>
          <li>
            <b>Does not prove</b> that the company's accounting is right, or that it tagged its own numbers correctly; if a
            filer mis-tagged a number, the app and this check would agree with each other and both be wrong.
          </li>
          <li>
            <b>Definitions matter as much as accuracy.</b> "Debt" here excludes lease liabilities (Yahoo includes them);
            "shares" is diluted weighted-average shares for the year, not the cover-page count on one day (up to{" "}
            {pct(maxShareGap, 1)} different in the tables above).
          </li>
          <li>
            <b>Known gaps.</b> SEC's company-facts API only carries standard (us-gaap) tags. Lines a company tags with its own
            name are invisible to us: NVIDIA's marketable securities (so its cash is understated in Learn), NextEra's capital
            expenditures (so its FCF falls back to Yahoo). Some short-term borrowing tags are not in our list
            (NextEra's OtherShortTermBorrowings).
          </li>
          <li>
            <b>Sample.</b> {cards.length} of 43 cards checked, chosen as one per sector from filings made after inline XBRL
            became mandatory (2019). The other 34 cards use the same code path but were not opened by hand.
          </li>
        </ul>
      </section>
    </div>
  );
}
