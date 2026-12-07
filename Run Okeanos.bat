@echo off
rem Double-click to run Okeanos: installs dependencies the first time,
rem then starts the dev server and opens the game in your browser.
rem Closing the game tab stops the server and closes this window.
title Okeanos
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or not on PATH. Get it from https://nodejs.org
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing dependencies...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

call npm start
if errorlevel 1 pause
