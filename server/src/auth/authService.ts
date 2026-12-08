import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from '../database/db.ts';
import {
  createStreamTicket,
  generateCsrfToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
  verifyStreamTicket,
} from '../security/crypto.ts';

export interface RolePermissions {
  admin?: boolean;
  manageLibraries?: boolean;
  manageUsers?: boolean;
  manageLiveTv?: boolean;
  manageSettings?: boolean;
  editMetadata?: boolean;
  playback?: boolean;
  readOnly?: boolean;
}

export interface AuthenticatedUser {
  id: number;
  username: string;
  displayName: string;
  roleId: number;
  roleName: string;
  permissions: RolePermissions;
  avatar: string;
  isBlocked: boolean;
  allowedLibraryIds: number[];
  privateLibraryIds?: number[];
  preferences: {
    theme?: 'dark' | 'light';
    smartTv?: boolean;
    preferredQuality?: string;
    preferredSubtitleLanguage?: string;
  };
  sessionId: string;
  deviceId: number | null;
  csrfToken: string;
}

export function logActivity(
  db: DatabaseSync,
  userId: number | null,
  action: string,
  category: string,
  details: string,
  ipAddress: string
): void {
  db.prepare(
    `INSERT INTO ActivityLogs (user_id, action, category, details, ip_address)
     VALUES (?, ?, ?, ?, ?)`
  ).run(userId, action, category, details, ipAddress);
}

export function getAuthStatus(db: DatabaseSync): {
  initialized: boolean;
  envPasscodeActive: boolean;
  userCount: number;
} {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM Users').get() as { cnt: number };
  const envPass = process.env.ZY_ADMIN_PASSCODE?.trim() || '';
  return {
    initialized: row.cnt > 0,
    envPasscodeActive: envPass.length > 0,
    userCount: row.cnt,
  };
}

export function detectDeviceType(userAgent: string, requestedType?: string): string {
  if (requestedType && ['windows', 'linux', 'macos', 'android', 'android_tv', 'smart_tv', 'tablet', 'web'].includes(requestedType)) {
    return requestedType;
  }
  const ua = userAgent.toLowerCase();
  if (ua.includes('aft') || ua.includes('bravia') || ua.includes('smarttv') || ua.includes('tizen') || ua.includes('webos') || ua.includes('android tv') || ua.includes('googletv')) {
    return 'smart_tv';
  }
  if (ua.includes('android')) return 'android';
  if (ua.includes('ipad') || ua.includes('tablet')) return 'tablet';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'web';
}

function upsertDeviceForLogin(
  db: DatabaseSync,
  userId: number,
  deviceName: string,
  deviceType: string,
  userAgent: string,
  ipAddress: string,
  isAdmin: boolean
): { deviceId: number; isAuthorized: boolean } {
  const existing = db
    .prepare(
      `SELECT id, is_authorized FROM Devices
       WHERE user_id = ? AND device_name = ? AND user_agent = ?
       LIMIT 1`
    )
    .get(userId, deviceName, userAgent) as { id: number; is_authorized: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE Devices SET ip_address = ?, device_type = ?, last_seen_at = datetime('now') WHERE id = ?`
    ).run(ipAddress, deviceType, existing.id);
    return { deviceId: existing.id, isAuthorized: existing.is_authorized === 1 };
  }

  const requireApproval = getSetting<boolean>(db, 'requireDeviceApproval', false);
  const autoAuthorize = isAdmin || !requireApproval ? 1 : 0;
  const res = db
    .prepare(
      `INSERT INTO Devices (user_id, device_name, device_type, user_agent, ip_address, is_authorized)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, deviceName, deviceType, userAgent, ipAddress, autoAuthorize);

  return { deviceId: Number(res.lastInsertRowid), isAuthorized: autoAuthorize === 1 };
}

export function setupInitialAdmin(
  db: DatabaseSync,
  input: {
    username: string;
    displayName?: string;
    password: string;
    deviceName?: string;
    userAgent?: string;
    ipAddress?: string;
  }
): {
  token: string;
  streamTicket: string;
  csrfToken: string;
  user: AuthenticatedUser;
} {
  const username = input.username.trim();
  const displayName = (input.displayName || username).trim();
  const password = input.password;

  if (!username || username.length < 3 || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
    throw new Error('El nombre de usuario debe tener al menos 3 caracteres alfanuméricos');
  }
  if (!password || password.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres');
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM Users').get() as { cnt: number };
    if (countRow.cnt > 0) {
      throw new Error('El administrador inicial ya fue configurado');
    }

    const adminRole = db.prepare("SELECT id FROM Roles WHERE name = 'Administrador'").get() as
      | { id: number }
      | undefined;
    if (!adminRole) {
      throw new Error('Rol Administrador no disponible');
    }

    const passwordHash = hashPassword(password);
    const userRes = db
      .prepare(
        `INSERT INTO Users (username, display_name, password_hash, role_id, allowed_library_ids_json)
         VALUES (?, ?, ?, ?, '[]')`
      )
      .run(username, displayName, passwordHash, adminRole.id);
    const userId = Number(userRes.lastInsertRowid);
    db.exec('COMMIT;');

    const ua = input.userAgent || '';
    const ip = input.ipAddress || '';
    const devType = detectDeviceType(ua);
    const devName = (input.deviceName || `Navegador (${devType})`).slice(0, 80);
    const { deviceId } = upsertDeviceForLogin(db, userId, devName, devType, ua, ip, true);

    const session = createSessionForUser(db, userId, deviceId, ip, ua);
    logActivity(db, userId, 'admin_setup', 'security', `Administrador inicial '${username}' creado`, ip);
    return session;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore if already committed/rolled back
    }
    throw err;
  }
}

export function loginWithCredentials(
  db: DatabaseSync,
  input: {
    username: string;
    password: string;
    deviceName?: string;
    deviceType?: string;
    userAgent?: string;
    ipAddress?: string;
  }
): {
  token: string;
  streamTicket: string;
  csrfToken: string;
  user: AuthenticatedUser;
} {
  const username = input.username.trim();
  const password = input.password;
  const ip = input.ipAddress || '';
  const ua = input.userAgent || '';

  const row = db
    .prepare(
      `SELECT u.id, u.username, u.password_hash, u.is_blocked, r.name as role_name
       FROM Users u
       JOIN Roles r ON r.id = u.role_id
       WHERE lower(u.username) = lower(?)`
    )
    .get(username) as
    | { id: number; username: string; password_hash: string; is_blocked: number; role_name: string }
    | undefined;

  if (!row) {
    logActivity(db, null, 'login_failed', 'security', `Intento fallido para usuario '${username}'`, ip);
    throw new Error('Credenciales inválidas');
  }

  if (row.is_blocked === 1) {
    logActivity(db, row.id, 'login_blocked', 'security', `Cuenta bloqueada '${row.username}'`, ip);
    throw new Error('Usuario bloqueado por el administrador');
  }

  const envPass = process.env.ZY_ADMIN_PASSCODE?.trim();
  const isEnvAdminOverride =
    row.role_name === 'Administrador' && envPass && envPass.length > 0 && password === envPass;

  if (!isEnvAdminOverride && !verifyPassword(password, row.password_hash)) {
    logActivity(db, row.id, 'login_failed', 'security', `Contraseña incorrecta para '${row.username}'`, ip);
    throw new Error('Credenciales inválidas');
  }

  const isAdmin = row.role_name === 'Administrador';
  const devType = detectDeviceType(ua, input.deviceType);
  const devName = (input.deviceName || `Dispositivo ${devType}`).slice(0, 80);
  const { deviceId, isAuthorized } = upsertDeviceForLogin(db, row.id, devName, devType, ua, ip, isAdmin);

  if (!isAuthorized) {
    logActivity(
      db,
      row.id,
      'device_pending_approval',
      'security',
      `Dispositivo pendiente de autorización: ${devName}`,
      ip
    );
    throw new Error('Este dispositivo requiere autorización previa del administrador');
  }

  const session = createSessionForUser(db, row.id, deviceId, ip, ua);
  logActivity(db, row.id, 'login_success', 'security', `Inicio de sesión desde ${devName}`, ip);
  return session;
}

export function createSessionForUser(
  db: DatabaseSync,
  userId: number,
  deviceId: number | null,
  ipAddress: string,
  userAgent: string
): {
  token: string;
  streamTicket: string;
  csrfToken: string;
  user: AuthenticatedUser;
} {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const csrfToken = generateCsrfToken();
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

  db.prepare(
    `INSERT INTO Sessions (id, user_id, device_id, token_hash, csrf_token, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, userId, deviceId, tokenHash, csrfToken, ipAddress, userAgent, expiresAt);

  const user = getAuthenticatedUserBySessionId(db, sessionId);
  if (!user) {
    throw new Error('No se pudo crear la sesión');
  }
  const streamTicket = createStreamTicket(sessionId, userId);
  return { token: rawToken, streamTicket, csrfToken, user };
}

export function getAuthenticatedUserByToken(db: DatabaseSync, rawToken: string): AuthenticatedUser | null {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const session = db
    .prepare(
      `SELECT id FROM Sessions
       WHERE token_hash = ? AND revoked = 0 AND expires_at > datetime('now')
       LIMIT 1`
    )
    .get(tokenHash) as { id: string } | undefined;

  if (!session) return null;
  return getAuthenticatedUserBySessionId(db, session.id);
}

export function getAuthenticatedUserByStreamTicket(db: DatabaseSync, ticket: string): AuthenticatedUser | null {
  const payload = verifyStreamTicket(ticket);
  if (!payload) return null;
  const session = db
    .prepare(
      `SELECT id FROM Sessions
       WHERE id = ? AND user_id = ? AND revoked = 0 AND expires_at > datetime('now')
       LIMIT 1`
    )
    .get(payload.sid, payload.uid) as { id: string } | undefined;
  if (!session) return null;
  return getAuthenticatedUserBySessionId(db, session.id);
}

export function getAuthenticatedUserBySessionId(
  db: DatabaseSync,
  sessionId: string
): AuthenticatedUser | null {
  const row = db
    .prepare(
      `SELECT s.id as session_id, s.device_id, s.csrf_token,
              u.id, u.username, u.display_name, u.role_id, u.avatar, u.is_blocked,
              u.allowed_library_ids_json, u.preferences_json,
              r.name as role_name, r.permissions_json,
              d.is_authorized as device_authorized
       FROM Sessions s
       JOIN Users u ON u.id = s.user_id
       JOIN Roles r ON r.id = u.role_id
       LEFT JOIN Devices d ON d.id = s.device_id
       WHERE s.id = ? AND s.revoked = 0 AND s.expires_at > datetime('now')
       LIMIT 1`
    )
    .get(sessionId) as
    | {
        session_id: string;
        device_id: number | null;
        csrf_token: string;
        id: number;
        username: string;
        display_name: string;
        role_id: number;
        avatar: string;
        is_blocked: number;
        allowed_library_ids_json: string;
        preferences_json: string;
        role_name: string;
        permissions_json: string;
        device_authorized: number | null;
      }
    | undefined;

  if (!row || row.is_blocked === 1) return null;
  if (row.device_id && row.device_authorized === 0) return null;

  if (row.device_id) {
    db.prepare(`UPDATE Devices SET last_seen_at = datetime('now') WHERE id = ?`).run(row.device_id);
  }

  // Resolve the current private-library set for every authenticated request.
  // This keeps access changes effective immediately without forcing users to
  // delete accounts or sign in again.
  const privateLibraryIds = (db.prepare('SELECT id FROM Libraries WHERE is_private = 1').all() as Array<{ id: number }>).map((item) => item.id);

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    roleId: row.role_id,
    roleName: row.role_name,
    permissions: safeJsonParse<RolePermissions>(row.permissions_json, {}),
    avatar: row.avatar,
    isBlocked: row.is_blocked === 1,
    allowedLibraryIds: safeJsonParse<number[]>(row.allowed_library_ids_json, []),
    privateLibraryIds,
    preferences: safeJsonParse(row.preferences_json, {}),
    sessionId: row.session_id,
    deviceId: row.device_id,
    csrfToken: row.csrf_token,
  };
}

export function revokeSession(db: DatabaseSync, sessionId: string): void {
  db.prepare('UPDATE Sessions SET revoked = 1 WHERE id = ?').run(sessionId);
}

export function revokeAllUserSessions(db: DatabaseSync, userId: number): void {
  db.prepare('UPDATE Sessions SET revoked = 1 WHERE user_id = ?').run(userId);
}

export function canAccessLibrary(user: AuthenticatedUser, libraryId: number): boolean {
  if (user.permissions.admin || user.roleName === 'Administrador') return true;
  // All non-private libraries are shared with registered users automatically,
  // including libraries added after their accounts were created.
  const privateIds = user.privateLibraryIds || [];
  if (!privateIds.includes(libraryId)) return true;
  return (user.allowedLibraryIds || []).includes(libraryId);
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
