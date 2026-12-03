import 'dotenv/config';
import { createZyShareServer } from './server/src/app.ts';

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
