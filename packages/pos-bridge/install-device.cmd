@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-device.ps1"
if errorlevel 1 (
  echo [ERROR] Device setup failed. See the error above.
  pause
  exit /b 1
)
exit /b 0
