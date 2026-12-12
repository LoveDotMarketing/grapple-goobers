@echo off
title Grapple Goobers - game server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed yet.
  echo   Get the "LTS" version from https://nodejs.org , install it, then run this again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\three" (
  echo   First run: fetching the game's building blocks. This takes a minute...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo   Something went wrong while installing. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

rem open the game in the browser a moment after the server starts
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
node server.js
pause
