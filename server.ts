import path from 'node:path';
import dotenv from 'dotenv';
import { createZyShareServer } from './server/src/app.ts';
import { startLanDiscovery } from './server/src/network/lanDiscovery.ts';

// The installer stores configuration outside Program Files. Developers can
// continue using a project-root .env file by default.
dotenv.config({
  path: process.env.ZY_ENV_FILE || path.resolve(process.cwd(), '.env'),
});

async function main() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';

  const { app, remoteAccess } = await createZyShareServer({ port, host });

  // UDP discovery is an optional convenience. A bind error must not stop the
  // HTTP server or remove the existing manual-IP/Internet connection methods.
  if (process.env.ZY_DISABLE_LAN_DISCOVERY !== '1') {
    const discovery = await startLanDiscovery({ httpPort: port });
    if (discovery) {
      app.addHook('onClose', async () => {
        await discovery.close();
      });
    }
  }

  await app.listen({ port, host });

  // Restore a previously configured remote tunnel after the local HTTP server
  // is ready. A Cloudflare outage must not prevent local ZY SHARE from starting.
  void remoteAccess.startIfEnabled().then((status) => {
    if (status.enabled && status.state === 'error') {
      console.warn('[ZY SHARE] Acceso remoto no pudo iniciarse:', status.lastError);
    }
  }).catch((error) => {
    console.warn('[ZY SHARE] Error al restaurar el acceso remoto:', error);
  });
  console.log(`ZY SHARE PRIVATE MEDIA SERVER activo en http://localhost:${port}`);
}

main().catch((err) => {
  console.error('Error fatal al iniciar ZY SHARE SERVER:', err);
  process.exit(1);
});
