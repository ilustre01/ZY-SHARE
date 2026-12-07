import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import middie from '@fastify/middie';
import websocket from '@fastify/websocket';
import { closeDatabase, getDataDir, initDatabase } from './database/db.ts';
import { CloudflareTunnelManager } from './remote/cloudflareTunnel.ts';
import { registerApiRoutes, type WebSocketBroadcastHub } from './api/routes.ts';
import { getAuthenticatedUserByToken } from './auth/authService.ts';
import { getRealDashboardStats } from './system/systemInfo.ts';

interface SocketLike {
  readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  on: (event: string, listener: () => void) => void;
}

export interface CreateServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  disableVite?: boolean;
}

export async function createZyShareServer(options: CreateServerOptions = {}): Promise<{
  app: FastifyInstance;
  port: number;
  host: string;
  remoteAccess: CloudflareTunnelManager;
}> {
  const port = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? (process.env.HOST || '0.0.0.0');
  const db = initDatabase(options.dbPath);
  const remoteAccess = new CloudflareTunnelManager({ dataDir: getDataDir(), originPort: port });

  const app = Fastify({
    logger: false,
    bodyLimit: 64 * 1024 * 1024, // 64MB for M3U imports & local media uploads
  });

  // Pass raw media-upload bodies through as streams so large videos do not
  // need to be expanded into base64 JSON or held entirely in memory.
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    done(null, payload);
  });

  // Release SQLite handles when the HTTP server shuts down. This is required
  // on Windows, where an open SQLite file cannot be removed during test cleanup
  // or application upgrades.
  app.addHook('onClose', async () => {
    await remoteAccess.shutdown();
    closeDatabase(db);
  });

  await app.register(middie);
  await app.register(websocket);

  const wsClients = new Set<SocketLike>();
  const wsHub: WebSocketBroadcastHub = {
    broadcast(event: string, payload: unknown) {
      const msg = JSON.stringify({ event, payload, ts: Date.now() });
      for (const client of wsClients) {
        if (client.readyState === 1) {
          client.send(msg);
        }
      }
    },
  };

  app.get('/ws', { websocket: true }, (socket, req) => {
    const q = (req.query || {}) as { token?: string };
    const user = q.token ? getAuthenticatedUserByToken(db, q.token) : null;
    if (!user) {
      socket.close(4001, 'Unauthorized');
      return;
    }
    wsClients.add(socket);
    socket.send(
      JSON.stringify({
        event: 'dashboard_stats',
        payload: getRealDashboardStats(db, port),
      })
    );
    socket.on('close', () => wsClients.delete(socket));
  });

  registerApiRoutes(app, db, () => port, wsHub, remoteAccess);

  // Serve Vite in development, or dist/ static bundle in production
  if (!options.disableVite) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      await app.use((req, res, next) => {
        const url = req.url || '';
        if (url.startsWith('/api/') || url === '/api' || url.startsWith('/ws')) {
          next();
          return;
        }
        vite.middlewares(req, res, next);
      });
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const mimeByExt: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.woff2': 'font/woff2',
      };

      app.setNotFoundHandler(async (req, reply) => {
        if (req.url.startsWith('/api/')) {
          return reply.code(404).send({ error: 'Endpoint no encontrado' });
        }
        const urlPath = req.url.split('?')[0] || '/';
        const candidate = path.resolve(distDir, urlPath.replace(/^\/+/, ''));
        if (candidate.startsWith(distDir + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const ext = path.extname(candidate).toLowerCase();
          reply.header('Content-Type', mimeByExt[ext] || 'application/octet-stream');
          return reply.send(fs.createReadStream(candidate));
        }
        const indexHtml = path.join(distDir, 'index.html');
        if (fs.existsSync(indexHtml)) {
          reply.header('Content-Type', 'text/html; charset=utf-8');
          return reply.send(fs.createReadStream(indexHtml));
        }
        return reply.code(404).send({ error: 'Build web no encontrado. Ejecuta npm run build.' });
      });
    }
  }

  return { app, port, host, remoteAccess };
}
