import dns from 'node:dns/promises';
import net from 'node:net';

export interface SsrfValidationOptions {
  authorizedLocalHosts?: string[];
  authorizedOrigins?: string[];
  requireAuthorizedOrigin?: boolean;
  skipDnsLookup?: boolean;
}

export interface SsrfValidationResult {
  allowed: boolean;
  url?: URL;
  reason?: string;
}

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/i, '');
  const version = net.isIP(normalized);
  if (version === 4) {
    const octets = normalized.split('.').map((n) => Number(n));
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = normalized.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA fc00::/7
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    return false;
  }
  return true;
}

export function isBlockedHostnameString(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata' ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  return false;
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {}
): Promise<SsrfValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'URL inválida' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Solo se permiten protocolos HTTP y HTTPS' };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'No se permiten credenciales embebidas en la URL' };
  }

  const host = parsed.hostname.toLowerCase();
  const origin = parsed.origin.toLowerCase();
  const localAllowlist = new Set((options.authorizedLocalHosts || []).map((h) => h.trim().toLowerCase()));
  const originAllowlist = new Set((options.authorizedOrigins || []).map((o) => o.trim().toLowerCase()));

  if (options.requireAuthorizedOrigin && originAllowlist.size > 0 && !originAllowlist.has(origin)) {
    return { allowed: false, reason: 'Origen no autorizado por el administrador' };
  }

  const isExplicitlyAuthorizedLocal = localAllowlist.has(host) || localAllowlist.has(parsed.host.toLowerCase());

  if (isBlockedHostnameString(host) && !isExplicitlyAuthorizedLocal) {
    return { allowed: false, reason: 'Acceso bloqueado a direcciones internas o de metadatos' };
  }

  if (net.isIP(host)) {
    if (isPrivateOrLoopbackIp(host) && !isExplicitlyAuthorizedLocal) {
      return { allowed: false, reason: 'IP privada o de loopback no autorizada' };
    }
    return { allowed: true, url: parsed };
  }

  if (!options.skipDnsLookup && !isExplicitlyAuthorizedLocal) {
    try {
      const lookups = await dns.lookup(host, { all: true });
      if (!lookups.length) {
        return { allowed: false, reason: 'No se pudo resolver el host destino' };
      }
      for (const entry of lookups) {
        if (isPrivateOrLoopbackIp(entry.address)) {
          return {
            allowed: false,
            reason: 'El dominio resuelve a una red privada o de metadatos no autorizada',
          };
        }
      }
    } catch {
      return { allowed: false, reason: 'Error al resolver DNS del host remoto' };
    }
  }

  return { allowed: true, url: parsed };
}
