@echo off
chcp 65001 >nul
title Esperlous backup (console)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto NONODE

node "tools\backup-now.js"
echo.
pause
exit /b 0

:NONODE
echo.
echo   Node.js is not installed. Get the LTS version from https://nodejs.org and try again.
echo.
pause
exit /b 1
