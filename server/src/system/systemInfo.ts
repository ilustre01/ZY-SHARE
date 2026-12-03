import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getDataDir, getDbFilePath, getSetting } from '../database/db.ts';
import { getTranscodeStatus } from '../transcoding/transcoder.ts';

export interface NetworkInterfaceAddress {
  interfaceName: string;
  address: string;
  netmask: string;
  mac: string;
  url: string;
}

export interface ActivePlaybackTracker {
  sessionId: string;
  userId: number;
  username: string;
  itemType: 'media' | 'livetv';
  itemId: number;
  title: string;
  mode: string;
  startedAt: string;
  lastHeartbeatAt: number;
}

const activePlaybacks = new Map<string, ActivePlaybackTracker>();

export function registerPlaybackHeartbeat(entry: Omit<ActivePlaybackTracker, 'lastHeartbeatAt' | 'startedAt'>): void {
  const key = `${entry.sessionId}:${entry.itemType}:${entry.itemId}`;
  const existing = activePlaybacks.get(key);
  activePlaybacks.set(key, {
    ...entry,
    startedAt: existing?.startedAt || new Date().toISOString(),
    lastHeartbeatAt: Date.now(),
  });
}

export function clearPlaybackHeartbeat(sessionId: string, itemType?: string, itemId?: number): void {
  for (const [k, v] of activePlaybacks.entries()) {
    if (v.sessionId === sessionId && (!itemType || (v.itemType === itemType && v.itemId === itemId))) {
      activePlaybacks.delete(k);
    }
  }
}

export function getActivePlaybacks(): ActivePlaybackTracker[] {
  const cutoff = Date.now() - 45_000;
  const list: ActivePlaybackTracker[] = [];
  for (const [k, v] of activePlaybacks.entries()) {
    if (v.lastHeartbeatAt < cutoff) {
      activePlaybacks.delete(k);
    } else {
      list.push(v);
    }
  }
  return list;
}

export function detectLanAddresses(port: number): NetworkInterfaceAddress[] {
  const nets = os.networkInterfaces();
  const results: NetworkInterfaceAddress[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        results.push({
          interfaceName: name,
          address: addr.address,
          netmask: addr.netmask,
          mac: addr.mac,
          url: `http://${addr.address}:${port}`,
        });
      }
    }
  }
  return results;
}

export function getDiskStats(targetPath: string): {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
} {
  try {
    const resolved = path.resolve(targetPath);
    const checkPath = fs.existsSync(resolved) ? resolved : process.cwd();
    const stat = fs.statfsSync(checkPath);
    const totalBytes = Number(stat.blocks) * Number(stat.bsize);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    return { path: checkPath, totalBytes, freeBytes, usedBytes };
  } catch {
    return { path: targetPath, totalBytes: 0, freeBytes: 0, usedBytes: 0 };
  }
}

export function getRealDashboardStats(db: DatabaseSync, runningPort: number) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const cpus = os.cpus();
  const loadAvg = os.loadavg();
  const dataDir = getDataDir();
  const dbPath = getDbFilePath();
  const dbSizeBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const disk = getDiskStats(dataDir);
  const configuredPort = getSetting<number>(db, 'configuredPort', 8787);

  const counts = {
    libraries: (db.prepare('SELECT COUNT(*) as c FROM Libraries').get() as { c: number }).c,
    movies: (db.prepare('SELECT COUNT(*) as c FROM Movies').get() as { c: number }).c,
    series: (db.prepare('SELECT COUNT(*) as c FROM Series').get() as { c: number }).c,
    episodes: (db.prepare('SELECT COUNT(*) as c FROM Episodes').get() as { c: number }).c,
    music: (db.prepare("SELECT COUNT(*) as c FROM MediaFiles WHERE media_type = 'music' AND is_missing = 0").get() as { c: number }).c,
    photos: (db.prepare("SELECT COUNT(*) as c FROM MediaFiles WHERE media_type = 'photo' AND is_missing = 0").get() as { c: number }).c,
    videos: (db.prepare("SELECT COUNT(*) as c FROM MediaFiles WHERE media_type = 'video' AND is_missing = 0").get() as { c: number }).c,
    totalMediaBytes: (db.prepare('SELECT COALESCE(SUM(size_bytes), 0) as s FROM MediaFiles WHERE is_missing = 0').get() as { s: number }).s,
    playlists: (db.prepare('SELECT COUNT(*) as c FROM Playlists WHERE is_active = 1').get() as { c: number }).c,
    tvChannels: (db.prepare('SELECT COUNT(*) as c FROM TVChannels WHERE is_active = 1').get() as { c: number }).c,
    users: (db.prepare('SELECT COUNT(*) as c FROM Users').get() as { c: number }).c,
    authorizedDevices: (db.prepare('SELECT COUNT(*) as c FROM Devices WHERE is_authorized = 1').get() as { c: number }).c,
    activeSessions: (
      db.prepare("SELECT COUNT(*) as c FROM Sessions WHERE revoked = 0 AND expires_at > datetime('now')").get() as {
        c: number;
      }
    ).c,
  };

  const transcodeInfo = getTranscodeStatus();
  const playbacks = getActivePlaybacks();
  const lanAddresses = detectLanAddresses(runningPort);

  const libraryStorage = db
    .prepare(
      `SELECT l.id, l.name, l.category, l.folder_path, l.item_count,
              COALESCE(SUM(m.size_bytes), 0) as size_bytes
       FROM Libraries l
       LEFT JOIN MediaFiles m ON m.library_id = l.id AND m.is_missing = 0
       GROUP BY l.id
       ORDER BY l.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return {
    server: {
      name: getSetting<string>(db, 'serverName', 'ZY SHARE PRIVATE MEDIA SERVER'),
      status: 'online',
      platform: os.platform(),
      arch: os.arch(),
      hostname: os.hostname(),
      nodeVersion: process.version,
      uptimeSec: Math.floor(process.uptime()),
      runningPort,
      configuredPort,
      localUrl: `http://localhost:${runningPort}`,
      lanAddresses,
    },
    database: {
      engine: 'SQLite (WAL)',
      status: 'connected',
      path: dbPath,
      sizeBytes: dbSizeBytes,
    },
    hardware: {
      cpuModel: cpus[0]?.model || 'CPU',
      cpuCores: cpus.length,
      loadAvg1m: Number(loadAvg[0]?.toFixed(2) || 0),
      memoryTotalBytes: totalMem,
      memoryUsedBytes: usedMem,
      memoryFreeBytes: freeMem,
      processRssBytes: process.memoryUsage().rss,
    },
    storage: {
      totalBytes: disk.totalBytes,
      freeBytes: disk.freeBytes,
      usedBytes: disk.usedBytes,
      mediaCatalogBytes: counts.totalMediaBytes,
      libraries: libraryStorage,
    },
    counts,
    activePlaybacks: playbacks,
    transcoding: transcodeInfo,
  };
}
