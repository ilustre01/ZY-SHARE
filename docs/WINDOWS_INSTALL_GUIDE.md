# Guía de Instalación en Windows 10 / Windows 11 — ZY SHARE

## Requisitos previos
1. **Node.js LTS v22 o superior**: Descargar desde [nodejs.org](https://nodejs.org/).
2. **FFmpeg y FFprobe (Opcional, recomendado)**: Descargar compilación para Windows y añadir la carpeta `bin` al `PATH` del sistema para habilitación de miniaturas, lectura técnica y transcodificación.

## Pasos de instalación
1. Descomprime o ubica la carpeta `ZY-SHARE` en tu PC (por ejemplo `C:\ZY-SHARE`).
2. Ejecuta `scripts\diagnose-zy-share.bat` para validar Node.js, FFmpeg, permisos de disco y disponibilidad del puerto `8787`.
3. Ejecuta `scripts\start-zy-share.bat` (puedes crear un acceso directo en el Escritorio).
4. Se abrirá automáticamente `http://localhost:8787` en tu navegador.
5. Completa el formulario de **Configuración inicial** para crear el administrador principal.

## Conexión desde otros dispositivos (Android, Smart TV, otra PC)
1. Asegúrate de que todos los dispositivos estén en la **misma red Wi-Fi o Ethernet**.
2. Si deseas permitir conexiones entrantes en tu red privada de Windows, ejecuta con consentimiento:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\configure-firewall.ps1
   ```
3. Entra a **Red** o **Dashboard** en ZY SHARE para copiar la dirección IP local real (ejemplo: `http://192.168.1.50:8787`).

## Bandeja del sistema (Opcional)
Ejecuta `desktop\launcher\zy-share-tray.ps1` para gestionar inicio, parada, reinicio y registros desde un icono en la bandeja de Windows.
