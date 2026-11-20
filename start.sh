#!/usr/bin/env bash
# Start Analyst Academy (FastAPI backend + React frontend) with one command.
#
#   ./start.sh          dev mode: backend on :8000, frontend on :5173 (hot reload)
#   ./start.sh prod     build the frontend once and serve everything from :8000
#
# Open http://localhost:5173 (dev) or http://localhost:8000 (prod).
# On a phone on the same Wi-Fi, use http://<this-computer's-IP>:5173 (or :8000).
set -euo pipefail
cd "$(dirname "$0")"
MODE="${1:-dev}"
PY="${PYTHON:-python3}"

if ! "$PY" -c "import fastapi, uvicorn, yfinance, numpy, pandas, requests" 2>/dev/null; then
  echo "Installing Python packages..."
  "$PY" -m pip install -r backend/requirements.txt
fi
if [ ! -d frontend/node_modules ]; then
  echo "Installing frontend packages..."
  (cd frontend && npm install --no-audit --no-fund)
fi
if [ ! -f backend/data/play_companies.json ]; then
  echo "Building the Play dataset (first run only, takes a few minutes)..."
  (cd backend && "$PY" build_dataset.py)
fi

if [ "$MODE" = "prod" ]; then
  (cd frontend && npm run build)
  echo "Analyst Academy running at http://localhost:8000"
  cd backend && exec "$PY" -m uvicorn main:app --host 0.0.0.0 --port 8000
fi

(cd backend && "$PY" -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload) &
BACK=$!
trap 'kill $BACK 2>/dev/null || true' EXIT INT TERM
echo "Backend on http://localhost:8000. Frontend starting on http://localhost:5173"
cd frontend && npm run dev
