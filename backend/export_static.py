"""Export data for the static (no-server) build of the frontend.

Writes two files into frontend/static-data/:
  play.json   the Play dataset (same as data/play_companies.json)
  learn.json  Learn-mode packages (latest annual data + price) for a fixed
              list of tickers, pulled now from Yahoo Finance / SEC

The static build can't look up arbitrary tickers (that needs this Python
backend), so it ships these snapshots instead. Re-run to refresh prices.

Usage:  python export_static.py [EXTRA_TICKER ...]
"""
from __future__ import annotations

import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import capm
import data
from build_dataset import COMPANIES

OUT = Path(__file__).resolve().parent.parent / "frontend" / "static-data"
EXTRA = ["NVDA", "GOOGL", "V", "XOM", "NEE", "TSLA", "JPM", "BRK-B", "LLY", "AVGO", "CRM", "PLTR"]


def _clean(x):
    """JSON has no NaN/Infinity; browsers reject them. Use null instead."""
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_clean(v) for v in x]
    return x


def main(argv):
    OUT.mkdir(exist_ok=True)
    (OUT / "play.json").write_text(json.dumps(_clean(data.load_play_dataset()), allow_nan=False))

    tickers = [c[0] for c in COMPANIES] + EXTRA + [t.upper() for t in argv]
    packages, failed = {}, []
    for t in dict.fromkeys(tickers):
        try:
            pkg = None
            for attempt in range(3):  # Yahoo sometimes throttles a long run; retry before giving up
                pkg = capm.learn_extras(data.load_current(t))
                if pkg["fields"]["price"]["value"] is not None:
                    break
                time.sleep(5 * (attempt + 1))
            if pkg["fields"]["revenue"]["value"] is None or pkg["fields"]["price"]["value"] is None:
                raise LookupError("missing revenue or price")
            packages[t] = pkg
            print(f"  {t:<6} ok   price {pkg['fields']['price']['value']:.2f}  missing={pkg['missing']}")
        except Exception as e:
            failed.append(t)
            print(f"  {t:<6} skip ({e})")
    if len(failed) > len(packages) // 4:
        print(f"\n{len(failed)} of {len(failed) + len(packages)} tickers failed; keeping the existing learn.json")
        return 1
    (OUT / "learn.json").write_text(json.dumps(_clean({
        "pulled_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "companies": packages,
    }), allow_nan=False))
    print(f"\nWrote {len(packages)} Learn snapshots ({len(failed)} failed: {failed}) to {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
