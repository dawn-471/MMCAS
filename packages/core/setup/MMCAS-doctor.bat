@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS doctor
  echo Runs installation checks and prints an OK/WARN/FAIL report.
  exit /b 0
)
node pkg\core\setup\doctor.mjs --json
pause
