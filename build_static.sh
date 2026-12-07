#!/usr/bin/env bash
# Build the no-server web version of Analyst Academy into frontend/dist-static/.
# The valuation engine runs in the browser (frontend/src/static/engine.js) and
# the data comes from frontend/static-data/ (made by backend/export_static.py).
#
#   ./build_static.sh            build with the existing exported data
#   ./build_static.sh --refresh  re-pull Learn snapshots first
#
# Host dist-static/ on any static web server (GitHub Pages, Netlify, ...).
set -euo pipefail
cd "$(dirname "$0")"
if [ "${1:-}" = "--refresh" ] || [ ! -f frontend/static-data/learn.json ]; then
  (cd backend && python3 export_static.py)
fi
cd frontend
VITE_STATIC=1 npx vite build
mkdir -p dist-static/data
cp static-data/play.json static-data/learn.json dist-static/data/
cp artifact-page.html dist-static/analyst-academy.html   # page published as the claude.ai artifact
echo "Built frontend/dist-static/"
