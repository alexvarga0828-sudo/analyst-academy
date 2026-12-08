# Analyst Academy

An investment learning app with two modes that share one valuation engine:

- **Learn**: enter any ticker, inspect the raw numbers and their sources, walk through a 5-year DCF one assumption at a time, then run **10,000 Monte Carlo simulations** to see the probability that the stock is undervalued and which assumption matters most.
- **Play (Swipe Cards)**: each card is a real large US company on a **secret date between 2015 and 2023**. Swipe right to Buy, left to Sell, or up to Hold. Then the card flips to show what actually happened over the next 12 months versus the S&P 500 (SPY).
- **Data check**: every input number with its date, filing date and source (with links to the SEC filing) so you can verify it.

Built with a **FastAPI** backend (Python: yfinance, numpy, pandas) and a **React + Vite** frontend (Plotly charts). It works on desktop and phone browsers.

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

### SEC contact header

The SEC asks automated clients to identify themselves. Set your own name and email before heavy use:

```bash
export SEC_USER_AGENT="Your Name you@example.com"
```

---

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
python build_dataset.py                          # random dates 2015–2023, seed 42
python build_dataset.py --seed 7                 # a different set of dates
python build_dataset.py --start 2016-01-01 --end 2022-12-31
python build_dataset.py --fixed-date 2022-01-03  # one date for every card
python build_dataset.py --validate-only          # re-check the existing file
```

For each of ~48 large US companies across 10 sectors it picks a random trading day, then saves:

- **snapshot**: price, P/E, revenue growth, profit margin, debt-to-equity, FCF, trailing 12-month return, and the DCF inputs plus a few years of history. Each value carries its period-end date, filing date, XBRL tag and filing URL.
- **reveal**: next-12-month total return for the stock and SPY, and the actual next-fiscal-year revenue growth.
- name and sector, stored separately so they can be hidden.

If a company's filings can't support a given date, the builder retries with another random date. If it still fails after 6 tries, the company is skipped and listed in `meta.skipped`. The shipped file has 43 companies plus 4 survivorship-bias cards (flagged `survivorship_card`). NVDA (custom capex tag in those years), GOOGL and V (multi-class share counts), XOM (re-registered under a new CIK; the old one is pinned but lacked share data) and NEE (capex tag) were skipped.

### Strict no-look-ahead rule

- `validate()` in `build_dataset.py` checks every snapshot field and history row: each must be **dated on or before** the decision date, and its filing must be **filed before** it. Any violations are printed and the script exits non-zero. The current file passes.
- The `/api/play/deck` endpoint sends **values only**. It strips all dates, filing dates and links, since those would hint at the year. Blind mode also leaves the name and ticker out of the API response, not just the UI.
- Future data (returns, next-year growth) only leaves the server through `/api/play/reveal/{id}`, after a call is made.

## Research pages and scripts

| Page | Script (in `backend/`) | Output (`frontend/public/research/`) |
|---|---|---|
| Does the DCF work? | `python backtest.py` · `--wacc capm` · `--all` (adds survivorship cards) | `backtest*.json` |
| How we verified the data | `python verify_filings.py` (opens the actual 10-K/10-Q on sec.gov) | `verification.json` |
| Biases & limitations | `python research_stats.py` | `biases.json` |
| How AI was used | (no script; reads the files above) | |

Dataset maintenance commands:

```bash
python build_dataset.py --keep-dates          # rebuild every card at its existing date after a pipeline fix
python build_dataset.py --add-survivorship    # append the GE / LUMN / KHC / M cards (random dates)
python build_dataset.py --add-capm            # CAPM WACC steps + peer multiples per card (capm.py)
python build_dataset.py --add-baselines ../frontend/public/research/backtest_capm_all.json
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

`tests/test_engine.py` checks:

- a DCF with known inputs against a hand-calculated answer (30.50 per share, worked out in the file)
- a Monte Carlo with zero-width ranges, which returns that same single value 10,000 times
- invalid-draw resampling and the ordering of the sensitivity results

## Project layout

```
backend/
  engine.py          DCF, Monte Carlo, sensitivity, default ranges (pure numpy)
  data.py            yfinance + SEC EDGAR loading, field/date/source tracking
  build_dataset.py   builds + validates data/play_companies.json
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
  src/components/Summary.jsx      10-card summary and patterns
start.sh                          one command to run everything
```

*For education only. Not investment advice.*
