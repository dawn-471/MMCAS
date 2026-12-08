@echo off
rem MMCAS runtime environment: extract bundled Node/PortableGit/uv and ensure pnpm.
rem Call from any launcher; leaves MMCAS_NODE / PATH set in the caller.
if not defined MMCAS_ROOT set "MMCAS_ROOT=%~dp0..\..\.."
pushd "%MMCAS_ROOT%" >nul
if not exist "logs" mkdir "logs" >nul 2>&1

set "NODEDIR="
if exist "pkg\node\node.exe" set "NODEDIR=pkg\node"
if not defined NODEDIR for /d %%d in ("pkg\node\node-*") do set "NODEDIR=%%d"
if not defined NODEDIR (
  if not exist "pkg\node.zip" goto env_fail
  echo [mmcas] Extracting bundled Node...
  if not exist "pkg\node" mkdir "pkg\node" >nul 2>&1
  rem Prefer bsdtar (bundled with Windows 10 1803+): Expand-Archive needs the
  rem Microsoft.PowerShell.Archive module, which can fail to autoload on CI
  rem runners whose PSModulePath points at PowerShell 7 modules.
  if exist "%SystemRoot%\System32\tar.exe" (
    "%SystemRoot%\System32\tar.exe" -xf "pkg\node.zip" -C "pkg\node" >nul 2>&1
  ) else (
    powershell -NoProfile -Command "Expand-Archive -Force 'pkg\node.zip' 'pkg\node'" >nul 2>&1
  )
  for /d %%d in ("pkg\node\node-*") do set "NODEDIR=%%d"
)
if not defined NODEDIR goto env_fail
set "MMCAS_NODE=%CD%\%NODEDIR%\node.exe"
if not exist "%MMCAS_NODE%" goto env_fail

if not exist "pkg\git\cmd\git.exe" (
  if exist "pkg\portablegit.exe" (
    echo [mmcas] Extracting PortableGit...
    "pkg\portablegit.exe" -y -o"pkg\git" >nul 2>&1
  )
)
if not exist "pkg\uv\uv.exe" (
  if exist "pkg\uv.zip" (
    echo [mmcas] Extracting uv...
    if not exist "pkg\uv" mkdir "pkg\uv" >nul 2>&1
    if exist "%SystemRoot%\System32\tar.exe" (
      "%SystemRoot%\System32\tar.exe" -xf "pkg\uv.zip" -C "pkg\uv" >nul 2>&1
    ) else (
      powershell -NoProfile -Command "Expand-Archive -Force 'pkg\uv.zip' 'pkg\uv'" >nul 2>&1
    )
  )
)
rem PortableGit's OpenSSH tools (ssh-keygen/ssh/scp) live in usr\bin, not cmd.
set "PATH=%CD%\%NODEDIR%;%CD%\pkg\git\cmd;%CD%\pkg\git\usr\bin;%CD%\pkg\uv;%PATH%"

rem pnpm: corepack (bundled with Node 24) first, then npm global into LOCALAPPDATA.
set "NODEBIN="
for %%d in ("%MMCAS_NODE%") do set "NODEBIN=%%~dpd"
where pnpm >nul 2>&1
if not errorlevel 1 goto env_pnpm_ok
if exist "%NODEBIN%corepack.cmd" (
  set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"
  call "%NODEBIN%corepack.cmd" enable >nul 2>&1
  call "%NODEBIN%corepack.cmd" prepare pnpm@11.22.0 --activate >nul 2>&1
)
where pnpm >nul 2>&1
if not errorlevel 1 goto env_pnpm_ok
if exist "%NODEBIN%npm.cmd" (
  echo [mmcas] Installing pnpm - one-time...
  call "%NODEBIN%npm.cmd" install -g pnpm@11.22.0 --prefix "%LOCALAPPDATA%\mmcas\npm-global" >nul 2>&1
  set "PATH=%LOCALAPPDATA%\mmcas\npm-global;%PATH%"
)
:env_pnpm_ok
popd >nul
exit /b 0

:env_fail
popd >nul
echo [mmcas] ERROR: bundled Node is missing or failed to extract.>&2
exit /b 1
