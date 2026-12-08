import React from "react";
import Plot from "../components/Plot.jsx";
import { useResearch } from "../components/research.js";
import { money, pct } from "../format.js";

const NAVY = "#0b2545";
const p3 = (p) => (p === null || p === undefined ? "—" : p < 0.001 ? "< 0.001" : p.toFixed(3));

function SectorChart({ sectors, n }) {
  const names = Object.keys(sectors).reverse();
  const even = n / 11; // 11 GICS sectors
  return (
    <Plot
      data={[{
        type: "bar", orientation: "h", y: names, x: names.map((k) => sectors[k]),
        marker: { color: NAVY }, text: names.map((k) => String(sectors[k])), textposition: "outside", cliponaxis: false,
        hovertemplate: "%{y}: %{x} cards<extra></extra>",
      }]}
      layout={{
        autosize: true, height: 300, margin: { l: 170, r: 30, t: 28, b: 40 },
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { family: "Inter, system-ui, sans-serif", color: "#24324a", size: 12 },
        xaxis: { title: { text: "Play cards" }, fixedrange: true },
        yaxis: { fixedrange: true, automargin: true },
        shapes: [{ type: "line", x0: even, x1: even, y0: 0, y1: 1, yref: "paper", line: { color: "#b91c1c", dash: "dot", width: 1.5 } }],
        annotations: [{ x: even, y: 1, yref: "paper", text: `even split (${even.toFixed(1)} per sector)`, showarrow: false, xanchor: "left", yanchor: "bottom", font: { size: 11, color: "#b91c1c" } }],
      }}
    />
  );
}

export default function BiasesPage() {
  const b = useResearch("biases");
  const bt = useResearch("backtest");
  const all = useResearch("backtest_all");
  if (b.loading || bt.loading || all.loading) return <div className="page"><div className="loading">Loading…</div></div>;
  if (b.missing) return <div className="page"><div className="alert alert-error">Run <code>python research_stats.py</code> in the backend folder.</div></div>;
  const d = b.data;
  const la = d.look_ahead;
  const core = bt.data && bt.data.summary;
  const s47 = all.data && all.data.summary;
  const missingSectors = 11 - Object.keys(d.sectors).length;
  const lr = d.core_long_run;
  const bank = d.bank;

  return (
    <div className="page research">
      <div className="page-head">
        <h1>Biases &amp; limitations</h1>
        <p className="lead">
          A backtest can look good for reasons that have nothing to do with skill. This page lists the biases that could
          distort Analyst Academy's results, what the app does about each one, and what it cannot fix.
        </p>
      </div>

      <section className="panel">
        <h3>1. Look-ahead bias: prevented and checked</h3>
        <p>
          <b>What it is:</b> using information in a backtest that nobody had on the decision date, such as a 10-K filed
          two weeks later or a restated number. Even one such value makes a strategy look smarter than it was.
        </p>
        <p><b>How the app prevents it:</b></p>
        <ul className="reasons">
          <li>Every fundamental comes from SEC filings, and each value stores the date it was <i>filed</i>. For a card dated D,
            only filings made <b>before</b> D are used (the most recent one wins).</li>
          <li>The price is the actual close on D, not adjusted for later stock splits, so it lines up with the share count
            and EPS reported at the time. The trailing 12-month return uses prices up to D only.</li>
          <li>The 12-month outcome (the reveal) is stored separately, and the game only sends it after you make your call.
            The card front never shows the date, so you can't look up what happened next.</li>
          <li>An automatic check runs after every rebuild:{" "}
            <b>{la.values_checked} values and {la.history_rows_checked} history rows across {la.cards} cards, {la.violations.length} violations</b>.
            The closest filing was made {la.min_days_filing_before_decision} days before its decision date; the median gap
            is {la.median_days} days.</li>
        </ul>
        <div className="callout callout-warn small">
          <b>What it doesn't catch:</b> choices <i>we</i> made with hindsight. The company list was chosen in 2026 (see
          survivorship below), and the generic 7–10% WACC range is a present-day rule of thumb. The CAPM WACC the app now uses
          is built from the Treasury yield and beta on each decision date instead, but its 5% equity risk premium and 5% floor
          are still our choices. In the web version the full card file, outcomes included, is
          downloaded to your browser, so a determined player could peek. That's fine for a learning game but wouldn't do
          for a real test.
        </div>
      </section>

      <section className="panel">
        <h3>2. Survivorship bias: real, and only partly fixable</h3>
        <p>
          <b>What it is:</b> testing only on companies that still exist. All {d.n_core} core cards ({d.n_original} original plus {d.n_expansion} added in the
          expansion) are companies that are still listed today, because both lists were drawn from current index members. Firms that went bankrupt, were acquired cheaply or shrank out of the index
          never had a chance to be in the deck.
        </p>
        <p>
          <b>Why we couldn't add the failures:</b> we tried. Yahoo Finance, the app's price source, returns no price history
          for delisted tickers, so the data source itself is survivor-biased:
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Company</th><th className="num">Price rows found, 2015–2024</th></tr></thead>
            <tbody>
              {d.failed_companies.map((f) => (
                <tr key={f.ticker}><td><b>{f.ticker}</b> <span className="muted small">{f.label}</span></td><td className="num bad-cell">{f.price_rows}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          <b>What we added instead:</b> {d.survivorship_cards.length} cards for companies that stayed listed but did badly.
          Their decision dates were drawn by the same random process as every other card, not picked just before a crash,
          because that would add hindsight in the other direction.
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Card</th><th>Decision date</th><th className="num">Total return 2015–2024</th><th className="num">SPY, same period</th><th className="num">12 months after card vs SPY</th></tr></thead>
            <tbody>
              {d.survivorship_cards.map((c) => (
                <tr key={c.ticker}>
                  <td><b>{c.ticker}</b> <span className="muted small">{c.name}</span></td>
                  <td className="small">{c.decision_date}</td>
                  <td className={`num ${c.long_run.stock_total_return < 0 ? "neg-text" : ""}`}>{pct(c.long_run.stock_total_return, 1, true)}{c.long_run.start !== "2015-01-02" ? <div className="tiny muted">from {c.long_run.start}</div> : null}</td>
                  <td className="num">{pct(c.long_run.spy_total_return, 1, true)}</td>
                  <td className={`num ${c.excess_12m >= 0 ? "pos-text" : "neg-text"}`}>{pct(c.excess_12m, 1, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {s47 && core && (
          <>
            <p>
              <b>Effect on the backtest:</b> with these cards the DCF's hit rate goes from {pct(core.dcf.rate)} ({core.dcf.hits}/{core.dcf.n})
              to {pct(s47.dcf.rate)} ({s47.dcf.hits}/{s47.dcf.n}), still not significant against a coin flip (p = {p3(s47.dcf.p_vs_coin)}).
              The gap in average excess return between "undervalued" and "overvalued" goes from {pct(core.spread, 1, true)} to{" "}
              {pct(s47.spread, 1, true)}, with permutation p = {p3(s47.permutation_p)}
              {s47.permutation_p < 0.05 ? ", which looks significant." : ", not significant."}
            </p>
            <div className="callout">
              <b>{s47.permutation_p < 0.05 && s47.without_most_extreme.permutation_p >= 0.05 ? "But it rests on one card." : "One card moves it a lot."}</b> Drop {s47.without_most_extreme.dropped} (DCF said "{s47.without_most_extreme.dropped_dcf_says}",
              and the stock beat SPY by {pct(s47.without_most_extreme.dropped_excess, 1, true)}) and the gap falls to{" "}
              {pct(s47.without_most_extreme.spread, 1, true)} with permutation p = {p3(s47.without_most_extreme.permutation_p)}.
              {" "}{(() => {
                const sc = d.survivorship_cards.find((c) => c.ticker === s47.without_most_extreme.dropped);
                const shift = `${((s47.spread - s47.without_most_extreme.spread) * 100).toFixed(1)} percentage points`;
                return sc
                  ? <>One 12-month rebound in a company that returned {pct(sc.long_run.stock_total_return, 0, true)} over the decade shifts the gap by {shift}. </>
                  : <>That single card shifts the gap by {shift}. </>;
              })()}We don't trust it either way.
            </div>
          </>
        )}
        <p className="small muted">
          Survivorship isn't the same as "we only picked winners". Over 2015–2024 only {lr.beat_spy} of the {lr.n} original
          companies beat SPY ({pct(lr.spy_2015_2024, 1, true)}); the median returned {pct(lr.median_stock, 1, true)} and the worst
          was {lr.worst.ticker} at {pct(lr.worst.stock, 1, true)}. The bias is that the outright disasters are missing, so the
          worst outcomes a DCF should warn about are under-represented.
        </p>
        {d.skipped_when_building.length > 0 && (
          <p className="small muted">
            A second, quieter filter: {d.skipped_when_building.length} companies were dropped while building the deck because a
            required SEC field was missing ({d.skipped_when_building.map((x) => x.ticker).join(", ")}). That is a data-availability
            bias, and it cuts both ways: it removed{" "}
            {d.skipped_when_building.filter((x) => x.return_2015_2024 !== null).map((x) => `${x.ticker} (${pct(x.return_2015_2024, 0, true)})`).join(", ")}{" "}
            over 2015–2024, while the best company left in the deck, {lr.best.ticker}, returned {pct(lr.best.stock, 0, true)}.
          </p>
        )}
        {d.expansion_meta?.skipped?.length > 0 && (
          <p className="small muted">
            The expansion skipped another {d.expansion_meta.skipped.length} candidates for the same kind of reason (no SEC ticker
            match, no price history, a required field missing or an identity check failing):{" "}
            {d.expansion_meta.skipped.map((x) => x.ticker).join(", ")}. Each reason is logged in the data file.
          </p>
        )}
      </section>

      <section className="panel">
        <h3>3. Sector and year balance</h3>
        <div className="two-col">
          <div>
            <p>
              The original {d.n_original} cards were spread unevenly
              ({Object.entries(d.sectors_original).map(([k, n]) => `${k} ${n}`).join(", ")}; Real Estate had none).
              The expansion targeted {d.expansion_meta?.sector_target} cards in each of the 11 GICS sectors, so the
              {" "}{d.n_core} core cards now run from {Math.min(...Object.values(d.sectors))} to {Math.max(...Object.values(d.sectors))} per sector.
            </p>
            <ul className="reasons small">
              <li>Sectors move together. If a sector had a great year, several cards win or lose at once, which shrinks the
                effective sample below {d.n_core}.</li>
              <li>Per-sector hit rates are now reported on <a href="#dcf-test">Does the DCF work?</a>, but with about
                {" "}{Math.max(...Object.values(d.sectors))} cards each a single card moves a sector's rate by about
                {" "}{Math.round(100 / Math.max(...Object.values(d.sectors)))} percentage points. They are descriptive, not evidence.</li>
              <li>Model mix: {Object.entries(d.model_mix).map(([k, n]) => `${k} ${n}`).join(", ")}.</li>
            </ul>
            <p className="small muted">
              Decision dates ({d.decision_date_range[0]} to {d.decision_date_range[1]}) by year:{" "}
              {Object.entries(d.years).map(([y, n]) => `${y}: ${n}`).join(", ")}. Before the expansion the deck covered only{" "}
              {Object.keys(d.years_original)[0]}–{Object.keys(d.years_original).slice(-1)[0]}.
            </p>
          </div>
          <div className="chart"><SectorChart sectors={d.sectors} n={d.n_core} /></div>
        </div>
        <details>
          <summary className="small">Cards by sector and decision year</summary>
          <div className="table-wrap">
            <table className="data-table tiny-table">
              <thead><tr><th>Sector</th>{Object.keys(d.years).map((y) => <th key={y} className="num">{y.slice(2)}</th>)}</tr></thead>
              <tbody>
                {Object.entries(d.sector_year).map(([sec, ys]) => (
                  <tr key={sec}><td>{sec}</td>{Object.keys(d.years).map((y) => <td key={y} className="num">{ys[y] || ""}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section className="panel">
        <h3>4. Why a DCF is a poor fit for banks, and what the app does instead</h3>
        <p>
          The deck now has {d.financials_in_deck.length} Financials cards. {d.financials_in_deck.filter((f) => f.model === "financials").length} of
          them (banks, insurers, brokers) are valued with a justified price-to-book model, P/B = (ROE − g) / (r − g), with a two-stage
          dividend-discount model as a cross-check:{" "}
          {d.financials_in_deck.filter((f) => f.model === "financials").map((f) => f.ticker).join(", ")}.
          {" "}{d.financials_in_deck.filter((f) => f.model !== "financials").map((f) => f.ticker).join(", ")} {d.financials_in_deck.filter((f) => f.model !== "financials").length === 1 ? "is a payment network and keeps" : "are payment networks and keep"} the FCF DCF.
          The regular FCF DCF goes wrong for banks for clear reasons:
        </p>
        <ul className="reasons">
          <li><b>Debt is the raw material, not financing.</b> A bank borrows (deposits, bonds) in order to lend. Subtracting
            "net debt" from enterprise value, as the app does, treats the bank's main business as a liability to pay off.
            {bank && <> For {bank.ticker} the SEC data gives total debt of {money(bank.total_debt)} and cash of {money(bank.cash)}.</>}</li>
          <li><b>Free cash flow is not meaningful.</b> Operating cash flow swings with loan growth and trading positions, and
            banks report no capital-expenditure line under the standard tags.
            {bank && <> The SEC data has no FCF for {bank.ticker}; Learn falls back to Yahoo, which shows {money(bank.yahoo_fcf)} for
              the year ending {bank.yahoo_fcf_date}, on revenue of {money(bank.revenue)}. Projecting that forward would give a negative
              value, which tells you the model doesn't fit, not that the bank is worthless.</>}</li>
          <li><b>What analysts use instead</b> (and what the app now uses): price-to-book against return on equity and a
            dividend-discount model. Both start from equity and the cost of equity, not from FCF and WACC. The P/B inputs are
            book value, net income and dividends from the same SEC filings; ROE is net income over average equity.</li>
        </ul>
        {bank && bank.notes.length > 0 && (
          <p className="small muted">Learn shows this warning for {bank.ticker}: "{bank.notes.join(" ")}"</p>
        )}
      </section>

      <section className="panel">
        <h3>5. Other limitations</h3>
        <ul className="reasons">
          <li><b>One-year horizon.</b> A DCF estimates value over decades; one year of returns is mostly noise. A fair test
            would need 3–5 year holding periods and far more cards.</li>
          <li><b>Overlapping windows.</b> {core ? `${core.overlapping_window_pairs} of ${core.total_pairs}` : "Many"} card pairs share
            part of their 12-month window, so outcomes are correlated and the true sample is smaller than it looks.</li>
          <li><b>Default assumptions come from each company's own history,</b> so a company with a few bad years (negative FCF)
            gets a low or negative fair value even if those years were investments.</li>
          <li><b>REITs.</b> Property purchases and development are reported under several different XBRL tags. The app adds
            the two most common ones to capex, but a REIT's FCF still depends on which tag it used, so treat REIT DCFs with care.
            Learn mode offers a "normalized margin" option (the median of the last five years) when recent FCF is negative,
            with a warning that it is an assumption.</li>
          <li><b>Shorter beta history for early cards.</b> Price data starts in 2009, so for 2012–13 cards the CAPM beta uses
            fewer than the usual 60 monthly returns (at least 24 are required).</li>
          <li><b>Data definitions.</b> Debt excludes leases and shares are diluted weighted-average shares; both are explained
            on <a href="#verify">How we verified the data</a>.</li>
        </ul>
      </section>
    </div>
  );
}
