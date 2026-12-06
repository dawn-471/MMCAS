@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS doctor
  echo Runs installation checks and prints an OK/WARN/FAIL report.
  exit /b 0
)
if exist "pkg\core\setup\env.bat" (
  call "pkg\core\setup\env.bat"
  if errorlevel 1 (
    echo ERROR: bundled runtime is missing or failed to extract.
    pause
    exit /b 1
  )
)
set "NODE=%MMCAS_NODE%"
if not defined NODE set "NODE=node"
"%NODE%" pkg\core\setup\doctor.mjs --json
pause
