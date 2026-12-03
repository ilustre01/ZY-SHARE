import type { DatabaseSync } from 'node:sqlite';

export function listDevices(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT d.id, d.user_id, u.username, u.display_name, d.device_name, d.device_type,
              d.user_agent, d.ip_address, d.is_authorized, d.last_seen_at, d.created_at
       FROM Devices d
       JOIN Users u ON u.id = d.user_id
       ORDER BY d.last_seen_at DESC`
    )
    .all();
}

export function setDeviceAuthorization(db: DatabaseSync, deviceId: number, authorized: boolean): void {
  db.prepare('UPDATE Devices SET is_authorized = ? WHERE id = ?').run(authorized ? 1 : 0, deviceId);
  if (!authorized) {
    db.prepare('UPDATE Sessions SET revoked = 1 WHERE device_id = ?').run(deviceId);
  }
}

export function deleteDevice(db: DatabaseSync, deviceId: number): void {
  db.prepare('UPDATE Sessions SET revoked = 1 WHERE device_id = ?').run(deviceId);
  db.prepare('DELETE FROM Devices WHERE id = ?').run(deviceId);
}

export function listActiveSessions(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT s.id, s.user_id, u.username, u.display_name, r.name as role_name,
              s.device_id, d.device_name, d.device_type, s.ip_address, s.user_agent,
              s.expires_at, s.created_at
       FROM Sessions s
       JOIN Users u ON u.id = s.user_id
       JOIN Roles r ON r.id = u.role_id
       LEFT JOIN Devices d ON d.id = s.device_id
       WHERE s.revoked = 0 AND s.expires_at > datetime('now')
       ORDER BY s.created_at DESC`
    )
    .all();
}
