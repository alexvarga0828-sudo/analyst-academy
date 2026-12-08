"""Check the app's numbers against the original SEC filings.

For a sample of Play cards (one per sector) this script opens the actual
10-K / 10-Q document each value came from (the filing URL stored with the
value), reads the number printed in that document, and compares it with what
the app uses. Filings since mid-2019 are "inline XBRL": the number you read on
the page is wrapped in an <ix:nonFraction> tag that names the accounting
concept and the period, so we can find it without guessing which table cell
it is.

It also checks Oracle's latest fiscal year (the -$23.7B free cash flow that
Learn shows) and compares the Learn data source (Yahoo Finance) with the
SEC filing for the same fiscal year.

What this does NOT prove: the comparison uses the tag the company itself
attached to the number. If a company tagged a number wrongly, both sides
would agree and the check would still pass. What it does prove is that our
pipeline picked the right company, the right filing, the right fiscal
period and the right line item, and did the arithmetic (FCF, totals) right.

Usage:  python verify_filings.py         -> frontend/public/research/verification.json
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import requests

import data

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "frontend" / "public" / "research" / "verification.json"
CACHE = ROOT / "cache" / "filings"

# One card per sector, all with decision dates after inline XBRL became
# mandatory for large filers (fiscal periods ending after 2019-06-15).
SAMPLE = ["AAPL", "META", "AMZN", "WMT", "AMGN", "CVX", "DUK", "MA"]
TOLERANCE = 0.001
CIK_OVERRIDES = {"XOM": 34088}  # 0.1%: anything larger is a mismatch

_get_last = [0.0]


def fetch(url: str) -> str:
    """GET a page from sec.gov (cached on disk; at most ~5 requests/second)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".html")
    if path.exists():
        return path.read_text(errors="replace")
    wait = 0.25 - (time.time() - _get_last[0])
    if wait > 0:
        time.sleep(wait)
    r = requests.get(url, headers=data.SEC_HEADERS, timeout=60)
    _get_last[0] = time.time()
    r.raise_for_status()
    path.write_text(r.text)
    return r.text


def primary_document(index_url: str) -> tuple[str, str]:
    """(form type, URL of the main document) from a filing's index page."""
    page = fetch(index_url)
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
        cells = [re.sub(r"<[^>]+>", " ", c).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        hrefs = re.findall(r'href="([^"]+)"', row)
        if len(cells) >= 4 and cells[0] == "1" and hrefs:
            href = hrefs[0].replace("/ix?doc=", "")
            form = cells[3] or cells[1]
            return form, "https://www.sec.gov" + href
    raise LookupError(f"no primary document on {index_url}")


_CTX = re.compile(r"<(?:\w+:)?context\b[^>]*\bid=\"([^\"]+)\"[^>]*>(.*?)</(?:\w+:)?context>", re.S | re.I)
_FACT = re.compile(r"<ix:nonFraction\b([^>]*)>(.*?)</ix:nonFraction>", re.S | re.I)
_ATTR = re.compile(r'([\w:]+)="([^"]*)"')


def parse_inline_xbrl(doc: str):
    """Contexts (id -> period, has-dimensions) and numeric facts in a document."""
    contexts = {}
    for cid, body in _CTX.findall(doc):
        inst = re.search(r"<(?:\w+:)?instant>\s*([\d-]+)", body)
        start = re.search(r"<(?:\w+:)?startDate>\s*([\d-]+)", body)
        end = re.search(r"<(?:\w+:)?endDate>\s*([\d-]+)", body)
        contexts[cid] = {
            "instant": inst.group(1) if inst else None,
            "start": start.group(1) if start else None,
            "end": end.group(1) if end else None,
            "dimensions": bool(re.search(r"(?:explicitMember|typedMember)", body)),
        }
    facts = []
    for attrs, inner in _FACT.findall(doc):
        a = dict(_ATTR.findall(attrs))
        text = html.unescape(re.sub(r"<[^>]+>", "", inner)).strip()
        fmt = a.get("format", "")
        if "zero" in fmt or text in ("-", "—", "–"):
            num = 0.0
        else:
            digits = re.sub(r"[^\d.]", "", text.replace(",", ""))
            if not digits:
                continue
            num = float(digits)
        num *= 10 ** int(a.get("scale", "0") or 0)
        if a.get("sign") == "-":
            num = -num
        facts.append({"name": a.get("name"), "context": a.get("contextRef"), "value": num,
                      "printed": text, "scale": int(a.get("scale", "0") or 0)})
    return contexts, facts


def find_fact(parsed, concept: str, period_end: str, duration: bool):
    """The value the document reports for ``concept`` at ``period_end``
    (a full-year period if ``duration``; a balance-sheet date otherwise),
    ignoring breakdowns by segment/product (dimensioned contexts)."""
    contexts, facts = parsed
    hits = []
    for f in facts:
        if f["name"] != concept:
            continue
        c = contexts.get(f["context"])
        if not c or c["dimensions"]:
            continue
        if duration:
            if c["end"] != period_end or not c["start"]:
                continue
            days = (date.fromisoformat(c["end"]) - date.fromisoformat(c["start"])).days
            if not 330 <= days <= 400:
                continue
        elif c["instant"] != period_end:
            continue
        hits.append(f)
    # The same number can appear twice (e.g. "$13.9 billion" in the text and
    # 13,861 in a table, both in millions of dollars): use the most precise.
    return min(hits, key=lambda f: f["scale"] - len(re.sub(r"\D", "", f["printed"])) / 100) if hits else None


def find_any_period(parsed, concept: str):
    """First undimensioned value of ``concept`` (used for the cover page)."""
    contexts, facts = parsed
    for f in facts:
        c = contexts.get(f["context"])
        if f["name"] == concept and c and not c["dimensions"]:
            return f, c
    return None, None


def scale_word(scale: int) -> str:
    return {0: "", 3: " (in thousands)", 6: " (in millions)", 9: " (in billions)"}.get(scale, f" (x10^{scale})")


def compare(app_value, filing_value):
    if app_value is None or filing_value is None:
        return None, None
    if filing_value == 0:
        diff = 0.0 if app_value == 0 else None
    else:
        diff = (app_value - filing_value) / abs(filing_value)
    return diff, (diff is not None and abs(diff) <= TOLERANCE)


class Doc:
    """One filing: index URL -> parsed primary document (cached per run)."""
    _cache: dict = {}

    def __init__(self, index_url):
        if index_url not in Doc._cache:
            form, url = primary_document(index_url)
            raw = fetch(url)
            Doc._cache[index_url] = (form, url, parse_inline_xbrl(raw))
        self.index_url = index_url
        self.form, self.url, self.parsed = Doc._cache[index_url]


def tags_in(detail: str) -> list[str]:
    return re.findall(r"us-gaap:(\w+)", detail or "")


def check_simple(fl, label, duration=True):
    """A value the app took straight from one tagged line item."""
    row = {"field": label, "app_value": fl.get("value"), "period": fl.get("date"),
           "concept": ", ".join(tags_in(fl.get("detail"))), "filing_url": fl.get("url")}
    tags = tags_in(fl.get("detail"))
    if not fl.get("url") or not tags:
        return {**row, "status": "unverified", "note": "no filing link stored for this value"}
    doc = Doc(fl["url"])
    row.update(form=doc.form, document_url=doc.url)
    f = find_fact(doc.parsed, "us-gaap:" + tags[0], fl["date"], duration)
    if not f:
        return {**row, "status": "unverified",
                "note": "number not found as inline XBRL in this document"}
    diff, ok = compare(fl["value"], f["value"])
    return {**row, "filing_value": f["value"], "printed": f["printed"] + scale_word(f["scale"]),
            "pct_diff": diff, "match": ok, "status": "checked"}


def check_sum(fl, label):
    """A balance-sheet value the app built by adding tagged line items."""
    row = {"field": label, "app_value": fl.get("value"), "period": fl.get("date"),
           "concept": " + ".join(tags_in(fl.get("detail"))), "filing_url": fl.get("url")}
    tags = tags_in(fl.get("detail"))
    if fl.get("url") and not tags and fl.get("value") == 0:
        # The app says "no debt on the latest balance sheet": confirm that
        # none of the debt line items appear in that filing for that date.
        doc = Doc(fl["url"])
        row.update(form=doc.form, document_url=doc.url, concept="(none reported)")
        found = [t for t in data.LTD_TOTAL_TAGS + data.LTD_NONCURRENT_TAGS + data.LTD_CURRENT_TAGS
                 + data.STD_TAGS if find_fact(doc.parsed, "us-gaap:" + t, fl["date"], False)]
        if found:
            return {**row, "status": "checked", "filing_value": None, "match": False,
                    "printed": "debt tags present: " + ", ".join(found)}
        return {**row, "status": "checked", "filing_value": 0, "pct_diff": 0.0, "match": True,
                "printed": "no debt line items on this balance sheet"}
    if not fl.get("url") or not tags:
        return {**row, "status": "unverified", "note": "no filing link stored for this value"}
    doc = Doc(fl["url"])
    row.update(form=doc.form, document_url=doc.url)
    parts, printed = [], []
    for t in tags:
        f = find_fact(doc.parsed, "us-gaap:" + t, fl["date"], duration=False)
        if not f:
            return {**row, "status": "unverified",
                    "note": f"{t} at {fl['date']} not found as inline XBRL in this document"}
        parts.append(f["value"])
        printed.append(f"{t} {f['printed']}{scale_word(f['scale'])}")
    total = sum(parts)
    diff, ok = compare(fl["value"], total)
    return {**row, "filing_value": total, "printed": " + ".join(printed),
            "pct_diff": diff, "match": ok, "status": "checked"}


def check_fcf(fields):
    """FCF is calculated, so recompute it from the two filing numbers."""
    ocf = check_simple(fields["operating_cash_flow"], "Operating cash flow")
    capex = check_simple(fields["capex"], "Capital expenditures")
    row = {"field": "Free cash flow (OCF - capex)", "app_value": fields["fcf"]["value"],
           "period": fields["fcf"]["date"], "concept": "calculated: OCF - capex",
           "filing_url": fields["operating_cash_flow"].get("url"),
           "document_url": ocf.get("document_url"), "form": ocf.get("form")}
    if ocf.get("status") != "checked" or capex.get("status") != "checked":
        return ocf, capex, {**row, "status": "unverified", "note": "OCF or capex not found in the filing"}
    fv = ocf["filing_value"] - capex["filing_value"]
    diff, ok = compare(fields["fcf"]["value"], fv)
    return ocf, capex, {**row, "filing_value": fv,
                        "printed": f"{ocf['printed']} - {capex['printed']}",
                        "pct_diff": diff, "match": ok, "status": "checked"}


def check_card(card) -> dict:
    f = card["snapshot"]["fields"]
    rows = [check_simple(f["revenue"], "Revenue")]
    ocf, capex, fcf = check_fcf(f)
    rows += [ocf, capex, fcf]
    rows.append(check_simple(f["shares"], "Diluted weighted-average shares"))
    rows.append(check_sum(f["total_debt"], "Total debt"))
    rows.append(check_sum(f["cash"], "Cash + short-term investments"))

    # Cover-page shares outstanding (what people usually mean by "shares
    # outstanding"). The app uses diluted weighted-average shares instead,
    # so this is shown for comparison, not scored as a match.
    info = None
    if f["shares"].get("url"):
        doc = Doc(f["shares"]["url"])
        cov, ctx = find_any_period(doc.parsed, "dei:EntityCommonStockSharesOutstanding")
        if cov:
            diff, _ = compare(f["shares"]["value"], cov["value"])
            info = {"field": "Cover-page shares outstanding (for comparison)",
                    "app_value": f["shares"]["value"], "filing_value": cov["value"],
                    "printed": cov["printed"] + scale_word(cov["scale"]),
                    "period": ctx["instant"] or ctx["end"], "pct_diff": diff, "match": None,
                    "status": "info", "form": doc.form, "document_url": doc.url,
                    "note": "Different measure: the app uses diluted weighted-average shares "
                            "for the year, the cover page counts basic shares on one later date."}
    if info:
        rows.append(info)
    return {"id": card["id"], "ticker": card["ticker"], "name": card["name"],
            "sector": card["sector"], "decision_date": card["decision_date"], "rows": rows}


def oracle_latest() -> dict:
    """Oracle's latest fiscal year: SEC 10-K vs the Yahoo numbers in Learn."""
    sec = data.sec_fundamentals("ORCL")
    f = sec["fields"]
    rows = [check_simple(f["revenue"], "Revenue")]
    ocf, capex, fcf = check_fcf(f)
    rows += [ocf, capex, fcf]
    learn_path = ROOT.parent / "frontend" / "static-data" / "learn.json"
    yahoo = None
    if learn_path.exists():
        ld = json.loads(learn_path.read_text())
        yahoo = ld["companies"].get("ORCL") if "companies" in ld else ld.get("ORCL")
    yrow = None
    if yahoo:
        yf = yahoo.get("yahoo") or yahoo["fields"]
        yrow = {"yahoo_fcf": yf["fcf"]["value"], "yahoo_revenue": yf["revenue"]["value"],
                "yahoo_date": yf["fcf"]["date"]}
    hist = [{"end": h["end"], "revenue": h["revenue"], "fcf": h["fcf"]} for h in sec["history"][-5:]]
    return {"rows": rows, "yahoo": yrow, "history": hist}


def first_10k_filed(facts, fy_end: str):
    """(SEC fiscal-year end, date the 10-K for it was first filed) for the
    fiscal year ending within 10 days of ``fy_end`` (Yahoo rounds to month end)."""
    target = date.fromisoformat(fy_end)
    best = None
    for tag in data.REVENUE_TAGS:
        for f in data._facts_for(facts, tag):
            if not f.get("form", "").startswith("10-K") or "start" not in f:
                continue
            e = date.fromisoformat(f["end"])
            span = (e - date.fromisoformat(f["start"])).days
            if abs((e - target).days) <= 10 and 330 <= span <= 400:
                if best is None or f["filed"] < best[1]:
                    best = (f["end"], f["filed"])
    return best


def explain_gap(cik, facts, fy_end, gap, duration):
    """Look in that year's 10-K for a single line item equal to the gap
    between Yahoo and SEC. Returns a sentence, or 'Unexplained'."""
    accns = {f["accn"] for tag in data.REVENUE_TAGS for f in data._facts_for(facts, tag)
             if f["end"] == fy_end and f.get("form", "").startswith("10-K")}
    for accn in sorted(accns):
        doc = Doc(data.filing_url(cik, accn))
        contexts, fs = doc.parsed
        for f in fs:
            c = contexts.get(f["context"])
            if not c or c["dimensions"] or not f["value"]:
                continue
            if (c["end"] if duration else c["instant"]) != fy_end:
                continue
            if abs(abs(f["value"]) - abs(gap)) <= TOLERANCE * abs(gap):
                return (f"Gap of {gap/1e6:,.0f} ($M) equals the 10-K line {f['name']} "
                        f"({f['printed']}{scale_word(f['scale'])}), which Yahoo "
                        f"{'includes' if gap > 0 else 'leaves out'}")
    return "Unexplained: no single 10-K line item equals the gap"


def yahoo_vs_sec(tickers) -> list:
    """Yahoo Finance vs SEC for the SAME fiscal year and balance-sheet date.

    Learn used Yahoo Finance before this check; it now uses the SEC pipeline
    (like Play) and keeps Yahoo's figures for this comparison."""
    learn = json.loads((ROOT.parent / "frontend" / "static-data" / "learn.json").read_text())
    out = []
    for t in tickers:
        pkg = learn["companies"].get(t)
        if not pkg or "yahoo" not in pkg:
            continue
        y = pkg["yahoo"]
        cik = CIK_OVERRIDES.get(t) or data.sec_lookup(t)["cik"]
        facts = data.sec_company_facts(cik)
        fy = first_10k_filed(facts, (y["revenue"]["date"] or "")[:10]) if y["revenue"]["date"] else None
        if not fy:
            out.append({"ticker": t, "field": "all", "note": "no SEC 10-K for Yahoo's fiscal year"})
            continue
        fy_end, filed = fy
        # Everything known the day after that 10-K was filed = that fiscal
        # year's annual numbers and its year-end balance sheet.
        sec = data.sec_fundamentals(t, before=date.fromisoformat(filed) + timedelta(days=1), cik=cik)
        sf = sec["fields"]
        leases = {}
        for tag in ("OperatingLeaseLiabilityNoncurrent", "OperatingLeaseLiability",
                    "FinanceLeaseLiability", "FinanceLeaseLiabilityNoncurrent"):
            x = data.latest_instant(facts, [tag], None, on_end=sf["total_debt"].get("date"))
            if x:
                leases[tag] = x["val"]
        for key, label in (("revenue", "Revenue"), ("fcf", "Free cash flow"),
                           ("shares", "Shares"), ("total_debt", "Total debt"), ("cash", "Cash")):
            yv, sv = y[key]["value"], sf[key]["value"]
            diff = (yv - sv) / abs(sv) if yv is not None and sv else None
            row = {"ticker": t, "field": label, "fiscal_year_end": fy_end,
                   "yahoo_value": yv, "yahoo_detail": y[key]["detail"],
                   "sec_value": sv, "sec_detail": sf[key]["detail"], "sec_date": sf[key]["date"],
                   "pct_diff": diff, "explained": None}
            if diff is not None and abs(diff) <= TOLERANCE:
                row["explained"] = "Same number"
            elif key == "shares":
                row["explained"] = ("Different measure: Yahoo counts shares outstanding on the "
                                    "balance-sheet date; SEC field is diluted weighted-average shares")
            elif key == "total_debt" and sv is not None and yv is not None:
                combos = [(t1, lv) for t1, lv in leases.items()]
                if "OperatingLeaseLiability" in leases and "FinanceLeaseLiability" in leases:
                    combos.append(("OperatingLeaseLiability + FinanceLeaseLiability",
                                   leases["OperatingLeaseLiability"] + leases["FinanceLeaseLiability"]))
                for tag, lv in combos:
                    if abs(sv + lv - yv) <= TOLERANCE * abs(yv):
                        row["explained"] = (f"Yahoo adds lease liabilities: SEC debt {sv/1e6:,.0f} + "
                                            f"{tag} {lv/1e6:,.0f} = {(sv+lv)/1e6:,.0f} ($M)")
            elif key == "fcf" and sv is None:
                row["explained"] = ("SEC: no capital-expenditure line under the standard tags "
                                    "(banks have none; some companies use their own tag)")
            if row["explained"] is None and yv is not None and sv is not None:
                row["explained"] = explain_gap(cik, facts, fy_end, yv - sv, key in ("revenue", "fcf"))
            out.append(row)
    return out


# Bugs this check exposed, with the values before and after the fix (taken
# from diffing play_companies.json before/after `build_dataset.py --keep-dates`).
FIXES = [
    {"ticker": "ORCL", "field": "Total debt", "card_date": "2023-04-05",
     "before": 0, "after": 91811000000,
     "cause": "Oracle tags LongTermDebt = 0 and reports borrowings as notes payable "
              "(LongTermNotesAndLoans + NotesPayableCurrent), which were not in our tag list.",
     "fix": "Added the notes-payable tags; a total of exactly 0 next to positive notes is ignored."},
    {"ticker": "ORCL", "field": "Cash + short-term investments", "card_date": "2023-04-05",
     "before": 21902000000, "after": 8769000000,
     "cause": "Same bug: with no debt date found, cash was read from the older 2022-05-31 balance sheet.",
     "fix": "Now read from the latest balance sheet before the decision date (10-Q, 2023-02-28)."},
    {"ticker": "META", "field": "Cash + short-term investments", "card_date": "2020-08-31",
     "before": 11449000000, "after": 58240000000,
     "cause": "Meta has reported no debt line since 2013; the balance-sheet date was anchored on "
              "the last debt line, so cash and equity came from the 2013 balance sheet.",
     "fix": "If the last debt line is > 200 days older than the latest balance sheet, use the "
            "latest balance sheet and record debt as 0 (checked: no debt lines in that filing)."},
    {"ticker": "META", "field": "Shareholders' equity", "card_date": "2020-08-31",
     "before": 15470000000, "after": 110447000000,
     "cause": "Same 2013 balance-sheet bug.", "fix": "Same fix."},
]


def main(argv=None) -> int:
    ds = json.loads(data.PLAY_PATH.read_text())
    cards = {c["ticker"]: c for c in ds["companies"]}
    results = []
    for t in SAMPLE + ["ORCL"]:
        print(f"Checking {t} ...")
        results.append(check_card(cards[t]))
    print("Checking Oracle's latest 10-K ...")
    orcl = oracle_latest()
    print("Comparing Yahoo (Learn) with SEC ...")
    yvs = yahoo_vs_sec(["ORCL", "AAPL", "JPM", "XOM", "NEE", "NVDA", "WMT", "DUK"])

    scored = [r for c in results for r in c["rows"] if r.get("status") == "checked"]
    summary = {
        "companies": len(results), "values_checked": len(scored),
        "matches": sum(1 for r in scored if r["match"]),
        "mismatches": [f"{c['ticker']} {r['field']}" for c in results for r in c["rows"]
                       if r.get("status") == "checked" and not r["match"]],
        "unverified": [f"{c['ticker']} {r['field']}: {r.get('note')}" for c in results
                       for r in c["rows"] if r.get("status") == "unverified"],
        "tolerance": TOLERANCE,
    }
    out = {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "summary": summary, "fixes": FIXES, "cards": results, "oracle_latest": orcl, "yahoo_vs_sec": yvs}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1))
    print(json.dumps(summary, indent=1))
    print(f"Wrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
