@echo off
setlocal enabledelayedexpansion
title ZY SHARE PRIVATE MEDIA SERVER - ZY INTERTECHNOLOGY
cd /d "%~dp0\.."

echo ============================================================
echo   ZY SHARE PRIVATE MEDIA SERVER - ZY INTERTECHNOLOGY
echo ============================================================

where node >nul 2>&1
if %ERRORLEVEL% neq 0 (
  echo [ERROR] Node.js no esta instalado o no esta en el PATH.
  echo Instala Node.js LTS (v22 o superior) desde https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Instalando dependencias por primera vez...
  call npm install
  if %ERRORLEVEL% neq 0 (
    echo [ERROR] Fallo al instalar dependencias.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [INFO] Compilando interfaz web ZY SHARE...
  call npm run build
  if %ERRORLEVEL% neq 0 (
    echo [ERROR] Fallo al compilar la interfaz web.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=8787
if "%HOST%"=="" set HOST=0.0.0.0
set NODE_ENV=production

if not exist "data" mkdir data

echo [INFO] Iniciando ZY SHARE SERVER en el puerto %PORT%...
echo [INFO] Acceso local: http://localhost:%PORT%
echo [INFO] Consulta la IP LAN en el panel Red de ZY SHARE.
echo.

powershell -NoProfile -Command "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c npx tsx server.ts >> data\zy-share.log 2>&1' -PassThru -WindowStyle Hidden; $p.Id | Out-File -FilePath 'data\zy-share.pid' -Encoding ascii"

timeout /t 2 /nobreak >nul
echo [OK] Servidor iniciado en segundo plano. Revisa data\zy-share.log para ver registros.
start "" "http://localhost:%PORT%"
exit /b 0
