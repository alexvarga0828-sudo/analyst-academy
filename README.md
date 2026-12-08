# Analyst Academy

**Can a textbook DCF tell you which stocks will beat the market? I built a game to find out, then tested it honestly.**

Analyst Academy is a valuation learning app (React + FastAPI) with two modes on one valuation engine:

- **Learn**: type any ticker, see every input with its SEC filing, walk through a 5-year DCF (or a justified P/B model for banks and insurers), run 10,000 Monte Carlo simulations, and read a sensitivity heatmap and a football-field chart.
- **Play**: swipe cards. Each card is a real US large-cap on a secret date between 2012 and 2025, showing only what an investor could have known that day. Buy, Hold or Sell, then see what happened over the next 12 months versus SPY.

Every number in the app comes from a data file, an SEC filing, or a calculation the app shows. Numbers that could not be verified are labelled as unverified.

> Screenshots (add your own):
> `docs/screenshots/learn.png` (Learn: DCF walkthrough, heatmap, football field) ·
> `docs/screenshots/play.png` (swipe card and reveal) ·
> `docs/screenshots/research.png` (Does the DCF work? backtest page)

---

## Case study

### The problem

Valuation courses teach the DCF as *the* way to find mispriced stocks. Students rarely test that claim. I wanted a tool that (1) teaches the mechanics step by step with real filings and (2) checks, without hindsight, whether the method actually predicts which stocks beat the market.

### The approach

1. **Point-in-time data.** All fundamentals come from SEC EDGAR XBRL *company facts*, which store the date each value was filed. A card dated D only uses filings made before D. Prices are as-quoted that day (splits undone) so they line up with per-share data from the same filings. An automatic check runs after every rebuild: 3,075 values and 917 history rows across 157 cards, **0 look-ahead violations**; the closest filing was 2 days before its decision date (`frontend/public/research/biases.json`).
2. **One engine, two models.** FCF DCF with triangular Monte Carlo on growth, margin, WACC and terminal growth. Banks, insurers and brokers use a **justified P/B** model, P/B = (ROE − g)/(r − g) with r from CAPM, cross-checked with a two-stage dividend discount model; the payment networks V and MA stay on the DCF. CAPM WACC per card: 10-year Treasury on the date, 60-month beta, 5% equity risk premium (an assumption, labelled as one).
3. **A balanced, pre-registered sample.** The deck was expanded from 43 to **153 core cards, 13–14 in each of the 11 GICS sectors**, decision dates from 2012-04-02 to 2025-10-28, each with a full 12 months of outcome data. Four survivorship cards (GE, LUMN, KHC, M) are kept separate.
4. **Frozen model.** Before running the expanded backtest, the model code was fingerprinted (`research/frozen_defaults.json`, SHA-256 of `engine.py` and `capm.py`, commit `b8d04ef`). `backtest.py` refuses to run if either file changes. No WACC, growth or terminal assumption was tuned after seeing results.

### Validation

- **Field-by-field against the filings.** `verify_filings.py` opens the actual 10-K/10-Q on sec.gov and reads the tagged numbers out of the document: **261 of 261 values match** across 37 companies; one value (WFC cash) is marked unverified because no filing link was stored for it. This includes a seeded random **22.7% sample of the new cards (25 of 110)** plus three extra financials (WFC, USB, SCHW) for the P/B inputs: 198 of 198 match.
- **Identity check on every card.** The cover-page public float is compared with price × shares on the float date (ratio must be 0.3–1.3). 156 of 157 pass, 0 fail; NWSA could not be checked (no usable public float in its filing).
- **Unit tests** for the DCF against a hand-calculated answer, Monte Carlo edge cases, and the P/B and DDM formulas (`backend/tests`, 14 tests).

### Bugs the validation caught

All logged with before/after/cause in `frontend/public/research/verification.json` (`fixes`):

| Card | Field | Before | After | Cause |
|---|---|---|---|---|
| ORCL 2023-04-05 | Total debt | $0 | $91.8B | Oracle tags `LongTermDebt` = 0 and reports borrowings as notes payable, which were not in the tag list. |
| ORCL 2023-04-05 | Cash + ST investments | $21.9B | $8.77B | Same bug: with no debt date found, cash came from an older balance sheet. |
| META 2020-08-31 | Cash + ST investments | $11.4B | $58.2B | Meta has reported no debt line since 2013; the balance-sheet date was anchored on that last debt line, so cash and equity came from 2013. |
| META 2020-08-31 | Shareholders' equity | $15.5B | $110.4B | Same stale-balance-sheet bug. |
| COP 2018-10-08 | Diluted shares | 1,221,038 | 1,221,038,000 | The FY2017 10-K tagged shares without the "in thousands" scale. Caught by the identity check (float was 806× price × shares). |

### Results (honest)

From `frontend/public/research/backtest.json` (default ranges) and `backtest_capm.json` (CAPM WACC). A "hit" is when the model's undervalued/overvalued verdict matches whether the stock beat SPY over the next 12 months.

| Rule (153 core cards) | Hits | Hit rate | 95% CI | p vs coin flip |
|---|---|---|---|---|
| Default DCF / P/B | 85/153 | 55.6% | 47.6–63.2% | 0.196 |
| Always "won't beat SPY" | 84/153 | 54.9% | 47.0–62.6% | 0.258 |
| Always "beats SPY" | 69/153 | 45.1% | 37.4–53.0% | 0.258 |
| Momentum (last 12 months beat SPY) | 75/153 | 49.0% | 41.2–56.9% | 0.872 |
| Peer multiples (EV/EBITDA) | 74/149 | 49.7% | 41.7–57.6% | 1.000 |
| CAPM-WACC DCF (152 cards; NWSA has no beta) | 81/152 | 53.3% | 45.4–61.0% | 0.466 |

- **The DCF is not distinguishable from a coin flip**, and it beats "always say it won't beat SPY" by one card. It called 122 of 153 stocks overvalued (median DCF value 41% below price); to be significant it would have needed at least 90 hits.
- **Ranking doesn't help either.** Spearman correlation between DCF upside and next-year excess return: ρ = 0.03 (p = 0.75). Average excess return of "undervalued" minus "overvalued" picks: +5.2 points, Welch p = 0.49, permutation p = 0.42; dropping the single most extreme card (EQT) turns it to −0.3 points.
- **An earlier "significant" finding did not replicate.** On the original 43 cards, the CAPM DCF's ranking looked significant (ρ = 0.35, p = 0.020). On the 109 new CAPM cards it was ρ = −0.04 (p = 0.71). That is what a chance finding looks like, and it is why the sample was expanded with the model frozen.
- **No sector is significantly different from 50%** at about 14 cards each (default model; range 4/14 for Real Estate to 10/14 for Consumer Staples and Utilities). These are descriptive only.
- **Under the game's Buy/Hold/Sell rules** (±5 points vs SPY), following the DCF scores 46.4%, always Sell 47.1%, always Buy 39.2%, random 33.3%.

**Takeaway:** with public filings and generic assumptions, a DCF measures how far a price sits from "average" assumptions; it does not reliably predict one-year relative returns. That matches what an efficient market predicts, and it is a more useful lesson than a backtest tuned until it looks good.

### Limitations

- **Survivorship:** every core company is still listed today. Yahoo has no prices for SIVB, BBBY, FRC and other failures, so they can't be added. Four poorly performing survivors are tested separately (`backtest_all.json`: 88/157, 56.1%, p = 0.151).
- **One-year horizon and overlapping windows:** 1,640 of 11,628 card pairs share part of their 12-month window, so the effective sample is smaller than 153.
- **The FCF model breaks for some businesses:** 28 cards got a negative median fair value (utilities, REITs and energy names with heavy capex, plus a few growth companies). Learn offers a normalized-margin option with a warning; the backtest uses the frozen defaults.
- **Judgement calls:** 5% equity risk premium; WACC floored at 5% (hit on 55 of 152 CAPM cards); beta uses fewer than 60 months for 2012–13 cards because price data starts in 2009.
- **Peer groups** for multiples are small (same-sector companies from the deck).

### Next steps

- Longer horizons (3–5 years) and point-in-time index membership to reduce survivorship bias.
- Analyst-consensus growth inputs instead of each company's own history.
- Residual-income model for financials; a REIT model built on FFO.

---

## Quick start

Requirements: Python 3.10+ and Node.js 18+.

```bash
./start.sh
```

Then open **http://localhost:5173**.

On first run, the script installs Python and npm packages if they're missing, and builds the Play dataset if `backend/data/play_companies.json` doesn't exist (a pre-built one is included). It then starts the backend on port 8000 and the frontend on port 5173. Press Ctrl+C to stop both.

**Single-server mode:** builds the frontend once and serves everything from port 8000.

```bash
./start.sh prod
```

**On your phone:** connect the phone to the same Wi-Fi as your computer and open `http://<your-computer's-IP>:5173` (or `:8000` in prod mode). Vite prints the "Network" address when it starts.

### Manual start (two terminals)

```bash
cd backend && pip install -r requirements.txt && uvicorn main:app --reload --port 8000
```

```bash
cd frontend && npm install && npm run dev
```

### No-server web version

```bash
./build_static.sh      # builds frontend/dist-static/ (engine runs in the browser)
```

Host `frontend/dist-static/` on any static server. Learn is limited to the pre-exported tickers in this mode.

### SEC contact header

The SEC asks automated clients to identify themselves. Set your own name and email before heavy use:

```bash
export SEC_USER_AGENT="Your Name you@example.com"
```

---

## Multiplayer (optional backend)

Play works fully on its own. Multiplayer adds a **global leaderboard** (display name only: name, accuracy, cards played, date; top 20 plus your own rank), **head-to-head rooms** (a 6-character code; everyone gets the same 10 cards in the same order, then a card-by-card comparison), a **daily challenge** (the same 10 cards for everyone on a UTC date, crowd votes shown after each call, and a shareable line such as `Analyst Academy #8 — 7/10 🟩🟩🟥…`) and **class mode** (a teacher creates a class code; the leaderboard for that code shows only that class). If no backend is reachable, the app says so and stays single-player; the daily challenge still works locally.

No passwords or emails are collected. A player is a display name plus a random id kept in their browser.

### Setup with Supabase (free tier)

1. Create a project at supabase.com.
2. In the project's **SQL editor**, run `supabase/schema.sql`, then generate and run the seed (the answer key and the banned-name list):

   ```bash
   cd backend && python export_supabase_seed.py   # writes supabase/seed.sql
   ```

   Paste `supabase/seed.sql` into the SQL editor and run it. Re-run both steps whenever `play_companies.json` changes.
3. In **Project Settings → API**, copy the project URL and the anon (or publishable) key.
4. Copy the example config and fill in those two values:

   ```bash
   cp frontend/public/multiplayer-config.example.json frontend/public/multiplayer-config.json
   ```

   The real file is git-ignored; keys never go in the source code. For the no-server build, put the same file next to `dist-static/analyst-academy.html` instead. The anon key is meant to be public: it can only call the functions below.
5. Restart the frontend. The Play page shows "Online (Supabase)".

### Abuse protection

- **No direct table access.** Row-level security is on for every table with no policies, so the anon key can only call the `security definer` functions in `schema.sql`.
- **Server-side score validation.** `submit_score` ignores any score the browser claims. It recomputes right answers from the stored answer key, checks that daily/room/class rounds used exactly the right cards in the right order, rejects duplicates and replays (one submission per player per daily/room/class code).
- **Names:** 2–20 characters, letters/numbers/space/`_.-` only, and a profanity filter that folds look-alike digits (checked in the browser and again on the server).
- **Rate limits:** at most 20 rounds per player per hour and one every 20 seconds; at most 10 codes per name per hour.
- **Known gap:** in the no-server web version the card outcomes ship in `play.json`, so a determined player could look up answers before calling. Server validation stops fake scores, not that.

### Published artifact

The claude.ai artifact has no server to run SQL, so it uses the artifact's own shared store instead (`frontend/src/multiplayer/backend.js`): each person can write only their own record, and everyone who can open the page reads the leaderboard. Scores there are computed in the browser, so they are not server-validated.

The schema was tested on PostgreSQL 16 as the `anon` role: name filtering, rate limits, deck/order checks, duplicate checks, re-scoring and the daily card list (identical to the browser's MD5 rule).

## How the engine works (`backend/engine.py`)

**DCF**, 5 years:

1. Revenueₜ = Revenue₀ × (1 + growth)ᵗ
2. FCFₜ = Revenueₜ × FCF margin
3. Discount each FCFₜ by (1 + WACC)ᵗ
4. Terminal value = FCF₅ × (1 + g) / (WACC − g), discounted by (1 + WACC)⁵
5. Equity = PV(FCF) + PV(terminal) − net debt
6. Fair value per share = Equity ÷ shares

**Monte Carlo:** draws revenue growth, FCF margin, WACC and terminal growth 10,000 times from triangular distributions (low, most likely, high). Draws where terminal growth ≥ WACC are invalid; they are thrown away, re-drawn, and the number skipped is reported. A zero-width range (low = high) is treated as a constant.

**Returns:** all simulated values, the median, the 10th–90th percentile range, P(fair value > price), a binned histogram, and a one-at-a-time **sensitivity analysis** for the tornado chart. Each input is moved to its low and its high while the others are held at their most-likely values.

**Default ranges** come from the company's own history: min / median / max of past revenue growth and FCF margins. WACC defaults to 7–10% and terminal growth to 1.5–3%.

**Financials model** (banks, insurers, brokers; not V or MA): justified P/B = (ROE − g) / (r − g) × book value per share, with ROE = net income ÷ average equity, r = CAPM cost of equity, and a Monte Carlo over ROE, g and r. A two-stage dividend discount model (first-stage growth = ROE × retention, clipped to 0–10%) is shown as a cross-check.

**Sensitivity heatmap:** 5×5 grid of fair value per share, WACC × terminal growth (cost of equity × growth for P/B), ±1 point in 0.5-point steps, base case outlined, colored against the price. **Football field:** DCF/P-B p10–p90, peer EV/EBITDA and P/E implied ranges, and the 52-week range, with the price line.

## Data sources (`backend/data.py`)

| What | Source |
|---|---|
| Prices, total returns, 10-year Treasury yield (`^TNX`) | Yahoo Finance via `yfinance` |
| Fundamentals for **both** Learn and Play | SEC EDGAR XBRL *company facts* (`data.sec.gov`) |
| Learn fallback when SEC lacks a field (labelled in the app) | Yahoo Finance statements |

Why the SEC for Play: yfinance only returns about the last 4–5 years of statements, so it can't reach back to 2015. SEC company facts include every value a company has ever filed, **with the date it was filed**. That is what makes a strict no-look-ahead rule possible.

Definitions used:

- **FCF** = operating cash flow − capital expenditures
- **Total debt** = long-term debt or notes payable (including current portion) + short-term borrowings/commercial paper, from the latest 10-K or 10-Q filed before the date. Lease liabilities are **not** included (Yahoo's "Total Debt" includes them).
- **Cash** = cash & equivalents + short-term investments
- **P/E** = decision-date price ÷ diluted EPS of the latest fiscal year
- **Shares** (Play) = diluted weighted-average shares from the same 10-K

The decision-date price is the price **as quoted that day**, with later stock splits undone, so it lines up with the EPS and share count reported at the time. Returns use dividend-adjusted closes.

Learn uses the same SEC pipeline as Play, so the two modes use the same definitions. If a field is missing from the SEC data, Learn falls back to Yahoo Finance and says so. If it's still missing, the row is highlighted and you can type the value in (money and shares in millions).

## Play dataset (`backend/build_dataset.py`)

```bash
cd backend
python build_dataset.py                          # original 43-card build: random dates 2015–2023, seed 42
python build_dataset.py --seed 7                 # a different set of dates
python build_dataset.py --start 2016-01-01 --end 2022-12-31
python build_dataset.py --fixed-date 2022-01-03  # one date for every card
python build_dataset.py --validate-only          # re-check the existing file
```

For each company it picks a random trading day (the original 43 cards: 2015–2023; the expansion: 2012–2025, so every card has 12 months of outcome data), then saves:

- **snapshot**: price, P/E, revenue growth, profit margin, debt-to-equity, FCF, trailing 12-month return, and the DCF inputs plus a few years of history. Each value carries its period-end date, filing date, XBRL tag and filing URL.
- **reveal**: next-12-month total return for the stock and SPY, and the actual next-fiscal-year revenue growth.
- name and sector, stored separately so they can be hidden.

If a company's filings can't support a given date, the builder retries with another random date. If it still fails after 6 tries, the company is skipped and listed in `meta.skipped`. The original build had 43 companies plus 4 survivorship-bias cards (flagged `survivorship_card`); `--expand` added 110 more (flagged `expansion_card`) for 157 in total. NVDA (custom capex tag in those years), GOOGL and V (multi-class share counts), XOM (re-registered under a new CIK; the old one is pinned but lacked share data) and NEE (capex tag) were skipped.

### Strict no-look-ahead rule

- `validate()` in `build_dataset.py` checks every snapshot field and history row: each must be **dated on or before** the decision date, and its filing must be **filed before** it. Any violations are printed and the script exits non-zero. The current file passes.
- The `/api/play/deck` endpoint sends **values only**. It strips all dates, filing dates and links, since those would hint at the year. Blind mode also leaves the name and ticker out of the API response, not just the UI.
- Future data (returns, next-year growth) only leaves the server through `/api/play/reveal/{id}`, after a call is made.

## Research pages and scripts

| Page | Script (in `backend/`) | Output (`frontend/public/research/`) |
|---|---|---|
| Does the DCF work? | `python backtest.py` · `--wacc capm` · `--all` (adds survivorship cards) | `backtest*.json` |
| How we verified the data | `python verify_filings.py` (opens the actual 10-K/10-Q on sec.gov) · `python identity_check.py` | `verification.json` |
| Biases & limitations | `python research_stats.py` | `biases.json` |
| How AI was used | (no script; reads the files above) | |

Dataset maintenance commands:

```bash
python build_dataset.py --keep-dates          # rebuild every card at its existing date after a pipeline fix
python build_dataset.py --add-survivorship    # append the GE / LUMN / KHC / M cards (random dates)
python build_dataset.py --add-capm            # CAPM WACC steps + peer multiples per card (capm.py)
python build_dataset.py --add-baselines ../frontend/public/research/backtest_capm_all.json
python build_dataset.py --expand              # add cards to 14 per GICS sector, dates 2012–2025 (seeded)
python identity_check.py                      # SEC public float vs price x shares, every card
python freeze_defaults.py                     # fingerprint engine.py + capm.py before a backtest
```

**CAPM WACC (`capm.py`)**: rf = 10-year Treasury yield on the date; beta = OLS of 60 monthly returns vs SPY ending on the date (range = beta ± 1 standard error); ERP = 5% (**an assumption**); Kd = interest expense ÷ debt, held between rf and rf + 6 points; tax = income tax ÷ pre-tax income (statutory rate if unusable); weights = market equity vs book debt. The WACC range is floored at 5% so it stays clear of terminal growth. **Multiples**: P/E and EV/EBITDA vs the median of same-sector peers on the same date (peers' own filings and prices).

## Play rules and scoring

- **Buy** is correct if the stock beat SPY by more than 5 percentage points. **Sell** is correct if it trailed by more than 5. **Hold** is correct otherwise.
- **Scoring:** a right call earns +10. With a confidence *c* (50–100%), a right call earns +10 × c/50 (up to +20) and a wrong call loses 10 × (c − 50)/50 (up to −10). With no confidence set, it's +10 or 0.
- **Controls:** swipe or drag the card (right = Buy, left = Sell, up = Hold), use the Sell/Hold/Buy buttons, or press the ← ↑ → keys. Press Enter for the next card.
- If you used **Analyze it**, the reveal compares your revenue-growth range with the actual next-year growth.
- After 10 cards you get a summary: accuracy, score, best streak, how you did against simple strategies on the same cards (follow Analyze it, momentum, always Buy/Sell/Hold, random), how sure you were vs how often you were right, accuracy by sector, and whether Analyze it improved your results.

## Tests

```bash
cd backend && python -m pytest -q
```

`tests/test_engine.py` (14 tests) checks:

- a DCF with known inputs against a hand-calculated answer (30.50 per share, worked out in the file)
- a Monte Carlo with zero-width ranges, which returns that same single value 10,000 times
- invalid-draw resampling and the ordering of the sensitivity results
- the justified P/B and two-stage DDM formulas against hand calculations

## Project layout

```
backend/
  engine.py          DCF, Monte Carlo, sensitivity, default ranges (pure numpy)
  data.py            yfinance + SEC EDGAR loading, field/date/source tracking
  build_dataset.py   builds + validates data/play_companies.json
  capm.py            CAPM WACC, beta, peer multiples
  backtest.py        backtest (refuses to run if the frozen model changed)
  verify_filings.py  checks values against the actual SEC documents
  identity_check.py  public-float sanity check on every card
  main.py            FastAPI app (also serves frontend/dist in prod mode)
  data/play_companies.json
  tests/test_engine.py
frontend/
  src/App.jsx                     layout: sidebar (desktop) / tab bar (phone)
  src/pages/LearnPage.jsx         ticker search + DCF walkthrough
  src/pages/PlayPage.jsx          game state, keyboard, scoring display
  src/pages/DataCheckPage.jsx     every input with date + source
  src/components/DcfPanel.jsx     shared DCF steps + run button (Learn and Analyze it)
  src/components/ResultsView.jsx  histogram, tornado, stats, step-by-step math
  src/components/SwipeCard.jsx    drag/swipe card with flip-to-reveal
  src/components/Summary.jsx      10-card summary, you vs. the model
  src/components/SensitivityGrid.jsx, FootballField.jsx, ScoreHistory.jsx
  src/storage.js                  score storage interface (local; remote backend pluggable)
  src/multiplayer/                backends (Supabase / artifact store / none), daily deck, name filter
  src/components/Multiplayer.jsx  daily, rooms, class codes, leaderboards, crowd votes
supabase/schema.sql, seed.sql     multiplayer database (functions validate everything)
start.sh                          one command to run everything
```

*For education only. Not investment advice.*
