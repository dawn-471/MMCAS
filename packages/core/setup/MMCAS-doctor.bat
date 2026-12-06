@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS doctor
  echo Runs installation checks and prints an OK/WARN/FAIL report.
  exit /b 0
)
set "NODE=node"
if exist "pkg\node\node.exe" set "NODE=pkg\node\node.exe"
for /d %%d in ("pkg\node\node-*") do set "NODE=%%d\node.exe"
"%NODE%" pkg\core\setup\doctor.mjs --json
pause
