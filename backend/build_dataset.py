"""Build the Play-mode dataset: data/play_companies.json

For each company we pick a random decision date (2015-2023 by default) and
save a snapshot of what an investor could have known ON that date:

  * share price on the decision date (as actually quoted, not split-adjusted)
  * P/E, revenue growth, profit margin, debt-to-equity, free cash flow,
    trailing 12-month total return
  * the inputs the DCF panel needs (revenue, FCF, debt, cash, shares) and a
    few years of revenue / FCF history for default ranges

Every fundamental comes from SEC filings whose FILING date is before the
decision date. The "reveal" block (next-12-month return, SPY return, actual
next-year revenue growth) is the only place future data is allowed, and the
API never sends it until the user has made a call.

Usage:
    python build_dataset.py                       # random dates, seed 42
    python build_dataset.py --seed 7 --start 2016-01-01 --end 2022-12-31
    python build_dataset.py --fixed-date 2022-01-03   # same date for every card
    python build_dataset.py --validate-only        # re-check an existing file
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from datetime import date, datetime, timedelta, timezone

import pandas as pd

import data

# (ticker, sector, optional CIK override, display name)
COMPANIES = [
    ("AAPL", "Information Technology", None, "Apple"),
    ("MSFT", "Information Technology", None, "Microsoft"),
    ("NVDA", "Information Technology", None, "NVIDIA"),
    ("ORCL", "Information Technology", None, "Oracle"),
    ("ADBE", "Information Technology", None, "Adobe"),
    ("CSCO", "Information Technology", None, "Cisco Systems"),
    ("INTC", "Information Technology", None, "Intel"),
    ("QCOM", "Information Technology", None, "Qualcomm"),
    ("TXN", "Information Technology", None, "Texas Instruments"),
    ("IBM", "Information Technology", None, "IBM"),
    ("GOOGL", "Communication Services", None, "Alphabet"),
    ("META", "Communication Services", None, "Meta Platforms"),
    ("NFLX", "Communication Services", None, "Netflix"),
    ("DIS", "Communication Services", None, "Walt Disney"),
    ("VZ", "Communication Services", None, "Verizon"),
    ("CMCSA", "Communication Services", None, "Comcast"),
    ("AMZN", "Consumer Discretionary", None, "Amazon"),
    ("HD", "Consumer Discretionary", None, "Home Depot"),
    ("NKE", "Consumer Discretionary", None, "Nike"),
    ("MCD", "Consumer Discretionary", None, "McDonald's"),
    ("SBUX", "Consumer Discretionary", None, "Starbucks"),
    ("LOW", "Consumer Discretionary", None, "Lowe's"),
    ("WMT", "Consumer Staples", None, "Walmart"),
    ("PG", "Consumer Staples", None, "Procter & Gamble"),
    ("KO", "Consumer Staples", None, "Coca-Cola"),
    ("PEP", "Consumer Staples", None, "PepsiCo"),
    ("COST", "Consumer Staples", None, "Costco"),
    ("TGT", "Consumer Staples", None, "Target"),
    ("JNJ", "Health Care", None, "Johnson & Johnson"),
    ("PFE", "Health Care", None, "Pfizer"),
    ("MRK", "Health Care", None, "Merck"),
    ("UNH", "Health Care", None, "UnitedHealth Group"),
    ("ABT", "Health Care", None, "Abbott Laboratories"),
    ("AMGN", "Health Care", None, "Amgen"),
    ("CAT", "Industrials", None, "Caterpillar"),
    ("HON", "Industrials", None, "Honeywell"),
    ("UPS", "Industrials", None, "UPS"),
    ("BA", "Industrials", None, "Boeing"),
    ("DE", "Industrials", None, "Deere & Company"),
    ("MMM", "Industrials", None, "3M"),
    ("XOM", "Energy", 34088, "Exxon Mobil"),   # historical CIK
    ("CVX", "Energy", None, "Chevron"),
    ("V", "Financials", None, "Visa"),
    ("MA", "Financials", None, "Mastercard"),
    ("NEE", "Utilities", None, "NextEra Energy"),
    ("DUK", "Utilities", None, "Duke Energy"),
    ("SHW", "Materials", None, "Sherwin-Williams"),
    ("APD", "Materials", None, "Air Products"),
]

MAX_STALENESS_DAYS = 480  # latest annual report must be newer than this


def _d(s) -> date:
    return data._to_date(s)


def trading_day_on_or_after(index: pd.DatetimeIndex, d: date) -> date:
    after = index[index >= pd.Timestamp(d)]
    return after[0].date()


def build_card(card_id, ticker, sector, cik, name, decision: date, spy: pd.DataFrame,
               prices: pd.DataFrame) -> dict:
    """Snapshot + reveal for one company on one decision date."""
    fund = data.sec_fundamentals(ticker, before=decision, cik=cik, name=name)
    f = fund["fields"]

    rev_date = _d(f["revenue"]["date"])
    if (decision - rev_date).days > MAX_STALENESS_DAYS:
        raise LookupError(f"latest annual report ({rev_date}) is stale for {decision}")
    import engine
    fin_model = engine.uses_financials_model(ticker, sector)
    for k in (("revenue", "shares", "equity") if fin_model else ("revenue", "fcf", "shares")):
        if f[k]["value"] is None:
            raise LookupError(f"missing {k} before {decision}")
    if fin_model and f["equity"]["value"] <= 0:
        raise LookupError("non-positive book equity")

    # ---- price on the decision date (raw quote, so it matches the share
    #      count and EPS that were reported at the time) ----
    pd_date, row = data.price_on_or_before(prices, decision)
    if row is None or pd_date != decision:
        raise LookupError(f"no price on {decision}")
    price = float(row["raw_close"])
    f["price"] = data.field(price, date=pd_date, source=data.YF_SOURCE,
                            detail="Closing price on the decision date (unadjusted for later splits)")

    eps = f["eps_diluted"]["value"]
    f["pe"] = data._derived(price / eps if eps and eps > 0 else None, [f["price"], f["eps_diluted"]],
                            "Price / diluted EPS of the latest fiscal year"
                            + (" (n/m: EPS <= 0)" if eps is not None and eps <= 0 else ""))

    # 52-week range of the quoted price up to the decision date (football field).
    win = prices[(prices.index > pd.Timestamp(decision - timedelta(days=365)))
                 & (prices.index <= pd.Timestamp(decision))]["raw_close"]
    f["high_52w"] = data.field(float(win.max()), date=decision, source=data.YF_SOURCE,
                               detail="Highest close in the 52 weeks to the decision date")
    f["low_52w"] = data.field(float(win.min()), date=decision, source=data.YF_SOURCE,
                              detail="Lowest close in the 52 weeks to the decision date")

    start_12m = decision - timedelta(days=365)
    tr = data.total_return(prices, start_12m, decision)
    f["trailing_12m_return"] = data.field(
        tr, date=decision, source=data.YF_SOURCE,
        detail=f"Total return (dividends reinvested), {start_12m} to {decision}")

    # ---- reveal (future data, never shown before the user's call) ----
    end = decision + timedelta(days=365)
    end_date, _ = data.price_on_or_before(prices, end)
    stock_ret = data.total_return(prices, decision, end)
    spy_ret = data.total_return(spy, decision, end)
    if stock_ret is None or spy_ret is None:
        raise LookupError("no forward price data")

    full = data.annual_series(data.sec_company_facts(fund["cik"]), data.REVENUE_TAGS,
                              before=None, combine="max")
    last_end = f["revenue"]["date"]
    nxt = next(((k, v) for k, v in full.items()
                if _d(k) > _d(last_end) + timedelta(days=300)), None)
    base = full.get(last_end, {}).get("val") or f["revenue"]["value"]
    if nxt:
        next_growth = data.field(nxt[1]["val"] / base - 1, date=nxt[0], filed=nxt[1]["filed"],
                                 source=data.SEC_SOURCE,
                                 detail=f"Fiscal year ending {nxt[0]} vs {last_end}",
                                 url=data.filing_url(fund["cik"], nxt[1].get("accn")))
    else:
        next_growth = data.field(None, source=data.SEC_SOURCE, detail="Not available")

    snapshot_keys = ["price", "pe", "revenue_growth", "profit_margin", "debt_to_equity", "fcf",
                     "trailing_12m_return", "revenue", "revenue_prev", "net_income",
                     "operating_cash_flow", "capex", "eps_diluted", "shares", "total_debt",
                     "cash", "equity", "dividends", "high_52w", "low_52w"]
    return {
        "id": card_id,
        "ticker": ticker,
        "name": name,
        "sec_name": fund["name"],
        "sector": sector,
        "cik": fund["cik"],
        "decision_date": decision.isoformat(),
        "snapshot": {
            "fields": {k: f[k] for k in snapshot_keys},
            "history": fund["history"],
            "growth_history": fund["growth_history"],
            "margin_history": fund["margin_history"],
        },
        "reveal": {
            "start_date": decision.isoformat(),
            "end_date": end_date.isoformat(),
            "stock_return_12m": stock_ret,
            "spy_return_12m": spy_ret,
            "excess_return": stock_ret - spy_ret,
            "next_year_revenue_growth": next_growth,
        },
    }


# --------------------------------------------------------------------------
# No-look-ahead validation
# --------------------------------------------------------------------------
def validate(dataset: dict) -> list:
    """Every snapshot value must be dated on or before the decision date, and
    every filing it came from must have been filed BEFORE the decision date."""
    violations = []
    for c in dataset["companies"]:
        d = _d(c["decision_date"])
        label = f"#{c['id']} {c['ticker']} ({c['decision_date']})"
        for k, fl in c["snapshot"]["fields"].items():
            if fl.get("value") is None:
                continue
            if not fl.get("date"):
                violations.append(f"{label}: {k} has no date")
            elif _d(fl["date"]) > d:
                violations.append(f"{label}: {k} dated {fl['date']} is AFTER the decision date")
            if fl.get("filed") and _d(fl["filed"]) >= d:
                violations.append(f"{label}: {k} filed {fl['filed']} is not before the decision date")
        cp = c["snapshot"].get("capm")
        if cp:
            if cp["rf"].get("date") and _d(cp["rf"]["date"]) > d:
                violations.append(f"{label}: risk-free rate dated {cp['rf']['date']} is after the decision date")
            if cp["beta"].get("window") and _d(cp["beta"]["window"][1]) > d:
                violations.append(f"{label}: beta window ends {cp['beta']['window'][1]}, after the decision date")
            for k in ("interest", "tax_expense", "pretax_income"):
                x = cp.get(k)
                if x and x.get("filed") and _d(x["filed"]) >= d:
                    violations.append(f"{label}: CAPM input {k} filed {x['filed']} is not before the decision date")
        mp = c["snapshot"].get("multiples")
        if mp:
            for p in mp["peers"] + ([mp["own"]] if mp.get("own") else []):
                if _d(p["price_date"]) > d:
                    violations.append(f"{label}: multiples price for {p['ticker']} dated {p['price_date']} is after D")
                if p.get("fiscal_year_end") and _d(p["fiscal_year_end"]) > d:
                    violations.append(f"{label}: {p['ticker']} fiscal year {p['fiscal_year_end']} ends after D")
        for h in c["snapshot"]["history"]:
            if _d(h["end"]) > d or _d(h["filed"]) >= d:
                violations.append(f"{label}: history year {h['end']} (filed {h['filed']}) "
                                  "is not before the decision date")
    return violations


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", default="2015-01-01", help="earliest decision date")
    ap.add_argument("--end", default="2023-12-31", help="latest decision date")
    ap.add_argument("--seed", type=int, default=42, help="random seed for decision dates")
    ap.add_argument("--fixed-date", default=None, help="use this one decision date for every card")
    ap.add_argument("--out", default=str(data.PLAY_PATH))
    ap.add_argument("--validate-only", action="store_true")
    ap.add_argument("--add-baselines", metavar="BACKTEST_JSON", default=None,
                    help="store baseline calls (from a backtest file) in each card's reveal block")
    ap.add_argument("--add-capm", action="store_true",
                    help="add CAPM/WACC steps and peer multiples to every card in --out")
    ap.add_argument("--add-survivorship", action="store_true",
                    help="append the SURVIVORSHIP cards (random dates) to --out")
    ap.add_argument("--expand", action="store_true",
                    help="add expansion cards (all 11 sectors, 2012-2025) to --out")
    ap.add_argument("--keep-dates", action="store_true",
                    help="rebuild every card in --out at its existing decision date")
    args = ap.parse_args(argv)

    if args.validate_only:
        ds = json.loads(open(args.out).read())
        return report(validate(ds), len(ds["companies"]))

    if args.expand:
        return expand(args.out)
    if args.keep_dates:
        return rebuild_keep_dates(args.out)
    if args.add_baselines:
        return add_baselines(args.out, args.add_baselines)
    if args.add_capm:
        return add_capm(args.out)
    if args.add_survivorship:
        return add_survivorship_cards(args.out)

    rng = random.Random(args.seed)
    start, end = _d(args.start), _d(args.end)
    print("Downloading SPY prices ...")
    spy = data.price_history("SPY", start=str(start - timedelta(days=400)),
                             end=str(end + timedelta(days=380)))
    cards, failures = [], []
    for ticker, sector, cik, name in COMPANIES:
        try:
            prices = data.price_history(ticker, start=str(start - timedelta(days=400)),
                                        end=str(end + timedelta(days=380)))
        except Exception as e:
            failures.append((ticker, f"prices: {e}"))
            continue
        card, last_err = None, None
        for attempt in range(6):
            if args.fixed_date:
                raw = _d(args.fixed_date)
            else:
                raw = start + timedelta(days=rng.randrange((end - start).days + 1))
            decision = trading_day_on_or_after(spy.index, raw)
            try:
                card = build_card(len(cards) + 1, ticker, sector, cik, name, decision, spy, prices)
                break
            except Exception as e:
                last_err = e
                if args.fixed_date:
                    break
        if card:
            cards.append(card)
            r = card["reveal"]
            print(f"  #{card['id']:>2} {ticker:<6} {card['decision_date']}  "
                  f"stock {r['stock_return_12m']:+.1%}  SPY {r['spy_return_12m']:+.1%}")
        else:
            failures.append((ticker, str(last_err)))
            print(f"  skip {ticker}: {last_err}")

    dataset = {
        "meta": {
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "decision_date_range": [str(start), str(end)] if not args.fixed_date else [args.fixed_date] * 2,
            "seed": args.seed,
            "count": len(cards),
            "sources": {"fundamentals": data.SEC_SOURCE, "prices": data.YF_SOURCE},
            "rules": "Snapshot values come from filings filed before the decision date. "
                     "The 'reveal' block is future data and is only served after a call.",
            "skipped": [{"ticker": t, "reason": r} for t, r in failures],
        },
        "companies": cards,
    }
    data.DATA_DIR.mkdir(exist_ok=True)
    with open(args.out, "w") as fh:
        json.dump(dataset, fh, indent=1)
    print(f"\nWrote {len(cards)} companies to {args.out} ({len(failures)} skipped)")
    return report(validate(dataset), len(cards))


# Companies that stayed listed but did badly over 2015-2024, added to make the
# survivorship problem visible. Their decision dates come from the same
# random process as every other card (not picked just before a crash).
# Truly failed companies (SVB, Bed Bath & Beyond, First Republic) cannot be
# added: Yahoo Finance has no price history for delisted tickers.
SURVIVORSHIP = [
    ("GE", "Industrials", None, "General Electric"),
    ("VFC", "Consumer Discretionary", None, "V.F. Corp"),
    ("LUMN", "Communication Services", None, "Lumen Technologies"),
    ("KHC", "Consumer Staples", None, "Kraft Heinz"),
    ("M", "Consumer Discretionary", None, "Macy's"),
]


def add_survivorship_cards(path, seed=4242, start="2015-01-01", end="2023-12-31") -> int:
    ds = json.loads(open(path).read())
    ds["companies"] = [c for c in ds["companies"] if not c.get("survivorship_card")]
    n_prior = sum(1 for c in ds["companies"] if c.get("expansion_card"))
    rng = random.Random(seed + n_prior)
    s, e = _d(start), _d(end)
    spy = data.price_history("SPY", start=str(s - timedelta(days=400)), end=str(e + timedelta(days=380)))
    added = []
    for ticker, sector, cik, name in SURVIVORSHIP:
        prices = data.price_history(ticker, start=str(s - timedelta(days=400)), end=str(e + timedelta(days=380)))
        card, err = None, None
        for _ in range(6):
            raw = s + timedelta(days=rng.randrange((e - s).days + 1))
            try:
                card = build_card(len(ds["companies"]) + 1, ticker, sector, cik, name,
                                  trading_day_on_or_after(spy.index, raw), spy, prices)
                break
            except Exception as ex:
                err = ex
        if not card:
            print(f"  skip {ticker}: {err}")
            continue
        # How badly did it do? Total return over the whole 2015-2024 window.
        card["survivorship_card"] = True
        lr0 = max(date(2015, 1, 2), prices.index[0].date())  # KHC only listed in July 2015
        card["long_run"] = {"start": lr0.isoformat(), "end": "2024-12-31",
                            "stock_total_return": data.total_return(prices, lr0, date(2024, 12, 31)),
                            "spy_total_return": data.total_return(spy, lr0, date(2024, 12, 31))}
        ds["companies"].append(card)
        added.append(card)
        r = card["reveal"]
        print(f"  #{card['id']} {ticker} {card['decision_date']} stock {r['stock_return_12m']:+.1%} "
              f"SPY {r['spy_return_12m']:+.1%}; 2015-2024 {card['long_run']['stock_total_return']:+.1%} "
              f"vs SPY {card['long_run']['spy_total_return']:+.1%}")
    ds["meta"]["count"] = len(ds["companies"])
    ds["meta"]["survivorship_cards"] = [c["ticker"] for c in added]
    with open(path, "w") as fh:
        json.dump(ds, fh, indent=1)
    return report(validate(ds), len(ds["companies"]))


def add_capm(path) -> int:
    """Add the CAPM/WACC steps and the peer multiples to every card, using
    only data known on the card's decision date (see capm.py)."""
    import capm
    ds = json.loads(open(path).read())
    for c in ds["companies"]:
        f = c["snapshot"]["fields"]
        d = _d(c["decision_date"])
        c["snapshot"]["capm"] = capm.wacc_block(c["ticker"], c["cik"], d, f["price"]["value"],
                                                f["shares"]["value"], f["total_debt"]["value"])
        c["snapshot"]["multiples"] = capm.multiples_block(c["ticker"], c["cik"], c["sector"], d, COMPANIES)
        w, m = c["snapshot"]["capm"], c["snapshot"]["multiples"]
        print(f"  #{c['id']:>2} {c['ticker']:<5} WACC {w['wacc'] if w['wacc'] is None else round(w['wacc'] * 100, 2)}%  "
              f"peers {m['n_peers_pe']}/{m['n_peers_ev']}")
    with open(path, "w") as fh:
        json.dump(ds, fh, indent=1, default=str)
    return report(validate(ds), len(ds["companies"]))


def add_baselines(path, backtest_file) -> int:
    """Store simple-strategy calls in each card's reveal block (served only
    after the player's call) so the game summary can compare the player with
    them on the same cards. Taken from the backtest of the app's default
    'Analyze it' setup (CAPM WACC), all cards."""
    ds = json.loads(open(path).read())
    rows = {r["id"]: r for r in json.loads(open(backtest_file).read())["rows"]}
    missing = []
    for c in ds["companies"]:
        r = rows.get(c["id"])
        if r is None:  # the backtest could not value this card (e.g. no beta); no baseline calls
            c["reveal"].pop("baselines", None)
            missing.append(c["ticker"])
            continue
        c["reveal"]["baselines"] = {
            "dcf_call": r["dcf_game_call"], "dcf_prob_undervalued": r["prob_undervalued"],
            "momentum_call": "buy" if r["momentum_says_beat"] else "sell",
            "stock_trailing_12m": r["stock_trailing_12m"], "spy_trailing_12m": r["spy_trailing_12m"],
        }
    with open(path, "w") as fh:
        json.dump(ds, fh, indent=1, default=str)
    print(f"Added baseline calls to {len(ds['companies']) - len(missing)} cards from {backtest_file}"
          + (f"; none for {', '.join(missing)}" if missing else ""))
    return 0


def rebuild_keep_dates(path) -> int:
    """Re-run build_card for every existing card at its existing decision date
    (used after a data-pipeline fix, so the deck and the backtest keep the
    same dates). Extra keys on a card (e.g. survivorship_card) are kept."""
    ds = json.loads(open(path).read())
    dates = [_d(c["decision_date"]) for c in ds["companies"]]
    lo, hi = min(dates) - timedelta(days=400), max(dates) + timedelta(days=380)
    spy = data.price_history("SPY", start=str(lo), end=str(hi))
    out, changes = [], []
    for old in ds["companies"]:
        prices = data.price_history(old["ticker"], start=str(lo), end=str(hi))
        new = build_card(old["id"], old["ticker"], old["sector"], old["cik"], old["name"],
                         _d(old["decision_date"]), spy, prices)
        for k, v in old.items():
            if k not in new:
                new[k] = v
        for k, fl in new["snapshot"]["fields"].items():
            a = old["snapshot"]["fields"].get(k, {}).get("value")
            b = fl.get("value")
            if a != b and not (isinstance(a, float) and isinstance(b, float) and abs(a - b) < 1e-9 * max(1, abs(a))):
                changes.append(f"  #{old['id']} {old['ticker']} {k}: {a} -> {b}")
        out.append(new)
    ds["companies"] = out
    ds["meta"]["rebuilt_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with open(path, "w") as fh:
        json.dump(ds, fh, indent=1)
    print(f"Rebuilt {len(out)} cards at their existing dates. Changed fields:")
    print("\n".join(changes) if changes else "  none")
    return report(validate(ds), len(out))


# --------------------------------------------------------------------------
# Expansion: more companies, all 11 GICS sectors, decision dates 2012-2025
# --------------------------------------------------------------------------
# Candidates are large US companies that are STILL LISTED (Yahoo Finance has
# no prices for delisted tickers), so the expansion keeps the survivorship
# bias of the original deck; see biases.json. Each sector is filled up to
# SECTOR_TARGET cards (original + new) in the order listed; a candidate that
# fails (missing data, too-short history) is skipped and logged.
EXPANSION = {
    "Information Technology": ["AMD", "AVGO", "CRM", "ACN", "INTU", "AMAT", "MU", "ADI"],
    "Communication Services": ["T", "TMUS", "CHTR", "EA", "TTWO", "OMC", "IPG", "NWSA", "LYV", "MTCH", "FOXA"],
    "Consumer Discretionary": ["TJX", "BKNG", "ROST", "YUM", "CMG", "ORLY", "AZO", "MAR", "GM", "F", "EBAY", "HLT"],
    "Consumer Staples": ["CL", "KMB", "GIS", "MDLZ", "MO", "PM", "KR", "SYY", "HSY", "CLX", "STZ"],
    "Health Care": ["LLY", "ABBV", "BMY", "TMO", "DHR", "MDT", "CVS", "CI", "GILD", "ISRG", "SYK", "BDX"],
    "Industrials": ["GD", "LMT", "RTX", "NOC", "UNP", "CSX", "FDX", "EMR", "ETN", "ITW", "WM", "NSC"],
    "Energy": ["COP", "EOG", "SLB", "OXY", "PSX", "MPC", "VLO", "HAL", "KMI", "WMB", "OKE", "DVN", "BKR",
               "APA", "FANG", "CTRA", "EQT", "TRGP", "LNG", "NOV", "MUR", "HP"],
    "Financials": ["JPM", "BAC", "WFC", "C", "GS", "MS", "USB", "PNC", "TFC", "SCHW", "BK", "MET", "PRU",
                   "AIG", "TRV", "ALL", "CB", "AXP", "BLK", "MMC"],
    "Utilities": ["SO", "D", "AEP", "EXC", "SRE", "XEL", "ED", "PEG", "WEC", "ES", "DTE", "ETR", "AEE",
                  "PPL", "CMS", "FE"],
    "Materials": ["ECL", "NUE", "FCX", "NEM", "PPG", "IP", "VMC", "MLM", "ALB", "CF", "MOS", "BALL",
                  "PKG", "IFF"],
    "Real Estate": ["PLD", "AMT", "CCI", "EQIX", "SPG", "PSA", "O", "WELL", "AVB", "EQR", "DLR", "VTR",
                    "ESS", "MAA", "ARE", "BXP", "KIM", "IRM", "EXR", "UDR", "HST", "REG", "FRT", "CPT"],
}
SECTOR_TARGET = 14
EXPAND_START, EXPAND_END = date(2012, 1, 3), date(2025, 11, 28)  # full 12 months forward for every card
MAX_PEERS = 8


def all_companies(ds=None) -> list:
    """COMPANIES plus every expansion candidate (used to pick peers)."""
    out = list(COMPANIES)
    have = {t for t, *_ in out}
    for sector, tickers in EXPANSION.items():
        out += [(t, sector, None, t) for t in tickers if t not in have]
    return out


def peer_universe(ticker, sector, seed):
    """Up to MAX_PEERS same-sector peers, chosen at random (seeded) so every
    card has a peer group of similar size. capm.peer_list also appends the
    sector's EXTRA_PEERS, so those are left out here to avoid duplicates."""
    import capm
    extra = {t for t, _ in capm.EXTRA_PEERS.get(sector, [])} - {ticker}
    pool = [c for c in all_companies() if c[1] == sector and c[0] != ticker and c[0] not in extra]
    random.Random(seed).shuffle(pool)
    return pool[:max(0, MAX_PEERS - len(extra))]


def expand(path, seed=2026) -> int:
    import capm
    ds = json.loads(open(path).read())
    # Re-running keeps existing expansion cards and only tops sectors up with
    # candidates not tried yet (so earlier cards never change).
    have = {c["ticker"] for c in ds["companies"]}
    tried = {x["ticker"] for x in ds["meta"].get("expansion", {}).get("skipped", [])}
    prior_log = list(ds["meta"].get("expansion", {}).get("skipped", []))
    counts = {}
    for c in ds["companies"]:
        if not c.get("survivorship_card"):
            counts[c["sector"]] = counts.get(c["sector"], 0) + 1
    rng = random.Random(seed)
    spy = data.price_history("SPY", start="2010-06-01", end=None)
    years = list(range(EXPAND_START.year, EXPAND_END.year + 1))
    log = prior_log
    next_id = max(c["id"] for c in ds["companies"]) + 1
    for sector, tickers in EXPANSION.items():
        yr = years[:]
        random.Random(f"{seed}-{sector}").shuffle(yr)
        k = sum(1 for c in ds["companies"] if c.get("expansion_card") and c["sector"] == sector)
        for t in tickers:
            if counts.get(sector, 0) >= SECTOR_TARGET:
                break
            if t in have or t in tried:
                continue
            year = yr[k % len(yr)]
            lo = max(date(year, 1, 1), EXPAND_START)
            hi = min(date(year, 12, 31), EXPAND_END)
            try:
                prices = data.price_history(t, start="2010-06-01", end=None)
            except Exception as e:
                log.append({"ticker": t, "sector": sector, "reason": f"prices: {e}"})
                print(f"  skip {t}: prices {e}")
                continue
            card, err = None, None
            for _ in range(5):
                raw = lo + timedelta(days=rng.randrange((hi - lo).days + 1))
                d = trading_day_on_or_after(spy.index, raw)
                if d > EXPAND_END:
                    continue
                try:
                    card = build_card(next_id, t, sector, data.SEC_CIK_OVERRIDES.get(t), t, d, spy, prices)
                    break
                except Exception as e:
                    err = e
            if not card:
                log.append({"ticker": t, "sector": sector, "reason": str(err)})
                print(f"  skip {t} ({year}): {err}")
                continue
            card["name"] = card["sec_name"].title() if card["name"] == t else card["name"]
            card["expansion_card"] = True
            dd = _d(card["decision_date"])
            f = card["snapshot"]["fields"]
            try:
                card["snapshot"]["capm"] = capm.wacc_block(t, card["cik"], dd, f["price"]["value"],
                                                           f["shares"]["value"], f["total_debt"]["value"])
            except Exception as e:
                card["snapshot"]["capm"] = {"wacc": None, "wacc_range": None, "error": str(e)}
            try:
                card["snapshot"]["multiples"] = capm.multiples_block(
                    t, card["cik"], sector, dd, peer_universe(t, sector, next_id))
            except Exception as e:
                card["snapshot"]["multiples"] = {"own": None, "peers": [], "error": str(e)}
            ds["companies"].append(card)
            have.add(t)
            counts[sector] = counts.get(sector, 0) + 1
            next_id += 1
            k += 1
            r = card["reveal"]
            print(f"  #{card['id']:>3} {t:<5} {sector[:14]:<14} {card['decision_date']} "
                  f"stock {r['stock_return_12m']:+.1%} SPY {r['spy_return_12m']:+.1%}", flush=True)
            with open(path, "w") as fh:  # save as we go (long run)
                json.dump(ds, fh, indent=1, default=str)
    ds["meta"]["count"] = len(ds["companies"])
    ds["meta"]["expansion"] = {
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "seed": seed,
        "decision_date_range": [EXPAND_START.isoformat(), EXPAND_END.isoformat()],
        "sector_target": SECTOR_TARGET, "skipped": log,
        "method": "Companies tried in listed order per sector until the sector has SECTOR_TARGET "
                  "non-survivorship cards; decision years assigned round-robin from a seeded shuffle "
                  "of 2012-2025, day random within the year.",
    }
    with open(path, "w") as fh:
        json.dump(ds, fh, indent=1, default=str)
    print("Sector counts:", counts)
    return report(validate(ds), len(ds["companies"]))


def report(violations, n) -> int:
    print("\nNo-look-ahead check:")
    if violations:
        for v in violations:
            print("  VIOLATION:", v)
        print(f"  {len(violations)} violation(s) found.")
        return 1
    print(f"  OK - all snapshot fields for {n} companies are dated on or before their "
          "decision date and come from filings made before it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
