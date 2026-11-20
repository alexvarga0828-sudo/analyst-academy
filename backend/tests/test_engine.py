import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import dcf, dcf_breakdown, monte_carlo, sensitivity  # noqa: E402

# Known inputs, hand-calculated:
#   revenue 100, growth 10%, FCF margin 20%, WACC 10%, terminal growth 2%,
#   net debt 50, shares 10.
# Because growth == WACC, every year's FCF discounts back to exactly
#   100 * 0.20 = 20  ->  PV of 5 years = 5 * 20 = 100.
# Year-5 FCF = 100 * 1.1^5 * 0.2 = 32.2102
# Terminal   = 32.2102 * 1.02 / (0.10 - 0.02) = 410.68005
# PV(term.)  = 410.68005 / 1.1^5 = 20 * 1.02 / 0.08 = 255.0
# Equity     = 100 + 255 - 50 = 305  ->  per share = 30.5
KNOWN = dict(revenue=100.0, revenue_growth=0.10, fcf_margin=0.20, wacc=0.10,
             terminal_growth=0.02, net_debt=50.0, shares=10.0)
EXPECTED = 30.5


def test_dcf_known_answer():
    assert dcf(**KNOWN) == pytest.approx(EXPECTED, rel=1e-12)


def test_dcf_second_hand_calc():
    # revenue 1000, growth 0, margin 10%, WACC 8%, tg 0, no debt, 100 shares
    # FCF = 100/yr. PV(5 yrs) = 100 * annuity(8%,5) = 399.27100
    # Terminal = 100/0.08 = 1250, PV = 1250/1.08^5 = 850.72915
    # Equity = 1250.0 exactly (a flat perpetuity) -> 12.50 per share
    v = dcf(1000, 0.0, 0.10, 0.08, 0.0, 0.0, 100)
    assert v == pytest.approx(12.5, rel=1e-12)


def test_breakdown_matches_dcf():
    b = dcf_breakdown(**KNOWN)
    assert b["fair_value_per_share"] == pytest.approx(EXPECTED)
    assert b["pv_fcf_total"] == pytest.approx(100.0)
    assert b["pv_terminal"] == pytest.approx(255.0)


def test_dcf_rejects_terminal_growth_at_or_above_wacc():
    with pytest.raises(ValueError):
        dcf(100, 0.05, 0.2, 0.05, 0.05, 0, 10)


def test_monte_carlo_zero_width_ranges_returns_single_value():
    ranges = {
        "revenue_growth": (0.10, 0.10, 0.10),
        "fcf_margin": (0.20, 0.20, 0.20),
        "wacc": (0.10, 0.10, 0.10),
        "terminal_growth": (0.02, 0.02, 0.02),
    }
    res = monte_carlo(revenue=100, net_debt=50, shares=10, price=25,
                      ranges=ranges, n=10_000, seed=1)
    assert len(res["values"]) == 10_000
    assert np.allclose(res["values"], EXPECTED)
    assert res["median"] == pytest.approx(EXPECTED)
    assert res["p10"] == pytest.approx(EXPECTED)
    assert res["p90"] == pytest.approx(EXPECTED)
    assert res["prob_undervalued"] == 1.0  # 30.5 > 25 every time
    assert res["skipped_draws"] == 0


def test_monte_carlo_resamples_invalid_draws():
    # WACC and terminal growth overlap, so some draws are invalid.
    ranges = {
        "revenue_growth": (0.0, 0.05, 0.10),
        "fcf_margin": (0.1, 0.15, 0.2),
        "wacc": (0.04, 0.06, 0.08),
        "terminal_growth": (0.02, 0.04, 0.06),
    }
    res = monte_carlo(100, 0, 10, 20, ranges, n=10_000, seed=7)
    assert len(res["values"]) == 10_000
    assert res["skipped_draws"] > 0
    assert np.all(np.isfinite(res["values"]))


def test_sensitivity_sorted_and_zero_for_fixed_input():
    ranges = {
        "revenue_growth": (0.0, 0.05, 0.10),
        "fcf_margin": (0.2, 0.2, 0.2),  # fixed -> zero swing
        "wacc": (0.08, 0.09, 0.10),
        "terminal_growth": (0.02, 0.025, 0.03),
    }
    s = sensitivity(100, 0, 10, ranges)
    swings = [x["swing"] for x in s]
    assert swings == sorted(swings, reverse=True)
    fixed = next(x for x in s if x["input"] == "fcf_margin")
    assert fixed["swing"] == pytest.approx(0.0)
