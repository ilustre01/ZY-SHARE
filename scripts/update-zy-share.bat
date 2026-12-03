@echo off
setlocal
cd /d "%~dp0\.."

echo Actualizando ZY SHARE PRIVATE MEDIA SERVER...
call scripts\stop-zy-share.bat
call npm install
if %ERRORLEVEL% neq 0 (
  echo [ERROR] Error al actualizar dependencias.
  pause
  exit /b 1
)
call npm run build
if %ERRORLEVEL% neq 0 (
  echo [ERROR] Error al compilar la aplicacion web.
  pause
  exit /b 1
)
echo [OK] Actualizacion completada. Puedes iniciar el servidor con start-zy-share.bat.
pause
