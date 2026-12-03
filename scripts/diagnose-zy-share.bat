@echo off
setlocal
cd /d "%~dp0\.."

echo ============================================================
echo   DIAGNOSTICO DE ZY SHARE PRIVATE MEDIA SERVER
echo ============================================================

echo [1/6] Comprobando Node.js...
node -v 2>nul || echo [FALLO] Node.js no encontrado.

echo [2/6] Comprobando npm...
call npm -v 2>nul || echo [FALLO] npm no encontrado.

echo [3/6] Comprobando FFmpeg y FFprobe (opcional para transcodificacion)...
ffmpeg -version >nul 2>&1 && echo [OK] FFmpeg disponible || echo [AVISO] FFmpeg no encontrado en PATH.
ffprobe -version >nul 2>&1 && echo [OK] FFprobe disponible || echo [AVISO] FFprobe no encontrado en PATH.

echo [4/6] Comprobando permisos de escritura en data y backups...
if not exist "data" mkdir data 2>nul
echo test > data\.permcheck 2>nul && (del data\.permcheck & echo [OK] Carpeta data escribible) || echo [FALLO] Sin permisos en carpeta data

echo [5/6] Comprobando puerto 8787...
netstat -ano | findstr ":8787 " >nul && echo [INFO] El puerto 8787 esta actualmente en uso. || echo [OK] Puerto 8787 libre.

echo [6/6] Comprobando regla de Firewall de Windows...
netsh advfirewall firewall show rule name="ZY SHARE Media Server (TCP 8787)" >nul 2>&1 && echo [OK] Regla de firewall encontrada || echo [AVISO] Regla de firewall local no configurada aun. Ejecuta scripts\configure-firewall.ps1 si deseas acceso desde otros equipos en tu red Wi-Fi/LAN.

echo.
echo Diagnostico completado.
pause
