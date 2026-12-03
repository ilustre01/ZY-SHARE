import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

export interface MigrationRecord {
  id: string;
  applied_at: string;
}

const DEFAULT_CATEGORIES = [
  { name: 'Nacionales', slug: 'nacionales', sort_order: 1 },
  { name: 'Internacionales', slug: 'internacionales', sort_order: 2 },
  { name: 'Noticias', slug: 'noticias', sort_order: 3 },
  { name: 'Deportes', slug: 'deportes', sort_order: 4 },
  { name: 'Películas', slug: 'peliculas', sort_order: 5 },
  { name: 'Series', slug: 'series', sort_order: 6 },
  { name: 'Infantiles', slug: 'infantiles', sort_order: 7 },
  { name: 'Música', slug: 'musica', sort_order: 8 },
  { name: 'Documentales', slug: 'documentales', sort_order: 9 },
  { name: 'Entretenimiento', slug: 'entretenimiento', sort_order: 10 },
  { name: 'Otros', slug: 'otros', sort_order: 99 },
];

const DEFAULT_SETTINGS: Record<string, unknown> = {
  serverName: 'ZY SHARE PRIVATE MEDIA SERVER',
  configuredPort: 8787,
  requireDeviceApproval: false,
  transcodeMode: 'auto', // 'direct' | 'auto' | 'always'
  transcodeMaxConcurrent: 2,
  transcodeDefaultQuality: '720p',
  transcodeHwAccel: 'auto', // 'auto' | 'none' | 'nvenc' | 'qsv' | 'amf' | 'vaapi'
  metadataAgent: 'local_ffprobe', // 'local_ffprobe' | 'filename_only'
  hlsProxyEnabled: true,
  authorizedProxyOrigins: [] as string[],
  authorizedLocalHosts: [] as string[],
  localOnlyBind: true,
};

let dbInstance: DatabaseSync | null = null;
let currentDbPath = '';

export function getDataDir(): string {
  const configured = process.env.ZY_DATA_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), 'data'));
}

export function getThumbnailsDir(): string {
  return path.join(getDataDir(), 'thumbnails');
}

export function getBackupsDir(): string {
  // Keep new backups beside the database, not inside the read-only install folder.
  const targetDir = path.join(getDataDir(), 'backups');
  const legacyDir = path.resolve(path.join(process.cwd(), 'backups'));
  if (path.resolve(targetDir).toLowerCase() !== legacyDir.toLowerCase() && fs.existsSync(legacyDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
    for (const entry of fs.readdirSync(legacyDir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(db|sqlite|sqlite3)$/i.test(entry.name)) continue;
      const targetFile = path.join(targetDir, entry.name);
      if (!fs.existsSync(targetFile)) {
        fs.copyFileSync(path.join(legacyDir, entry.name), targetFile);
      }
    }
  }
  return targetDir;
}

export function initDatabase(customDbPath?: string): DatabaseSync {
  if (dbInstance && !customDbPath) {
    return dbInstance;
  }

  const dataDir = getDataDir();
  const thumbsDir = getThumbnailsDir();
  const backupsDir = getBackupsDir();

  if (!customDbPath || customDbPath !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(thumbsDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const dbPath = customDbPath || path.join(dataDir, 'zy-share.db');
  currentDbPath = dbPath;
  const db = new DatabaseSync(dbPath);

  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);
  seedCoreDefaults(db);

  if (!customDbPath) {
    dbInstance = db;
  }
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function closeDatabase(db: DatabaseSync): void {
  db.close();
  if (dbInstance === db) {
    dbInstance = null;
    currentDbPath = '';
  }
}

export function getDbFilePath(): string {
  return currentDbPath || path.join(getDataDir(), 'zy-share.db');
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _Migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const migrationsDir = path.resolve(path.join(process.cwd(), 'server', 'migrations'));
  if (!fs.existsSync(migrationsDir)) {
    return;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedStmt = db.prepare('SELECT id FROM _Migrations WHERE id = ?');
  const insertStmt = db.prepare('INSERT INTO _Migrations (id) VALUES (?)');

  for (const file of files) {
    const existing = appliedStmt.get(file) as { id: string } | undefined;
    if (existing) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN;');
    try {
      db.exec(sql);
      insertStmt.run(file);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

function seedCoreDefaults(db: DatabaseSync): void {
  const upsertRole = db.prepare(
    'INSERT OR IGNORE INTO Roles (name, permissions_json) VALUES (?, ?)'
  );
  upsertRole.run(
    'Administrador',
    JSON.stringify({
      admin: true,
      manageLibraries: true,
      manageUsers: true,
      manageLiveTv: true,
      manageSettings: true,
      editMetadata: true,
      playback: true,
    })
  );
  upsertRole.run(
    'Usuario',
    JSON.stringify({
      admin: false,
      manageLibraries: false,
      manageUsers: false,
      manageLiveTv: false,
      manageSettings: false,
      editMetadata: false,
      playback: true,
    })
  );
  upsertRole.run(
    'Invitado',
    JSON.stringify({
      admin: false,
      manageLibraries: false,
      manageUsers: false,
      manageLiveTv: false,
      manageSettings: false,
      editMetadata: false,
      playback: true,
      readOnly: true,
    })
  );

  const upsertCategory = db.prepare(
    'INSERT OR IGNORE INTO TVCategories (name, slug, sort_order, is_custom) VALUES (?, ?, ?, 0)'
  );
  for (const cat of DEFAULT_CATEGORIES) {
    upsertCategory.run(cat.name, cat.slug, cat.sort_order);
  }

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO ServerSettings (key, value_json) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, JSON.stringify(v));
  }
}

export function getSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db.prepare('SELECT value_json FROM ServerSettings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO ServerSettings (key, value_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  ).run(key, JSON.stringify(value));
}

export function getAllSettings(db: DatabaseSync): Record<string, unknown> {
  const rows = db.prepare('SELECT key, value_json FROM ServerSettings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value_json);
    } catch {
      result[row.key] = row.value_json;
    }
  }
  return result;
}

export async function createDatabaseBackup(db: DatabaseSync): Promise<{
  filename: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
}> {
  const backupsDir = getBackupsDir();
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `zy-share-backup-${stamp}.db`;
  const filePath = path.join(backupsDir, filename);
  await backup(db, filePath);
  const stat = fs.statSync(filePath);
  return {
    filename,
    filePath,
    sizeBytes: stat.size,
    createdAt: new Date().toISOString(),
  };
}
