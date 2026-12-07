import { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, CircleAlert, Cloud, Copy, ExternalLink, LoaderCircle, Play, RefreshCw, ShieldCheck, Square, Trash2 } from 'lucide-react';
import { apiFetch } from '../services/api';

interface TunnelStatus {
  configured: boolean;
  enabled: boolean;
  hostname: string;
  publicUrl: string;
  state: 'not-configured' | 'stopped' | 'starting' | 'running' | 'connected' | 'error';
  binaryAvailable: boolean;
  tokenSaved: boolean;
  lastError: string;
  startedAt: string | null;
  logs: string[];
}

interface RemoteAccessResponse {
  remoteAccess: TunnelStatus;
  originPort: number;
}

const emptyStatus: TunnelStatus = {
  configured: false,
  enabled: false,
  hostname: '',
  publicUrl: '',
  state: 'not-configured',
  binaryAvailable: false,
  tokenSaved: false,
  lastError: '',
  startedAt: null,
  logs: [],
};

export function RemoteAccessPanel() {
  const [status, setStatus] = useState<TunnelStatus>(emptyStatus);
  const [originPort, setOriginPort] = useState(8787);
  const [hostname, setHostname] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const response = await apiFetch<RemoteAccessResponse>('/api/admin/remote-access/cloudflare');
      setStatus(response.remoteAccess);
      setOriginPort(response.originPort);
      if (response.remoteAccess.hostname) setHostname(response.remoteAccess.hostname);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar el estado del túnel.');
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus(true);
    const timer = window.setInterval(() => void loadStatus(false), 5000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  async function configureAndStart() {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const response = await apiFetch<RemoteAccessResponse>('/api/admin/remote-access/cloudflare/configure', {
        method: 'POST',
        body: JSON.stringify({ hostname, token }),
      });
      setStatus(response.remoteAccess);
      setOriginPort(response.originPort);
      setToken('');
      setFeedback(response.remoteAccess.state === 'error'
        ? 'La configuración quedó guardada, pero el conector no pudo iniciarse. Revisa el estado y los registros.'
        : 'Configuración guardada. ZY SHARE está iniciando el acceso remoto.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la configuración.');
      await loadStatus(false);
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action: 'start' | 'stop' | 'delete') {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      if (action === 'delete') {
        const response = await apiFetch<RemoteAccessResponse>('/api/admin/remote-access/cloudflare', { method: 'DELETE' });
        setStatus(response.remoteAccess);
        setHostname('');
        setToken('');
        setFeedback('Configuración remota eliminada de este equipo.');
      } else {
        const response = await apiFetch<RemoteAccessResponse>(`/api/admin/remote-access/cloudflare/${action}`, { method: 'POST' });
        setStatus(response.remoteAccess);
        setFeedback(action === 'start' ? 'Solicitud de inicio enviada.' : 'Acceso remoto detenido. La configuración se conserva.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la operación.');
      await loadStatus(false);
    } finally {
      setBusy(false);
    }
  }

  async function copyPublicUrl() {
    if (!status.publicUrl) return;
    try {
      await navigator.clipboard.writeText(status.publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('El navegador no permitió copiar la dirección.');
    }
  }

  const stateLabel: Record<TunnelStatus['state'], string> = {
    'not-configured': 'Sin configurar',
    stopped: 'Detenido',
    starting: 'Iniciando',
    running: 'Proceso activo · verificando conexión',
    connected: 'Conectado a Cloudflare',
    error: 'Error de conexión',
  };
  const isActive = status.state === 'starting' || status.state === 'running' || status.state === 'connected';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Acceso a Internet</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Publica tu ZY SHARE mediante una conexión HTTPS segura. Los usuarios solo necesitan la APK o un navegador.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus(true)}
          disabled={loading || busy}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-800 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar estado
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
      {feedback && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{feedback}</div>}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-orange-100 p-3 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"><Cloud className="h-6 w-6" /></div>
            <div>
              <h2 className="font-display text-base font-semibold">Cloudflare Tunnel</h2>
              <p className="text-xs text-slate-500">Acceso remoto sin abrir puertos entrantes en el router</p>
            </div>
          </div>
          <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${status.state === 'connected' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : status.state === 'error' ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
            {status.state === 'connected' ? <CheckCircle2 className="h-3.5 w-3.5" /> : status.state === 'error' ? <CircleAlert className="h-3.5 w-3.5" /> : isActive ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
            {stateLabel[status.state]}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-xs text-slate-500">Conector integrado</p>
            <p className="mt-1 text-sm font-semibold">{status.binaryAvailable ? 'Disponible en este PC' : 'No detectado'}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-xs text-slate-500">Token del túnel</p>
            <p className="mt-1 text-sm font-semibold">{status.tokenSaved ? 'Guardado localmente' : 'No configurado'}</p>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <p className="text-xs text-slate-500">Servidor de origen</p>
            <p className="mt-1 break-all font-mono text-sm font-semibold">http://localhost:{originPort}</p>
          </div>
        </div>

        {status.publicUrl && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 dark:border-blue-900 dark:bg-blue-950/20">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400">Dirección pública configurada</p>
              <a href={status.publicUrl} target="_blank" rel="noreferrer" className="break-all font-mono text-sm font-semibold text-blue-700 underline dark:text-blue-300">{status.publicUrl}</a>
            </div>
            <button type="button" onClick={() => void copyPublicUrl()} className="inline-flex items-center gap-2 rounded-lg border border-blue-300 px-3 py-2 text-xs font-medium text-blue-800 dark:border-blue-800 dark:text-blue-200">
              <Copy className="h-3.5 w-3.5" />{copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        )}

        {status.lastError && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
            {status.lastError}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0B1120]">
        <div>
          <h2 className="font-display text-base font-semibold">Configurar conexión remota</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Necesitas una cuenta Cloudflare y un dominio que esté administrado por Cloudflare. La configuración del conector se guarda en este PC.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="cloudflare-hostname" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Dominio público</label>
            <input
              id="cloudflare-hostname"
              value={hostname}
              onChange={(event) => setHostname(event.target.value)}
              placeholder="media.tudominio.com"
              autoComplete="url"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-[#060913]"
            />
          </div>
          <div>
            <label htmlFor="cloudflare-token" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Token del túnel de Cloudflare</label>
            <input
              id="cloudflare-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={status.tokenSaved ? 'Token guardado · introduce otro para reemplazarlo' : 'Pega aquí el token completo'}
              autoComplete="new-password"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-[#060913]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void configureAndStart()} disabled={busy || !hostname.trim() || (!token.trim() && !status.tokenSaved)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
            <ShieldCheck className="h-4 w-4" />Guardar y conectar
          </button>
          <button type="button" onClick={() => void runAction('start')} disabled={busy || !status.configured || isActive} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium disabled:opacity-50 dark:border-slate-700">
            <Play className="h-4 w-4" />Iniciar
          </button>
          <button type="button" onClick={() => void runAction('stop')} disabled={busy || !isActive} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium disabled:opacity-50 dark:border-slate-700">
            <Square className="h-4 w-4" />Detener
          </button>
          <button type="button" onClick={() => void runAction('delete')} disabled={busy || !status.configured} className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2.5 text-sm font-medium text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-300">
            <Trash2 className="h-4 w-4" />Eliminar configuración
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          El token nunca vuelve a mostrarse en el panel ni se guarda en la base de datos. Se almacena como archivo local protegido en la carpeta de datos de ZY SHARE.
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0B1120]">
        <h2 className="font-display text-base font-semibold">Configuración única en Cloudflare</h2>
        <ol className="list-decimal space-y-3 pl-5 text-sm text-slate-700 dark:text-slate-300">
          <li>
            Inicia sesión en Cloudflare y asegúrate de que tu dominio esté añadido a tu cuenta.
            {' '}<a className="font-medium text-blue-600 underline dark:text-blue-400" href="https://developers.cloudflare.com/tunnel/get-started/" target="_blank" rel="noreferrer">Guía oficial de Cloudflare <ExternalLink className="inline h-3 w-3" /></a>
          </li>
          <li>En Cloudflare, abre <strong>Networking → Tunnels</strong>, crea un túnel para <strong>Cloudflared</strong> y copia el token de instalación del conector.</li>
          <li>En ese túnel, crea una ruta de <strong>Public Hostname</strong>: el hostname debe coincidir con el dominio de arriba y el servicio de origen debe ser <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">http://localhost:{originPort}</code>.</li>
          <li>Vuelve a esta pantalla, pega el dominio y el token y pulsa <strong>Guardar y conectar</strong>. El conector se inicia automáticamente con ZY SHARE cada vez que arranque el servidor.</li>
        </ol>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
          <strong>Seguridad:</strong> al publicar el hostname, la pantalla de acceso de ZY SHARE queda disponible desde Internet. Conserva contraseñas fuertes, activa la aprobación de dispositivos si la necesitas y no compartas el token del túnel. No publiques la base de datos ni puertos administrativos distintos del sitio web.
        </div>
      </section>

      {status.logs.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0B1120]">
          <h2 className="mb-3 font-display text-base font-semibold">Actividad reciente del conector</h2>
          <div className="max-h-52 space-y-1 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
            {status.logs.slice(-15).map((line, index) => <p key={`${index}-${line}`} className="break-all">{line}</p>)}
          </div>
        </section>
      )}
    </div>
  );
}
