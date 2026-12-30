@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  echo [error] Electron runtime not found. Run "npm install" in this folder first.
  pause
  exit /b 1
)
start "" wscript.exe //nologo "%~dp0start.vbs"
