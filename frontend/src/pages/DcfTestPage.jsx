import React from "react";
import Plot from "../components/Plot.jsx";
import { useResearch } from "../components/research.js";
import { pct, price } from "../format.js";
import SectorYearStats from "../components/SectorYearStats.jsx";

const NAVY = "#0b2545";
const GRAY = "#9aa6b8";
const GREEN = "#15803d";
const RED = "#b91c1c";
const p3 = (p) => (p < 0.001 ? "< 0.001" : p.toFixed(3));
const layoutBase = {
  autosize: true,
  paper_bgcolor: "rgba(0,0,0,0)",
  plot_bgcolor: "rgba(0,0,0,0)",
  font: { family: "Inter, system-ui, sans-serif", color: "#24324a", size: 12 },
};

function HitRateChart({ s }) {
  const narrow = typeof window !== "undefined" && window.innerWidth < 640;
  const rows = [
    ["Coin flip", { rate: 0.5, ci95: null }, "#c3ccd9"],
    [narrow ? "Momentum" : "Last year's winners (momentum)", s.momentum, "#c3ccd9"],
    [narrow ? 'Always "beats"' : 'Always "beats SPY"', s.always_beats_spy, "#c3ccd9"],
    [narrow ? 'Always "won\'t"' : 'Always "won\'t beat SPY"', s.never_beats_spy, "#8fb3d9"],
    [narrow ? "Default DCF" : "App's default DCF", s.dcf, NAVY],
  ];
  return (
    <Plot
      data={[
        {
          type: "bar",
          orientation: "h",
          y: rows.map((r) => r[0]),
          x: rows.map((r) => r[1].rate),
          marker: { color: rows.map((r) => r[2]) },
          error_x: {
            type: "data",
            symmetric: false,
            array: rows.map((r) => (r[1].ci95 ? r[1].ci95[1] - r[1].rate : 0)),
            arrayminus: rows.map((r) => (r[1].ci95 ? r[1].rate - r[1].ci95[0] : 0)),
            color: "#5d6b82",
            thickness: 1.2,
          },
          hovertemplate: "%{y}: %{x:.1%}<extra></extra>",
        },
      ]}
      layout={{
        ...layoutBase,
        height: 280,
        margin: { l: narrow ? 104 : 200, r: narrow ? 8 : 20, t: 10, b: 40 },
        xaxis: { range: [0, 1], tickformat: ".0%", title: { text: narrow ? "Hit rate (lines = 95% CI)" : "Hit rate (lines = 95% confidence interval)" }, fixedrange: true },
        yaxis: { fixedrange: true, automargin: true },
        shapes: [{ type: "line", x0: 0.5, x1: 0.5, y0: 0, y1: 1, yref: "paper", line: { color: RED, dash: "dot", width: 1.5 } }],
        // labels sit just past each confidence interval so they never overlap it
        annotations: rows.map((r) => ({
          x: (r[1].ci95 ? r[1].ci95[1] : r[1].rate) + 0.015,
          y: r[0],
          xanchor: "left",
          showarrow: false,
          font: { size: 12, color: "#24324a" },
          text: r[1].hits !== undefined && !narrow ? `${pct(r[1].rate)} (${r[1].hits}/${r[1].n})` : pct(r[1].rate),
        })),
      }}
      config={{ displayModeBar: false, responsive: true }}
      useResizeHandler
      style={{ width: "100%" }}
    />
  );
}

function Scatter({ rows }) {
  const CLIP_LO = -1;
  const CLIP_HI = 1.2;
  const x = rows.map((r) => Math.max(CLIP_LO, Math.min(CLIP_HI, r.upside)));
  return (
    <Plot
      data={["undervalued", "overvalued"].map((v) => {
        const idx = rows.map((r, i) => (r.dcf_says === v ? i : -1)).filter((i) => i >= 0);
        return {
          type: "scatter",
          mode: "markers+text",
          name: v === "undervalued" ? "DCF: undervalued" : "DCF: overvalued",
          x: idx.map((i) => x[i]),
          y: idx.map((i) => rows[i].excess_return),
          text: idx.map((i) => rows[i].ticker),
          textposition: "top center",
          textfont: { size: 9, color: "#5d6b82" },
          marker: { size: 9, color: v === "undervalued" ? NAVY : GRAY, line: { color: "#fff", width: 1 } },
          customdata: idx.map((i) => [rows[i].upside, rows[i].decision_date]),
          hovertemplate: "%{text} (%{customdata[1]})<br>DCF upside %{customdata[0]:.0%}<br>Excess vs SPY %{y:.1%}<extra></extra>",
        };
      })}
      layout={{
        ...layoutBase,
        height: 420,
        margin: { l: 56, r: 16, t: 10, b: 70 },
        xaxis: { title: { text: "DCF median vs price (upside), clipped at -100% / +120%" }, tickformat: ".0%", zeroline: false, fixedrange: true },
        yaxis: { title: { text: "Next-12-month return minus SPY" }, tickformat: ".0%", zeroline: false, fixedrange: true },
        shapes: [
          { type: "line", x0: 0, x1: 0, y0: 0, y1: 1, yref: "paper", line: { color: NAVY, width: 1 } },
          { type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: NAVY, width: 1 } },
        ],
        legend: { orientation: "h", y: -0.22, x: 0 },
      }}
      config={{ displayModeBar: false, responsive: true }}
      useResizeHandler
      style={{ width: "100%" }}
    />
  );
}

function Verdict({ s }) {
  const d = s.dcf;
  const sig = d.p_vs_coin < 0.05;
  const beatsNever = d.hits > s.never_beats_spy.hits;
  return (
    <div className="verdict-box">
      <b>Short answer: {sig ? "there is a statistically significant signal." : "not convincingly."}</b>{" "}
      The DCF was right on {d.hits} of {d.n} cards ({pct(d.rate)}). That is {pct(d.rate - 0.5, 1, true)} vs a coin flip, but
      the 95% confidence interval runs from {pct(d.ci95[0])} to {pct(d.ci95[1])} and p = {p3(d.p_vs_coin)}, so with{" "}
      {d.n} cards it is statistically indistinguishable from guessing. It called {s.n_overvalued} of {d.n} stocks overvalued,
      so it mostly bet against stocks, and a rule that <em>always</em> says "won't beat SPY" scores{" "}
      {s.never_beats_spy.hits}/{d.n} ({pct(s.never_beats_spy.rate)}). The DCF {beatsNever ? `beats that by only ${d.hits - s.never_beats_spy.hits} card(s)` : "does not beat that"}.
    </div>
  );
}

function CapmAndMultiples({ base }) {
  const { data } = useResearch("backtest_capm");
  if (!data) return null;
  const c = data.summary;
  const fr = c.without_most_extreme;
  const dis = base.disagreements;
  const disC = c.disagreements;
  return (
    <section className="panel">
      <h3>Class-topic upgrades: CAPM WACC and peer multiples</h3>
      <div>
        <div>
          <h4>Replacing the generic 7–10% WACC with CAPM</h4>
          <p className="small">
            Each card now gets its own WACC from the Treasury yield on its date, a 5-year beta, the company's cost of debt, tax
            rate and capital structure (shown step by step in "Analyze it").
          </p>
          <div className="table-wrap"><table className="data-table">
            <thead><tr><th></th><th className="num">7–10% WACC</th><th className="num">CAPM WACC</th></tr></thead>
            <tbody>
              <tr><td>Called undervalued</td><td className="num">{base.n_undervalued}/{base.n}</td><td className="num">{c.n_undervalued}/{c.n}</td></tr>
              <tr><td>Median DCF upside</td><td className="num">{pct(base.median_upside, 1, true)}</td><td className="num">{pct(c.median_upside, 1, true)}</td></tr>
              <tr><td>Hit rate</td><td className="num">{pct(base.dcf.rate)} (p {p3(base.dcf.p_vs_coin)})</td><td className="num">{pct(c.dcf.rate)} (p {p3(c.dcf.p_vs_coin)})</td></tr>
              <tr><td>Spearman ρ (p)</td><td className="num">{base.spearman_rho.toFixed(2)} ({p3(base.spearman_p)})</td><td className="num">{c.spearman_rho.toFixed(2)} ({p3(c.spearman_p)})</td></tr>
              <tr><td>Undervalued minus overvalued, avg excess return</td><td className="num">{pct(base.spread, 1, true)} (perm. p {p3(base.permutation_p)})</td><td className="num">{pct(c.spread, 1, true)} (perm. p {p3(c.permutation_p)})</td></tr>
            </tbody>
          </table></div>
          <p className="small">
            CAPM {Math.abs(c.median_upside) < Math.abs(base.median_upside) ? "reduces the pessimism" : "does not reduce the pessimism"} (the median card goes from {pct(base.median_upside, 0, true)} to {pct(c.median_upside, 0, true)}),
            because the 10-year Treasury yield on these dates ran from {pct(c.capm_stats.rf_min, 2)} to {pct(c.capm_stats.rf_max, 2)} and the
            median beta was {c.capm_stats.median_beta.toFixed(2)}, which puts the median CAPM WACC at {pct(c.capm_stats.median_wacc, 2)}{" "}
            ({c.capm_stats.below_7pct} of {c.n} below 7%). The rank correlation between DCF
            upside and next-year excess return {c.spearman_p < 0.05 ? <>becomes significant (p = {p3(c.spearman_p)})</> : <>is p = {p3(c.spearman_p)}</>}
            {fr && <> (p = {p3(fr.spearman_p)} without {fr.dropped})</>}. The hit rate itself is {c.dcf.p_vs_coin < 0.05 ? "significantly different from" : "still not distinguishable from"} a
            coin flip.
          </p>
          <p className="small callout callout-warn">
            <b>A judgement call is doing real work.</b> On {c.capm_stats.floored.length} of {c.n} cards the CAPM range dipped below 5%, too close to the 1.5–3% terminal growth for the
            model to behave, so we floored it at 5%. Without that floor those fair values would be much higher.
            <span className="tiny muted"> Floored: {c.capm_stats.floored.join(", ")}.</span>
          </p>
          <p className="small callout callout-warn">
            <b>Many tests, few cards.</b> We ran four setups and several tests on each, so one p below 0.05 would not be
            surprising by chance alone. Here the rank correlation has p = {p3(c.spearman_p)} and the gap in average returns has
            perm. p = {p3(c.permutation_p)}{c.spearman_p >= 0.05 && c.permutation_p >= 0.05 ? ": neither is significant." : "."} See the out-of-sample check below for whether the earlier 43-card result held up.
          </p>
        </div>
        <div style={{ marginTop: 18 }}>
          <h4>DCF vs multiples</h4>
          <p className="small">{c.multiples_rule}</p>
          <div className="table-wrap"><table className="data-table">
            <thead><tr><th></th><th className="num">Hits</th><th className="num">Rate</th></tr></thead>
            <tbody>
              <tr><td>Peer multiples</td><td className="num">{c.multiples.hits}/{c.multiples.n}</td><td className="num">{pct(c.multiples.rate)}</td></tr>
              <tr><td>DCF, 7–10% WACC</td><td className="num">{base.dcf.hits}/{base.dcf.n}</td><td className="num">{pct(base.dcf.rate)}</td></tr>
              <tr><td>DCF, CAPM WACC</td><td className="num">{c.dcf.hits}/{c.dcf.n}</td><td className="num">{pct(c.dcf.rate)}</td></tr>
              {c.when_agree && <tr><td>CAPM DCF when multiples agree</td><td className="num">{c.when_agree.hits}/{c.when_agree.n}</td><td className="num">{pct(c.when_agree.rate)}</td></tr>}
            </tbody>
          </table></div>
          <p className="small">
            <b>When they disagree</b>, who was right? With the 7–10% WACC the two methods disagreed on {dis.n} of {dis.of} cards:
            DCF right {dis.dcf_right}, multiples right {dis.multiples_right}. With CAPM they disagreed on {disC.n}: DCF right{" "}
            {disC.dcf_right}, multiples right {disC.multiples_right}.
          </p>
          <p className="small muted">
            Multiples called {c.multiples_n_undervalued} of {c.multiples.n} cards undervalued and did no better than a coin flip here
            ({pct(c.multiples.rate)}, p {p3(c.multiples.p_vs_coin)}). Cheap relative to peers was not a useful 12-month signal in this sample.
            Peer groups are small (same-sector companies from our list), so treat this as illustrative.
          </p>
        </div>
      </div>
    </section>
  );
}

function OutOfSample({ s }) {
  const { data } = useResearch("backtest_capm");
  if (!s.original_cards || !s.expansion_cards) return null;
  const c = data?.summary;
  const rows = [
    ["Default DCF, original 43", s.original_cards, s.original_cards_tests],
    ["Default DCF, new cards", s.expansion_cards, s.expansion_cards_tests],
    ...(c?.original_cards ? [["CAPM DCF, original 43", c.original_cards, c.original_cards_tests],
      ["CAPM DCF, new cards", c.expansion_cards, c.expansion_cards_tests]] : []),
  ];
  const held = c?.original_cards_tests && c?.expansion_cards_tests;
  return (
    <section className="panel">
      <h3>Out-of-sample check: did the first 43 cards' result hold up?</h3>
      <p className="small">
        The first version of this page used 43 cards. The new cards were picked by a fixed rule (sector targets, years spread
        2012–2025, seeded order) after the model was frozen, so they are a fair test of anything the first 43 suggested.
      </p>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Sample</th><th className="num">Hits</th><th className="num">Hit rate</th><th className="num">p vs coin</th><th className="num">Spearman ρ (p)</th></tr></thead>
        <tbody>
          {rows.map(([label, h, t]) => (
            <tr key={label}>
              <td>{label}</td>
              <td className="num">{h.hits}/{h.n}</td>
              <td className="num">{pct(h.rate)}</td>
              <td className="num">{p3(h.p_vs_coin)}</td>
              <td className="num">{t ? `${t.spearman_rho.toFixed(2)} (${p3(t.spearman_p)})` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {held && (
        <p className="small">
          {c.original_cards_tests.spearman_p < 0.05 && c.expansion_cards_tests.spearman_p >= 0.05 ? (
            <>On the original 43 cards the CAPM DCF's ranking was significantly related to next-year excess return
            (ρ = {c.original_cards_tests.spearman_rho.toFixed(2)}, p = {p3(c.original_cards_tests.spearman_p)}). On the {c.expansion_cards_tests.n} new
            cards it was not (ρ = {c.expansion_cards_tests.spearman_rho.toFixed(2)}, p = {p3(c.expansion_cards_tests.spearman_p)}). <b>The earlier
            result did not replicate</b>, which is what you would expect if it was a chance finding.</>
          ) : (
            <>Rank correlation on the new cards: default ρ = {s.expansion_cards_tests.spearman_rho.toFixed(2)} (p = {p3(s.expansion_cards_tests.spearman_p)}),
            CAPM ρ = {c.expansion_cards_tests.spearman_rho.toFixed(2)} (p = {p3(c.expansion_cards_tests.spearman_p)}).</>
          )}
        </p>
      )}
    </section>
  );
}

function CompareVariant({ name, label, base }) {
  const { data } = useResearch(name);
  if (!data) return null;
  const s = data.summary;
  return (
    <tr>
      <td>{label}</td>
      <td className="num">{s.n}</td>
      <td className="num">{s.dcf.hits}/{s.dcf.n} ({pct(s.dcf.rate)})</td>
      <td className="num">{p3(s.dcf.p_vs_coin)}</td>
      <td className="num">{s.n_undervalued} / {s.n_overvalued}</td>
      <td className="num">{pct(s.spread, 1, true)}</td>
      <td className="num">{s.spearman_rho.toFixed(2)} ({p3(s.spearman_p)})</td>
      <td className="num">{s.without_most_extreme ? `${p3(s.without_most_extreme.permutation_p)} (drop ${s.without_most_extreme.dropped})` : "—"}</td>
    </tr>
  );
}

export default function DcfTestPage() {
  const { data, missing, loading } = useResearch("backtest");
  if (loading) return <div className="page"><div className="loading">Loading the backtest…</div></div>;
  if (missing) return <div className="page"><div className="alert alert-error">Backtest results not found. Run <code>python backtest.py</code> in the backend folder.</div></div>;
  const { summary: s, rows } = data;
  const negFair = rows.filter((r) => r.dcf_median < 0);
  return (
    <div className="page research">
      <div className="page-head">
        <h1>Does the DCF work?</h1>
        <p className="lead">
          We ran the app's own "Analyze it" DCF, with its default assumptions, on all {s.n} Play cards using only data filed
          before each decision date ({s.decision_date_range?.[0]} to {s.decision_date_range?.[1]}). Then we checked whether its verdict
          matched what the stock actually did against SPY over the next 12 months.
        </p>
        {s.frozen_defaults && (
          <p className="small muted">
            Model defaults were frozen at commit <code>{s.frozen_defaults.model_commit.slice(0, 7)}</code> before the deck was expanded
            from 43 to {s.n} cards; the backtest refuses to run if the model code changes. Nothing was tuned to improve this result.
          </p>
        )}
      </div>
      <Verdict s={s} />

      <section className="panel">
        <h3>Hit rate vs simple baselines</h3>
        <p className="small muted">{s.rule}</p>
        <div className="chart"><HitRateChart s={s} /></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Rule</th><th className="num">Hits</th><th className="num">Hit rate</th><th className="num">95% CI</th><th className="num">p vs coin flip</th></tr>
            </thead>
            <tbody>
              {[
                ["App's default DCF", s.dcf],
                ['Always "beats SPY"', s.always_beats_spy],
                ['Always "won\'t beat SPY"', s.never_beats_spy],
                ["Buy last year's winners (12-mo return > SPY's)", s.momentum],
                ...(s.multiples ? [["Peer multiples (EV/EBITDA vs same-sector peers)", s.multiples]] : []),
              ].map(([label, h]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{h.hits}/{h.n}</td>
                  <td className="num">{pct(h.rate)}</td>
                  <td className="num">{pct(h.ci95[0])}–{pct(h.ci95[1])}</td>
                  <td className="num">{p3(h.p_vs_coin)}</td>
                </tr>
              ))}
              <tr><td>Coin flip</td><td className="num">—</td><td className="num">50.0%</td><td className="num">—</td><td className="num">—</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <SectorYearStats s={s} />
      <OutOfSample s={s} />

      <div className="two-col">
        <section className="panel">
          <h3>Average excess return by DCF verdict</h3>
          <div className="table-wrap"><table className="data-table">
            <thead><tr><th>DCF said</th><th className="num">Cards</th><th className="num">Avg vs SPY</th><th className="num">Median vs SPY</th></tr></thead>
            <tbody>
              <tr><td>Undervalued</td><td className="num">{s.n_undervalued}</td><td className="num">{pct(s.avg_excess_undervalued, 1, true)}</td><td className="num">{pct(s.median_excess_undervalued, 1, true)}</td></tr>
              <tr><td>Overvalued</td><td className="num">{s.n_overvalued}</td><td className="num">{pct(s.avg_excess_overvalued, 1, true)}</td><td className="num">{pct(s.median_excess_overvalued, 1, true)}</td></tr>
              <tr className="row-sum"><td>Difference</td><td></td><td className="num">{pct(s.spread, 1, true)}</td><td></td></tr>
            </tbody>
          </table></div>
          <p className="small">
            The "undervalued" picks did {s.spread > 0 ? "better" : "worse"} on average{s.spread > 0 ? ", which is the right direction" : ""}.
            {s.welch_p < 0.05 ? " The gap is statistically significant" : " But the gap is not statistically significant"}: Welch t-test p = {p3(s.welch_p)}, permutation test p = {p3(s.permutation_p)}. Only{" "}
            {s.n_undervalued} cards were in the undervalued group, so a single stock can swing its average
            {s.without_most_extreme && <> (without {s.without_most_extreme.dropped} the gap is {pct(s.without_most_extreme.spread, 1, true)})</>}.
          </p>
        </section>
        <section className="panel">
          <h3>Is n = {s.n} enough?</h3>
          <ul className="small tight">
            <li>To beat a coin flip at the usual 5% level, the DCF would need at least <b>{s.min_hits_for_significance}/{s.n}</b> hits. It got {s.dcf.hits}.</li>
            <li>Rank correlation between DCF upside and excess return: Spearman ρ = {s.spearman_rho.toFixed(2)} (p = {p3(s.spearman_p)}). {s.spearman_p < 0.05 ? "Positive and significant at the 5% level." : `${s.spearman_rho > 0 ? "Weakly positive" : "Not positive"}, not significant.`}</li>
            <li>The cards are not fully independent: {s.overlapping_window_pairs} of {s.total_pairs} pairs of cards have 12-month windows that overlap, so they share the same market swings. The effective sample is smaller than {s.n}.</li>
            <li>{s.n_overvalued} of {s.n} "overvalued" calls means the result depends heavily on how many stocks happened to trail SPY ({s.n - Math.round(s.share_beat_spy * s.n)} of {s.n} did).</li>
          </ul>
        </section>
      </div>

      <section className="panel">
        <h3>DCF upside vs what happened</h3>
        <p className="small muted">
          Each dot is a card. Hits are in the top-right (undervalued, beat SPY) and bottom-left (overvalued, trailed SPY) quadrants.
        </p>
        <div className="chart"><Scatter rows={rows} /></div>
      </section>

      <section className="panel">
        <h3>{s.dcf.p_vs_coin < 0.05 ? "Caveats" : "Why the result is weak: likely reasons"}</h3>
        <ol className="small reasons">
          <li>
            <b>Systematic pessimism from the default ranges.</b> The median card's DCF value was {pct(s.median_upside, 0, true)} vs its price.
            A fixed 7–10% WACC and a 1.5–3% terminal growth rate value most large, high-quality companies below where the market priced them.
            The model mostly measures how far a stock sits from "average" assumptions, not whether it is mispriced.
          </li>
          <li>
            <b>One year is short.</b> A DCF estimates long-run value. Over 12 months prices are driven mostly by news, earnings surprises and
            market moves (COVID in 2020, rate hikes in 2022), not by convergence to fair value.
          </li>
          <li>
            <b>Input sensitivity.</b> Small changes in WACC or terminal growth move fair value by tens of percent (see the tornado chart in
            Learn mode). The default ranges are generic, not a researched view of each company.
          </li>
          <li>
            <b>The market already prices public information.</b> Every input here comes from public filings the market has already digested.
            A model fed only those numbers should not be expected to beat the market reliably. That is what the efficient-market idea predicts.
          </li>
          <li>
            <b>The model breaks for some business types.</b> {negFair.length} card(s) got a <em>negative</em> median fair value
            ({negFair.map((r) => r.ticker).join(", ")}) because recent free cash flow was negative or thin (heavy investment, a utility's
            capex, an energy downturn, a REIT whose property spending sits in capex). A constant-margin FCF model can't value those
            sensibly. Banks, insurers and brokers now use the justified P/B model instead ({s.by_model?.financials?.n ?? 0} cards).
          </li>
        </ol>
      </section>

      <CapmAndMultiples base={s} />

      <section className="panel">
        <h3>Robustness: does the answer change with different choices?</h3>
        <p className="small muted">Same test, different setups. Rows appear once their backtest has been run.</p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Setup</th><th className="num">Cards</th><th className="num">DCF hits</th><th className="num">p vs coin</th><th className="num">Under / over</th><th className="num">Spread</th><th className="num">Spearman ρ (p)</th><th className="num">Permutation p without most extreme card</th></tr>
            </thead>
            <tbody>
              <CompareVariant name="backtest" label="Default ranges (WACC 7–10%)" />
              <CompareVariant name="backtest_capm" label="CAPM-based WACC per company" />
              <CompareVariant name="backtest_all" label="Default ranges + survivorship cards" />
              <CompareVariant name="backtest_capm_all" label="CAPM WACC + survivorship cards" />
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h3>The game's own rules</h3>
        <p className="small">
          The game scores Buy / Hold / Sell with a ±5-point band. A player who simply followed the DCF (Buy if P(undervalued) ≥ 60%,
          Sell if ≤ 40%, else Hold) would have been right on {pct(s.game_rules.dcf_player)} of these cards. For comparison:
          always Buy {pct(s.game_rules.always_buy)}, always Sell {pct(s.game_rules.always_sell)}, always Hold {pct(s.game_rules.always_hold)},
          momentum {pct(s.game_rules.momentum_player)}, random guessing {pct(s.game_rules.random_expected)} expected. Right answers across the
          {" "}{s.n} cards: {s.game_rules.correct_call_mix.buy} Buy, {s.game_rules.correct_call_mix.hold} Hold, {s.game_rules.correct_call_mix.sell} Sell.
        </p>
      </section>

      <details className="panel">
        <summary>Every card ({rows.length})</summary>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Card</th><th>Date</th><th className="num">Price</th><th className="num">DCF median</th><th className="num">P(under)</th><th>DCF said</th><th className="num">vs SPY</th><th>Hit</th></tr>
            </thead>
            <tbody>
              {[...rows].sort((a, b) => b.upside - a.upside).map((r) => (
                <tr key={r.id}>
                  <td><b>{r.ticker}</b> <span className="muted small">{r.sector}</span></td>
                  <td className="small">{r.decision_date}</td>
                  <td className="num">{price(r.price)}</td>
                  <td className="num">{price(r.dcf_median)}</td>
                  <td className="num">{pct(r.prob_undervalued, 0)}</td>
                  <td>{r.dcf_says}</td>
                  <td className={`num ${r.excess_return >= 0 ? "pos-text" : "neg-text"}`}>{pct(r.excess_return, 1, true)}</td>
                  <td>{r.dcf_hit ? "✓" : "✗"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tiny muted">Generated by backend/backtest.py (10,000 simulations per card, fixed random seed per card so results reproduce).</p>
      </details>
    </div>
  );
}
