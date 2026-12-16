@echo off
cd /d "%~dp0"
if not exist "node_modules\.bin\vite.cmd" (
  call npm.cmd ci --no-fund --no-audit
  if errorlevel 1 goto failed
)
call npm.cmd start
if not errorlevel 1 exit /b
:failed
echo SkyGrab could not start. Check that Node.js and npm are installed.
pause
