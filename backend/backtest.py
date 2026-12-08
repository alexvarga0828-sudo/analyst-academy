"""Backtest: does the app's default DCF predict which stocks beat SPY?

For every Play card, run exactly what "Analyze it" runs with its default
assumptions (only data filed before the card's decision date), call the stock
"undervalued" if more than half of 10,000 simulated fair values exceed the
decision-date price, and compare with what actually happened over the next 12
months (the card's excess return vs SPY).

Writes ../frontend/public/research/backtest.json and prints a report.

    python backtest.py                 # default WACC range (7-10%), as the app shipped
    python backtest.py --wacc capm     # CAPM-based WACC per card (after augment_dataset.py)
"""
from __future__ import annotations

import argparse
import json
import math
from datetime import timedelta
from pathlib import Path

import numpy as np
from scipy import stats

import data
import engine

OUT_DIR = Path(__file__).resolve().parent.parent / "frontend" / "public" / "research"
N_SIMS = 10_000
BEAT = 0.05  # the game's +/-5 point rule


def check_frozen() -> dict:
    """Refuse to run if the model code changed after the defaults were frozen."""
    import freeze_defaults as fz
    path = fz.OUT
    if not path.exists():
        raise SystemExit("Run freeze_defaults.py first: defaults must be frozen before the backtest.")
    frozen = json.loads(path.read_text())
    now = fz.fingerprint()
    if now != frozen["fingerprint"]:
        raise SystemExit(f"Model code changed after freezing ({frozen['frozen_at']}). "
                         "The backtest only runs on the frozen model.")
    return {k: frozen[k] for k in ("frozen_at", "model_commit", "fingerprint")}


def dcf_inputs(card: dict, wacc_mode: str):
    """The same inputs the Play-mode 'Analyze it' panel starts from."""
    s = card["snapshot"]
    f = s["fields"]
    debt, cash = f["total_debt"]["value"], f["cash"]["value"]
    ranges = engine.default_ranges(s["growth_history"], s["margin_history"])
    if wacc_mode == "capm":
        capm = s.get("capm")
        if not capm or capm.get("wacc_range") is None:
            raise LookupError("no CAPM WACC for this card")
        ranges["wacc"] = capm["wacc_range"]
    return {
        "revenue": f["revenue"]["value"],
        "net_debt": (debt or 0) - (cash or 0),
        "shares": f["shares"]["value"],
        "price": f["price"]["value"],
        "ranges": {k: {x: ranges[k][x] for x in ("low", "mode", "high")} for k in engine.INPUT_NAMES},
        "debt_missing": debt is None,
    }


def fin_inputs(card: dict):
    """Inputs for the financials (P/B + DDM) model: book value per share,
    dividends per share, payout, ROE history, CAPM cost of equity."""
    s = card["snapshot"]
    f = s["fields"]
    eq, sh = f["equity"]["value"], f["shares"]["value"]
    if not eq or eq <= 0 or not sh:
        raise LookupError("no positive book equity")
    roe, payout = data.roe_payout_history(s["history"])
    ke = (s.get("capm") or {}).get("ke_range")
    dv = (f.get("dividends") or {}).get("value")
    return {"bvps": eq / sh, "dps": dv / sh if dv else None,
            "payout": float(np.median(payout)) if payout else None,
            "price": f["price"]["value"],
            "ranges": {k: {x: v[x] for x in ("low", "mode", "high")}
                       for k, v in engine.default_ranges_financials(roe, ke).items()},
            "ke_source": "CAPM" if ke else "generic fallback"}


def group_stats(rows, key):
    out = {}
    for g in sorted({key(r) for r in rows}):
        sub = [r for r in rows if key(r) == g]
        h = hit_stats([r["dcf_says"] == "undervalued" for r in sub], [r["beat_spy"] for r in sub])
        h["n_beat_spy"] = sum(r["beat_spy"] for r in sub)
        h["n_undervalued"] = sum(r["dcf_says"] == "undervalued" for r in sub)
        out[str(g)] = h
    return out


def wilson(k, n, z=1.96):
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return c - h, c + h


def hit_stats(pred, actual):
    pred, actual = np.asarray(pred, bool), np.asarray(actual, bool)
    k, n = int((pred == actual).sum()), len(pred)
    lo, hi = wilson(k, n)
    p = stats.binomtest(k, n, 0.5).pvalue
    return {"hits": k, "n": n, "rate": k / n, "ci95": [lo, hi], "p_vs_coin": p}


def game_call(prob):
    """How a player who simply follows the DCF would play the game."""
    if prob is None:
        return "hold"
    return "buy" if prob >= 0.6 else "sell" if prob <= 0.4 else "hold"


def correct_call(ex):
    return "buy" if ex > BEAT else "sell" if ex < -BEAT else "hold"


def excess_tests(rows):
    """Average excess return of 'undervalued' minus 'overvalued' cards, with a
    Welch t-test, a permutation test (20,000 shuffles, fixed seed) and the
    Spearman rank correlation between DCF upside and excess return."""
    under = np.array([r["excess_return"] for r in rows if r["dcf_says"] == "undervalued"])
    over = np.array([r["excess_return"] for r in rows if r["dcf_says"] == "overvalued"])
    n = len(rows)
    welch = stats.ttest_ind(under, over, equal_var=False) if len(under) > 1 and len(over) > 1 else None
    rng = np.random.default_rng(12345)
    allx = np.array([r["excess_return"] for r in rows])
    obs = under.mean() - over.mean() if len(under) and len(over) else float("nan")
    perm = []
    for _ in range(20_000):
        idx = rng.permutation(n)
        perm.append(allx[idx[: len(under)]].mean() - allx[idx[len(under):]].mean())
    perm_p = float(np.mean(np.abs(perm) >= abs(obs))) if len(under) and len(over) else None
    rho = stats.spearmanr([r["upside"] for r in rows], [r["excess_return"] for r in rows])
    return {"n": n, "spread": float(obs),
            "welch_t": float(welch.statistic) if welch else None,
            "welch_p": float(welch.pvalue) if welch else None,
            "permutation_p": perm_p,
            "spearman_rho": float(rho.statistic), "spearman_p": float(rho.pvalue)}


def run(wacc_mode="default", out_name=None, seed=0, include_added=False):
    frozen = check_frozen()
    ds = data.load_play_dataset()
    if not include_added:  # the original 43 cards; survivorship cards are reported separately
        ds["companies"] = [c for c in ds["companies"] if not c.get("survivorship_card")]
    spy = data.price_history("SPY", start="2010-06-01")
    rows, skipped = [], []
    for c in ds["companies"]:
        model = "financials" if engine.uses_financials_model(c["ticker"], c["sector"]) else "dcf"
        try:
            if model == "financials":
                x = fin_inputs(c)
                res = engine.monte_carlo_financials(x["bvps"], x["dps"], x["payout"], x["price"], x["ranges"],
                                                    n=N_SIMS, seed=seed + c["id"])
                x["debt_missing"] = False
            else:
                x = dcf_inputs(c, wacc_mode)
                res = engine.monte_carlo(x["revenue"], x["net_debt"], x["shares"], x["price"], x["ranges"],
                                         n=N_SIMS, seed=seed + c["id"])
        except (LookupError, ValueError) as e:
            skipped.append({"ticker": c["ticker"], "id": c["id"], "reason": str(e)})
            continue
        d = data._to_date(c["decision_date"])
        spy_trailing = data.total_return(spy, d - timedelta(days=365), d)  # known on the decision date
        stock_trailing = c["snapshot"]["fields"]["trailing_12m_return"]["value"]
        ex = c["reveal"]["excess_return"]
        rows.append({
            "id": c["id"], "ticker": c["ticker"], "name": c["name"], "sector": c["sector"],
            "decision_date": c["decision_date"],
            "survivorship_card": bool(c.get("survivorship_card")),
            "expansion_card": bool(c.get("expansion_card")),
            "model": model,
            "ke_range": x["ranges"].get("cost_of_equity"),
            "ddm_median": (res.get("ddm") or {}).get("median"),
            "price": x["price"],
            "dcf_median": res["median"], "dcf_p10": res["p10"], "dcf_p90": res["p90"],
            "base_value": res["base_value"],
            "prob_undervalued": res["prob_undervalued"],
            "upside": res["median"] / x["price"] - 1,
            "skipped_draws": res["skipped_draws"],
            "wacc_range": x["ranges"].get("wacc"),
            "debt_missing": x["debt_missing"],
            "dcf_says": "undervalued" if res["prob_undervalued"] > 0.5 else "overvalued",
            "stock_return": c["reveal"]["stock_return_12m"],
            "spy_return": c["reveal"]["spy_return_12m"],
            "excess_return": ex,
            "beat_spy": ex > 0,
            "stock_trailing_12m": stock_trailing,
            "spy_trailing_12m": spy_trailing,
            "momentum_says_beat": stock_trailing > spy_trailing,
            "dcf_game_call": game_call(res["prob_undervalued"]),
            "correct_game_call": correct_call(ex),
        })
    for r in rows:
        r["dcf_hit"] = (r["dcf_says"] == "undervalued") == r["beat_spy"]

    # Peer multiples on the same date: implied price from the peer-median
    # EV/EBITDA (P/E if EV/EBITDA is not available). Undervalued if > price.
    by_id = {c["id"]: c for c in ds["companies"]}
    for r in rows:
        m = by_id[r["id"]]["snapshot"].get("multiples") or {}
        imp = m.get("implied_price_ev_ebitda") or m.get("implied_price_pe")
        r["implied_price_ev_ebitda"] = m.get("implied_price_ev_ebitda")
        r["implied_price_pe"] = m.get("implied_price_pe")
        r["multiples_says"] = None if imp is None else ("undervalued" if imp > r["price"] else "overvalued")
        r["multiples_hit"] = None if imp is None else ((r["multiples_says"] == "undervalued") == r["beat_spy"])
        r["dcf_multiples_agree"] = None if imp is None else (r["multiples_says"] == r["dcf_says"])

    n = len(rows)
    beat = [r["beat_spy"] for r in rows]
    dcf_pred = [r["dcf_says"] == "undervalued" for r in rows]
    mom_pred = [r["momentum_says_beat"] for r in rows]
    under = np.array([r["excess_return"] for r in rows if r["dcf_says"] == "undervalued"])
    over = np.array([r["excess_return"] for r in rows if r["dcf_says"] == "overvalued"])

    t = excess_tests(rows)
    obs, welch_p, welch_t, perm_p = t["spread"], t["welch_p"], t["welch_t"], t["permutation_p"]

    # Fragility check: drop the single card with the largest |excess return|
    # and run the same tests again. If the verdict flips, one card drives it.
    extreme = max(rows, key=lambda r: abs(r["excess_return"]))
    fragility = {"dropped": extreme["ticker"], "dropped_excess": extreme["excess_return"],
                 "dropped_dcf_says": extreme["dcf_says"],
                 **excess_tests([r for r in rows if r is not extreme])}

    # Smallest hit count that would be significant vs a coin flip at 5% (two-sided)
    min_sig = next(k for k in range(n // 2, n + 1) if stats.binomtest(k, n, 0.5).pvalue < 0.05)

    # Overlapping 12-month windows: the cards are not fully independent
    dates = sorted(data._to_date(r["decision_date"]) for r in rows)
    overlaps = sum(1 for i in range(n) for j in range(i + 1, n) if abs((dates[j] - dates[i]).days) < 365)

    # Game-rule (buy / hold / sell, +/-5 points) baselines over the same cards
    game = {}
    for name, calls in {
        "dcf_player": [r["dcf_game_call"] for r in rows],
        "always_buy": ["buy"] * n, "always_hold": ["hold"] * n, "always_sell": ["sell"] * n,
        "momentum_player": ["buy" if r["momentum_says_beat"] else "sell" for r in rows],
    }.items():
        game[name] = sum(c == r["correct_game_call"] for c, r in zip(calls, rows)) / n
    game["random_expected"] = 1 / 3
    game["correct_call_mix"] = {k: sum(r["correct_game_call"] == k for r in rows) for k in ("buy", "hold", "sell")}

    original = [r for r in rows if not r["expansion_card"] and not r["survivorship_card"]]
    summary = {
        "frozen_defaults": frozen,
        "by_sector": group_stats(rows, lambda r: r["sector"]),
        "by_year": group_stats(rows, lambda r: r["decision_date"][:4]),
        "by_model": group_stats(rows, lambda r: r["model"]),
        "original_cards": hit_stats([r["dcf_says"] == "undervalued" for r in original],
                                    [r["beat_spy"] for r in original]) if original else None,
        "original_cards_tests": excess_tests(original) if len(original) > 3 else None,
        "expansion_cards_tests": excess_tests([r for r in rows if r["expansion_card"]])
        if sum(r["expansion_card"] for r in rows) > 3 else None,
        "expansion_cards": hit_stats([r["dcf_says"] == "undervalued" for r in rows if r["expansion_card"]],
                                     [r["beat_spy"] for r in rows if r["expansion_card"]])
        if any(r["expansion_card"] for r in rows) else None,
        "decision_date_range": [min(r["decision_date"] for r in rows), max(r["decision_date"] for r in rows)],
        "wacc_mode": wacc_mode,
        "includes_survivorship_cards": include_added,
        "n": n,
        "skipped": skipped,
        "rule": "The model says 'undervalued' when P(fair value > decision-date price) > 50% over 10,000 simulations "
                "with the app's frozen default ranges (FCF DCF; justified P/B for Financials except V and MA); "
                "a hit is when that matches whether the stock beat SPY over the next 12 months.",
        "dcf": hit_stats(dcf_pred, beat),
        "always_beats_spy": hit_stats([True] * n, beat),
        "never_beats_spy": hit_stats([False] * n, beat),
        "momentum": hit_stats(mom_pred, beat),
        "coin_flip": {"rate": 0.5, "note": "expected hit rate of a random guess"},
        "n_undervalued": len(under), "n_overvalued": len(over),
        "avg_excess_undervalued": float(under.mean()) if len(under) else None,
        "avg_excess_overvalued": float(over.mean()) if len(over) else None,
        "median_excess_undervalued": float(np.median(under)) if len(under) else None,
        "median_excess_overvalued": float(np.median(over)) if len(over) else None,
        "spread": float(obs),
        "welch_t": welch_t,
        "welch_p": welch_p,
        "permutation_p": perm_p,
        "spearman_rho": t["spearman_rho"], "spearman_p": t["spearman_p"],
        "without_most_extreme": fragility,
        "min_hits_for_significance": min_sig,
        "overlapping_window_pairs": overlaps,
        "total_pairs": n * (n - 1) // 2,
        "share_beat_spy": float(np.mean(beat)),
        "median_upside": float(np.median([r["upside"] for r in rows])),
        "game_rules": game,
    }
    if wacc_mode == "capm":
        caps = [by_id[r["id"]]["snapshot"]["capm"] for r in rows if r["model"] == "dcf"]
        summary["capm_stats"] = {
            "median_wacc": float(np.median([cp["wacc"] for cp in caps])),
            "min_wacc": float(min(cp["wacc"] for cp in caps)), "max_wacc": float(max(cp["wacc"] for cp in caps)),
            "below_7pct": sum(cp["wacc"] < 0.07 for cp in caps),
            "rf_min": float(min(cp["rf"]["value"] for cp in caps)), "rf_max": float(max(cp["rf"]["value"] for cp in caps)),
            "median_beta": float(np.median([cp["beta"]["value"] for cp in caps])),
            "floored": [r["ticker"] for r, cp in zip([r for r in rows if r["model"] == "dcf"], caps)
                        if any("WACC range floored" in n for n in cp.get("notes", []))],
        }
    mrows = [r for r in rows if r["multiples_says"] is not None]
    if mrows:
        dis = [r for r in mrows if not r["dcf_multiples_agree"]]
        summary["multiples"] = hit_stats([r["multiples_says"] == "undervalued" for r in mrows],
                                         [r["beat_spy"] for r in mrows])
        summary["multiples_rule"] = ("Multiples say 'undervalued' when the price implied by the peer-median "
                                     "EV/EBITDA (or P/E if EBITDA is unavailable) is above the decision-date price.")
        summary["multiples_n_undervalued"] = sum(r["multiples_says"] == "undervalued" for r in mrows)
        summary["disagreements"] = {
            "n": len(dis), "of": len(mrows),
            "dcf_right": sum(r["dcf_hit"] for r in dis),
            "multiples_right": sum(r["multiples_hit"] for r in dis),
            "tickers": [r["ticker"] for r in dis],
        }
        agree = [r for r in mrows if r["dcf_multiples_agree"]]
        summary["when_agree"] = hit_stats([r["dcf_says"] == "undervalued" for r in agree],
                                          [r["beat_spy"] for r in agree]) if agree else None
    out = {"summary": summary, "rows": rows}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stem = "backtest" if wacc_mode == "default" else f"backtest_{wacc_mode}"
    name = out_name or (stem + ("_all" if include_added else "") + ".json")
    (OUT_DIR / name).write_text(json.dumps(out, indent=1))
    return out


def report(out):
    s = out["summary"]
    pc = lambda x: f"{x * 100:.1f}%"
    print(f"\n=== Backtest ({s['wacc_mode']} WACC), n = {s['n']} cards ===")
    for k in ("dcf", "always_beats_spy", "never_beats_spy", "momentum"):
        h = s[k]
        print(f"  {k:<18} {h['hits']}/{h['n']} = {pc(h['rate'])}  95% CI {pc(h['ci95'][0])}-{pc(h['ci95'][1])}  p vs coin = {h['p_vs_coin']:.3f}")
    print(f"  coin flip          50.0%")
    print(f"  DCF said undervalued: {s['n_undervalued']}, overvalued: {s['n_overvalued']}; median upside {pc(s['median_upside'])}")
    print(f"  avg excess: undervalued {pc(s['avg_excess_undervalued'] or float('nan'))}, overvalued {pc(s['avg_excess_overvalued'] or float('nan'))}, spread {pc(s['spread'])}")
    print(f"  Welch p = {s['welch_p']}, permutation p = {s['permutation_p']}, Spearman rho = {s['spearman_rho']:.3f} (p = {s['spearman_p']:.3f})")
    print(f"  need >= {s['min_hits_for_significance']}/{s['n']} hits for p < 0.05 vs coin; overlapping 12-mo windows: {s['overlapping_window_pairs']}/{s['total_pairs']} pairs")
    print(f"  game rules: {json.dumps({k: (round(v, 3) if isinstance(v, float) else v) for k, v in s['game_rules'].items()})}")
    if s["skipped"]:
        print("  skipped:", s["skipped"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--wacc", choices=["default", "capm"], default="default")
    ap.add_argument("--all", action="store_true", help="include the survivorship-bias cards")
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    report(run(a.wacc, out_name=a.out, include_added=a.all))
