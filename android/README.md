# ZY SHARE para Android

Proyecto Android nativo que conecta con una instalación existente de ZY SHARE.

## Compatibilidad
- Android mínimo: 6.0 (API 23).
- Compilación: Android SDK 35, JDK 17 y Gradle 8.9.
- La reproducción multimedia se realiza en Android System WebView; la compatibilidad de códecs depende del dispositivo y del navegador WebView instalado.

## Conexión
1. Inicia el servidor ZY SHARE en el PC.
2. Para Wi-Fi, escribe la dirección LAN del PC, por ejemplo `http://192.168.1.50:3000` (usa el puerto real mostrado por el servidor).
3. Para acceso externo, escribe el dominio público con HTTPS, por ejemplo `https://media.example.com`.
4. Pulsa conexión local, Internet o automática. La opción automática prueba primero la dirección local y luego la externa.
5. Inicia sesión con la cuenta habitual de ZY SHARE.

El APK no incorpora ni aloja el servidor ni los archivos multimedia. El PC debe permanecer encendido y accesible. Para acceso por Internet configura el acceso remoto de forma segura (HTTPS, autenticación y reglas de firewall/router adecuadas); no expongas directamente puertos administrativos ni la base de datos.

## Compilar
Desde la carpeta `android`:
```bash
gradle --no-daemon assembleDebug
```
APK: `app/build/outputs/apk/debug/app-debug.apk`.

También se genera automáticamente con GitHub Actions y se publica como artefacto `ZY-SHARE-Android-APK`.
