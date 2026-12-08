"""Data loading for Analyst Academy.

Two sources:

* **Yahoo Finance (via yfinance)** - prices, and the latest annual statements
  for Learn mode.
* **SEC EDGAR XBRL "company facts"** (data.sec.gov) - every number a company
  has filed, each tagged with its period end date, the date it was FILED and
  the filing's accession number. That filing date is what lets the Play
  dataset prove it uses only information that was public before the
  decision date. It also backs up Learn mode when Yahoo is missing a field.

Every value returned is a "field" dict:
    {"value", "date" (period end / price date), "filed", "source",
     "detail" (tag or row name), "url" (link to the filing, if any)}
"""
from __future__ import annotations

import json
import math
import os
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, Iterable, List, Optional

import numpy as np
import pandas as pd
import requests

import engine

BASE_DIR = Path(__file__).resolve().parent
CACHE_DIR = BASE_DIR / "cache"
DATA_DIR = BASE_DIR / "data"
PLAY_PATH = DATA_DIR / "play_companies.json"

# The SEC asks automated clients to identify themselves. Set SEC_USER_AGENT
# to something like "YourName your@email.com" for heavy use.
SEC_USER_AGENT = os.environ.get("SEC_USER_AGENT",
                                "AnalystAcademy/1.0 analyst-academy@example.com")
SEC_HEADERS = {"User-Agent": SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate"}

YF_SOURCE = "Yahoo Finance (yfinance)"
SEC_SOURCE = "SEC EDGAR XBRL (company facts)"


def field(value, date=None, source=None, detail=None, filed=None, url=None):
    if value is not None:
        try:
            if isinstance(value, (float, np.floating)) and not math.isfinite(value):
                value = None
            elif isinstance(value, (np.integer, np.floating)):
                value = value.item()
        except TypeError:
            pass
    return {"value": value, "date": _ds(date), "filed": _ds(filed),
            "source": source, "detail": detail, "url": url}


def _ds(d) -> Optional[str]:
    if d is None:
        return None
    if isinstance(d, str):
        return d[:10]
    if hasattr(d, "date"):
        d = d.date()
    return d.isoformat()


def _to_date(s) -> date:
    if isinstance(s, date) and not isinstance(s, datetime):
        return s
    if isinstance(s, datetime):
        return s.date()
    return datetime.strptime(str(s)[:10], "%Y-%m-%d").date()


# ==========================================================================
# SEC EDGAR
# ==========================================================================
_session = requests.Session()
_last_sec_call = [0.0]


def _sec_get(url: str) -> dict:
    # Stay well under the SEC's 10 requests/second limit.
    wait = 0.15 - (time.time() - _last_sec_call[0])
    if wait > 0:
        time.sleep(wait)
    _last_sec_call[0] = time.time()
    r = _session.get(url, headers=SEC_HEADERS, timeout=30)
    r.raise_for_status()
    return r.json()


def _cached_json(name: str, url: str, max_age_days: float) -> dict:
    CACHE_DIR.mkdir(exist_ok=True)
    p = CACHE_DIR / name
    if p.exists() and (time.time() - p.stat().st_mtime) < max_age_days * 86400:
        return json.loads(p.read_text())
    data = _sec_get(url)
    p.write_text(json.dumps(data))
    return data


def sec_ticker_map() -> Dict[str, dict]:
    raw = _cached_json("company_tickers.json",
                       "https://www.sec.gov/files/company_tickers.json", 7)
    return {v["ticker"].upper(): {"cik": int(v["cik_str"]), "name": v["title"]}
            for v in raw.values()}


def sec_lookup(ticker: str) -> Optional[dict]:
    t = ticker.upper().replace(".", "-")
    m = sec_ticker_map()
    return m.get(t) or m.get(t.replace("-", "."))


def sec_company_facts(cik: int) -> dict:
    return _cached_json(f"facts_{cik:010d}.json",
                        f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json", 7)


def filing_url(cik: int, accn: Optional[str]) -> Optional[str]:
    if not accn:
        return None
    return f"https://www.sec.gov/Archives/edgar/data/{cik}/{accn.replace('-', '')}/{accn}-index.htm"


# Candidate XBRL tags for each concept (companies use different ones).
REVENUE_TAGS = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet",
                "SalesRevenueGoodsNet", "SalesRevenueServicesNet",
                "RevenuesNetOfInterestExpense", "RegulatedAndUnregulatedOperatingRevenue"]
NET_INCOME_TAGS = ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"]
OCF_TAGS = ["NetCashProvidedByUsedInOperatingActivities",
            "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"]
CAPEX_TAGS = ["PaymentsToAcquirePropertyPlantAndEquipment",
              "PaymentsToAcquireProductiveAssets",
              "PaymentsToAcquirePropertyPlantAndEquipmentAndOtherProductiveAssets",
              # REIT development / improvement lines last, so they only fill gaps
              "PaymentsToDevelopRealEstateAssets", "PaymentsForCapitalImprovements"]
EPS_TAGS = ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"]
SHARES_TAGS = ["WeightedAverageNumberOfDilutedSharesOutstanding",
               "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"]
EQUITY_TAGS = ["StockholdersEquity",
               "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]
CASH_TAGS = ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"]
STI_TAGS = ["ShortTermInvestments", "MarketableSecuritiesCurrent",
            "AvailableForSaleSecuritiesDebtSecuritiesCurrent"]
# Debt: total long-term debt (incl. current portion) if reported, else parts.
# Tickers whose SEC ticker-map entry points at the wrong registrant.
SEC_CIK_OVERRIDES = {"XOM": 34088}

LTD_TOTAL_TAGS = ["LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
                  "DebtLongtermAndShorttermCombinedAmount"]
# Some filers (e.g. Oracle) report borrowings as "notes payable" rather than
# "long-term debt", so those tags are listed after the standard ones.
LTD_NONCURRENT_TAGS = ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations",
                       "LongTermNotesPayable", "LongTermNotesAndLoans"]
LTD_CURRENT_TAGS = ["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent",
                    "DebtCurrent", "NotesPayableCurrent"]
STD_TAGS = ["ShortTermBorrowings", "CommercialPaper"]
BANK_REVENUE_TAGS = ["RevenuesNetOfInterestExpense", "InterestAndDividendIncomeOperating",
                     "RealEstateRevenueNet", "OperatingLeasesIncomeStatementLeaseRevenue"]
DIVIDEND_TAGS = ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends",
                 "DividendsCommonStockCash", "DividendsCommonStock", "DividendsCash"]


def _facts_for(facts: dict, tag: str, unit_pref=("USD", "USD/shares", "shares")) -> list:
    node = facts.get("facts", {}).get("us-gaap", {}).get(tag)
    if not node:
        return []
    units = node.get("units", {})
    for u in unit_pref:
        if u in units:
            return [dict(f, tag=tag) for f in units[u]]
    return []


def _known_before(facts_list: list, before: Optional[date]) -> list:
    if before is None:
        return facts_list
    return [f for f in facts_list if _to_date(f["filed"]) < before]


def _is_annual(f: dict) -> bool:
    if "start" not in f:
        return False
    days = (_to_date(f["end"]) - _to_date(f["start"])).days
    return 330 <= days <= 400 and f.get("form", "").startswith(("10-K", "20-F", "40-F"))


def annual_series(facts: dict, tags: Iterable[str], before: Optional[date] = None,
                  combine: str = "first") -> Dict[str, dict]:
    """Fiscal-year values keyed by period end date (YYYY-MM-DD).

    Only facts FILED before ``before`` are used. If a period was reported more
    than once (e.g. restated as a comparative in a later 10-K), the most
    recently filed version that was still public before ``before`` wins.
    ``combine='max'`` takes the largest value across tags for the same period
    (useful for revenue, where some tags are sub-totals).
    """
    out: Dict[str, dict] = {}
    for tag in tags:
        per_tag: Dict[str, dict] = {}
        for f in _known_before(_facts_for(facts, tag), before):
            if not _is_annual(f):
                continue
            k = f["end"]
            if k not in per_tag or f["filed"] > per_tag[k]["filed"]:
                per_tag[k] = f
        for k, f in per_tag.items():
            if k not in out:
                out[k] = f
            elif combine == "max" and f["val"] > out[k]["val"]:
                out[k] = f
    # Drop near-duplicate period ends (52/53-week years) keeping the latest.
    return dict(sorted(out.items()))


def latest_instant(facts: dict, tags: Iterable[str], before: Optional[date] = None,
                   on_end: Optional[str] = None) -> Optional[dict]:
    """Most recent balance-sheet (point in time) value filed before ``before``.

    Picks the latest period end across all candidate tags; when several tags
    report the same period end, the one listed first wins.
    """
    best, best_key = None, None
    for idx, tag in enumerate(tags):
        for f in _known_before(_facts_for(facts, tag), before):
            if "start" in f:
                continue
            if on_end and f["end"] != on_end:
                continue
            if not f.get("form", "").startswith(("10-K", "10-Q", "20-F", "40-F")):
                continue
            key = (f["end"], -idx, f["filed"])
            if best_key is None or key > best_key:
                best, best_key = f, key
    return best


def _sec_field(f: Optional[dict], cik: int, label=None) -> dict:
    if not f:
        return field(None, source=SEC_SOURCE, detail=label)
    return field(f["val"], date=f["end"], filed=f["filed"], source=SEC_SOURCE,
                 detail=f"us-gaap:{f['tag']} ({f.get('form', '')})",
                 url=filing_url(cik, f.get("accn")))


def _derived(value, inputs: List[dict], formula: str) -> dict:
    dates = [i["date"] for i in inputs if i.get("date")]
    fileds = [i["filed"] for i in inputs if i.get("filed")]
    ok = value is not None and all(i.get("value") is not None for i in inputs)
    return field(value if ok else None, date=max(dates) if dates else None,
                 filed=max(fileds) if fileds else None,
                 source="Calculated", detail=formula)


def sec_fundamentals(ticker: str, before: Optional[date] = None,
                     cik: Optional[int] = None, name: Optional[str] = None) -> dict:
    """Fundamentals from SEC filings, using only filings dated before ``before``
    (or everything, if ``before`` is None). ``cik`` overrides the ticker
    lookup (needed when a company re-registered under a new CIK)."""
    info = sec_lookup(ticker) or {}
    if cik is None:
        if not info:
            raise LookupError(f"{ticker} not found in the SEC ticker list")
        cik = info["cik"]
    info = {"cik": cik, "name": name or info.get("name", ticker)}
    facts = sec_company_facts(cik)

    rev = annual_series(facts, REVENUE_TAGS, before, combine="max")
    if not rev:
        # Banks often tag no "Revenues" line; fall back to their total
        # revenue lines (only used when the standard tags are missing).
        rev = annual_series(facts, BANK_REVENUE_TAGS, before, combine="max")
    ni = annual_series(facts, NET_INCOME_TAGS, before)
    ocf = annual_series(facts, OCF_TAGS, before)
    capex = annual_series(facts, CAPEX_TAGS, before)
    eps = annual_series(facts, EPS_TAGS, before)
    shs = annual_series(facts, SHARES_TAGS, before)
    divs = annual_series(facts, DIVIDEND_TAGS, before)

    if not rev:
        raise LookupError(f"No annual revenue in SEC filings for {ticker}")
    ends = sorted(rev)
    last_end = ends[-1]

    def near(series: dict, end: str) -> Optional[dict]:
        # Match a fiscal year end within a few days (52/53-week calendars).
        if end in series:
            return series[end]
        e = _to_date(end)
        for k, v in series.items():
            if abs((_to_date(k) - e).days) <= 7:
                return v
        return None

    # ---- history (for default ranges) ----
    history = []
    for end in ends[-6:]:
        r = rev[end]
        o, c = near(ocf, end), near(capex, end)
        fcf = (o["val"] - c["val"]) if (o and c) else (o["val"] if o and not capex else None)
        n_i, dv = near(ni, end), near(divs, end)
        eq_end = latest_instant(facts, EQUITY_TAGS, before, on_end=end)
        history.append({"end": end, "filed": max(x["filed"] for x in [r, o, c] if x),
                        "revenue": r["val"], "fcf": fcf,
                        "net_income": n_i["val"] if n_i else None,
                        "equity": eq_end["val"] if eq_end else None,
                        "dividends": abs(dv["val"]) if dv else None})
    # Only consecutive years count for growth
    growth_hist, margin_hist = [], []
    for a, b in zip(history, history[1:]):
        gap = (_to_date(b["end"]) - _to_date(a["end"])).days
        if 330 <= gap <= 400 and a["revenue"]:
            growth_hist.append(b["revenue"] / a["revenue"] - 1)
    for h in history:
        if h["fcf"] is not None and h["revenue"]:
            margin_hist.append(h["fcf"] / h["revenue"])
    roe_hist, payout_hist = roe_payout_history(history)

    f = {}
    f["revenue"] = _sec_field(rev[last_end], cik)
    prev_end = ends[-2] if len(ends) > 1 else None
    f["revenue_prev"] = _sec_field(rev[prev_end] if prev_end else None, cik, "prior fiscal year")
    g = (rev[last_end]["val"] / rev[prev_end]["val"] - 1) if prev_end and rev[prev_end]["val"] else None
    f["revenue_growth"] = _derived(g, [f["revenue"], f["revenue_prev"]],
                                   "Revenue / prior-year revenue - 1")
    f["net_income"] = _sec_field(near(ni, last_end), cik, "NetIncomeLoss")
    pm = (f["net_income"]["value"] / f["revenue"]["value"]) if f["net_income"]["value"] is not None else None
    f["profit_margin"] = _derived(pm, [f["net_income"], f["revenue"]], "Net income / revenue")
    f["operating_cash_flow"] = _sec_field(near(ocf, last_end), cik, "Operating cash flow")
    f["capex"] = _sec_field(near(capex, last_end), cik, "Capital expenditures")
    fcf = None
    if f["operating_cash_flow"]["value"] is not None and f["capex"]["value"] is not None:
        fcf = f["operating_cash_flow"]["value"] - f["capex"]["value"]
    f["fcf"] = _derived(fcf, [f["operating_cash_flow"], f["capex"]],
                        "Operating cash flow - capital expenditures")
    f["eps_diluted"] = _sec_field(near(eps, last_end), cik, "Diluted EPS")
    f["shares"] = _sec_field(near(shs, last_end), cik, "Diluted weighted-average shares")
    # Scale check: a few filers tagged the share count without its "in
    # thousands" scale (ConocoPhillips FY2017: 1,221,038). Compare with the
    # cover-page shares outstanding; a ~1000x gap is a missing scale.
    cover = None
    for u in facts.get("facts", {}).get("dei", {}).get("EntityCommonStockSharesOutstanding", {}).get("units", {}).values():
        for x in _known_before(u, before):
            if cover is None or x["filed"] > cover["filed"]:
                cover = x
    sv = f["shares"]["value"]
    if sv and cover and cover["val"] and 300 < cover["val"] / sv < 3000:
        f["shares"]["value"] = sv * 1000
        f["shares"]["detail"] += (f" x 1000: filed as {sv:,} without its thousands scale "
                                  f"(cover page reports {cover['val']:,} shares outstanding)")

    # ---- balance sheet: latest filing (10-K or 10-Q) before the date ----
    # Total debt = long-term debt (incl. current portion) + short-term
    # borrowings. Use the latest balance-sheet date that reports long-term
    # debt, either as one total tag or as noncurrent + current parts.
    debt_parts, bs_end = [], None
    tot = latest_instant(facts, LTD_TOTAL_TAGS, before)
    nonc = latest_instant(facts, LTD_NONCURRENT_TAGS, before)
    # A total of exactly 0 next to positive noncurrent debt is a tagging
    # artifact (Oracle's FY2022 10-K tags LongTermDebt = 0), so ignore it.
    if tot and tot["val"] == 0 and nonc and nonc["val"] > 0:
        tot = None
    if tot and (not nonc or tot["end"] >= nonc["end"]):
        debt_parts, bs_end = [tot], tot["end"]
    elif nonc:
        bs_end = nonc["end"]
        debt_parts = [nonc]
        cur = latest_instant(facts, LTD_CURRENT_TAGS, before, on_end=bs_end)
        if cur:
            debt_parts.append(cur)
    # If the latest debt line is much older than the latest balance sheet,
    # the company stopped reporting debt (e.g. Meta after 2013 had none).
    # Anchor on the latest balance sheet instead of an old debt figure, so
    # cash and equity are not years out of date.
    eq_latest = latest_instant(facts, EQUITY_TAGS, before)
    if bs_end and eq_latest and (date.fromisoformat(eq_latest["end"])
                                 - date.fromisoformat(bs_end)).days > 200:
        debt_parts, bs_end = [], None
    if bs_end is None:
        eq0 = eq_latest
        bs_end = eq0["end"] if eq0 else None
        cur = latest_instant(facts, LTD_CURRENT_TAGS, before, on_end=bs_end) if bs_end else None
        if cur:
            debt_parts.append(cur)
    for tag in STD_TAGS:
        x = latest_instant(facts, [tag], before, on_end=bs_end) if bs_end else None
        if x:
            debt_parts.append(x)
    if debt_parts:
        f["total_debt"] = field(sum(p["val"] for p in debt_parts), date=bs_end,
                                filed=max(p["filed"] for p in debt_parts), source=SEC_SOURCE,
                                detail=" + ".join(f"us-gaap:{p['tag']}" for p in debt_parts),
                                url=filing_url(cik, debt_parts[0].get("accn")))
    elif bs_end:
        # No debt line items on the latest balance sheet: the company reports
        # no borrowings. Record 0 and say so.
        f["total_debt"] = field(0, date=bs_end, filed=eq_latest["filed"], source=SEC_SOURCE,
                                detail=f"No debt line items on the balance sheet dated {bs_end} (treated as 0)",
                                url=filing_url(cik, eq_latest.get("accn")))
    else:
        f["total_debt"] = field(None, source=SEC_SOURCE, detail="No debt tags found")
    cash = latest_instant(facts, CASH_TAGS, before, on_end=bs_end) or latest_instant(facts, CASH_TAGS, before)
    sti = latest_instant(facts, STI_TAGS, before, on_end=cash["end"]) if cash else None
    if cash:
        f["cash"] = field(cash["val"] + (sti["val"] if sti else 0), date=cash["end"],
                          filed=max(x["filed"] for x in [cash, sti] if x), source=SEC_SOURCE,
                          detail=" + ".join(f"us-gaap:{x['tag']}" for x in [cash, sti] if x),
                          url=filing_url(cik, cash.get("accn")))
    else:
        f["cash"] = field(None, source=SEC_SOURCE, detail="Cash")
    eq = latest_instant(facts, EQUITY_TAGS, before, on_end=bs_end) or latest_instant(facts, EQUITY_TAGS, before)
    f["equity"] = _sec_field(eq, cik, "Stockholders' equity")
    de = None
    if f["total_debt"]["value"] is not None and eq and eq["val"] > 0:
        de = f["total_debt"]["value"] / eq["val"]
    f["debt_to_equity"] = _derived(de, [f["total_debt"], f["equity"]], "Total debt / shareholders' equity")
    if de is None and eq and eq["val"] <= 0:
        f["debt_to_equity"]["detail"] += " (n/m: equity is negative)"

    last_div = near(divs, last_end)
    f["dividends"] = _sec_field(last_div, cik, "Dividends paid to common shareholders")
    if f["dividends"]["value"] is not None:
        f["dividends"]["value"] = abs(f["dividends"]["value"])
    return {"ticker": ticker.upper(), "name": info["name"], "cik": cik, "fields": f,
            "history": history, "growth_history": growth_hist,
            "margin_history": margin_hist, "roe_history": roe_hist,
            "payout_history": payout_hist}


def roe_payout_history(history: List[dict]):
    """ROE = net income / average of opening and closing equity (closing
    equity alone for the first year); payout = dividends / net income.
    Years with missing or non-positive equity are skipped."""
    roe, payout = [], []
    prev = None
    for h in history:
        ni, eq = h.get("net_income"), h.get("equity")
        if ni is not None and eq and eq > 0:
            base = (eq + prev) / 2 if prev and prev > 0 else eq
            roe.append(ni / base)
            if h.get("dividends") is not None and ni > 0:
                payout.append(h["dividends"] / ni)
        prev = eq
    return roe, payout


# ==========================================================================
# Prices (yfinance)
# ==========================================================================
_price_cache: Dict[str, pd.DataFrame] = {}


def price_history(ticker: str, start="2013-01-01", end=None) -> pd.DataFrame:
    """Daily prices with three columns:
       close_adj_split : Yahoo 'Close' (adjusted for later splits only)
       adj_close       : total-return price (splits + dividends)
       raw_close       : the price as actually quoted that day
    """
    import yfinance as yf

    key = f"{ticker}|{start}|{end}"
    if key in _price_cache:
        return _price_cache[key]
    t = yf.Ticker(ticker.replace(".", "-"))
    h = t.history(start=start, end=end, auto_adjust=False, actions=True)
    # Yahoo can return today's row with a blank close before the day settles; drop
    # such trailing rows only (earlier history is left exactly as returned).
    while not h.empty and pd.isna(h["Close"].iloc[-1]):
        h = h.iloc[:-1]
    if h.empty:
        raise LookupError(f"No price history for {ticker}")
    h.index = pd.to_datetime(h.index).tz_localize(None).normalize()
    splits = h["Stock Splits"].replace(0, 1.0)
    # factor to undo splits that happened AFTER each day
    later = splits[::-1].cumprod()[::-1].shift(-1).fillna(1.0)
    df = pd.DataFrame({"close_adj_split": h["Close"], "adj_close": h["Adj Close"],
                       "raw_close": h["Close"] * later})
    _price_cache[key] = df
    return df


def price_on_or_before(df: pd.DataFrame, d: date):
    sub = df[df.index <= pd.Timestamp(d)]
    if sub.empty:
        return None, None
    return sub.index[-1].date(), sub.iloc[-1]


def total_return(df: pd.DataFrame, start: date, end: date) -> Optional[float]:
    d0, r0 = price_on_or_before(df, start)
    d1, r1 = price_on_or_before(df, end)
    if r0 is None or r1 is None or d0 == d1:
        return None
    return float(r1["adj_close"] / r0["adj_close"] - 1)


# ==========================================================================
# Learn mode: latest data for any ticker
# ==========================================================================
def _yf_row(df: Optional[pd.DataFrame], names: List[str]):
    if df is None or df.empty:
        return None, None
    for n in names:
        if n in df.index:
            s = df.loc[n].dropna()
            if not s.empty:
                s = s.sort_index()
                return s, n
    return None, None


def load_current(ticker: str) -> dict:
    """Latest annual numbers + current price for Learn mode.

    SEC filings first (the same pipeline and definitions Play uses, so Learn
    and Play numbers mean the same thing). Yahoo Finance supplies the current
    price and fills any field SEC lacks; Yahoo's own figures are kept under
    "yahoo" so the two sources can be compared. Anything still missing is
    returned with value None so the UI can ask the user to type it in.
    """
    import yfinance as yf

    ticker = ticker.strip().upper()
    notes: List[str] = []
    t = yf.Ticker(ticker)

    def safe(fn, label):
        try:
            return fn()
        except Exception as e:  # network / parsing problems
            notes.append(f"Yahoo {label} unavailable ({type(e).__name__}).")
            return None

    # ---- SEC (primary) ----
    name, sec = ticker, None
    try:
        sec = sec_fundamentals(ticker, cik=SEC_CIK_OVERRIDES.get(ticker))
        name = sec["name"]
    except Exception as e:
        notes.append(f"SEC data unavailable ({e}); using Yahoo Finance instead.")
    keys = ("revenue", "fcf", "total_debt", "cash", "shares")
    fields: Dict[str, dict] = {k: (dict(sec["fields"][k]) if sec else field(None)) for k in keys}
    for k in ("equity", "net_income", "dividends"):
        if sec and k in sec["fields"]:
            fields[k] = dict(sec["fields"][k])
    history: List[dict] = [dict(h) for h in sec["history"]] if sec else []

    # ---- Yahoo (comparison + gap filling) ----
    inc = safe(lambda: t.income_stmt, "income statement")
    cf = safe(lambda: t.cashflow, "cash flow statement")
    bs = safe(lambda: t.balance_sheet, "balance sheet")
    rev, rev_name = _yf_row(inc, ["Total Revenue", "Operating Revenue"])
    fcf, fcf_name = _yf_row(cf, ["Free Cash Flow"])
    debt, debt_name = _yf_row(bs, ["Total Debt"])
    cash, cash_name = _yf_row(bs, ["Cash Cash Equivalents And Short Term Investments",
                                   "Cash And Cash Equivalents"])
    shs, shs_name = _yf_row(bs, ["Ordinary Shares Number", "Share Issued"])

    def last(series, nm, label):
        if series is None:
            return field(None, source=YF_SOURCE, detail=label)
        return field(float(series.iloc[-1]), date=series.index[-1], source=YF_SOURCE,
                     detail=f"{nm} (annual)")

    yahoo = {"revenue": last(rev, rev_name, "Total Revenue"),
             "fcf": last(fcf, fcf_name, "Free Cash Flow"),
             "total_debt": last(debt, debt_name, "Total Debt"),
             "cash": last(cash, cash_name, "Cash"),
             "shares": last(shs, shs_name, "Shares outstanding")}
    for k in keys:
        if fields[k].get("value") is None and yahoo[k]["value"] is not None:
            fields[k] = dict(yahoo[k])
            label = {"fcf": "Free cash flow", "total_debt": "Total debt", "cash": "Cash",
                     "revenue": "Revenue", "shares": "Shares"}[k]
            notes.append(f"{label} is not in the SEC data; "
                         "filled in from Yahoo Finance (not checked against a filing).")
    if len(history) < 2 and rev is not None:
        history = []
        for d, v in rev.items():
            fv = fcf.get(d) if fcf is not None else None
            history.append({"end": _ds(d), "revenue": float(v),
                            "fcf": float(fv) if fv is not None and pd.notna(fv) else None})
        notes.append("Revenue/FCF history from Yahoo Finance (SEC history too short).")

    # Current price (Yahoo)
    price_val, price_date = None, None
    try:
        closes = t.history(period="5d", auto_adjust=False)["Close"].dropna()  # today's row can be blank
        if not closes.empty:
            price_val, price_date = float(closes.iloc[-1]), closes.index[-1]
    except Exception as e:
        notes.append(f"Yahoo price unavailable ({type(e).__name__}).")
    fields["price"] = field(price_val, date=price_date, source=YF_SOURCE, detail="Last close")
    try:
        y1 = t.history(period="1y", auto_adjust=False)["Close"].dropna()
        if len(y1):
            fields["high_52w"] = field(float(y1.max()), date=y1.index[-1], source=YF_SOURCE,
                                       detail="Highest close in the last 52 weeks")
            fields["low_52w"] = field(float(y1.min()), date=y1.index[-1], source=YF_SOURCE,
                                      detail="Lowest close in the last 52 weeks")
    except Exception as e:
        notes.append(f"Yahoo 52-week range unavailable ({type(e).__name__}).")

    history.sort(key=lambda h: h["end"])
    growth_hist = [b["revenue"] / a["revenue"] - 1 for a, b in zip(history, history[1:])
                   if a["revenue"]]
    margin_hist = [h["fcf"] / h["revenue"] for h in history if h["fcf"] is not None and h["revenue"]]

    out = package_for_dcf(ticker, name, fields, history, growth_hist, margin_hist, notes)
    out["yahoo"] = yahoo
    return out


def package_for_dcf(ticker, name, fields, history, growth_hist, margin_hist, notes=None) -> dict:
    """Common shape consumed by the DCF panel (Learn and Play)."""
    td, cash = fields.get("total_debt", {}), fields.get("cash", {})
    nd = None
    if td.get("value") is not None or cash.get("value") is not None:
        nd = (td.get("value") or 0) - (cash.get("value") or 0)
    fields["net_debt"] = field(nd, date=max([x for x in [td.get("date"), cash.get("date")] if x], default=None),
                               source="Calculated", detail="Total debt - cash")
    last_margin = None
    if fields.get("fcf", {}).get("value") is not None and fields.get("revenue", {}).get("value"):
        last_margin = fields["fcf"]["value"] / fields["revenue"]["value"]
    required = ["revenue", "fcf", "total_debt", "cash", "shares", "price"]
    missing = [k for k in required if fields.get(k, {}).get("value") is None]
    return {
        "ticker": ticker,
        "name": name,
        "fields": fields,
        "history": history,
        "growth_history": growth_hist,
        "margin_history": margin_hist,
        "last_fcf_margin": last_margin,
        "defaults": engine.default_ranges(growth_hist, margin_hist),
        "missing": missing,
        "notes": notes or [],
        # A negative latest FCF margin makes the default DCF (which projects
        # the history's margins) say the company is worth little or nothing.
        # Offer a labelled normalized option; the default is unchanged.
        "negative_fcf": last_margin is not None and last_margin < 0,
        "normalized_margin": engine.normalized_margin_range(margin_hist)
        if last_margin is not None and last_margin < 0 else None,
    }


def add_financials(pkg: dict, sector: Optional[str], ke_range: Optional[dict],
                   ticker: Optional[str] = None) -> dict:
    """Attach the P/B + DDM model inputs for Financials (not V/MA).
    Uses only fields already in the package (so Play stays point-in-time)."""
    pkg["model"] = "dcf"
    if not engine.uses_financials_model(ticker or pkg.get("ticker"), sector):
        return pkg
    f = pkg["fields"]
    eq = (f.get("equity") or {}).get("value")
    shares = (f.get("shares") or {}).get("value")
    if not eq or not shares or eq <= 0:
        pkg.setdefault("notes", []).append(
            "Financials model unavailable (no positive book equity); showing the FCF DCF instead.")
        return pkg
    roe_hist, payout_hist = roe_payout_history(pkg.get("history") or [])
    dv = (f.get("dividends") or {}).get("value")
    payout = float(np.median(payout_hist)) if payout_hist else None
    pkg["model"] = "financials"
    pkg["financials"] = {
        "bvps": eq / shares,
        "dps": (dv / shares) if dv else None,
        "payout": payout,
        "roe_history": roe_hist,
        "payout_history": payout_hist,
        "defaults": engine.default_ranges_financials(roe_hist, ke_range),
        "why": ("For banks, insurers and brokers, debt is raw material (deposits and borrowings), "
                "so free cash flow and net debt do not measure what owners get. This card is valued on "
                "book equity instead: justified P/B = (ROE - g) / (r - g), with a two-stage dividend "
                "discount model as a cross-check. r is the CAPM cost of equity."),
    }
    return pkg


# ==========================================================================
# Play dataset
# ==========================================================================
def load_play_dataset(path: Path = PLAY_PATH) -> dict:
    if not path.exists():
        raise FileNotFoundError(
            f"{path} not found. Run `python build_dataset.py` in the backend folder first.")
    return json.loads(path.read_text())
