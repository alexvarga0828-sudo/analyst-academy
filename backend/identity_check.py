"""Ticker / filer identity check for Play cards.

A ticker can change owner (e.g. MTCH was IAC's ticker's successor after the
2020 IAC/Match separation), so SEC filings looked up by CIK and Yahoo prices
looked up by ticker could describe different companies on a past date.

Check: the public float the company reported on its 10-K cover page
(dei:EntityPublicFloat, as of its last Q2 business day, filed before the
decision date) should be close to Yahoo's quoted price on that day x the
SEC diluted share count. The float excludes insiders, so it is usually a bit
below market value; a ratio outside 0.3-1.3 means the price and the filings
probably belong to different companies.
"""
from __future__ import annotations

import json
import sys

import data

LO, HI = 0.3, 1.3


def public_float(facts, before):
    node = facts.get("facts", {}).get("dei", {}).get("EntityPublicFloat", {})
    best = None
    for u in node.get("units", {}).values():
        for f in u:
            if data._to_date(f["filed"]) < before and (best is None or f["end"] > best["end"]):
                best = f
    return best


def check(card) -> dict:
    d = data._to_date(card["decision_date"])
    facts = data.sec_company_facts(card["cik"])
    pf = public_float(facts, d)
    out = {"id": card["id"], "ticker": card["ticker"], "decision_date": card["decision_date"]}
    if not pf or pf["val"] <= 0:
        return {**out, "status": "unverified",
                "reason": "no positive dei:EntityPublicFloat filed before the date"}
    prices = data.price_history(card["ticker"], start="2010-06-01", end=None)
    on, row = data.price_on_or_before(prices, data._to_date(pf["end"]))
    sh = card["snapshot"]["fields"]["shares"]["value"]
    if row is None or not sh:
        return {**out, "status": "unverified", "reason": "no price on the float date"}
    mcap = float(row["raw_close"]) * sh
    ratio = pf["val"] / mcap
    return {**out, "float_date": pf["end"], "public_float": pf["val"], "price_on_float_date": float(row["raw_close"]),
            "shares": sh, "ratio": ratio, "status": "ok" if LO <= ratio <= HI else "mismatch"}


if __name__ == "__main__":
    ds = data.load_play_dataset()
    ids = {int(x) for x in sys.argv[1:]} if len(sys.argv) > 1 else None
    res = []
    for c in ds["companies"]:
        if ids and c["id"] not in ids:
            continue
        try:
            r = check(c)
        except Exception as e:
            r = {"id": c["id"], "ticker": c["ticker"], "status": "unverified", "reason": str(e)}
        res.append(r)
        print(f"{r['id']:>4} {r['ticker']:<5} {r['status']:<10} {r.get('ratio', '') and round(r['ratio'], 2)} {r.get('reason', '')}")
    json.dump(res, open(data.DATA_DIR / "identity_check.json", "w"), indent=1)
