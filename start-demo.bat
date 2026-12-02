@echo off
REM ---------------------------------------------------------------
REM  Campus Announcement Scheduler - one-click demo start (Windows)
REM  1. creates backend\.env with random secrets (first run only)
REM  2. builds the Flutter Web client if Flutter is installed
REM  3. starts the API + mock gateway; open http://127.0.0.1:8080
REM ---------------------------------------------------------------
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required: https://nodejs.org/
  pause
  exit /b 1
)

pushd backend
if not exist .env call node scripts\setup.js
popd

if not exist frontend\build\web\index.html (
  where flutter >nul 2>nul
  if errorlevel 1 (
    echo.
    echo [!] Flutter not found - the API will run, but the web client is not built.
    echo     Install Flutter, then run:  cd frontend ^&^& flutter pub get ^&^& flutter build web --release
    echo.
  ) else (
    pushd frontend
    call flutter create . --platforms=web --project-name campus_announcement_scheduler >nul
    call flutter pub get
    call flutter build web --release
    popd
  )
)

echo.
echo Demo password (fictional accounts):
findstr /B "DEMO_PASSWORD=" backend\.env
echo.
start "" http://127.0.0.1:8080
pushd backend
node src\server.js
popd
