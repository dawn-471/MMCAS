@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%CD%\pkg\uv;%CD%\pkg\git\cmd;%PATH%"
for /d %%d in ("pkg\node\node-*") do set "PATH=%CD%\%%d;%PATH%"
if not exist "pkg\core\setup\doctor.mjs" (
  echo [mmcas] doctor.mjs not found; this package is incomplete.
  echo [mmcas] Re-extract the MMCAS package or run doctor.mjs from the repository.
  pause
  exit /b 1
)
node "pkg\core\setup\doctor.mjs" %*
set "CODE=%ERRORLEVEL%"
echo.
pause
exit /b %CODE%
