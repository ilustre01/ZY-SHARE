import path from 'node:path';
import dotenv from 'dotenv';

// Supports both a local .env and the external configuration used by the installer.
dotenv.config({
  path: process.env.ZY_ENV_FILE || path.resolve(process.cwd(), '.env'),
});
process.env.NODE_ENV = 'production';

await import('../server.mjs');
