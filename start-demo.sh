#!/usr/bin/env bash
# ---------------------------------------------------------------
#  Campus Announcement Scheduler - one-command demo start (macOS/Linux)
#  1. creates backend/.env with random secrets (first run only)
#  2. builds the Flutter Web client if Flutter is installed
#  3. starts the API + mock gateway; open http://127.0.0.1:8080
# ---------------------------------------------------------------
set -e
cd "$(dirname "$0")"

command -v node >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org/"; exit 1; }

[ -f backend/.env ] || (cd backend && node scripts/setup.js)

if [ ! -f frontend/build/web/index.html ]; then
  if command -v flutter >/dev/null; then
    (cd frontend && flutter create . --platforms=web --project-name campus_announcement_scheduler >/dev/null \
      && flutter pub get && flutter build web --release)
  else
    echo
    echo "[!] Flutter not found - the API will run, but the web client is not built."
    echo "    Install Flutter, then: cd frontend && flutter pub get && flutter build web --release"
    echo
  fi
fi

echo
echo "Demo password (fictional accounts): $(grep '^DEMO_PASSWORD=' backend/.env | cut -d= -f2)"
echo "Open http://127.0.0.1:8080"
echo
cd backend && exec node src/server.js
