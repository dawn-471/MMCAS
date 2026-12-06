@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS team agent
  echo Starts the shared MMCAS web profile. Sync and experts follow team.json.
  exit /b 0
)
set "DSH_HOME=%LOCALAPPDATA%\mmcas\dsh-home"
dsh --profile web --no-open
