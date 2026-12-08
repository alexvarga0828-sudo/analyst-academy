"""CAPM cost of capital (WACC) and peer multiples, as of a given date.

Everything here is point-in-time: on decision date D we use
  - the 10-year Treasury yield on D (Yahoo ^TNX),
  - a beta estimated from the 60 monthly returns ending at D,
  - interest expense, tax and operating income from 10-Ks filed before D,
  - the price, debt and cash known on D,
and peers' multiples from THEIR filings before D and prices on D.

The one input that is not data is the equity risk premium (ERP). It is a
labelled assumption, ERP = 5.0%, used for every company and date.

    Cost of equity   Ke = rf + beta x ERP                       (CAPM)
    Cost of debt     Kd = interest expense / total debt          (pre-tax)
    Tax rate         t  = income tax expense / pre-tax income
    Weights          E = price x diluted shares,  D = total debt (book value)
    WACC             = E/(D+E) x Ke + D/(D+E) x Kd x (1 - t)

The WACC range the Monte Carlo samples from uses beta +/- one standard error.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Optional

import numpy as np
import pandas as pd

import data

ERP = 0.05
ERP_NOTE = ("Assumption, not data: a 5.0% equity risk premium is used for every company and date. "
            "It is a judgement call (unverified); change it and every cost of equity moves by beta x the change.")
STATUTORY_TAX = 0.21  # US federal rate since 2018 (35% before); used only if the filing gives no usable rate
KD_MIN_SPREAD, KD_MAX_SPREAD = 0.0, 0.06  # Kd is held between rf and rf + 6 points (see note in kd())

INTEREST_TAGS = ["InterestExpense", "InterestExpenseDebt", "InterestExpenseNonoperating",
                 "InterestAndDebtExpense", "InterestPaidNet", "InterestPaid"]
TAX_TAGS = ["IncomeTaxExpenseBenefit"]
PRETAX_TAGS = ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
               "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
               "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"]
OPINC_TAGS = ["OperatingIncomeLoss"]
DA_TAGS = ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization",
           "DepreciationAmortizationAndAccretionNet", "Depreciation"]

# Extra peers so that sectors with one or two cards still have a peer group.
# They are only used as comparables (never as cards).
EXTRA_PEERS = {
    "Energy": [("COP", None), ("EOG", None), ("SLB", None)],
    "Utilities": [("SO", None), ("AEP", None), ("D", None)],
    "Financials": [("AXP", None), ("PYPL", None)],
    "Materials": [("LIN", None), ("ECL", None), ("NUE", None)],
}

_tnx = {}


def _prices(ticker):
    """Full daily history 2009-today (cached), so any 5-year beta window fits."""
    return data.price_history(ticker, start="2009-01-01", end=None)


def risk_free(d: date) -> dict:
    if "p" not in _tnx:
        _tnx["p"] = data.price_history("^TNX", start="2009-01-01", end=None)
    on, row = data.price_on_or_before(_tnx["p"], d)
    return data.field(float(row["raw_close"]) / 100, date=on, source=data.YF_SOURCE,
                      detail="10-year US Treasury yield (^TNX) on the decision date")


def beta(ticker: str, d: date, months: int = 60) -> dict:
    """OLS beta of monthly total returns vs SPY over the `months` months ending at d."""
    p = _prices(ticker)["adj_close"]
    m = _prices("SPY")["adj_close"]
    start = d - timedelta(days=int(months * 30.5) + 40)
    p, m = p[(p.index > pd.Timestamp(start)) & (p.index <= pd.Timestamp(d))], \
        m[(m.index > pd.Timestamp(start)) & (m.index <= pd.Timestamp(d))]
    pm = p.resample("ME").last().pct_change().dropna()
    mm = m.resample("ME").last().pct_change().dropna()
    j = pd.concat([pm, mm], axis=1, join="inner").dropna().iloc[-months:]
    if len(j) < 24:
        return {"value": None, "se": None, "n": len(j), "detail": "fewer than 24 monthly returns"}
    x, y = j.iloc[:, 1].values, j.iloc[:, 0].values
    xm, ym = x.mean(), y.mean()
    b = float(((x - xm) * (y - ym)).sum() / ((x - xm) ** 2).sum())
    resid = y - (ym + b * (x - xm))
    se = float(np.sqrt((resid ** 2).sum() / (len(x) - 2) / ((x - xm) ** 2).sum()))
    return {"value": b, "se": se, "n": int(len(j)),
            # pandas labels each month by its month-end date even when the last
            # month is cut off at d; report the actual last trading day used.
            "window": [j.index[0].date().isoformat(), min(p.index[-1], m.index[-1]).date().isoformat()],
            "date": d.isoformat(),
            "detail": f"OLS of {len(j)} monthly total returns vs SPY ending on the decision date"}


def _latest_annual(facts, tags, before):
    s = data.annual_series(facts, tags, before)
    if not s:
        return None
    end = max(s)
    return s[end]


def _sf(f, cik):
    return data._sec_field(f, cik) if f else None


def kd_and_tax(facts, cik, before: Optional[date], total_debt: Optional[float], rf: float) -> dict:
    """Pre-tax cost of debt and effective tax rate from the latest 10-K."""
    intr = _latest_annual(facts, INTEREST_TAGS, before)
    tax = _latest_annual(facts, TAX_TAGS, before)
    pre = _latest_annual(facts, PRETAX_TAGS, before)
    out = {"interest": _sf(intr, cik), "tax_expense": _sf(tax, cik), "pretax_income": _sf(pre, cik), "notes": []}

    # Effective tax rate, with a fallback when it is not meaningful
    t = None
    if tax and pre and pre["val"] > 0:
        t = tax["val"] / pre["val"]
    if t is None or not 0 <= t <= 0.5:
        fallback = STATUTORY_TAX if (before is None or before >= date(2018, 1, 1)) else 0.35
        out["notes"].append(f"Effective tax rate not usable ({'n/a' if t is None else f'{t:.1%}'}); "
                            f"used the {fallback:.0%} US federal statutory rate.")
        out["tax_rate_raw"], t = t, fallback
    out["tax_rate"] = t

    # Pre-tax cost of debt = interest expense / debt
    kd_raw = intr["val"] / total_debt if intr and total_debt else None
    kd = kd_raw
    if kd is None:
        kd = rf + 0.01
        out["notes"].append("No interest expense or no debt: cost of debt set to rf + 1 point "
                            "(it carries zero weight when debt is zero).")
    elif not rf + KD_MIN_SPREAD <= kd <= rf + KD_MAX_SPREAD:
        clipped = min(max(kd, rf + KD_MIN_SPREAD), rf + KD_MAX_SPREAD)
        out["notes"].append(f"Interest / debt = {kd:.2%} is outside rf to rf + 6 points "
                            f"(interest can include leases, or debt changed during the year); held at {clipped:.2%}.")
        kd = clipped
    out["kd_raw"], out["kd"] = kd_raw, kd
    return out


def wacc_block(ticker, cik, d: Optional[date], price, shares, total_debt, facts=None) -> dict:
    """All CAPM / WACC steps for one company on date d (None = today)."""
    d_eff = d or date.today()
    facts = facts or data.sec_company_facts(cik)
    rf = risk_free(d_eff)
    b = beta(ticker, d_eff)
    debt = total_debt or 0.0
    kt = kd_and_tax(facts, cik, d, debt, rf["value"])
    E = price * shares if price and shares else None
    out = {"rf": rf, "beta": b, "erp": ERP, "erp_note": ERP_NOTE, **kt,
           "equity_value": E, "debt_value": debt}
    if b["value"] is None or E is None:
        out["wacc"] = None
        out["wacc_range"] = None
        return out
    wE = E / (E + debt)
    wD = 1 - wE

    def w(beta_v):
        ke = rf["value"] + beta_v * ERP
        return ke, wE * ke + wD * kt["kd"] * (1 - kt["tax_rate"])

    ke, wacc = w(b["value"])
    lo_b, hi_b = b["value"] - b["se"], b["value"] + b["se"]
    ke_lo, lo = w(lo_b)
    ke_hi, hi = w(hi_b)
    # Cost-of-equity range for the financials (P/B, DDM) model.
    out["ke_range"] = {"low": round(min(ke_lo, ke), 4), "mode": round(ke, 4), "high": round(max(ke_hi, ke), 4),
                       "basis": "CAPM cost of equity: beta +/- 1 standard error"}
    if out["ke_range"]["low"] < 0.05:
        out.setdefault("notes", []).append(
            f"Cost-of-equity range floored at 5.0% (CAPM low end was {out['ke_range']['low']:.2%}).")
        k = out["ke_range"]
        k["low"] = 0.05
        k["mode"] = max(k["mode"], 0.055)
        k["high"] = max(k["high"], k["mode"] + 0.005)
    out.update({"ke": ke, "kd_after_tax": kt["kd"] * (1 - kt["tax_rate"]),
                "weight_equity": wE, "weight_debt": wD, "wacc": wacc,
                "beta_range": [lo_b, hi_b]})
    # The Monte Carlo needs WACC above terminal growth (max 3%): floor the
    # range at 5% and keep it at least 1 point wide, and say so if it happens.
    low, mode, high = lo, wacc, hi
    if low < 0.05:
        out.setdefault("notes", []).append(f"WACC range floored at 5.0% (CAPM low end was {low:.2%}).")
        low = 0.05
        mode = max(mode, 0.055)
        high = max(high, mode + 0.005)
    if high - low < 0.01:
        mid = mode
        low, high = mid - 0.005, mid + 0.005
    out["wacc_range"] = {"low": round(low, 4), "mode": round(mode, 4), "high": round(high, 4),
                         "basis": "CAPM: beta +/- 1 standard error (see the WACC steps)"}
    return out


# --------------------------------------------------------------------------
# Multiples
# --------------------------------------------------------------------------
def ebitda(facts, cik, before):
    """Operating income + D&A from the latest 10-K. If operating income is
    not tagged, EBIT = pre-tax income + interest expense (labelled)."""
    op = _latest_annual(facts, OPINC_TAGS, before)
    da = _latest_annual(facts, DA_TAGS, before)
    basis = "Operating income + D&A"
    ebit = op["val"] if op else None
    if ebit is None:
        pre = _latest_annual(facts, PRETAX_TAGS, before)
        intr = _latest_annual(facts, INTEREST_TAGS, before)
        if pre and intr:
            ebit = pre["val"] + intr["val"]
            basis = "Pre-tax income + interest expense + D&A (no operating-income line)"
    if ebit is None or not da:
        return None, None, basis
    return ebit + da["val"], (op or {}).get("end") or da["end"], basis


def company_multiples(ticker, cik, d: Optional[date]) -> Optional[dict]:
    """P/E and EV/EBITDA for one company using only data known on d."""
    try:
        fund = data.sec_fundamentals(ticker, before=d, cik=cik)
    except Exception:
        return None
    f = fund["fields"]
    try:
        p = _prices(ticker)
    except Exception:
        return None
    on, row = data.price_on_or_before(p, d or date.today())
    if row is None or (d and (d - on).days > 7):
        return None
    price = float(row["raw_close"])
    eps, shares = f["eps_diluted"]["value"], f["shares"]["value"]
    facts = data.sec_company_facts(fund["cik"])
    eb, eb_end, basis = ebitda(facts, fund["cik"], d)
    debt, cash = f["total_debt"]["value"] or 0, f["cash"]["value"] or 0
    mcap = price * shares if shares else None
    ev = mcap + debt - cash if mcap is not None else None
    return {"ticker": ticker, "price": price, "price_date": on.isoformat(), "eps": eps,
            "pe": price / eps if eps and eps > 0 else None,
            "ebitda": eb, "ebitda_basis": basis, "ev": ev, "net_debt": debt - cash, "shares": shares,
            "ev_ebitda": ev / eb if ev is not None and eb and eb > 0 else None,
            "fiscal_year_end": f["revenue"]["date"]}


def peer_list(sector, exclude, companies):
    peers = [(t, c) for t, s, c, _ in companies if s == sector and t != exclude]
    peers += [p for p in EXTRA_PEERS.get(sector, []) if p[0] != exclude]
    return peers


def multiples_block(ticker, cik, sector, d: Optional[date], companies, own=None) -> dict:
    """The company's multiples, its peers' (same sector, same date) and the
    value per share implied by the peer medians."""
    own = own or company_multiples(ticker, cik, d)
    peers = []
    for t, c in peer_list(sector, ticker, companies):
        m = company_multiples(t, data.SEC_CIK_OVERRIDES.get(t, c), d)
        if m:
            peers.append(m)
    pe_vals = [p["pe"] for p in peers if p["pe"] is not None]
    ev_vals = [p["ev_ebitda"] for p in peers if p["ev_ebitda"] is not None]
    med_pe = float(np.median(pe_vals)) if pe_vals else None
    med_ev = float(np.median(ev_vals)) if ev_vals else None
    implied_pe = med_pe * own["eps"] if own and med_pe and own["eps"] and own["eps"] > 0 else None
    implied_ev = None
    if own and med_ev and own["ebitda"] and own["ebitda"] > 0 and own["shares"]:
        implied_ev = (med_ev * own["ebitda"] - own["net_debt"]) / own["shares"]
    return {"own": own, "peers": peers, "peer_median_pe": med_pe, "peer_median_ev_ebitda": med_ev,
            "n_peers_pe": len(pe_vals), "n_peers_ev": len(ev_vals),
            "implied_price_pe": implied_pe, "implied_price_ev_ebitda": implied_ev}


def public_view(cp: Optional[dict], mp: Optional[dict], blind: bool) -> dict:
    """What the player may see: values only, no dates, filing links or
    fiscal-year labels (so the decision date stays hidden)."""
    def v(x):
        return None if x is None else (x.get("value") if isinstance(x, dict) else x)
    out = {"capm": None, "multiples": None}
    if cp and cp.get("wacc") is not None:
        out["capm"] = {
            "rf": v(cp["rf"]), "beta": cp["beta"]["value"], "beta_se": cp["beta"]["se"], "beta_n": cp["beta"]["n"],
            "erp": cp["erp"], "erp_note": cp["erp_note"], "ke": cp["ke"],
            "interest": v(cp.get("interest")), "debt_value": cp["debt_value"], "kd_raw": cp.get("kd_raw"),
            "kd": cp["kd"], "tax_expense": v(cp.get("tax_expense")), "pretax_income": v(cp.get("pretax_income")),
            "tax_rate": cp["tax_rate"], "kd_after_tax": cp["kd_after_tax"], "equity_value": cp["equity_value"],
            "weight_equity": cp["weight_equity"], "weight_debt": cp["weight_debt"], "wacc": cp["wacc"],
            "beta_range": cp["beta_range"], "wacc_range": cp["wacc_range"], "ke_range": cp.get("ke_range"),
            "notes": cp.get("notes", []),
        }
    if mp and mp.get("own"):
        keep = ("pe", "ev_ebitda", "ebitda", "eps", "ev", "price", "ebitda_basis")
        own = {k: mp["own"].get(k) for k in keep}
        own["ticker"] = None if blind else mp["own"]["ticker"]
        out["multiples"] = {
            "own": own,
            "peers": [{**{k: p.get(k) for k in ("ticker", "pe", "ev_ebitda")}} for p in mp["peers"]],
            "peer_median_pe": mp["peer_median_pe"], "peer_median_ev_ebitda": mp["peer_median_ev_ebitda"],
            "n_peers_pe": mp["n_peers_pe"], "n_peers_ev": mp["n_peers_ev"],
            "implied_price_pe": mp["implied_price_pe"], "implied_price_ev_ebitda": mp["implied_price_ev_ebitda"],
        }
    return out


# Sectors for Learn tickers that are not Play companies (needed to pick peers).
LEARN_SECTORS = {"GOOGL": "Communication Services", "TSLA": "Consumer Discretionary", "JPM": "Financials",
                 "BRK-B": "Financials", "LLY": "Health Care", "AVGO": "Information Technology",
                 "CRM": "Information Technology", "PLTR": "Information Technology"}


def learn_extras(pkg: dict) -> dict:
    """CAPM WACC and peer multiples as of today for a Learn package. The
    package's WACC default becomes the CAPM range when it can be computed."""
    from build_dataset import COMPANIES
    t = pkg["ticker"]
    sector = next((s for tk, s, _, _ in COMPANIES if tk == t), None) or LEARN_SECTORS.get(t)
    f = pkg["fields"]
    cik = data.SEC_CIK_OVERRIDES.get(t)
    try:
        cik = cik or data.sec_lookup(t)["cik"]
    except Exception:
        cik = None
    cp = mp = None
    if cik:
        try:
            cp = wacc_block(t, cik, None, f["price"]["value"], f["shares"]["value"], f["total_debt"]["value"])
        except Exception as e:
            pkg.setdefault("notes", []).append(f"CAPM WACC unavailable ({e}); using the generic 7-10% range.")
        if sector:
            try:
                mp = multiples_block(t, cik, sector, None, COMPANIES)
            except Exception as e:
                pkg.setdefault("notes", []).append(f"Peer multiples unavailable ({e}).")
    extra = public_view(cp, mp, blind=False)
    if extra["capm"]:
        extra["capm"]["rf_date"] = cp["rf"]["date"]
        extra["capm"]["beta_window"] = cp["beta"].get("window")
        pkg["defaults"]["wacc"] = extra["capm"]["wacc_range"]
    pkg.update(extra)
    pkg["sector"] = sector
    data.add_financials(pkg, sector, (cp or {}).get("ke_range"))
    return pkg
