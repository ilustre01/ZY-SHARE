import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type CloudflareTunnelState = 'not-configured' | 'stopped' | 'starting' | 'running' | 'connected' | 'error';

export interface CloudflareTunnelStatus {
  configured: boolean;
  enabled: boolean;
  hostname: string;
  publicUrl: string;
  state: CloudflareTunnelState;
  binaryAvailable: boolean;
  tokenSaved: boolean;
  lastError: string;
  startedAt: string | null;
  logs: string[];
}

interface TunnelConfig {
  version: 1;
  hostname: string;
  enabled: boolean;
  updatedAt: string;
}

export interface CloudflareTunnelManagerOptions {
  dataDir: string;
  binaryPath?: string;
  originPort: number;
}

export function normalizeTunnelHostname(input: string): string {
  const value = String(input || '').trim().toLowerCase();
  if (!value || value.length > 253 || value.includes('://') || value.includes('/') || value.includes('@')) {
    throw new Error('Introduce solo el dominio público, por ejemplo media.tudominio.com.');
  }
  const hostname = value.endsWith('.') ? value.slice(0, -1) : value;
  const labels = hostname.split('.');
  if (labels.length < 2 || labels.some((label) =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
  ) || !/^[a-z]{2,63}$/.test(labels[labels.length - 1] || '')) {
    throw new Error('El dominio no tiene un formato DNS público válido.');
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Usa un dominio público administrado en Cloudflare, no una dirección local.');
  }
  return hostname;
}

export function validateTunnelToken(input: string): string {
  const token = String(input || '').trim();
  if (token.length < 40 || token.length > 8192 || !/^[A-Za-z0-9_+/=-]+$/.test(token)) {
    throw new Error('El token del túnel no parece válido. Copia el token completo desde Cloudflare.');
  }
  return token;
}

export class CloudflareTunnelManager {
  private readonly remoteDir: string;
  private readonly configPath: string;
  private readonly tokenPath: string;
  private readonly originPort: number;
  private readonly requestedBinaryPath?: string;
  private child: ChildProcessWithoutNullStreams | null = null;
  private runtimeState: CloudflareTunnelState = 'not-configured';
  private lastError = '';
  private startedAt: string | null = null;
  private connected = false;
  private stopping = false;
  private logs: string[] = [];

  constructor(options: CloudflareTunnelManagerOptions) {
    this.remoteDir = path.join(options.dataDir, 'remote-access');
    this.configPath = path.join(this.remoteDir, 'cloudflare-tunnel.json');
    this.tokenPath = path.join(this.remoteDir, 'cloudflare-tunnel.token');
    this.originPort = options.originPort;
    this.requestedBinaryPath = options.binaryPath || process.env.ZY_CLOUDFLARED_PATH;
  }

  private readConfig(): TunnelConfig | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<TunnelConfig>;
      if (parsed.version !== 1 || typeof parsed.hostname !== 'string' || typeof parsed.enabled !== 'boolean') return null;
      return {
        version: 1,
        hostname: normalizeTunnelHostname(parsed.hostname),
        enabled: parsed.enabled,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    } catch {
      return null;
    }
  }

  private findBinary(): string | null {
    const executableName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
    const candidates = [
      this.requestedBinaryPath,
      path.join(process.cwd(), 'runtime', executableName),
      path.join(process.cwd(), executableName),
    ].filter((candidate): candidate is string => Boolean(candidate));

    for (const candidate of candidates) {
      if (path.isAbsolute(candidate) || candidate.includes(path.sep)) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return path.resolve(candidate);
      }
    }

    const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const extensions = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
    for (const directory of pathEntries) {
      for (const extension of extensions) {
        const candidate = path.join(directory, executableName.endsWith(extension.toLowerCase()) ? executableName : executableName.replace(/\.exe$/i, '') + extension);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      }
    }
    return null;
  }

  private appendLog(chunk: string): void {
    const token = fs.existsSync(this.tokenPath) ? fs.readFileSync(this.tokenPath, 'utf8').trim() : '';
    for (const rawLine of chunk.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const safeLine = token ? line.split(token).join('[token oculto]') : line;
      this.logs.push(safeLine.slice(0, 500));
      if (this.logs.length > 30) this.logs.splice(0, this.logs.length - 30);
      if (/registered tunnel connection|connection .* registered/i.test(safeLine)) {
        this.connected = true;
        this.runtimeState = 'connected';
      }
      if (/failed to establish connection|unable to reach the origin|unable to connect/i.test(safeLine)) {
        this.lastError = safeLine.slice(-300);
      }
    }
  }

  async configure(hostnameInput: string, tokenInput: string): Promise<CloudflareTunnelStatus> {
    const hostname = normalizeTunnelHostname(hostnameInput);
    const token = tokenInput.trim()
      ? validateTunnelToken(tokenInput)
      : (fs.existsSync(this.tokenPath) ? fs.readFileSync(this.tokenPath, 'utf8').trim() : '');

    if (!token) throw new Error('Pega el token del túnel de Cloudflare para guardar la configuración inicial.');

    fs.mkdirSync(this.remoteDir, { recursive: true, mode: 0o700 });
    const tokenTemp = this.tokenPath + '.tmp';
    fs.writeFileSync(tokenTemp, token + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tokenTemp, this.tokenPath);
    try { fs.chmodSync(this.tokenPath, 0o600); } catch { /* Windows uses the protected ProgramData folder ACL. */ }

    const config: TunnelConfig = {
      version: 1,
      hostname,
      enabled: true,
      updatedAt: new Date().toISOString(),
    };
    const configTemp = this.configPath + '.tmp';
    fs.writeFileSync(configTemp, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(configTemp, this.configPath);
    try { fs.chmodSync(this.configPath, 0o600); } catch { /* Windows uses the protected ProgramData folder ACL. */ }

    this.lastError = '';
    return this.getStatus();
  }

  async start(): Promise<CloudflareTunnelStatus> {
    const config = this.readConfig();
    if (!config) throw new Error('Configura primero el dominio y el token del túnel de Cloudflare.');
    if (!fs.existsSync(this.tokenPath)) throw new Error('No se encuentra el token guardado del túnel.');
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.getStatus();

    const binary = this.findBinary();
    if (!binary) {
      this.runtimeState = 'error';
      this.lastError = 'No se encuentra cloudflared. Reinstala ZY SHARE con el instalador actualizado o configura ZY_CLOUDFLARED_PATH.';
      return this.getStatus();
    }

    config.enabled = true;
    config.updatedAt = new Date().toISOString();
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
    this.stopping = false;
    this.connected = false;
    this.lastError = '';
    this.runtimeState = 'starting';
    this.startedAt = new Date().toISOString();

    const child = spawn(binary, [
      'tunnel',
      '--no-autoupdate',
      'run',
      '--token-file',
      this.tokenPath,
    ], {
      cwd: process.cwd(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.appendLog(chunk));
    child.stderr.on('data', (chunk: string) => this.appendLog(chunk));
    child.on('error', (error) => {
      this.runtimeState = 'error';
      this.lastError = error.message.slice(0, 500);
      this.child = null;
    });
    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null;
      this.connected = false;
      if (!this.stopping && code !== 0) {
        this.runtimeState = 'error';
        if (!this.lastError) this.lastError = `cloudflared terminó (código ${String(code)}, señal ${String(signal)}).`;
      } else {
        this.runtimeState = 'stopped';
      }
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('cloudflared no inició dentro del tiempo esperado.')), 8000);
        child.once('spawn', () => { clearTimeout(timeout); resolve(); });
        child.once('error', (error) => { clearTimeout(timeout); reject(error); });
      });
    } catch (error) {
      this.runtimeState = 'error';
      this.lastError = error instanceof Error ? error.message.slice(0, 500) : 'No se pudo iniciar cloudflared.';
      if (this.child === child) this.child = null;
      return this.getStatus();
    }

    this.runtimeState = 'running';
    return this.getStatus();
  }

  async startIfEnabled(): Promise<CloudflareTunnelStatus> {
    const config = this.readConfig();
    if (!config || !config.enabled || !fs.existsSync(this.tokenPath)) return this.getStatus();
    return this.start();
  }

  private async stopProcess(): Promise<void> {
    const child = this.child;
    this.stopping = true;
    this.connected = false;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* Already exited. */ }
          resolve();
        }, 4000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        try { child.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
      });
    }
    if (this.child === child) this.child = null;
    this.startedAt = null;
    this.stopping = false;
  }

  async stop(): Promise<CloudflareTunnelStatus> {
    const config = this.readConfig();
    if (config) {
      config.enabled = false;
      config.updatedAt = new Date().toISOString();
      fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
    }
    await this.stopProcess();
    this.runtimeState = config ? 'stopped' : 'not-configured';
    return this.getStatus();
  }

  async shutdown(): Promise<void> {
    const config = this.readConfig();
    await this.stopProcess();
    this.runtimeState = config?.enabled ? 'stopped' : 'not-configured';
  }

  async clearConfiguration(): Promise<CloudflareTunnelStatus> {
    await this.stop();
    for (const file of [this.tokenPath, this.configPath]) {
      try { fs.unlinkSync(file); } catch { /* Already removed. */ }
    }
    this.lastError = '';
    this.logs = [];
    this.runtimeState = 'not-configured';
    return this.getStatus();
  }

  getStatus(): CloudflareTunnelStatus {
    const config = this.readConfig();
    const tokenSaved = fs.existsSync(this.tokenPath);
    const configured = Boolean(config?.hostname && tokenSaved);
    const enabled = Boolean(config?.enabled);
    const state = !configured
      ? 'not-configured'
      : this.child && this.child.exitCode === null
        ? this.runtimeState
        : this.runtimeState === 'error' ? 'error' : 'stopped';

    return {
      configured,
      enabled,
      hostname: config?.hostname || '',
      publicUrl: config?.hostname ? `https://${config.hostname}` : '',
      state,
      binaryAvailable: Boolean(this.findBinary()),
      tokenSaved,
      lastError: this.lastError,
      startedAt: this.startedAt,
      logs: [...this.logs],
    };
  }
}
