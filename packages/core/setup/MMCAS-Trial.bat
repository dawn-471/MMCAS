@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS panel trial
  echo Opens a local demo workspace. No API key, no Tailscale, no sync, no experts.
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
if not defined MMCAS_ROLE set "MMCAS_ROLE=modeler"
set "DSH_HOME=%LOCALAPPDATA%\mmcas\dsh-home"
if not exist "config\install-plan.json" (
  echo First run: preparing the MMCAS panel trial...
  "%NODE%" pkg\core\setup\wizard.mjs --base "%CD%" --mode solo --role %MMCAS_ROLE% --non-interactive --yes
  if errorlevel 1 (
    echo ERROR: trial setup failed.
    pause
    exit /b 1
  )
)
"%NODE%" -e "const p=require('./config/install-plan.json');process.exit(p.mode==='solo'?0:1)"
if errorlevel 1 (
  echo This install is not in solo trial mode. Run MMCAS-Install.bat instead.
  pause
  exit /b 1
)
set "MMCAS_TRIAL=1"
dsh --profile web --no-open
