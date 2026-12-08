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
set "NODE=%MMCAS_NODE%"
if not defined NODE set "NODE=node"
if not exist "config\install-plan.json" (
  echo ERROR: config\install-plan.json not found. Run MMCAS-Install.bat first.
  pause
  exit /b 1
)
"%NODE%" -e "const p=require('./config/install-plan.json');process.exit(p.mode==='team'?0:1)"
if errorlevel 1 (
  echo This install is not in team mode. Run MMCAS-Trial.bat instead.
  pause
  exit /b 1
)
dsh --profile web --no-open
