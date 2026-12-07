# Acceso remoto seguro de ZY SHARE con Cloudflare Tunnel

ZY SHARE incorpora el ejecutable oficial `cloudflared` en el instalador de Windows. El usuario de Android no instala VPN ni otro programa: abre la APK y se conecta al dominio HTTPS que configure el administrador.

## Requisitos previos

- Una cuenta Cloudflare.
- Un dominio público añadido a esa cuenta y administrado por Cloudflare.
- Un PC con ZY SHARE instalado y conexión saliente a Internet.
- La configuración inicial se realiza desde el navegador del propio PC servidor, abriendo `http://localhost:8787` (o el puerto configurado).

Cloudflare Tunnel no necesita abrir puertos entrantes en el router. El PC establece conexiones salientes hacia Cloudflare. En redes con cortafuegos restrictivo, debe permitirse el tráfico saliente que Cloudflare Tunnel necesita, incluido UDP/TCP 7844 según el protocolo de transporte.

## Configuración inicial

1. En el PC servidor, abre `http://localhost:8787` e inicia sesión como administrador.
2. En el menú de administración entra en **Acceso a Internet**.
3. Abre el panel de Cloudflare y ve a **Networking → Tunnels**. Crea un túnel de tipo **Cloudflared**.
4. Copia el token de instalación del conector mostrado por Cloudflare.
5. En la configuración del túnel, crea una ruta **Public Hostname**:
   - Hostname: el dominio que compartirás, por ejemplo `media.tudominio.com`.
   - Service / Origin: `http://localhost:8787` (usa el puerto real que muestra ZY SHARE).
6. Vuelve al panel ZY SHARE, introduce el hostname y pega el token completo. Pulsa **Guardar y conectar**.
7. Espera a que el estado cambie a **Conectado a Cloudflare**. En el panel aparecerá la dirección HTTPS que debes compartir.

El hostname y el origen deben coincidir con la ruta Public Hostname configurada en Cloudflare. ZY SHARE configura el conector local, pero no crea una cuenta Cloudflare, registra dominios ni modifica rutas DNS en la cuenta del usuario.

## Conectar Android

1. Comparte la dirección HTTPS que muestra el panel, por ejemplo `https://media.tudominio.com`.
2. En la APK ZY SHARE, escribe esa dirección en **Dirección de Internet** y pulsa **Conectar por Internet**.
3. La APK guarda la dirección para futuras conexiones. La opción automática detecta primero el servidor por Wi-Fi y, si no está disponible, intenta la dirección remota guardada.
4. El usuario inicia sesión con su cuenta normal de ZY SHARE.

## Almacenamiento del token

- El token se escribe en `ZY_DATA_DIR/remote-access/cloudflare-tunnel.token`, fuera del directorio de instalación y de la base de datos SQLite.
- La carpeta está dentro del directorio de datos de ZY SHARE; en el instalador Windows, sus permisos permiten acceso al servicio LocalService y a los administradores locales.
- El token no se devuelve en respuestas API, no se muestra de nuevo en el panel y no se escribe en los registros de actividad.
- Por seguridad, el token solo se puede enviar desde la consola local del propio PC (`http://localhost`).
- No compartas el token ni lo publiques en capturas, repositorios o registros.

## Operación

- Al iniciar ZY SHARE, el servidor restaura el túnel si estaba habilitado.
- **Detener** desconecta el túnel, pero conserva el token y el dominio.
- **Iniciar** vuelve a ejecutar el conector guardado.
- **Eliminar configuración** detiene el túnel y borra el archivo del token y la configuración local.
- La desconexión del túnel no detiene el servidor local de ZY SHARE.

## Seguridad

Cloudflare Tunnel publica el sitio web completo de ZY SHARE detrás de HTTPS. Por tanto, la página de inicio de sesión y las API de la plataforma estarán accesibles desde Internet. Mantén contraseñas robustas, revisa la política de aprobación de dispositivos y elimina cuentas que ya no necesiten acceso. No publiques puertos de base de datos ni interfaces administrativas ajenas a ZY SHARE.

Cloudflare Tunnel cifra el transporte entre el PC y Cloudflare; la aplicación sigue siendo responsable de autenticar usuarios y autorizar bibliotecas y acciones.

## Solución de problemas

- **cloudflared no se encuentra:** instala la versión actualizada del instalador ZY SHARE que incluye `runtime/cloudflared.exe`.
- **El proceso arranca pero no conecta:** revisa que el token sea del túnel correcto, que el túnel tenga conexiones permitidas y que Cloudflare tenga la ruta Public Hostname.
- **Error 502 en el dominio:** confirma que el servicio configurado sea `http://localhost:<puerto-real>` y que ZY SHARE esté iniciado.
- **No abre desde Internet:** confirma que el dominio está activo en Cloudflare, que la ruta DNS/hostname está guardada y que el PC tiene acceso saliente a Internet.
- **El teléfono no conecta automáticamente:** introduce el dominio HTTPS una vez en el campo Dirección de Internet de la APK. La aplicación conserva esa dirección.
