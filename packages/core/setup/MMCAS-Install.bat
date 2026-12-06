@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--help" (
  echo MMCAS universal installer
  echo Double-click to run the first-run wizard. Team mode may request administrator privileges once.
  exit /b 0
)
call "%~dp0setup.bat" %*
exit /b %ERRORLEVEL%
