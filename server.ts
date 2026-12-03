import path from 'node:path';
import dotenv from 'dotenv';
import { createZyShareServer } from './server/src/app.ts';

// The installer stores configuration outside Program Files. Developers can
// continue using a project-root .env file by default.
dotenv.config({
  path: process.env.ZY_ENV_FILE || path.resolve(process.cwd(), '.env'),
});

async function main() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';

  const { app } = await createZyShareServer({ port, host });
  await app.listen({ port, host });
  console.log(`ZY SHARE PRIVATE MEDIA SERVER activo en http://localhost:${port}`);
}

main().catch((err) => {
  console.error('Error fatal al iniciar ZY SHARE SERVER:', err);
  process.exit(1);
});
