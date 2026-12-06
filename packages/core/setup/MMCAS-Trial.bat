@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS panel trial
  echo Opens a local demo workspace. No API key, no Tailscale, no sync, no experts.
  exit /b 0
)
set "NODE=node"
if exist "pkg\node\node.exe" set "NODE=pkg\node\node.exe"
for /d %%d in ("pkg\node\node-*") do set "NODE=%%d\node.exe"
set "DSH_HOME=%LOCALAPPDATA%\mmcas\dsh-home"
if not exist "config\install-plan.json" (
  echo First run: preparing the MMCAS panel trial...
  "%NODE%" pkg\core\setup\wizard.mjs --base "%CD%" --mode solo --role modeler --non-interactive --yes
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
