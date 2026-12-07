import dgram from 'node:dgram';
import { isIP } from 'node:net';

const DISCOVERY_SERVICE = 'ZY_SHARE_DISCOVERY_V1';
const DEFAULT_DISCOVERY_PORT = 39876;

export interface LanDiscoveryOptions {
  httpPort: number;
  discoveryPort?: number;
  bindHost?: string;
}

export interface LanDiscoveryHandle {
  port: number;
  close: () => Promise<void>;
}

function isLanAddress(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const octets = address.split('.').map(Number);
  const [first, second] = octets;
  return first === 10
    || first === 127
    || first === 192 && second === 168
    || first === 172 && second >= 16 && second <= 31
    || first === 169 && second === 254
    || first === 100 && second >= 64 && second <= 127;
}

/**
 * Responds to UDP broadcast discovery requests from devices on the same LAN.
 * Only a service identifier, request nonce and HTTP port are returned; no
 * account, hostname, media path or other private server information is sent.
 */
export async function startLanDiscovery(options: LanDiscoveryOptions): Promise<LanDiscoveryHandle | null> {
  const httpPort = Math.trunc(options.httpPort);
  const discoveryPort = options.discoveryPort ?? DEFAULT_DISCOVERY_PORT;
  const bindHost = options.bindHost ?? '0.0.0.0';

  if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) {
    throw new Error('Puerto HTTP inválido para el descubrimiento LAN');
  }
  if (!Number.isInteger(discoveryPort) || discoveryPort < 0 || discoveryPort > 65535) {
    throw new Error('Puerto UDP inválido para el descubrimiento LAN');
  }

  const socket = dgram.createSocket('udp4');

  return new Promise((resolve) => {
    let listening = false;
    let settled = false;
    let closed = false;
    socket.once('close', () => { closed = true; });

    socket.on('message', (message, remote) => {
      if (!isLanAddress(remote.address)) return;

      let request: { service?: unknown; nonce?: unknown };
      try {
        request = JSON.parse(message.toString('utf8')) as { service?: unknown; nonce?: unknown };
      } catch {
        return;
      }

      const nonce = typeof request.nonce === 'string' ? request.nonce : '';
      if (request.service !== DISCOVERY_SERVICE || !/^[A-Za-z0-9_-]{8,80}$/.test(nonce)) return;

      const response = Buffer.from(JSON.stringify({
        service: DISCOVERY_SERVICE,
        nonce,
        httpPort,
      }), 'utf8');

      socket.send(response, remote.port, remote.address, (error) => {
        if (error) console.warn('[ZY SHARE] No se pudo responder a la búsqueda LAN:', error.message);
      });
    });

    socket.once('error', (error) => {
      if (!listening && !settled) {
        settled = true;
        try { socket.close(); } catch { /* Socket may already be closed by the OS. */ }
        console.warn('[ZY SHARE] Descubrimiento LAN no disponible; la conexión manual sigue activa:', error.message);
        resolve(null);
        return;
      }
      console.warn('[ZY SHARE] Error en el servicio de descubrimiento LAN:', error.message);
    });

    socket.bind({ port: discoveryPort, address: bindHost }, () => {
      listening = true;
      if (settled) return;
      settled = true;
      const bound = socket.address();
      const boundPort = typeof bound === 'string' ? discoveryPort : bound.port;
      console.log(`[ZY SHARE] Descubrimiento LAN activo por UDP en el puerto ${boundPort}`);
      resolve({
        port: boundPort,
        close: () => new Promise<void>((closeResolve) => {
          if (closed) {
            closeResolve();
            return;
          }
          try { socket.close(() => closeResolve()); }
          catch { closeResolve(); }
        }),
      });
    });
  });
}

export const LAN_DISCOVERY_SERVICE = DISCOVERY_SERVICE;
export const LAN_DISCOVERY_PORT = DEFAULT_DISCOVERY_PORT;
