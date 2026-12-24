@echo off
chcp 65001 >nul
title Show backup - Esperlous
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto NONODE

node "tools\restore-preview.js" %*
echo.
pause
exit /b 0

:NONODE
echo.
echo   ============================================================
echo    Node.js is NOT installed on this computer.
echo    Install it once from https://nodejs.org (LTS version),
echo    then double-click preview-backup.bat again.
echo   ============================================================
echo.
start "" "https://nodejs.org/en/download"
pause
exit /b 1
