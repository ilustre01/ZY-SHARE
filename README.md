# ZY SHARE PRIVATE MEDIA SERVER
Desarrollado por **ZY INTERTECHNOLOGY**

Plataforma multimedia privada autogestionada que convierte una PC Windows, Linux o macOS en un servidor multimedia central para red local (LAN/Wi-Fi), accesible desde navegadores web en PC, Android, tablets y Smart TVs compatibles.

## Características principales
- **Arquitectura servidor-cliente local**: Sin dependencia obligatoria de servicios cloud ni Internet para archivos locales.
- **Bibliotecas multimedia**: Escaneo incremental de carpetas autorizadas (Películas, Series, Anime, Documentales, Música, Vídeos personales, Fotografías) con extracción de metadatos vía `ffprobe` y generación de miniaturas vía `ffmpeg`.
- **Streaming HTTP Range y Transcodificación**: Soporte nativo de `HTTP 200` y `HTTP 206 Partial Content` por bloques sin cargar archivos completos en RAM, más transcodificación adaptativa con FFmpeg y soporte opcional de aceleración por hardware.
- **ZY LIVE TV**: Parser de listas IPTV M3U y M3U8, organización automática por `group-title`, reproductor HLS.js, guía de canales, favoritos, historial y **Proxy HLS Seguro** con mitigación SSRF.
- **Modo Smart TV**: Interfaz optimizada para pantallas grandes con navegación por teclado / control remoto (flechas, Enter/OK, Esc).
- **Seguridad y Multi-usuario**: Contraseñas cifradas con `scrypt`, roles (`Administrador`, `Usuario`, `Invitado`), restricción por biblioteca, aprobación de dispositivos, revocación de sesiones, registros de actividad y copias de seguridad SQLite.

## Inicio rápido (Windows 10 / 11)
1. Instala **Node.js LTS (v22+)** y opcionalmente **FFmpeg**.
2. Ejecuta `scripts\start-zy-share.bat` (puerto por defecto `8787`).
3. Crea la cuenta de administrador inicial en el asistente web.
4. Agrega tus carpetas locales en **Bibliotecas** o importa listas en **ZY LIVE TV**.
5. Consulta tu dirección IP local real en el panel **Red** para conectarte desde otros dispositivos (`http://IP-DE-LA-PC:8787`).

Para más detalles, consulta `docs/WINDOWS_INSTALL_GUIDE.md` y `docs/REMOTE_ACCESS_VPN_PROXY.md`.


## Instalador de Windows

El repositorio incluye un flujo de GitHub Actions que compila un instalador Windows x64. Abre **Actions → Build ZY SHARE Windows installer → Run workflow** y descarga el artefacto `ZY-SHARE-Windows-x64-Installer` cuando termine correctamente.

Durante la instalación puedes elegir entre inicio automático como aplicación al iniciar sesión o como servicio de Windows al arrancar el equipo. Son modos alternativos: no ejecutes ambos simultáneamente. Los datos persistentes quedan fuera de `Program Files`, en `%ProgramData%\ZY SHARE`, y se conservan al desinstalar. Para más detalles consulta `docs/WINDOWS_INSTALLER.md`.
