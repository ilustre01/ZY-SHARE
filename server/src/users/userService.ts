import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../security/crypto.ts';
import { revokeAllUserSessions } from '../auth/authService.ts';

export interface PublicUserDTO {
  id: number;
  username: string;
  displayName: string;
  roleId: number;
  roleName: string;
  avatar: string;
  isBlocked: boolean;
  allowedLibraryIds: number[];
  preferences: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export function listUsers(db: DatabaseSync): PublicUserDTO[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role_id, r.name as role_name,
              u.avatar, u.is_blocked, u.allowed_library_ids_json, u.preferences_json,
              u.created_at, u.updated_at
       FROM Users u
       JOIN Roles r ON r.id = u.role_id
       ORDER BY u.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: Number(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    roleId: Number(row.role_id),
    roleName: String(row.role_name),
    avatar: String(row.avatar),
    isBlocked: Number(row.is_blocked) === 1,
    allowedLibraryIds: parseJson<number[]>(String(row.allowed_library_ids_json), []),
    preferences: parseJson<Record<string, unknown>>(String(row.preferences_json), {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));
}

export function listRoles(db: DatabaseSync): Array<{ id: number; name: string; permissions: Record<string, unknown> }> {
  const rows = db.prepare('SELECT id, name, permissions_json FROM Roles ORDER BY id ASC').all() as Array<{
    id: number;
    name: string;
    permissions_json: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    permissions: parseJson(r.permissions_json, {}),
  }));
}

export function createUser(
  db: DatabaseSync,
  input: {
    username: string;
    displayName: string;
    password: string;
    roleName: string;
    allowedLibraryIds?: number[];
    avatar?: string;
  }
): PublicUserDTO {
  const username = input.username.trim();
  const displayName = (input.displayName || username).trim();
  if (!username || username.length < 3 || !/^[a-zA-Z0-9_.-]+$/.test(username)) {
    throw new Error('Nombre de usuario inválido (mínimo 3 caracteres alfanuméricos)');
  }
  if (!input.password || input.password.length < 6) {
    throw new Error('La contraseña debe tener al menos 6 caracteres');
  }

  const role = db.prepare('SELECT id FROM Roles WHERE name = ?').get(input.roleName) as
    | { id: number }
    | undefined;
  if (!role) {
    throw new Error('Rol inválido');
  }

  const existing = db.prepare('SELECT id FROM Users WHERE lower(username) = lower(?)').get(username);
  if (existing) {
    throw new Error('El nombre de usuario ya existe');
  }

  const passwordHash = hashPassword(input.password);
  const avatar = input.avatar || '/src/assets/images/zy_avatar_obsidian_1796280616321.jpg';
  const allowedIds = JSON.stringify(Array.isArray(input.allowedLibraryIds) ? input.allowedLibraryIds : []);

  const res = db
    .prepare(
      `INSERT INTO Users (username, display_name, password_hash, role_id, avatar, allowed_library_ids_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(username, displayName, passwordHash, role.id, avatar, allowedIds);

  const created = listUsers(db).find((u) => u.id === Number(res.lastInsertRowid));
  if (!created) throw new Error('Error al crear usuario');
  return created;
}

export function updateUser(
  db: DatabaseSync,
  userId: number,
  input: {
    displayName?: string;
    password?: string;
    roleName?: string;
    isBlocked?: boolean;
    allowedLibraryIds?: number[];
    avatar?: string;
    preferences?: Record<string, unknown>;
  }
): PublicUserDTO {
  const existing = db.prepare('SELECT id FROM Users WHERE id = ?').get(userId);
  if (!existing) throw new Error('Usuario no encontrado');

  if (input.displayName !== undefined) {
    db.prepare("UPDATE Users SET display_name = ?, updated_at = datetime('now') WHERE id = ?").run(
      input.displayName.trim(),
      userId
    );
  }

  if (input.password && input.password.length > 0) {
    if (input.password.length < 6) {
      throw new Error('La nueva contraseña debe tener al menos 6 caracteres');
    }
    db.prepare("UPDATE Users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      hashPassword(input.password),
      userId
    );
  }

  if (input.roleName !== undefined) {
    const role = db.prepare('SELECT id FROM Roles WHERE name = ?').get(input.roleName) as
      | { id: number }
      | undefined;
    if (!role) throw new Error('Rol inválido');
    db.prepare("UPDATE Users SET role_id = ?, updated_at = datetime('now') WHERE id = ?").run(
      role.id,
      userId
    );
  }

  if (input.isBlocked !== undefined) {
    db.prepare("UPDATE Users SET is_blocked = ?, updated_at = datetime('now') WHERE id = ?").run(
      input.isBlocked ? 1 : 0,
      userId
    );
    if (input.isBlocked) {
      revokeAllUserSessions(db, userId);
    }
  }

  if (input.allowedLibraryIds !== undefined) {
    db.prepare(
      "UPDATE Users SET allowed_library_ids_json = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(JSON.stringify(input.allowedLibraryIds), userId);
  }

  if (input.avatar !== undefined) {
    db.prepare("UPDATE Users SET avatar = ?, updated_at = datetime('now') WHERE id = ?").run(
      input.avatar,
      userId
    );
  }

  if (input.preferences !== undefined) {
    const current = db.prepare('SELECT preferences_json FROM Users WHERE id = ?').get(userId) as
      | { preferences_json: string }
      | undefined;
    const merged = { ...parseJson(current?.preferences_json || '{}', {}), ...input.preferences };
    db.prepare("UPDATE Users SET preferences_json = ?, updated_at = datetime('now') WHERE id = ?").run(
      JSON.stringify(merged),
      userId
    );
  }

  const updated = listUsers(db).find((u) => u.id === userId);
  if (!updated) throw new Error('Usuario no encontrado');
  return updated;
}

export function deleteUser(db: DatabaseSync, targetUserId: number, currentAdminId: number): void {
  if (targetUserId === currentAdminId) {
    throw new Error('No puedes eliminar tu propia cuenta activa');
  }
  const admins = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM Users u JOIN Roles r ON r.id = u.role_id
       WHERE r.name = 'Administrador' AND u.id != ?`
    )
    .get(targetUserId) as { cnt: number };
  const target = db
    .prepare(
      `SELECT r.name as role_name FROM Users u JOIN Roles r ON r.id = u.role_id WHERE u.id = ?`
    )
    .get(targetUserId) as { role_name: string } | undefined;

  if (!target) throw new Error('Usuario no encontrado');
  if (target.role_name === 'Administrador' && admins.cnt === 0) {
    throw new Error('Debe existir al menos un administrador en el servidor');
  }

  db.prepare('DELETE FROM Users WHERE id = ?').run(targetUserId);
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
