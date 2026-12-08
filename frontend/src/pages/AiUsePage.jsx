import React from "react";
import { useResearch } from "../components/research.js";
import { money, pct } from "../format.js";

const BUGS = [
  // [what went wrong, how it was caught, how it was fixed, category]
  ["Oracle's card showed $0 of debt.",
    "Comparing the app's value with the number printed in Oracle's 10-Q (How we verified the data).",
    "Oracle tags its borrowings as notes payable; added those tags and ignored a stray LongTermDebt = 0.", "Bad number", "oracle"],
  ["Meta's 2020 card used cash and equity from its 2013 balance sheet.",
    "Same filing comparison: the app's balance-sheet date was 7 years older than the filing it should have used.",
    "If the last debt line is much older than the latest balance sheet, use the latest balance sheet and record debt as 0.", "Bad number", "meta"],
  ["Apple's debt was taken from 2015 on a 2022 card.",
    "Reading the Data check page, which shows every value's date next to the decision date.",
    "The balance-sheet lookup stopped at the first tag it found; it now picks the latest date across all tags.", "Bad number"],
  ["Air Products showed a debt-to-equity of 0.05.",
    "The ratio looked implausible for an industrial-gas company with large borrowings, so we checked the inputs.",
    "A 10-Q omitted one debt tag; debt is now anchored on the latest date that reports long-term debt.", "Bad number"],
  ["Exxon Mobil could not be loaded.",
    "Missing data while building the deck.",
    "SEC's ticker list points XOM to a newer registrant; the original CIK is now set by hand (it is still skipped for missing share counts).", "Data pipeline"],
  ["The default DCF called 36 of 43 stocks overvalued (median −35%).",
    "The backtest: its 55.8% hit rate barely beat a rule that always says 'won't beat SPY'.",
    "The generic 7–10% WACC was the AI's choice, not a researched input. Replaced by a CAPM WACC per company, which brought the median to about −4%.", "Weak output", "pess"],
  ["Three cards got a negative fair value (NFLX, DUK, CVX).",
    "Backtest table sorted by DCF value.",
    "Not fixed. It is a real limit of a constant-margin FCF model for companies with negative FCF years, and it is explained on the backtest and biases pages.", "Weak output"],
  ["Adding the survivorship cards made the result look significant (p = 0.046).",
    "A fragility check that drops the most extreme card and re-runs the tests.",
    "Reported as resting on one card (Macy's): without it p = 0.35. The check now runs on every backtest.", "Weak output"],
  ["The 47-card backtest overwrote the main 43-card results file.",
    "The expected backtest_all.json file was missing, which looked wrong.",
    "File naming fixed; both backtests re-run.", "Code bug"],
  ["The new beta calculation was flagged by the no-look-ahead check on 42 cards.",
    "The automatic validator (extended to the CAPM inputs).",
    "False alarm in the data, real bug in the label: pandas named the last partial month by its month-end date. The window now records the actual last trading day.", "Code bug"],
  ["The verification script read '$13.9 billion' from Mastercard's text instead of 13,861 from its table.",
    "The verification itself showed a 0.28% mismatch.",
    "When a number appears more than once, the most precise version is used.", "Code bug"],
  ["Several sentences on these pages stated facts that were not in our data (e.g. a typical 4–6% equity risk premium, 'NVIDIA was the decade's biggest winner', 'the DCF will call Oracle worthless', 'no strategy beats guessing').",
    "Re-reading each page against the rule 'every figure must come from the data, a filing or a calculation'.",
    "Removed, or replaced with computed numbers (e.g. NVIDIA +27,695% vs the deck's best +1,688%). The ERP is now labelled an assumption. AI-written prose is confident by default, and that is where unsupported claims slip in.", "Weak output"],
  ["The reveal sentence printed growth ranges as '-2.0%-33.3%'.",
    "Reading the card backs in an automated end-to-end test.", "Now written as '-2.0% to 33.3%'.", "UI bug"],
  ["On phones the card was taller than the screen while swipes captured touch, so parts could not be reached.",
    "Screenshots at phone size in the end-to-end test.", "Compact phone layout and scroll handling.", "UI bug"],
  ["The 'Blind mode' confirmation did nothing in the published web version.",
    "Testing the published page: the sandbox blocks browser pop-ups.", "Replaced the pop-up with a clear label.", "UI bug"],
];

const DECISIONS_USER = [
  ["Point-in-time rule", "Nothing shown before the reveal may use data from after the decision date, with a validation check that prints violations."],
  ["Learn and Play share one engine", "Same DCF and Monte Carlo (triangular low / most likely / high, 10,000 draws, terminal growth must stay below WACC)."],
  ["Defaults from the company's own history", "You asked for 'a sensible default range based on the company's own history'. The specific rule (min / median / max of past years, with caps) was the AI's."],
  ["Scoring rule", "Buy is right if the stock beats SPY by more than 5 points, Sell if it trails by more than 5, Hold otherwise; confidence 50–100% scales the points."],
  ["Random decision dates, 2015–2023", "One random date per company, never shown before the reveal."],
  ["Game design", "Swipe cards (right Buy, left Sell, up Hold), Analyze it, Blind mode, 10-card summary."],
  ["Verification and class topics", "The backtest, filing check, biases page, CAPM WACC, multiples and this page were your requests."],
];

const DECISIONS_AI = [
  ["SEC filings instead of Yahoo for history", "Yahoo only returns about 4 years of statements, too few for 2015 decision dates; SEC filings also carry the filing date, which the point-in-time rule needs."],
  ["Default assumption ranges", "Generic WACC 7–10% and terminal growth 1.5–3%; growth and margin caps. The WACC range turned out to be the main source of the DCF's pessimism."],
  ["Definitions", "Debt excludes lease liabilities; shares are diluted weighted-average shares; price is the raw close, not adjusted for later splits."],
  ["Point formula", "Right: +10 × confidence/50. Wrong: −10 × (confidence − 50)/50."],
  ["Backtest design", "'Undervalued' = more than 50% of simulations above price; the DCF game rule (buy ≥ 60%, sell ≤ 40%); the statistical tests."],
  ["CAPM choices", "5.0% equity risk premium (an assumption), 5-year monthly beta, Kd held between rf and rf + 6 points, WACC floored at 5% (this floor changed 13 of 43 cards), peer groups."],
  ["Survivorship cards", "Which companies to add (GE, Lumen, Kraft Heinz, Macy's), with random dates."],
];

export default function AiUsePage() {
  const v = useResearch("verification");
  const bt = useResearch("backtest");
  const btc = useResearch("backtest_capm");
  const bal = bt.data ? bt.data.summary : null;
  const fixes = v.data ? v.data.fixes : [];
  const fx = (t, f) => fixes.find((x) => x.ticker === t && x.field.startsWith(f));
  const orcl = fx("ORCL", "Total debt");
  const meta = fx("META", "Cash");

  const detail = (key) => {
    if (key === "oracle" && orcl) return ` (${money(orcl.before)} → ${money(orcl.after)})`;
    if (key === "meta" && meta) return ` (cash ${money(meta.before)} → ${money(meta.after)})`;
    if (key === "pess" && bal && btc.data) return ` (now ${btc.data.summary.n_undervalued} of ${btc.data.summary.n} undervalued, median ${pct(btc.data.summary.median_upside, 0, true)})`;
    return "";
  };

  return (
    <div className="page research">
      <div className="page-head">
        <h1>How AI was used</h1>
        <p className="lead">
          An AI coding assistant (Claude) wrote the code, ran the data pipeline and drafted the research pages. A person
          set the goals and rules and decided what counted as correct. Below: who decided what, and the mistakes that had
          to be caught along the way.
        </p>
      </div>

      <div className="two-col">
        <section className="panel">
          <h3>What the AI built</h3>
          <ul className="reasons small">
            <li><b>Engine</b> (engine.py and a JavaScript copy for the web version): the DCF, the Monte Carlo, the sensitivity analysis, plus unit tests checked against hand calculations.</li>
            <li><b>Data pipeline</b> (data.py, build_dataset.py): SEC filing lookups with filing dates, Yahoo prices, the 47-card deck and the no-look-ahead validator.</li>
            <li><b>Research scripts</b>: backtest.py, verify_filings.py, research_stats.py, capm.py.</li>
            <li><b>App</b>: the FastAPI backend, the React frontend (swipe cards, Analyze it, charts, these pages) and the static web version.</li>
            <li><b>Testing</b>: automated browser tests on desktop and phone sizes, and screenshot review.</li>
          </ul>
        </section>
        <section className="panel">
          <h3>What the person decided</h3>
          <ul className="reasons small">
            {DECISIONS_USER.map(([t, d]) => <li key={t}><b>{t}.</b> {d}</li>)}
          </ul>
          <div className="callout callout-warn small">
            <b>Correction:</b> the project brief lists "50/50 card balance" as a design decision, but it isn't in the original
            specifications and was never built. Cards were not balanced by outcome:{" "}
            {bal ? <>{Math.round(bal.share_beat_spy * bal.n)} of {bal.n} beat SPY over the next year, and the right answers split{" "}
              {bal.game_rules.correct_call_mix.buy} Buy / {bal.game_rules.correct_call_mix.hold} Hold / {bal.game_rules.correct_call_mix.sell} Sell.</> : "see the backtest page."}
            {" "}That imbalance matters: it is why "always Sell" scores well.
          </div>
        </section>
      </div>

      <section className="panel">
        <h3>Choices the AI made that a person should review</h3>
        <p className="small muted">These weren't in the specifications. They are reasonable defaults, but each one changes results.</p>
        <div className="table-wrap">
          <table className="data-table">
            <tbody>
              {DECISIONS_AI.map(([t, d]) => <tr key={t}><td><b>{t}</b></td><td className="small">{d}</td></tr>)}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h3>Mistakes caught and fixed</h3>
        <p className="small">
          AI-written code ran without errors and produced plausible-looking numbers. Most of the problems below were only found
          because something checked the output against an independent source: the SEC filing, a statistical baseline, an
          automated rule or a screenshot.
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Type</th><th>What went wrong</th><th>How it was caught</th><th>Fix</th></tr></thead>
            <tbody>
              {BUGS.map(([what, how, fix, cat, key]) => (
                <tr key={what}>
                  <td className="small"><span className={`tag tag-${cat.split(" ")[0].toLowerCase()}`}>{cat}</span></td>
                  <td className="small">{what}{key ? detail(key) : ""}</td>
                  <td className="small">{how}</td>
                  <td className="small">{fix}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h3>Lessons</h3>
        <ul className="reasons">
          <li><b>Plausible is not correct.</b> Oracle with $0 of debt and Meta with 2013 cash passed every automated check. Only comparing with the filing caught them.</li>
          <li><b>Automated checks catch whole classes of errors.</b> The no-look-ahead validator re-runs on every rebuild and flagged the beta-window labels within seconds.</li>
          <li><b>AI defaults are not neutral.</b> The generic WACC range quietly decided most of the backtest result until the CAPM change exposed it.</li>
          <li><b>AI text needs the same checking as AI numbers.</b> Several confident sentences had no source and were removed.</li>
          <li><b>A person still owns the conclusions.</b> Whether the DCF "works" is a judgement about evidence, and here the honest answer is "not convincingly".</li>
        </ul>
      </section>
    </div>
  );
}
