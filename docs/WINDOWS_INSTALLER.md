# ZY SHARE para Windows: instalador automático

Este repositorio genera el instalador `ZY-SHARE-Setup-0.1.0-Windows-x64.exe` mediante GitHub Actions.

## Modos disponibles

- **Aplicación normal:** inicia ZY SHARE en segundo plano al iniciar sesión en Windows. El proceso se ejecuta con la cuenta del usuario actual.
- **Servicio de Windows:** instala WinSW como servicio automático que inicia al arrancar Windows. El servicio se ejecuta con la cuenta restringida `NT AUTHORITY\LocalService`.

Los dos modos son opciones alternativas de instalación. No deben ejecutarse simultáneamente porque ambos utilizan el mismo puerto y la misma base de datos.

## Datos y configuración

La instalación guarda la configuración y los datos persistentes en:

- Configuración: `%ProgramData%\ZY SHARE\.env`
- Base de datos, miniaturas, registros y copias de seguridad: `%ProgramData%\ZY SHARE\data`
- Aplicación: `%ProgramFiles%\ZY SHARE`

El instalador genera automáticamente `ZY_SESSION_SECRET`. No guarda una contraseña inicial de administrador: la primera cuenta se crea desde la pantalla de configuración de ZY SHARE. El archivo `.env` no debe publicarse ni compartirse. El modo Servicio se ejecuta con la cuenta restringida `NT AUTHORITY\LocalService`, no con privilegios de administrador.

La carpeta multimedia se puede elegir durante la instalación. Es obligatoria para el modo Servicio, porque se concede lectura a LocalService sobre esa raíz; en el modo de aplicación normal se puede dejar vacía y agregar bibliotecas desde el panel de administración después de iniciar sesión.

## Compilación

1. Sube los cambios al repositorio en la rama `main` (o `master`).
2. Abre **Actions** en GitHub.
3. Selecciona **Build ZY SHARE Windows installer**.
4. Pulsa **Run workflow**.
5. Cuando termine correctamente, descarga `ZY-SHARE-Windows-x64-Installer` desde **Artifacts**.

Al publicar una etiqueta que comience por `v` (por ejemplo `v0.1.0`), el workflow también adjunta el instalador a un GitHub Release.

## Requisitos y notas

- Windows 10/11 de 64 bits.
- El instalador incluye el ejecutable Node.js 22 x64 utilizado por el runner de compilación.
- FFmpeg/FFprobe siguen siendo opcionales; se detectan desde el `PATH` de Windows. No se distribuyen en el instalador.
- El acceso remoto configurado por el instalador se limita al perfil Firewall **Privado**, TCP 8787. No configura el router ni publica el servidor en Internet.
- El desinstalador elimina el servicio y la regla de firewall, pero conserva `%ProgramData%\ZY SHARE` para proteger la base de datos, usuarios, configuración, miniaturas y copias de seguridad.
- El modo Servicio se ejecuta como `NT AUTHORITY\LocalService`. El instalador concede lectura a esa cuenta sobre la carpeta raíz seleccionada y sus elementos heredados. Las bibliotecas que se agreguen fuera de esa raíz necesitarán permisos de lectura otorgados por un administrador. Las unidades de red mapeadas por usuario normalmente no están disponibles para servicios.

## Comprobación local

Desde la raíz del repositorio, con Node.js 22.12 o superior:

```powershell
npm install
npm run lint
npm test
npm run build:app
```

El proceso de Inno Setup se ejecuta en un runner Windows; un runner Linux/macOS no genera el `.exe` final.
