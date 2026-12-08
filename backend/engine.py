"""Shared valuation engine: a 5-year DCF and a Monte Carlo wrapper around it.

Everything here is pure numpy — no network, no I/O — so it is easy to test.

Conventions
-----------
* Rates are decimals (0.08 means 8%).
* Money values (revenue, debt, cash) are in the same currency unit (dollars).
* ``shares`` is a raw share count, so the result is dollars per share.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, Optional, Sequence

import numpy as np

YEARS = 5
INPUT_NAMES = ("revenue_growth", "fcf_margin", "wacc", "terminal_growth")
INPUT_LABELS = {
    "revenue_growth": "Revenue growth",
    "fcf_margin": "FCF margin",
    "wacc": "WACC (discount rate)",
    "terminal_growth": "Terminal growth",
}


# --------------------------------------------------------------------------
# DCF
# --------------------------------------------------------------------------
def dcf(
    revenue: float,
    revenue_growth,
    fcf_margin,
    wacc,
    terminal_growth,
    net_debt: float,
    shares: float,
    years: int = YEARS,
):
    """Fair value per share from a simple 5-year DCF.

    Steps
      1. Revenue_t = revenue * (1 + g)^t for t = 1..years
      2. FCF_t     = Revenue_t * fcf_margin
      3. PV(FCF)   = sum FCF_t / (1 + wacc)^t
      4. Terminal  = FCF_years * (1 + terminal_growth) / (wacc - terminal_growth),
                     discounted back by (1 + wacc)^years
      5. Equity    = PV(FCF) + PV(Terminal) - net_debt
      6. Per share = Equity / shares

    Works on scalars or numpy arrays (vectorised for the Monte Carlo).
    """
    if shares is None or shares <= 0:
        raise ValueError("shares must be a positive number")
    g = np.asarray(revenue_growth, dtype=float)
    m = np.asarray(fcf_margin, dtype=float)
    r = np.asarray(wacc, dtype=float)
    tg = np.asarray(terminal_growth, dtype=float)
    if np.any(tg >= r):
        raise ValueError("terminal growth must be below WACC")

    pv_fcf = np.zeros(np.broadcast(g, m, r, tg).shape)
    fcf_t = None
    for t in range(1, years + 1):
        rev_t = revenue * (1.0 + g) ** t
        fcf_t = rev_t * m
        pv_fcf = pv_fcf + fcf_t / (1.0 + r) ** t
    terminal = fcf_t * (1.0 + tg) / (r - tg)
    pv_terminal = terminal / (1.0 + r) ** years
    equity = pv_fcf + pv_terminal - net_debt
    per_share = equity / shares
    if per_share.ndim == 0:
        return float(per_share)
    return per_share


def dcf_breakdown(revenue, revenue_growth, fcf_margin, wacc, terminal_growth,
                  net_debt, shares, years: int = YEARS) -> dict:
    """Same DCF, but returns every intermediate number (for the step-by-step view)."""
    if terminal_growth >= wacc:
        raise ValueError("terminal growth must be below WACC")
    rows = []
    pv_sum = 0.0
    for t in range(1, years + 1):
        rev_t = revenue * (1 + revenue_growth) ** t
        fcf_t = rev_t * fcf_margin
        df = 1 / (1 + wacc) ** t
        pv_sum += fcf_t * df
        rows.append({"year": t, "revenue": rev_t, "fcf": fcf_t,
                     "discount_factor": df, "pv_fcf": fcf_t * df})
    terminal = rows[-1]["fcf"] * (1 + terminal_growth) / (wacc - terminal_growth)
    pv_terminal = terminal / (1 + wacc) ** years
    ev = pv_sum + pv_terminal
    equity = ev - net_debt
    return {
        "years": rows,
        "pv_fcf_total": pv_sum,
        "terminal_value": terminal,
        "pv_terminal": pv_terminal,
        "enterprise_value": ev,
        "net_debt": net_debt,
        "equity_value": equity,
        "shares": shares,
        "fair_value_per_share": equity / shares,
        "terminal_share_of_value": pv_terminal / ev if ev else None,
    }


# --------------------------------------------------------------------------
# Monte Carlo
# --------------------------------------------------------------------------
@dataclass
class Range:
    low: float
    mode: float
    high: float

    def validate(self, name: str) -> None:
        if not (self.low <= self.mode <= self.high):
            raise ValueError(f"{name}: need low <= most likely <= high "
                             f"(got {self.low}, {self.mode}, {self.high})")

    def draw(self, rng: np.random.Generator, n: int) -> np.ndarray:
        if self.high - self.low < 1e-12:  # zero-width range -> constant
            return np.full(n, self.mode, dtype=float)
        return rng.triangular(self.low, self.mode, self.high, size=n)


def _as_range(x) -> Range:
    if isinstance(x, Range):
        return x
    if isinstance(x, dict):
        return Range(float(x["low"]), float(x["mode"]), float(x["high"]))
    low, mode, high = x
    return Range(float(low), float(mode), float(high))


def monte_carlo(
    revenue: float,
    net_debt: float,
    shares: float,
    price: Optional[float],
    ranges: Dict[str, object],
    n: int = 10_000,
    seed: Optional[int] = None,
    max_rounds: int = 50,
    bins: int = 50,
) -> dict:
    """Run the DCF ``n`` times with inputs drawn from triangular distributions.

    ``ranges`` maps each of INPUT_NAMES to (low, most_likely, high).
    Draws where terminal growth >= WACC are invalid (the terminal formula
    blows up); they are thrown away and re-drawn, and the count is reported.
    """
    rs = {k: _as_range(ranges[k]) for k in INPUT_NAMES}
    for k, r in rs.items():
        r.validate(INPUT_LABELS[k])
    if rs["terminal_growth"].low >= rs["wacc"].high:
        raise ValueError("Every possible draw has terminal growth >= WACC. "
                         "Lower terminal growth or raise WACC.")

    rng = np.random.default_rng(seed)
    draws = {k: np.empty(0) for k in INPUT_NAMES}
    skipped = 0
    need = n
    for _ in range(max_rounds):
        batch = {k: rs[k].draw(rng, need) for k in INPUT_NAMES}
        ok = batch["terminal_growth"] < batch["wacc"] - 1e-9
        skipped += int((~ok).sum())
        for k in INPUT_NAMES:
            draws[k] = np.concatenate([draws[k], batch[k][ok]])
        need = n - len(draws["wacc"])
        if need <= 0:
            break
    if need > 0:
        raise ValueError("Too many invalid draws (terminal growth >= WACC). "
                         "Widen the gap between WACC and terminal growth.")

    values = dcf(revenue, draws["revenue_growth"], draws["fcf_margin"],
                 draws["wacc"], draws["terminal_growth"], net_debt, shares)

    p10, p50, p90 = np.percentile(values, [10, 50, 90])
    prob_above = float(np.mean(values > price)) if price else None

    base_inputs = {k: rs[k].mode for k in INPUT_NAMES}
    base_value = dcf(revenue, net_debt=net_debt, shares=shares, **base_inputs)

    return {
        "n": int(n),
        "values": values,
        "median": float(p50),
        "p10": float(p10),
        "p90": float(p90),
        "mean": float(np.mean(values)),
        "prob_undervalued": prob_above,
        "price": price,
        "skipped_draws": skipped,
        "base_value": float(base_value),
        "sensitivity": sensitivity(revenue, net_debt, shares, rs),
        "histogram": histogram(values, bins=bins),
    }


def sensitivity(revenue: float, net_debt: float, shares: float,
                ranges: Dict[str, object]) -> list:
    """One-at-a-time sensitivity for a tornado chart.

    Hold every input at its "most likely" value, then move ONE input to its
    low and to its high and record the fair value. The bigger the swing, the
    more that assumption matters. Sorted biggest swing first.
    """
    rs = {k: _as_range(ranges[k]) for k in INPUT_NAMES}
    base = {k: rs[k].mode for k in INPUT_NAMES}
    base_value = dcf(revenue, net_debt=net_debt, shares=shares, **base)
    out = []
    for k in INPUT_NAMES:
        vals = {}
        note = None
        for side in ("low", "high"):
            x = dict(base)
            x[k] = getattr(rs[k], side)
            if x["terminal_growth"] >= x["wacc"]:
                # Keep the tornado drawable: cap just below WACC and say so.
                x["terminal_growth"] = x["wacc"] - 0.0025
                note = "capped terminal growth just below WACC for this bar"
            vals[side] = float(dcf(revenue, net_debt=net_debt, shares=shares, **x))
        out.append({
            "input": k,
            "label": INPUT_LABELS[k],
            "low_input": rs[k].low,
            "high_input": rs[k].high,
            "value_at_low": vals["low"],
            "value_at_high": vals["high"],
            "swing": abs(vals["high"] - vals["low"]),
            "base_value": float(base_value),
            "note": note,
        })
    out.sort(key=lambda d: d["swing"], reverse=True)
    return out


def histogram(values: np.ndarray, bins: int = 50) -> dict:
    """Bin the simulated values for plotting. Extreme tails (outside the
    1st-99th percentile) are folded into the edge bins so the chart stays
    readable; the counts still add up to ``len(values)``."""
    lo, hi = np.percentile(values, [1, 99])
    if hi - lo < 1e-9:
        lo, hi = lo - 1, hi + 1
    clipped = np.clip(values, lo, hi)
    counts, edges = np.histogram(clipped, bins=bins, range=(lo, hi))
    return {
        "counts": counts.tolist(),
        "edges": edges.tolist(),
        "clipped_low": int((values < lo).sum()),
        "clipped_high": int((values > hi).sum()),
    }


# --------------------------------------------------------------------------
# Default ranges from a company's own history
# --------------------------------------------------------------------------
def _clamp(x, lo, hi):
    return float(min(max(x, lo), hi))


def default_ranges(revenue_growth_history: Sequence[float],
                   fcf_margin_history: Sequence[float]) -> dict:
    """Sensible starting ranges based on what the company actually did.

    Growth and margin use the min / median / max of history (clamped to
    sane bounds, and widened a little if history is very tight).
    WACC and terminal growth use textbook large-company defaults.
    """
    def from_hist(hist, fallback, lo_b, hi_b, min_width):
        h = [float(v) for v in hist if v is not None and np.isfinite(v)]
        if not h:
            return dict(fallback, basis="No history available - generic default")
        lo, md, hi = min(h), float(np.median(h)), max(h)
        lo, md, hi = _clamp(lo, lo_b, hi_b), _clamp(md, lo_b, hi_b), _clamp(hi, lo_b, hi_b)
        if hi - lo < min_width:
            lo, hi = md - min_width / 2, md + min_width / 2
        lo, hi = min(lo, md), max(hi, md)
        return {"low": round(lo, 4), "mode": round(md, 4), "high": round(hi, 4),
                "basis": f"Min / median / max of the last {len(h)} years"}

    return {
        "revenue_growth": from_hist(revenue_growth_history,
                                    {"low": 0.0, "mode": 0.04, "high": 0.08},
                                    -0.20, 0.40, 0.04),
        "fcf_margin": from_hist(fcf_margin_history,
                                {"low": 0.05, "mode": 0.10, "high": 0.15},
                                -0.20, 0.60, 0.03),
        "wacc": {"low": 0.07, "mode": 0.085, "high": 0.10,
                 "basis": "Typical range for a large US company"},
        "terminal_growth": {"low": 0.015, "mode": 0.025, "high": 0.03,
                            "basis": "Long-run inflation-plus-real-growth range"},
    }


# --------------------------------------------------------------------------
# Financials (banks, insurers, brokers): justified P/B + two-stage DDM
# --------------------------------------------------------------------------
# A bank's "debt" is its raw material (deposits, borrowings), so free cash
# flow and net debt mean little and a DCF of FCF is the wrong tool. The
# standard alternatives value the EQUITY directly:
#   * Justified P/B (Gordon growth on book value):
#         P/B = (ROE - g) / (r - g)   ->   value = BVPS x (ROE - g) / (r - g)
#   * Two-stage dividend discount model (cross-check):
#         stage 1 (5 years): DPS grows at g1 = ROE x (1 - payout), clipped to 0-10%
#         stage 2: DPS grows at g forever; value = PV(stage 1) + PV(Gordon terminal)
# r is the CAPM cost of equity (not WACC: there is no separate debt claim to
# weight in). Payment networks (V, MA) are not balance-sheet lenders and
# keep the FCF DCF.
FIN_INPUT_NAMES = ("roe", "growth", "cost_of_equity")
FIN_INPUT_LABELS = {"roe": "Return on equity (ROE)", "growth": "Long-run growth (g)",
                    "cost_of_equity": "Cost of equity (r)"}
PAYMENT_NETWORKS = {"V", "MA"}
DDM_G1_BOUNDS = (0.0, 0.10)


def uses_financials_model(ticker: Optional[str], sector: Optional[str]) -> bool:
    return sector == "Financials" and (ticker or "").upper() not in PAYMENT_NETWORKS


def justified_pb_value(bvps, roe, g, r):
    """Value per share = BVPS x (ROE - g) / (r - g). Needs r > g."""
    roe, g, r = (np.asarray(x, dtype=float) for x in (roe, g, r))
    if np.any(g >= r):
        raise ValueError("growth must be below the cost of equity")
    v = bvps * (roe - g) / (r - g)
    return float(v) if np.ndim(v) == 0 else v


def ddm_two_stage(dps, roe, payout, g, r, years: int = YEARS):
    """Two-stage DDM. Stage-1 growth = ROE x retention, clipped to 0-10%."""
    roe, g, r = (np.asarray(x, dtype=float) for x in (roe, g, r))
    if np.any(g >= r):
        raise ValueError("growth must be below the cost of equity")
    g1 = np.clip(roe * (1 - payout), *DDM_G1_BOUNDS)
    pv = np.zeros(np.broadcast(roe, g, r).shape)
    d_t = None
    for t in range(1, years + 1):
        d_t = dps * (1 + g1) ** t
        pv = pv + d_t / (1 + r) ** t
    terminal = d_t * (1 + g) / (r - g) / (1 + r) ** years
    v = pv + terminal
    return float(v) if np.ndim(v) == 0 else v


def financials_breakdown(bvps, dps, payout, roe, g, r, years: int = YEARS) -> dict:
    """Every intermediate number at the base case (for the step-by-step view)."""
    pb = (roe - g) / (r - g)
    g1 = float(np.clip(roe * (1 - payout), *DDM_G1_BOUNDS)) if payout is not None else None
    rows, pv = [], 0.0
    if dps and g1 is not None:
        for t in range(1, years + 1):
            d_t = dps * (1 + g1) ** t
            df = 1 / (1 + r) ** t
            pv += d_t * df
            rows.append({"year": t, "dps": d_t, "discount_factor": df, "pv": d_t * df})
        term = rows[-1]["dps"] * (1 + g) / (r - g)
        pv_term = term / (1 + r) ** years
    else:
        term = pv_term = None
    return {
        "bvps": bvps, "roe": roe, "growth": g, "cost_of_equity": r,
        "justified_pb": pb, "pb_value": bvps * pb,
        "dps": dps, "payout": payout, "ddm_stage1_growth": g1, "ddm_years": rows,
        "ddm_pv_stage1": pv if rows else None, "ddm_terminal": term, "ddm_pv_terminal": pv_term,
        "ddm_value": (pv + pv_term) if rows else None,
    }


def monte_carlo_financials(bvps: float, dps: Optional[float], payout: Optional[float],
                           price: Optional[float], ranges: Dict[str, object], n: int = 10_000,
                           seed: Optional[int] = None, bins: int = 50, max_rounds: int = 50) -> dict:
    """Monte Carlo on ROE, g and r (triangular draws, like the DCF). Draws
    with g >= r are re-drawn. The P/B value is the headline; the DDM is
    computed on the same draws as a cross-check (if the company pays a dividend)."""
    if not bvps or bvps <= 0:
        raise ValueError("Book value per share must be positive for the P/B model.")
    rs = {k: _as_range(ranges[k]) for k in FIN_INPUT_NAMES}
    for k, r in rs.items():
        r.validate(FIN_INPUT_LABELS[k])
    if rs["growth"].low >= rs["cost_of_equity"].high:
        raise ValueError("Every draw has growth >= cost of equity. Lower g or raise r.")
    rng = np.random.default_rng(seed)
    draws = {k: np.empty(0) for k in FIN_INPUT_NAMES}
    skipped, need = 0, n
    for _ in range(max_rounds):
        b = {k: rs[k].draw(rng, need) for k in FIN_INPUT_NAMES}
        ok = b["growth"] < b["cost_of_equity"] - 1e-9
        skipped += int((~ok).sum())
        for k in FIN_INPUT_NAMES:
            draws[k] = np.concatenate([draws[k], b[k][ok]])
        need = n - len(draws["roe"])
        if need <= 0:
            break
    if need > 0:
        raise ValueError("Too many invalid draws (growth >= cost of equity).")
    values = justified_pb_value(bvps, draws["roe"], draws["growth"], draws["cost_of_equity"])
    p10, p50, p90 = np.percentile(values, [10, 50, 90])
    base = {k: rs[k].mode for k in FIN_INPUT_NAMES}
    out = {
        "model": "financials",
        "n": int(n), "values": values, "median": float(p50), "p10": float(p10), "p90": float(p90),
        "mean": float(np.mean(values)),
        "prob_undervalued": float(np.mean(values > price)) if price else None,
        "price": price, "skipped_draws": skipped,
        "base_value": justified_pb_value(bvps, base["roe"], base["growth"], base["cost_of_equity"]),
        "histogram": histogram(values, bins=bins),
        "sensitivity": sensitivity_financials(bvps, rs),
        "fin_breakdown": financials_breakdown(bvps, dps, payout, base["roe"], base["growth"], base["cost_of_equity"])
        if base["growth"] < base["cost_of_equity"] else None,
        "ddm": None,
    }
    if dps and dps > 0 and payout is not None:
        dv = ddm_two_stage(dps, draws["roe"], payout, draws["growth"], draws["cost_of_equity"])
        q10, q50, q90 = np.percentile(dv, [10, 50, 90])
        out["ddm"] = {"median": float(q50), "p10": float(q10), "p90": float(q90),
                      "prob_undervalued": float(np.mean(dv > price)) if price else None}
    return out


def sensitivity_financials(bvps: float, ranges: Dict[str, object]) -> list:
    rs = {k: _as_range(ranges[k]) for k in FIN_INPUT_NAMES}
    base = {k: rs[k].mode for k in FIN_INPUT_NAMES}
    val = lambda x: justified_pb_value(bvps, x["roe"], x["growth"], x["cost_of_equity"])
    bv = val(base)
    out = []
    for k in FIN_INPUT_NAMES:
        vals, note = {}, None
        for side in ("low", "high"):
            x = dict(base, **{k: getattr(rs[k], side)})
            if x["growth"] >= x["cost_of_equity"]:
                x["growth"] = x["cost_of_equity"] - 0.0025
                note = "capped growth just below the cost of equity for this bar"
            vals[side] = val(x)
        out.append({"input": k, "label": FIN_INPUT_LABELS[k], "low_input": rs[k].low,
                    "high_input": rs[k].high, "value_at_low": vals["low"], "value_at_high": vals["high"],
                    "swing": abs(vals["high"] - vals["low"]), "base_value": bv, "note": note})
    out.sort(key=lambda d: d["swing"], reverse=True)
    return out


# Frozen defaults for the financials model (see research/frozen_defaults.json).
FIN_GROWTH_DEFAULT = {"low": 0.015, "mode": 0.025, "high": 0.03,
                      "basis": "Same long-run growth range as the DCF's terminal growth"}
FIN_KE_FALLBACK = {"low": 0.08, "mode": 0.095, "high": 0.11,
                   "basis": "Generic assumption (CAPM unavailable): WACC default + 1.5 points"}


def default_ranges_financials(roe_history: Sequence[float], ke_range: Optional[dict]) -> dict:
    h = [float(v) for v in roe_history if v is not None and np.isfinite(v)]
    if h:
        lo, md, hi = (_clamp(x, -0.10, 0.40) for x in (min(h), float(np.median(h)), max(h)))
        if hi - lo < 0.02:
            lo, hi = md - 0.01, md + 0.01
        roe = {"low": round(min(lo, md), 4), "mode": round(md, 4), "high": round(max(hi, md), 4),
               "basis": f"Min / median / max of the last {len(h)} years (net income / average equity)"}
    else:
        roe = {"low": 0.06, "mode": 0.10, "high": 0.14, "basis": "No history available - generic default"}
    return {"roe": roe, "growth": dict(FIN_GROWTH_DEFAULT),
            "cost_of_equity": dict(ke_range) if ke_range else dict(FIN_KE_FALLBACK)}


def normalized_margin_range(margin_history: Sequence[float]) -> Optional[dict]:
    """Optional 'normalized' FCF margin for a company whose latest FCF is
    negative: median of the last 5 years +/- 3 points. Not the default."""
    h = [float(v) for v in margin_history if v is not None and np.isfinite(v)][-5:]
    if not h:
        return None
    md = float(np.median(h))
    return {"low": round(md - 0.03, 4), "mode": round(md, 4), "high": round(md + 0.03, 4),
            "basis": f"Normalized: median of the last {len(h)} years' FCF margin +/- 3 points"}
