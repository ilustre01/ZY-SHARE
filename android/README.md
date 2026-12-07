# ZY SHARE para Android

Cliente Android nativo para conectarse a una instalación existente de ZY SHARE.

## Identidad visual
- Icono de aplicación propio, con variante adaptativa para Android 8.0 o superior.
- Pantalla de bienvenida cinematográfica con animación de entrada, logotipo, degradados y barra de progreso.
- Interfaz nativa renovada con tarjetas, campos y botones de estilo premium.
- Indicador de progreso discreto mientras carga la plataforma dentro de WebView.

## Compatibilidad
- Android mínimo: 6.0 (API 23).
- Compilación: Android SDK 35, JDK 17 y Gradle 8.9.
- La reproducción multimedia utiliza Android System WebView; la compatibilidad de códecs depende del dispositivo y de su WebView.

## Conexión automática por Wi-Fi
1. Inicia el servidor ZY SHARE actualizado en el PC.
2. Conecta el teléfono y el PC a la misma red Wi-Fi o LAN.
3. Abre ZY SHARE en Android y pulsa **Buscar servidor en Wi-Fi local**.
4. La APK envía una solicitud UDP de descubrimiento a la red local. El servidor responde a ese teléfono con su puerto HTTP; la aplicación obtiene la IP de origen de la respuesta y valida el servidor mediante `/api/auth/status`.
5. La dirección encontrada se guarda como dirección local. Después, inicia sesión con tu cuenta habitual.

El servidor escucha solicitudes de descubrimiento en UDP **39876**. La respuesta solo contiene el identificador del servicio, un nonce de la solicitud y el puerto HTTP; no transmite usuarios, contraseñas, rutas ni nombres de archivos.

### Cuando no encuentra el servidor
- Comprueba que el servidor del PC esté ejecutándose y que ambos dispositivos estén en la misma red.
- Algunas redes de invitados, repetidores o puntos de acceso aíslan los dispositivos entre sí y bloquean la difusión UDP.
- En Windows, permite ZY SHARE/Node.js en la red privada del Firewall de Windows. Si el firewall bloquea específicamente el descubrimiento, permite el tráfico UDP entrante al puerto **39876** solo en el perfil de red privada.
- También puedes introducir manualmente la IP local del PC en el campo opcional; la búsqueda automática no elimina el modo manual.

## Conexión por Internet
Introduce el dominio público con HTTPS, por ejemplo `https://media.example.com`, y pulsa **Conectar por Internet**. La opción **Conexión inteligente** intenta primero descubrir el servidor por Wi-Fi, después usa la IP local guardada y, por último, intenta la dirección externa.

El PC debe permanecer encendido y accesible. Para acceso externo configura HTTPS, autenticación y reglas de firewall/router adecuadas; no expongas directamente puertos administrativos ni la base de datos.

## Compilar
Desde la carpeta `android`:
```bash
gradle --no-daemon assembleDebug
```
APK: `app/build/outputs/apk/debug/app-debug.apk`.

También se genera automáticamente con GitHub Actions y se publica como artefacto `ZY-SHARE-Android-APK`.
