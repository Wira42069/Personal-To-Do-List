@echo off
rem Double-click to start Keel and open it in your browser. Close this window to stop Keel.
title Keel
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Keel needs Node.js 20.19 or newer. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Installing Keel's parts for the first time. This takes a minute...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto failed
)

if not exist "web\dist\index.html" (
  echo Building Keel's interface...
  call npm run build
  if errorlevel 1 goto failed
)

node server\index.js --open
exit /b 0

:failed
echo.
echo Something went wrong. Scroll up for the error, or run "npm install" in this folder.
pause
exit /b 1
