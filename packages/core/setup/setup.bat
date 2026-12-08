@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
set "ROOT=%CD%"
set "LOG=%ROOT%\logs\setup-error.log"
set "WIZARD=%ROOT%\pkg\core\setup\wizard.mjs"
if not exist "%ROOT%\logs" mkdir "%ROOT%\logs" >nul 2>&1

if /i "%~1"=="--help" goto usage
if /i "%~1"=="-h" goto usage

:: v2.0 refuses legacy role packages before reading anything from them.
if exist "%ROOT%\pkg\secrets" goto legacy

if /i "%~1"=="--elevated" goto stage_b

:: ---------- Stage A: user-level onboarding ----------
call :ensure_node
if errorlevel 1 goto fail_node
set "MMCAS_MULTI_PRESET=1"
if not exist "%WIZARD%" goto fail_wizard

echo [1/2] Collecting configuration and writing the install plan...
node "%WIZARD%" --base "%ROOT%" --plan-only %*
if errorlevel 1 goto fail_wizard

set "NEEDSADMIN="
for /f "usebackq delims=" %%v in (`node "%ROOT%\pkg\core\setup\plan-query.mjs" "%ROOT%\config\install-plan.json" needsAdmin`) do set "NEEDSADMIN=%%v"
if /i "!NEEDSADMIN!"=="true" set "NEEDSADMIN=1"
if /i "!NEEDSADMIN!"=="false" set "NEEDSADMIN=0"
if not "!NEEDSADMIN!"=="0" if not "!NEEDSADMIN!"=="1" goto fail_wizard

if "!NEEDSADMIN!"=="1" (
  echo [2/2] Applying user-level configuration...
  node "%WIZARD%" --base "%ROOT%" --apply %*
  if errorlevel 1 goto fail_wizard
  echo Requesting administrator privileges for Tailscale/SSH/firewall/autostart...
  powershell -NoProfile -Command "try { Start-Process -FilePath '%ROOT%\setup.bat' -ArgumentList '--elevated' -Verb RunAs -WorkingDirectory '%ROOT%' -ErrorAction Stop } catch { exit 1 }"
  if errorlevel 1 goto fail_uac
  exit /b 0
)

echo [2/2] Applying configuration...
node "%WIZARD%" --base "%ROOT%" --apply %*
if errorlevel 1 goto fail_wizard
echo.
echo Install complete. Run MMCAS-doctor.bat to verify.
exit /b 0

:: ---------- Stage B: elevated system steps ----------
:stage_b
call :ensure_node
if errorlevel 1 goto fail_node
if not exist "%ROOT%\config\install-plan.json" (
  echo ERROR: config\install-plan.json not found. Run MMCAS-Install.bat first.
  exit /b 1
)
if not exist "%ROOT%\pkg\core\setup\setup-apply.ps1" goto fail_system
echo [1/2] Installing system components...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\pkg\core\setup\setup-apply.ps1" -Base "%ROOT%"
if errorlevel 1 goto fail_system
echo [2/2] Finalizing configuration...
node "%WIZARD%" --base "%ROOT%" --apply
if errorlevel 1 goto fail_wizard
echo.
echo System setup complete.
exit /b 0

:: ---------- helpers ----------
:ensure_node
if not exist "%ROOT%\pkg\core\setup\env.bat" exit /b 1
call "%ROOT%\pkg\core\setup\env.bat"
exit /b %ERRORLEVEL%

:usage
echo MMCAS universal installer
echo Usage: MMCAS-Install.bat [--role modeler^|coder^|writer] [--mode team^|solo] [--transport ...]
echo        [--repo ^<url^>] [--invite ^<file^>] [--invite-code ^<code^>] [--invite-signer ^<pub.pem^>] [--api-key-file ^<file^>]
echo        [--non-interactive] [--yes]
exit /b 0

:legacy
echo ERROR: v2.0 does not support legacy role packages. Download MMCAS-^<version^>-universal.zip and run MMCAS-Install.bat.>&2
exit /b 1

:fail_node
echo [%DATE% %TIME%] bundled Node missing or failed to extract>>"%LOG%"
echo.
echo ERROR: bundled Node is missing or could not be extracted.
echo See "%LOG%" for details.
pause
exit /b 1

:fail_wizard
echo [%DATE% %TIME%] wizard failed>>"%LOG%"
echo.
echo ERROR: MMCAS onboarding failed. Review the output above and "%LOG%".
pause
exit /b 1

:fail_system
echo [%DATE% %TIME%] system setup failed>>"%LOG%"
echo.
echo ERROR: system setup failed. See "%LOG%" for details.
pause
exit /b 1

:fail_uac
echo [%DATE% %TIME%] administrator privileges were cancelled>>"%LOG%"
echo.
echo ERROR: administrator privileges were cancelled; Tailscale/SSH/firewall/autostart were not installed.
echo Re-run MMCAS-Install.bat and approve the UAC prompt, or use --transport github-only.
pause
exit /b 1
