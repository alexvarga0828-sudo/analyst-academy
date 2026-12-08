"""FastAPI backend for Analyst Academy.

Run:  uvicorn main:app --reload --port 8000   (from the backend folder)

Play-mode safety: the deck endpoint sends ONLY values known before each
card's decision date, and strips every date (period ends, filing dates,
links) so the decision date can't be inferred. The reveal endpoint is the
only place future data (returns, next-year growth) leaves the server.
"""
from __future__ import annotations

import random
import time
from pathlib import Path
from typing import Dict, Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import capm
import data
import engine

app = FastAPI(title="Analyst Academy API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

FRONT_METRICS = ["price", "pe", "revenue_growth", "profit_margin", "debt_to_equity", "fcf",
                 "trailing_12m_return"]
BEAT_THRESHOLD = 0.05  # 5 percentage points vs SPY


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------
_learn_cache: Dict[str, tuple] = {}


def _play() -> dict:
    try:
        return data.load_play_dataset()
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))


def _card(card_id: int) -> dict:
    for c in _play()["companies"]:
        if c["id"] == card_id:
            return c
    raise HTTPException(404, f"No card {card_id}")


def _strip_dates(fl: dict) -> dict:
    """Value + where it came from, with no dates (dates would hint at the year)."""
    src = fl.get("source")
    if src == data.SEC_SOURCE:
        src = "SEC 10-K / 10-Q filed before the decision date"
    elif src == data.YF_SOURCE:
        src = "Yahoo Finance price on the decision date"
    return {"value": fl.get("value"), "date": None, "filed": None, "source": src,
            "detail": (fl.get("detail") or "").split(",")[0] if fl.get("source") == data.YF_SOURCE
            else fl.get("detail"), "url": None}


def _play_dcf_package(c: dict, blind: bool) -> dict:
    snap = c["snapshot"]
    sf = snap["fields"]
    fields = {k: _strip_dates(sf[k]) for k in ("revenue", "fcf", "total_debt", "cash", "shares", "price",
                                                "equity", "net_income", "dividends", "high_52w", "low_52w") if k in sf}
    n = len(snap["history"])
    history = [{"end": f"FY-{n - 1 - i}" if i < n - 1 else "Latest FY",
                "revenue": h["revenue"], "fcf": h["fcf"],
                **{k: h.get(k) for k in ("net_income", "equity", "dividends")}}
               for i, h in enumerate(snap["history"])]
    label = "Mystery Company" if blind else c["name"]
    pkg = data.package_for_dcf("" if blind else c["ticker"], label, fields, history,
                               snap["growth_history"], snap["margin_history"])
    pkg["fields"]["net_debt"]["date"] = None
    extra = capm.public_view(snap.get("capm"), snap.get("multiples"), blind)
    pkg.update(extra)
    if extra["capm"]:
        pkg["defaults"]["wacc"] = extra["capm"]["wacc_range"]
    data.add_financials(pkg, c["sector"], (extra["capm"] or {}).get("ke_range"), ticker=c["ticker"])
    return pkg


# --------------------------------------------------------------------------
# Learn
# --------------------------------------------------------------------------
@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/learn/{ticker}")
def learn(ticker: str):
    t = ticker.strip().upper()
    if not t or len(t) > 10:
        raise HTTPException(400, "Enter a ticker symbol like AAPL")
    hit = _learn_cache.get(t)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    pkg = data.load_current(t)
    if pkg["fields"]["revenue"]["value"] is None and pkg["fields"]["price"]["value"] is None:
        raise HTTPException(404, f"Couldn't find data for '{t}'. Check the ticker symbol.")
    pkg = capm.learn_extras(pkg)
    _learn_cache[t] = (time.time(), pkg)
    return pkg


class TriRange(BaseModel):
    low: float
    mode: float
    high: float


class SimRequest(BaseModel):
    revenue: float
    net_debt: float
    shares: float = Field(gt=0)
    price: Optional[float] = None
    ranges: Dict[str, TriRange]
    n: int = Field(10_000, ge=100, le=50_000)
    seed: Optional[int] = None


@app.post("/api/simulate")
def simulate(req: SimRequest):
    try:
        ranges = {k: v.model_dump() for k, v in req.ranges.items()}
        res = engine.monte_carlo(req.revenue, req.net_debt, req.shares, req.price,
                                 ranges, n=req.n, seed=req.seed)
        base = {k: ranges[k]["mode"] for k in engine.INPUT_NAMES}
        if base["terminal_growth"] < base["wacc"]:
            res["breakdown"] = engine.dcf_breakdown(req.revenue, net_debt=req.net_debt,
                                                    shares=req.shares, **base)
    except (ValueError, KeyError) as e:
        raise HTTPException(400, str(e))
    res.pop("values")  # 10k floats aren't needed; the histogram is
    return res


class FinSimRequest(BaseModel):
    bvps: float = Field(gt=0)
    dps: Optional[float] = None
    payout: Optional[float] = None
    price: Optional[float] = None
    ranges: Dict[str, TriRange]
    n: int = Field(10_000, ge=100, le=50_000)
    seed: Optional[int] = None


@app.post("/api/simulate_financials")
def simulate_financials(req: FinSimRequest):
    try:
        ranges = {k: v.model_dump() for k, v in req.ranges.items()}
        res = engine.monte_carlo_financials(req.bvps, req.dps, req.payout, req.price, ranges,
                                            n=req.n, seed=req.seed)
    except (ValueError, KeyError) as e:
        raise HTTPException(400, str(e))
    res.pop("values")
    return res


# --------------------------------------------------------------------------
# Play
# --------------------------------------------------------------------------
@app.get("/api/play/deck")
def deck(size: int = 10, blind: bool = False, seed: Optional[int] = None, ids: Optional[str] = None):
    companies = _play()["companies"]
    if ids:  # a fixed deck (daily challenge, room or class code), in the given order
        by_id = {c["id"]: c for c in companies}
        try:
            wanted = [int(x) for x in ids.split(",")][:20]
        except ValueError:
            raise HTTPException(400, "ids must be comma-separated card ids")
        if any(i not in by_id for i in wanted):
            raise HTTPException(404, "Unknown card id")
        picks = [by_id[i] for i in wanted]
    else:
        rng = random.Random(seed)
        picks = rng.sample(companies, min(size, len(companies)))
    cards = []
    for i, c in enumerate(picks, 1):
        sf = c["snapshot"]["fields"]
        cards.append({
            "id": c["id"],
            "round": i,
            "sector": c["sector"],
            "name": None if blind else c["name"],
            "ticker": None if blind else c["ticker"],
            "metrics": {k: sf[k]["value"] for k in FRONT_METRICS},
            "metric_notes": {k: sf[k].get("detail") for k in ("pe", "debt_to_equity")},
            "dcf": _play_dcf_package(c, blind),
        })
    return {"cards": cards, "total_available": len(companies)}


@app.get("/api/play/ids")
def card_ids():
    """All card ids (used to compute the daily deck and to create room codes)."""
    return {"ids": [c["id"] for c in _play()["companies"]]}


class Call(BaseModel):
    call: Literal["buy", "hold", "sell"]
    confidence: Optional[int] = Field(None, ge=50, le=100)
    analyzed: bool = False
    assumed_growth: Optional[TriRange] = None
    prob_undervalued: Optional[float] = None


def correct_call(excess: float) -> str:
    if excess > BEAT_THRESHOLD:
        return "buy"
    if excess < -BEAT_THRESHOLD:
        return "sell"
    return "hold"


def score(is_right: bool, confidence: Optional[int]) -> float:
    """10 points for a correct call. Confidence scales it:
    right: +10 x (c / 50)        -> 50% = +10, 100% = +20
    wrong: -10 x (c - 50) / 50   -> 50% =   0, 100% = -10
    No confidence given counts as 50% (a plain +10 / 0)."""
    c = confidence if confidence is not None else 50
    return round(10 * c / 50, 1) if is_right else round(-10 * (c - 50) / 50, 1)


def growth_sentence(assumed: Optional[TriRange], actual: Optional[float]) -> Optional[str]:
    if assumed is None:
        return None
    if actual is None:
        return "Actual next-year revenue wasn't available to compare with your growth range."
    p = lambda x: f"{x * 100:.1f}%"
    rng = f"{p(assumed.low)} to {p(assumed.high)} range (most likely {p(assumed.mode)})"
    if actual > assumed.high:
        return (f"Revenue actually grew {p(actual)} the next year, {(actual - assumed.high) * 100:.1f} "
                f"points above the top of your {rng}, so you were too cautious about growth.")
    if actual < assumed.low:
        return (f"Revenue actually grew {p(actual)} the next year, {(assumed.low - actual) * 100:.1f} "
                f"points below the bottom of your {rng}, so you were too optimistic about growth.")
    return (f"Revenue actually grew {p(actual)} the next year, inside your {rng}, "
            f"so your growth assumption held up (for year one, at least).")


@app.post("/api/play/reveal/{card_id}")
def reveal(card_id: int, call: Call):
    c = _card(card_id)
    r = c["reveal"]
    right_answer = correct_call(r["excess_return"])
    is_right = call.call == right_answer
    actual_g = r["next_year_revenue_growth"]["value"]
    return {
        "id": c["id"],
        "name": c["name"],
        "ticker": c["ticker"],
        "sector": c["sector"],
        "decision_date": c["decision_date"],
        "end_date": r["end_date"],
        "stock_return": r["stock_return_12m"],
        "spy_return": r["spy_return_12m"],
        "excess_return": r["excess_return"],
        "your_call": call.call,
        "correct_call": right_answer,
        "is_right": is_right,
        "points": score(is_right, call.confidence),
        "confidence": call.confidence,
        "analyzed": call.analyzed,
        "actual_next_year_growth": actual_g,
        "growth_sentence": growth_sentence(call.assumed_growth, actual_g) if call.analyzed else None,
        "baselines": r.get("baselines"),
    }


# --------------------------------------------------------------------------
# Data check
# --------------------------------------------------------------------------
@app.get("/api/datacheck/play")
def datacheck_list():
    return [{"id": c["id"], "ticker": c["ticker"], "name": c["name"], "sector": c["sector"]}
            for c in _play()["companies"]]


@app.get("/api/datacheck/play/{card_id}")
def datacheck_card(card_id: int):
    c = _card(card_id)
    return {k: c[k] for k in ("id", "ticker", "name", "sec_name", "sector", "cik",
                              "decision_date", "snapshot", "reveal")}


# --------------------------------------------------------------------------
# Serve the built React app (production mode)
# --------------------------------------------------------------------------
DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
