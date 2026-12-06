@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS team agent
  echo Starts the shared MMCAS web profile. Sync and experts follow team.json.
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
set "DSH_HOME=%LOCALAPPDATA%\mmcas\dsh-home"
dsh --profile web --no-open
