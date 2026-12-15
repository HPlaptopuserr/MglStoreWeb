@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "DEVICE_NODE=%~dp0runtime\node.exe"
if not exist "%DEVICE_NODE%" set "DEVICE_NODE=node"
"%DEVICE_NODE%" "%~dp0dist\pair.js" --check-safe
if errorlevel 1 goto failed
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-installed-bridge.ps1" -BridgeDir "%CD%"
if errorlevel 1 goto failed
"%DEVICE_NODE%" "%~dp0dist\enroll-device.js"
if errorlevel 1 goto failed
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0register-startup-task.ps1" -BridgeDir "%CD%" -StartNow
if errorlevel 1 goto failed
echo [OK] Device connected. Reboot to verify automatic startup in Admin.
pause
exit /b 0
:failed
echo [ERROR] Device connection did not complete. Payment journals were preserved.
pause
exit /b 1
