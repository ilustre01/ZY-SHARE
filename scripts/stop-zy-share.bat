@echo off
setlocal
cd /d "%~dp0\.."

echo Deteniendo ZY SHARE PRIVATE MEDIA SERVER...
if exist "data\zy-share.pid" (
  set /p ZYPID=<data\zy-share.pid
  if not "%ZYPID%"=="" (
    taskkill /PID %ZYPID% /T /F >nul 2>&1
  )
  del /q "data\zy-share.pid" >nul 2>&1
)

wmic process where "name='node.exe' and commandline like '%%server.ts%%'" call terminate >nul 2>&1
echo [OK] ZY SHARE SERVER detenido.
exit /b 0
