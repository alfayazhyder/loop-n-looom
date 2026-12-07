@echo off
setlocal
cd /d "%~dp0"
call npm run preview:staging
if errorlevel 1 pause
