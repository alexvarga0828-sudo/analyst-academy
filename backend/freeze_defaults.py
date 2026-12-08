"""Freeze the model's default assumptions BEFORE running the expanded backtest.

Writes ../frontend/public/research/frozen_defaults.json with every default the
backtest uses and a SHA-256 fingerprint of the model code (engine.py, capm.py).
backtest.py re-computes the fingerprint and refuses to run if the model code
changed after freezing, so the defaults can't be tuned to improve the result.

    python freeze_defaults.py        # only run this once, before the backtest
"""
from __future__ import annotations

import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import capm
import engine

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "frontend" / "public" / "research" / "frozen_defaults.json"
MODEL_FILES = ["engine.py", "capm.py"]


def fingerprint() -> dict:
    return {f: hashlib.sha256((HERE / f).read_bytes()).hexdigest() for f in MODEL_FILES}


def snapshot() -> dict:
    d = engine.default_ranges([], [])
    return {
        "dcf": {
            "years": engine.YEARS,
            "revenue_growth": "min / median / max of the company's own yearly growth (filed before the date), "
                              "clamped to -20%..40%, at least 4 points wide",
            "fcf_margin": "min / median / max of the company's own FCF margins, clamped to -20%..60%, "
                          "at least 3 points wide",
            "wacc_generic": {k: d["wacc"][k] for k in ("low", "mode", "high")},
            "terminal_growth": {k: d["terminal_growth"][k] for k in ("low", "mode", "high")},
            "normalized_margin_used_in_backtest": False,
        },
        "capm": {"erp": capm.ERP, "beta_months": 60, "kd_spread_bounds": [capm.KD_MIN_SPREAD, capm.KD_MAX_SPREAD],
                 "wacc_floor": 0.05, "ke_floor": 0.05, "range": "beta +/- 1 standard error"},
        "financials": {
            "applies_to": "Financials sector except payment networks " + ", ".join(sorted(engine.PAYMENT_NETWORKS)),
            "roe": "min / median / max of net income / average equity, clamped to -10%..40%, at least 2 points wide",
            "growth": {k: engine.FIN_GROWTH_DEFAULT[k] for k in ("low", "mode", "high")},
            "cost_of_equity": "CAPM (beta +/- 1 SE), fallback "
                              + json.dumps({k: engine.FIN_KE_FALLBACK[k] for k in ("low", "mode", "high")}),
            "ddm_stage1_growth_bounds": list(engine.DDM_G1_BOUNDS),
        },
        "signal": {"simulations": 10_000, "undervalued_if": "share of simulated fair values above price > 50%",
                   "game_call": "buy if >= 60%, sell if <= 40%, else hold", "beat_threshold": 0.05},
    }


if __name__ == "__main__":
    try:
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, text=True).strip()
    except Exception:
        commit = None
    out = {"frozen_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "model_commit": commit, "fingerprint": fingerprint(), "defaults": snapshot(),
           "rule": "Defaults frozen before the expanded backtest. They must not be tuned to improve the "
                   "backtest result; the backtest checks the fingerprint and reports whatever comes out."}
    OUT.write_text(json.dumps(out, indent=2))
    print(json.dumps(out, indent=2))
