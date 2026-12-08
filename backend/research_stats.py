"""Facts for the "Biases & limitations" page, computed from the data files.

Writes frontend/public/research/biases.json with:
  - the no-look-ahead validation (how many values were checked, violations)
  - sector and year mix of the Play cards
  - the survivorship cards and how they did over 2015-2024
  - which failed companies could not be added (no price history on Yahoo)
  - a bank example (JPMorgan) from the Learn data
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path

import data
from build_dataset import validate

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "frontend" / "public" / "research" / "biases.json"
FAILED = [("SIVB", "SVB Financial (bank failed March 2023)"),
          ("BBBY", "Bed Bath & Beyond (bankrupt April 2023)"),
          ("FRC", "First Republic Bank (failed May 2023)"),
          ("CHK", "Chesapeake Energy (bankrupt June 2020)"),
          ("WBA", "Walgreens Boots Alliance (taken private 2025)")]


def main() -> int:
    ds = json.loads(data.PLAY_PATH.read_text())
    cards = ds["companies"]
    core = [c for c in cards if not c.get("survivorship_card")]
    extra = [c for c in cards if c.get("survivorship_card")]

    n_fields = sum(1 for c in cards for f in c["snapshot"]["fields"].values() if f.get("value") is not None)
    n_hist = sum(len(c["snapshot"]["history"]) for c in cards)
    gaps = [(date.fromisoformat(c["decision_date"]) - date.fromisoformat(f["filed"])).days
            for c in cards for f in c["snapshot"]["fields"].values() if f.get("filed")]
    look_ahead = {"cards": len(cards), "values_checked": n_fields, "history_rows_checked": n_hist,
                  "violations": validate(ds),
                  "min_days_filing_before_decision": min(gaps), "median_days": sorted(gaps)[len(gaps) // 2]}

    sectors = Counter(c["sector"] for c in core)
    years = Counter(c["decision_date"][:4] for c in core)
    original = [c for c in core if not c.get("expansion_card")]
    expansion = [c for c in core if c.get("expansion_card")]
    sector_year = {sec: dict(sorted(Counter(c["decision_date"][:4] for c in core if c["sector"] == sec).items()))
                   for sec in sorted(sectors)}
    import engine
    model_mix = Counter("financials (P/B)" if engine.uses_financials_model(c["ticker"], c["sector"]) else "FCF DCF"
                        for c in core)

    # Did the failed companies have price data? (They are what survivorship removes.)
    failed = []
    for t, label in FAILED:
        try:
            p = data.price_history(t, start="2015-01-01", end="2024-12-31")
            failed.append({"ticker": t, "label": label, "price_rows": len(p)})
        except Exception as e:
            failed.append({"ticker": t, "label": label, "price_rows": 0, "error": str(e)})

    surv = [{"id": c["id"], "ticker": c["ticker"], "name": c["name"], "sector": c["sector"],
             "decision_date": c["decision_date"], "long_run": c["long_run"],
             "excess_12m": c["reveal"]["excess_return"]} for c in extra]

    # How did the original 43 core companies do over the same 2015-2024 window?
    spy = data.price_history("SPY", start="2014-06-01", end="2025-01-15")
    core_lr = []
    for c in original:
        try:
            p = data.price_history(c["ticker"], start="2014-06-01", end="2025-01-15")
            s0 = max(date(2015, 1, 2), p.index[0].date())
            core_lr.append({"ticker": c["ticker"], "start": s0.isoformat(),
                            "stock": data.total_return(p, s0, date(2024, 12, 31)),
                            "spy": data.total_return(spy, s0, date(2024, 12, 31))})
        except Exception as e:
            core_lr.append({"ticker": c["ticker"], "error": str(e)})
    ok = [x for x in core_lr if x.get("stock") is not None]
    core_long_run = {"n": len(ok), "beat_spy": sum(x["stock"] > x["spy"] for x in ok),
                     "median_stock": sorted(x["stock"] for x in ok)[len(ok) // 2],
                     "worst": min(ok, key=lambda x: x["stock"]),
                     "spy_2015_2024": data.total_return(spy, date(2015, 1, 2), date(2024, 12, 31))}

    # Bank example from the Learn snapshot + the Yahoo/SEC comparison
    learn = json.loads((ROOT.parent / "frontend" / "static-data" / "learn.json").read_text())
    jpm = learn["companies"].get("JPM")
    bank = None
    if jpm:
        f, y = jpm["fields"], jpm.get("yahoo", {})
        bank = {"ticker": "JPM", "name": jpm["name"],
                "sec_fcf": f["fcf"]["value"], "fcf_source": f["fcf"]["source"], "fcf_detail": f["fcf"]["detail"],
                "yahoo_fcf": (y.get("fcf") or {}).get("value"), "yahoo_fcf_date": (y.get("fcf") or {}).get("date"),
                "revenue": f["revenue"]["value"], "total_debt": f["total_debt"]["value"],
                "total_debt_detail": f["total_debt"]["detail"], "cash": f["cash"]["value"],
                "notes": jpm.get("notes", [])}
    fin_cards = [{"ticker": c["ticker"], "name": c["name"], "model": "financials" if engine.uses_financials_model(
        c["ticker"], c["sector"]) else "dcf"} for c in core if c["sector"] == "Financials"]

    skipped = []
    for x in ds["meta"].get("skipped", []):
        try:
            p = data.price_history(x["ticker"], start="2014-06-01", end="2025-01-15")
            r = data.total_return(p, date(2015, 1, 2), date(2024, 12, 31))
        except Exception:
            r = None
        skipped.append({**x, "return_2015_2024": r})
    core_max = max(ok, key=lambda x: x["stock"])
    core_long_run["best"] = core_max

    out = {"look_ahead": look_ahead, "sectors": dict(sectors.most_common()), "years": dict(sorted(years.items())),
           "n_core": len(core), "survivorship_cards": surv, "failed_companies": failed,
           "core_long_run": core_long_run, "bank": bank, "financials_in_deck": fin_cards,
           "skipped_when_building": skipped,
           "n_original": len(original), "n_expansion": len(expansion),
           "sectors_original": dict(Counter(c["sector"] for c in original).most_common()),
           "years_original": dict(sorted(Counter(c["decision_date"][:4] for c in original).items())),
           "sector_year": sector_year, "model_mix": dict(model_mix),
           "expansion_meta": {k: v for k, v in ds["meta"].get("expansion", {}).items()},
           "decision_date_range": [min(c["decision_date"] for c in core), max(c["decision_date"] for c in core)]}
    OUT.write_text(json.dumps(out, indent=1, default=str))
    print(json.dumps({k: v for k, v in out.items() if k not in ("failed_companies",)}, indent=1, default=str)[:3000])
    return 0


if __name__ == "__main__":
    sys.exit(main())
