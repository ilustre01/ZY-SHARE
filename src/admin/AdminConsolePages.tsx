import { useEffect, useState, type FormEvent } from 'react';
import {
  FolderPlus,
  FolderOpen,
  RefreshCw,
  Trash2,
  UserPlus,
  ShieldCheck,
  ShieldAlert,
  Download,
  HardDrive,
  Cpu,
  Wifi,
  Activity,
  Upload,
  StopCircle,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Megaphone,
} from 'lucide-react';
import { apiFetch, getStreamTicket } from '../services/api';
import type { DashboardStats, LibraryRecord, LibrarySourceRecord, ZyUser } from '../types/zy';
import { isLibraryCategory, LIBRARY_CATEGORIES, type LibraryCategory } from '../../shared/libraryCategories.ts';
import { formatBytes, formatUptime } from '../utils/formatters';

interface AdminConsoleProps {
  section:
    | 'dashboard'
    | 'libraries'
    | 'users'
    | 'announcements'
    | 'devices'
    | 'sessions'
    | 'transcoding'
    | 'network'
    | 'storage'
    | 'security'
    | 'backups'
    | 'diagnostics'
    | 'settings';
  user: ZyUser;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onUserUpdated: (user: ZyUser) => void;
}

export function AdminConsolePage({
  section,
  user,
  theme,
  onToggleTheme,
  onUserUpdated,
}: AdminConsoleProps) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [libraries, setLibraries] = useState<LibraryRecord[]>([]);
  const [users, setUsers] = useState<ZyUser[]>([]);
  const [devices, setDevices] = useState<Array<Record<string, unknown>>>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<Array<{ filename: string; sizeBytes: number; createdAt: string }>>([]);
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null);
  const [announcements, setAnnouncements] = useState<Array<{ id: number; title: string; message: string; is_active: number; created_at: string }>>([]);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [transcodeInfo, setTranscodeInfo] = useState<{
    capabilities: { ffmpegAvailable: boolean; ffprobeAvailable: boolean; ffmpegVersion: string; hwEncoders: string[] };
    status: { activeCount: number; jobs: Array<{ id: string; title: string; quality: string; hwAccel: string; startedAt: string }> };
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');

  // Library form
  const [libName, setLibName] = useState('');
  const [libCategory, setLibCategory] = useState<LibraryCategory>('Películas');
  const [libPath, setLibPath] = useState('');
  const [libCreateIfMissing, setLibCreateIfMissing] = useState(false);
  const [libIsPrivate, setLibIsPrivate] = useState(false);
  const [sourceAddLibraryId, setSourceAddLibraryId] = useState<number | null>(null);
  const [sourceAddPath, setSourceAddPath] = useState('');
  const [editingSourceId, setEditingSourceId] = useState<number | null>(null);
  const [editingSourcePath, setEditingSourcePath] = useState('');
  const [uploadProgress, setUploadProgress] = useState('');
  const [accessLibraryId, setAccessLibraryId] = useState<number | null>(null);
  const [selectedAccessUserIds, setSelectedAccessUserIds] = useState<number[]>([]);
  const [fsBrowser, setFsBrowser] = useState<{
    open: boolean;
    currentPath: string;
    parentPath: string | null;
    directories: Array<{ name: string; path: string }>;
    target: 'library' | 'source';
  }>({ open: false, currentPath: '', parentPath: null, directories: [], target: 'library' });

  // User form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRoleName, setNewRoleName] = useState('Usuario');
  const [newAllowedLibs, setNewAllowedLibs] = useState<number[]>([]);

  // Security allowlist inputs
  const [localHostsText, setLocalHostsText] = useState('');
  const [proxyOriginsText, setProxyOriginsText] = useState('');

  const isAdmin = user.permissions.admin || user.roleName === 'Administrador';

  async function loadSection() {
    setLoading(true);
    setError('');
    try {
      if (section === 'dashboard' || section === 'network' || section === 'storage') {
        const d = await apiFetch<DashboardStats>('/api/system/dashboard');
        setStats(d);
      }
      if (section === 'libraries' || section === 'users') {
        const l = await apiFetch<{ libraries: LibraryRecord[] }>('/api/libraries');
        setLibraries(l.libraries);
      }
      if ((section === 'users' || section === 'libraries') && isAdmin) {
        const u = await apiFetch<{ users: ZyUser[] }>('/api/admin/users');
        setUsers(u.users);
      }
      if (section === 'announcements' && isAdmin) {
        const result = await apiFetch<{ announcements: Array<{ id: number; title: string; message: string; is_active: number; created_at: string }> }>('/api/admin/announcements');
        setAnnouncements(result.announcements);
      }
      if (section === 'devices' && isAdmin) {
        const dv = await apiFetch<{ devices: Array<Record<string, unknown>> }>('/api/admin/devices');
        setDevices(dv.devices);
      }
      if (section === 'sessions' && isAdmin) {
        const ss = await apiFetch<{ sessions: Array<Record<string, unknown>> }>('/api/admin/sessions');
        setSessions(ss.sessions);
      }
      if (
        (section === 'transcoding' || section === 'network' || section === 'security' || section === 'settings') &&
        isAdmin
      ) {
        const st = await apiFetch<{ settings: Record<string, unknown> }>('/api/admin/settings');
        setSettings(st.settings);
        setLocalHostsText(((st.settings.authorizedLocalHosts as string[]) || []).join(', '));
        setProxyOriginsText(((st.settings.authorizedProxyOrigins as string[]) || []).join(', '));
      }
      if (section === 'transcoding' && isAdmin) {
        const tc = await apiFetch<NonNullable<typeof transcodeInfo>>('/api/transcoding/status');
        setTranscodeInfo(tc);
      }
      if (section === 'security' && isAdmin) {
        const lg = await apiFetch<{ logs: Array<Record<string, unknown>> }>('/api/admin/logs?limit=60');
        setLogs(lg.logs);
      }
      if (section === 'backups' && isAdmin) {
        const bk = await apiFetch<{ backups: Array<{ filename: string; sizeBytes: number; createdAt: string }> }>('/api/admin/backups');
        setBackups(bk.backups);
      }
      if (section === 'diagnostics' && isAdmin) {
        const dg = await apiFetch<Record<string, unknown>>('/api/system/diagnostics');
        setDiagnostics(dg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar sección');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setFeedback('');
    void loadSection();
  }, [section]);

  async function withScanProgress<T>(label: string, operation: () => Promise<T>): Promise<T> {
    let stopped = false;
    let polling = false;
    setUploadProgress(label + ' · Preparando el escaneo…');

    const refreshProgress = async () => {
      if (stopped || polling) return;
      polling = true;
      try {
        const response = await apiFetch<{
          scans: Array<{
            libraryName: string;
            sourceName?: string;
            status: string;
            foldersFound?: number;
            foldersScanned?: number;
            filesDiscovered?: number;
            processedFiles?: number;
            pendingFiles?: number;
            metadataPendingFiles?: number;
            errorFiles?: number;
            skippedFiles?: number;
            progressPercent?: number | null;
            error?: string;
          }>;
        }>('/api/libraries');
        if (stopped) return;
        const scan = (response.scans || []).find((item) => item.status === 'scanning' || item.status === 'partial');
        if (scan) {
          const percent = scan.progressPercent == null ? '' : ' · ' + scan.progressPercent + '%';
          setUploadProgress(
            (scan.libraryName || label) +
            (scan.sourceName ? ' / ' + scan.sourceName : '') +
            ' · Carpetas: ' + (scan.foldersScanned || 0) + '/' + (scan.foldersFound || 0) +
            ' · Archivos detectados: ' + (scan.filesDiscovered || 0) +
            ' · Procesados: ' + (scan.processedFiles || 0) +
            ' · Pendientes: ' + (scan.pendingFiles || 0) +
            ' · Metadatos/miniaturas: ' + (scan.metadataPendingFiles || 0) +
            ' · Omitidos: ' + (scan.skippedFiles || 0) +
            ' · Errores: ' + (scan.errorFiles || 0) + percent +
            (scan.error ? ' · ' + scan.error : '')
          );
        }
      } catch {
        // The operation itself remains authoritative; a transient progress
        // polling failure must not cancel the scan.
      } finally {
        polling = false;
      }
    };

    void refreshProgress();
    const timer = window.setInterval(() => { void refreshProgress(); }, 650);
    try {
      return await operation();
    } finally {
      stopped = true;
      window.clearInterval(timer);
      setUploadProgress('');
    }
  }

  function formatScanSummary(scan: {
    scannedFiles: number;
    filesDiscovered?: number;
    addedFiles: number;
    updatedFiles: number;
    missingFiles?: number;
    skippedFiles?: number;
    errorFiles?: number;
    status?: string;
    error?: string;
  }): string {
    return (scan.filesDiscovered ?? scan.scannedFiles) + ' detectados, ' +
      scan.addedFiles + ' nuevos, ' + scan.updatedFiles + ' actualizados, ' +
      (scan.missingFiles || 0) + ' ausentes, ' + (scan.skippedFiles || 0) +
      ' omitidos y ' + (scan.errorFiles || 0) + ' errores' +
      (scan.status === 'partial' ? ' · Escaneo parcial' : '') +
      (scan.error ? ' · ' + scan.error : '');
  }

  async function browseFolder(targetPath = '', target: 'library' | 'source' = 'library') {
    try {
      const res = await apiFetch<{
        currentPath: string;
        parentPath: string | null;
        directories: Array<{ name: string; path: string }>;
      }>(`/api/system/browse-fs?path=${encodeURIComponent(targetPath)}`);
      setFsBrowser({ open: true, target, ...res });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo explorar esa ruta');
    }
  }

  async function handleCreateLibrary(e: FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    if (!isLibraryCategory(libCategory)) {
      setError('Selecciona una de las cuatro categorías disponibles.');
      return;
    }
    try {
      const res = await withScanProgress('Escaneando ' + libName, () => apiFetch<{
        scan: { addedFiles: number; scannedFiles: number; filesDiscovered?: number; updatedFiles: number; missingFiles?: number; skippedFiles?: number; errorFiles?: number; status?: string; error?: string };
        reusedLibrary?: boolean;
      }>('/api/libraries', {
        method: 'POST',
        body: JSON.stringify({
          name: libName,
          category: libCategory,
          folderPath: libPath,
          createIfMissing: libCreateIfMissing,
          isPrivate: libIsPrivate,
        }),
      }));
      setFeedback(
        (res.reusedLibrary
          ? `Fuente añadida a la biblioteca "${libName}". `
          : `Biblioteca "${libName}" creada. `) + formatScanSummary(res.scan)
      );
      setLibName('');
      setLibPath('');
      setLibIsPrivate(false);
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al crear biblioteca');
    }
  }

  async function handleUploadFilesToLibrary(libraryId: number, files: File[], sourceId?: number) {
    if (files.length === 0) return;
    setError('');
    setFeedback('');
    let uploaded = 0;
    const failures: string[] = [];
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      const relativePath = file.webkitRelativePath || file.name;
      setUploadProgress(`Subiendo ${index + 1} de ${files.length}: ${relativePath}`);
      try {
        const sourceQuery = sourceId ? '&sourceId=' + sourceId : '';
        await apiFetch(`/api/libraries/${libraryId}/upload-file?relativePath=${encodeURIComponent(relativePath)}${sourceQuery}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        });
        uploaded += 1;
      } catch (err) {
        failures.push(`${relativePath}: ${err instanceof Error ? err.message : 'error de subida'}`);
      }
    }
    setUploadProgress('Actualizando el catálogo de la biblioteca…');
    try {
      const scanEndpoint = sourceId
        ? `/api/libraries/${libraryId}/sources/${sourceId}/scan`
        : `/api/libraries/${libraryId}/scan`;
      const scan = await withScanProgress('Actualizando biblioteca', () => apiFetch<{
        scan: { addedFiles: number; updatedFiles: number; scannedFiles: number; filesDiscovered?: number; missingFiles?: number; skippedFiles?: number; errorFiles?: number; status?: string; error?: string };
      }>(scanEndpoint, { method: 'POST' }));
      setFeedback(`${uploaded} archivos subidos. ` + formatScanSummary(scan.scan));
      if (failures.length) setError(`No se pudieron subir ${failures.length} archivos: ${failures.slice(0, 3).join(' · ')}`);
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Los archivos se subieron, pero no se pudo completar el escaneo');
    } finally {
      setUploadProgress('');
    }
  }

  async function handleAddLibrarySource(libraryId: number) {
    if (!sourceAddPath.trim()) {
      setError('Escribe la ruta de la nueva carpeta.');
      return;
    }
    try {
      const result = await withScanProgress('Escaneando nueva fuente', () => apiFetch<{
        source: LibrarySourceRecord;
        scan: { addedFiles: number; scannedFiles: number; filesDiscovered?: number; updatedFiles: number; missingFiles?: number; skippedFiles?: number; errorFiles?: number; status?: string; error?: string };
      }>('/api/libraries/' + libraryId + '/sources', {
        method: 'POST', body: JSON.stringify({ folderPath: sourceAddPath }),
      }));
      setFeedback('Fuente "' + result.source.name + '" añadida. ' + formatScanSummary(result.scan));
      setSourceAddLibraryId(null);
      setSourceAddPath('');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar la fuente');
    }
  }

  async function handleEditLibrarySource(libraryId: number, sourceId: number) {
    if (!editingSourcePath.trim()) {
      setError('Escribe la nueva ruta de la fuente.');
      return;
    }
    try {
      const result = await withScanProgress('Reconciliando fuente', () => apiFetch<{
        source: LibrarySourceRecord;
        scan: { addedFiles: number; updatedFiles: number; scannedFiles: number; filesDiscovered?: number; missingFiles?: number; skippedFiles?: number; errorFiles?: number; status?: string; error?: string };
      }>('/api/libraries/' + libraryId + '/sources/' + sourceId, {
        method: 'PATCH', body: JSON.stringify({ folderPath: editingSourcePath }),
      }));
      setFeedback('Ruta de "' + result.source.name + '" actualizada. ' + formatScanSummary(result.scan));
      setEditingSourceId(null);
      setEditingSourcePath('');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la ruta');
    }
  }

  async function handleScanLibrarySource(libraryId: number, sourceId: number) {
    try {
      const result = await withScanProgress('Escaneando fuente', () => apiFetch<{ scan: {
        scannedFiles: number; filesDiscovered?: number; addedFiles: number; updatedFiles: number;
        missingFiles: number; skippedFiles?: number; errorFiles?: number; status: string; error?: string;
      } }>('/api/libraries/' + libraryId + '/sources/' + sourceId + '/scan', { method: 'POST' }));
      setFeedback(result.scan.status === 'error'
        ? 'La fuente no está disponible. Se conservaron sus registros. ' + (result.scan.error || '')
        : 'Fuente escaneada: ' + formatScanSummary(result.scan));
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo escanear la fuente');
    }
  }

  async function handleReactivateLibrarySource(libraryId: number, source: LibrarySourceRecord) {
    try {
      const result = await withScanProgress('Reactivando y conciliando fuente', () => apiFetch<{
        scan: { scannedFiles: number; filesDiscovered?: number; addedFiles: number; updatedFiles: number; missingFiles?: number; skippedFiles?: number; errorFiles?: number; status?: string; error?: string };
      }>('/api/libraries/' + libraryId + '/sources', {
        method: 'POST',
        body: JSON.stringify({ folderPath: source.folder_path }),
      }));
      setFeedback('Fuente "' + source.name + '" reactivada. ' + formatScanSummary(result.scan));
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reactivar la fuente');
    }
  }

  async function handleRemoveLibrarySource(libraryId: number, source: LibrarySourceRecord) {
    const confirmed = window.confirm(
      '¿Retirar la fuente "' + source.name + '"? Los archivos del catálogo se ocultarán, pero sus registros, favoritos e historial se conservarán. No se borrarán archivos del disco.'
    );
    if (!confirmed) return;
    try {
      await apiFetch('/api/libraries/' + libraryId + '/sources/' + source.id, { method: 'DELETE' });
      setFeedback('Fuente "' + source.name + '" retirada. Sus registros históricos se conservaron y no se eliminó ningún archivo del disco.');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo retirar la fuente');
    }
  }

  async function handleChangeLibraryCategory(library: LibraryRecord, category: string) {
    if (!isLibraryCategory(category) || category === library.category) return;
    const confirmed = window.confirm(
      '¿Cambiar la categoría de "' + library.name + '" de "' + library.category + '" a "' + category + '"? ' +
      'Los archivos y sus registros no se moverán ni se eliminarán. Si seleccionas Vídeos musicales, todos los vídeos de esta biblioteca podrán aparecer en esa sección.'
    );
    if (!confirmed) return;
    try {
      await apiFetch(`/api/libraries/${library.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ category }),
      });
      setFeedback('Categoría de "' + library.name + '" actualizada a "' + category + '". Se conservaron los archivos, favoritos e historial.');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar la categoría de la biblioteca');
    }
  }

  async function handleToggleLibraryPrivacy(library: LibraryRecord, isPrivate: boolean) {
    try {
      await apiFetch(`/api/libraries/${library.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPrivate }),
      });
      setFeedback(isPrivate ? `"${library.name}" ahora es privada. Ningún usuario tendrá acceso hasta que lo autorices.` : `"${library.name}" ahora es pública para los usuarios registrados.`);
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar la privacidad');
    }
  }

  async function handleToggleLibraryRecent(library: LibraryRecord, showRecent: boolean) {
    try {
      await apiFetch(`/api/libraries/${library.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ showRecent }),
      });
      setFeedback(showRecent ? 'La biblioteca volverá a aparecer en Novedades.' : 'Se ocultó esta biblioteca de Novedades; el contenido sigue disponible en su categoría.');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar Novedades');
    }
  }

  async function handleSavePrivateAccess(libraryId: number) {
    try {
      await apiFetch(`/api/libraries/${libraryId}/access`, {
        method: 'PUT',
        body: JSON.stringify({ userIds: selectedAccessUserIds }),
      });
      setFeedback('Permisos de biblioteca privada actualizados. Los cambios se aplican sin volver a registrar a los usuarios.');
      setAccessLibraryId(null);
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron guardar los permisos');
    }
  }

  async function handleCreateAnnouncement(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({ title: announcementTitle, message: announcementMessage }),
      });
      setAnnouncementTitle('');
      setAnnouncementMessage('');
      setFeedback('Anuncio publicado para todos los usuarios.');
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo publicar el anuncio');
    }
  }

  async function handleSaveSettings(patch: Record<string, unknown>, message = 'Configuración guardada') {
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{ settings: Record<string, unknown> }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(res.settings);
      setFeedback(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar configuración');
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName || newUsername,
          password: newPassword,
          roleName: newRoleName,
          allowedLibraryIds: newAllowedLibs,
        }),
      });
      setFeedback(`Usuario "${newUsername}" creado.`);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewAllowedLibs([]);
      await loadSection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al crear usuario');
    }
  }

  function copyText(text: string) {
    void navigator.clipboard?.writeText(text);
    setCopiedUrl(text);
    setTimeout(() => setCopiedUrl(''), 2000);
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
        <div className="h-64 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* ==================== DASHBOARD ==================== */}
      {section === 'dashboard' && stats && (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Panel del Servidor
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                {stats.server.name} · {stats.server.platform} ({stats.server.arch}) · Node {stats.server.nodeVersion}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadSection()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Actualizar métricas</span>
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatTile label="Estado del servidor" value="Activo" detail={`Tiempo activo: ${formatUptime(stats.server.uptimeSec)}`} />
            <StatTile label="Base de datos" value={stats.database.engine} detail={`Tamaño: ${formatBytes(stats.database.sizeBytes)}`} />
            <StatTile label="Espacio disponible" value={formatBytes(stats.storage.freeBytes)} detail={`Ocupado: ${formatBytes(stats.storage.usedBytes)}`} />
            <StatTile label="Sesiones / Reproducciones" value={`${stats.counts.activeSessions} / ${stats.activePlaybacks.length}`} detail={`${stats.counts.authorizedDevices} dispositivos autorizados`} />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <StatTile label="Bibliotecas" value={String(stats.counts.libraries)} />
            <StatTile label="Películas" value={String(stats.counts.movies)} />
            <StatTile label="Series" value={String(stats.counts.series)} />
            <StatTile label="Episodios" value={String(stats.counts.episodes)} />
            <StatTile label="Canciones" value={String(stats.counts.music)} />
            <StatTile label="Fotografías" value={String(stats.counts.photos)} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-3">
              <div className="flex items-center gap-2">
                <Wifi className="w-4 h-4 text-blue-500" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Direcciones reales de conexión
                </h2>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <span className="font-mono text-xs text-slate-900 dark:text-slate-100">{stats.server.localUrl}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Localhost</span>
                </div>
                {stats.server.lanAddresses.length === 0 ? (
                  <p className="py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    No se detectaron interfaces LAN Wi-Fi/Ethernet privadas en este entorno.
                  </p>
                ) : (
                  stats.server.lanAddresses.map((iface) => (
                    <div
                      key={`${iface.interfaceName}-${iface.address}`}
                      className="flex items-center justify-between py-2.5"
                    >
                      <div>
                        <p className="font-mono text-xs text-slate-900 dark:text-white">{iface.url}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{iface.interfaceName}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(iface.url)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {copiedUrl === iface.url ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        <span>Copiar</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-violet-500" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Recursos reales y procesos multimedia
                </h2>
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-400">Procesador</span>
                  <span className="font-mono text-xs text-right truncate max-w-[260px]">
                    {stats.hardware.cpuModel} ({stats.hardware.cpuCores} núcleos)
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-400">Memoria RAM usada</span>
                  <span className="font-mono text-xs tabular-nums">
                    {formatBytes(stats.hardware.memoryUsedBytes)} / {formatBytes(stats.hardware.memoryTotalBytes)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-400">Memoria del servidor</span>
                  <span className="font-mono text-xs tabular-nums">{formatBytes(stats.hardware.processRssBytes)}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-600 dark:text-slate-400">Transcodificaciones activas</span>
                  <span className="font-mono text-xs tabular-nums">{stats.transcoding.activeCount}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Reproducciones activas en este momento ({stats.activePlaybacks.length})
            </h2>
            {stats.activePlaybacks.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">Ningún cliente reproduciendo contenido ahora mismo.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {stats.activePlaybacks.map((pb) => (
                  <div key={`${pb.sessionId}-${pb.itemId}`} className="py-2.5 flex items-center justify-between text-sm">
                    <div>
                      <p className="font-medium text-slate-900 dark:text-white">{pb.title}</p>
                      <p className="text-xs text-slate-500">Usuario: {pb.username} · {pb.itemType}</p>
                    </div>
                    <span className="text-xs font-mono text-blue-500">{pb.mode}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== LIBRARIES ==================== */}
      {section === 'libraries' && (
        <div className="space-y-8">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Administrador de Bibliotecas
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Autoriza carpetas locales del disco duro. El servidor nunca lee archivos fuera de las bibliotecas configuradas.
            </p>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              El explorador selecciona carpetas del equipo donde se ejecuta el servidor ZY SHARE. Desde la APK Android se muestran las unidades y carpetas del PC; no la memoria del teléfono, porque el servidor que escanea la biblioteca está en el PC.
            </p>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleCreateLibrary}
              className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4"
            >
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Agregar nueva biblioteca
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="lib-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Nombre
                  </label>
                  <input
                    id="lib-name"
                    required
                    value={libName}
                    onChange={(e) => setLibName(e.target.value)}
                    placeholder="Ej. Cine Familiar"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="lib-cat" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Categoría
                  </label>
                  <select
                    id="lib-cat"
                    value={libCategory}
                    onChange={(e) => {
                      if (isLibraryCategory(e.target.value)) setLibCategory(e.target.value);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                  >
                    {LIBRARY_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="lib-path" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Carpeta en el servidor
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="lib-path"
                      required
                      value={libPath}
                      onChange={(e) => setLibPath(e.target.value)}
                      placeholder="C:\Media\Peliculas o /media/movies"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void browseFolder('')}
                      aria-label="Buscar carpetas en todo el equipo"
                      title="Buscar en todas las unidades del PC"
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <FolderOpen className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={libCreateIfMissing}
                      onChange={(e) => setLibCreateIfMissing(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Crear carpeta si no existe todavía en el disco</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={libIsPrivate}
                      onChange={(e) => setLibIsPrivate(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Crear como biblioteca privada</span>
                  </label>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>Agregar y escanear</span>
                </button>
              </div>
            </form>
          )}

          {fsBrowser.open && (
            <div className="p-4 rounded-xl border border-blue-500/40 bg-white dark:bg-[#0B1120] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
                  Explorador del servidor: {fsBrowser.currentPath}
                </p>
                <div className="flex items-center gap-2">
                  {fsBrowser.parentPath && (
                    <button
                      type="button"
                      onClick={() => void browseFolder(fsBrowser.parentPath!, fsBrowser.target)}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      Subir nivel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (fsBrowser.target === 'source') setSourceAddPath(fsBrowser.currentPath);
                      else setLibPath(fsBrowser.currentPath);
                      setFsBrowser({ ...fsBrowser, open: false });
                    }}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-medium"
                  >
                    Seleccionar esta carpeta
                  </button>
                  <button
                    type="button"
                    onClick={() => setFsBrowser({ ...fsBrowser, open: false })}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                {fsBrowser.directories.map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => void browseFolder(dir.path, fsBrowser.target)}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-left text-xs hover:border-blue-500"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span className="truncate">{dir.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {uploadProgress && (
            <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/20 text-sm text-blue-700 dark:text-blue-300">
              {uploadProgress}
            </div>
          )}

          <div className="space-y-4">
            {libraries.length === 0 ? (
              <div className="p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">
                No hay bibliotecas configuradas todavía.
              </div>
            ) : libraries.map((lib) => (
              <section key={lib.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-slate-900 dark:text-white">{lib.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {lib.category} · {lib.item_count} elementos · {(lib.sources || []).filter((source) => Number(source.is_active) === 1).length} fuentes activas
                    </p>
                    {!isLibraryCategory(lib.category) && (
                      <p role="status" className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                        Categoría anterior «{lib.category}»: se conserva sin cambios y mantiene su compatibilidad. Revisa su contenido antes de elegir manualmente una de las cuatro categorías; no se hará ninguna conversión automática.
                      </p>
                    )}
                  </div>
                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        Categoría
                        <select
                          aria-label={'Categoría de ' + lib.name}
                          value={isLibraryCategory(lib.category) ? lib.category : ''}
                          onChange={(e) => {
                            if (isLibraryCategory(e.target.value)) {
                              void handleChangeLibraryCategory(lib, e.target.value);
                            }
                          }}
                          className="max-w-44 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs"
                        >
                          {!isLibraryCategory(lib.category) && (
                            <option value="" disabled hidden>Clasificación pendiente</option>
                          )}
                          {LIBRARY_CATEGORIES.map((category) => (
                            <option key={category} value={category}>{category}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceAddLibraryId(sourceAddLibraryId === lib.id ? null : lib.id);
                          setSourceAddPath('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                      >
                        <FolderPlus className="w-3.5 h-3.5" /> Añadir carpeta origen
                      </button>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input type="checkbox" checked={Number(lib.show_recent ?? 1) === 1}
                          onChange={(e) => void handleToggleLibraryRecent(lib, e.target.checked)}
                          className="rounded accent-blue-600" />
                        Mostrar en Novedades
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input type="checkbox" checked={Number(lib.is_private ?? 0) === 1}
                          onChange={(e) => void handleToggleLibraryPrivacy(lib, e.target.checked)}
                          className="rounded accent-blue-600" />
                        Privada
                      </label>
                      {Number(lib.is_private ?? 0) === 1 && (
                        <button type="button" onClick={() => {
                          setSelectedAccessUserIds(users.filter((account) => account.allowedLibraryIds.includes(lib.id)).map((account) => account.id));
                          setAccessLibraryId(accessLibraryId === lib.id ? null : lib.id);
                        }} className="px-3 py-1.5 rounded-lg border border-violet-300 dark:border-violet-800 text-xs font-medium text-violet-700 dark:text-violet-300">
                          Autorizar usuarios
                        </button>
                      )}
                      <button type="button" onClick={async () => {
                        const result = await withScanProgress('Escaneando ' + lib.name, () => apiFetch<{
                          scan: {
                            addedFiles: number; scannedFiles: number; filesDiscovered?: number;
                            updatedFiles: number; missingFiles?: number; skippedFiles?: number;
                            errorFiles?: number; status?: string; error?: string;
                          };
                        }>('/api/libraries/' + lib.id + '/scan', { method: 'POST' }));
                        setFeedback('Escaneo de biblioteca "' + lib.name + '": ' + formatScanSummary(result.scan));
                        await loadSection();
                      }} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/15 text-blue-600 dark:text-blue-400 text-xs font-medium">
                        <RefreshCw className="w-3.5 h-3.5" /> Escanear todas
                      </button>
                      <button type="button" onClick={async () => {
                        const confirmed = window.confirm('¿Eliminar la biblioteca completa? Esto también retirará todas sus fuentes y eliminará sus registros multimedia.');
                        if (!confirmed) return;
                        await apiFetch('/api/libraries/' + lib.id, { method: 'DELETE' });
                        await loadSection();
                      }} aria-label={'Eliminar biblioteca ' + lib.name}
                        className="p-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {isAdmin && sourceAddLibraryId === lib.id && (
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-blue-50/50 dark:bg-blue-950/10 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">Añadir otra carpeta a «{lib.name}»</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">La nueva ruta se combinará con las fuentes actuales. No reemplazará ninguna carpeta ya registrada.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input value={sourceAddPath} onChange={(e) => setSourceAddPath(e.target.value)}
                        placeholder="D:\Videos\Peliculas o E:\Coleccion\Cine"
                        className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm font-mono" />
                      <button type="button" onClick={() => void browseFolder('', 'source')}
                        title="Buscar carpetas en todas las unidades"
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">
                        <FolderOpen className="w-4 h-4" />
                      </button>
                      <button type="button" onClick={() => void handleAddLibrarySource(lib.id)}
                        className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">Agregar y escanear</button>
                      <button type="button" onClick={() => { setSourceAddLibraryId(null); setSourceAddPath(''); }}
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Cancelar</button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(lib.sources || []).map((source) => (
                    <div key={source.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-sm text-slate-900 dark:text-white">{source.name}</p>
                            {Number(source.is_active) !== 1 ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">Retirada</span>
                            ) : Number(source.is_available) === 1 ? (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600">Disponible</span>
                            ) : (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600">No disponible</span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono break-all mt-1">{source.folder_path}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {lib.category} · {source.item_count} archivos · Último escaneo: {source.last_scan_at || 'Todavía no escaneada'}
                          </p>
                          {source.last_error && Number(source.is_active) === 1 && (
                            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">{source.last_error}</p>
                          )}
                        </div>
                        {isAdmin && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {Number(source.is_active) === 1 ? (
                              <>
                                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer">
                                  <Upload className="w-3.5 h-3.5" /> Subir archivos
                                  <input type="file" multiple className="hidden" onChange={(e) => {
                                    const files = Array.from(e.currentTarget.files || []);
                                    if (files.length) void handleUploadFilesToLibrary(lib.id, files, source.id);
                                    e.currentTarget.value = '';
                                  }} />
                                </label>
                                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer">
                                  <FolderOpen className="w-3.5 h-3.5" /> Subir carpeta
                                  <input type="file" multiple className="hidden" ref={(element) => {
                                    element?.setAttribute('webkitdirectory', '');
                                    element?.setAttribute('directory', '');
                                  }} onChange={(e) => {
                                    const files = Array.from(e.currentTarget.files || []);
                                    if (files.length) void handleUploadFilesToLibrary(lib.id, files, source.id);
                                    e.currentTarget.value = '';
                                  }} />
                                </label>
                                <button type="button" onClick={() => void handleScanLibrarySource(lib.id, source.id)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600/15 text-blue-600 dark:text-blue-400 text-xs font-medium">
                                  <RefreshCw className="w-3.5 h-3.5" /> Escanear
                                </button>
                                <button type="button" onClick={() => {
                                  setEditingSourceId(editingSourceId === source.id ? null : source.id);
                                  setEditingSourcePath(source.folder_path);
                                }} className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Editar ruta</button>
                                <button type="button" onClick={() => void handleRemoveLibrarySource(lib.id, source)}
                                  className="p-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-500" aria-label={'Retirar fuente ' + source.name}>
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button type="button" onClick={() => void handleReactivateLibrarySource(lib.id, source)}
                                className="px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-600 dark:text-blue-400 text-xs font-medium">
                                Reactivar fuente
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {isAdmin && editingSourceId === source.id && (
                        <div className="flex flex-wrap gap-2">
                          <input value={editingSourcePath} onChange={(e) => setEditingSourcePath(e.target.value)}
                            className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm font-mono" />
                          <button type="button" onClick={() => void handleEditLibrarySource(lib.id, source.id)}
                            className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Guardar ruta</button>
                          <button type="button" onClick={() => { setEditingSourceId(null); setEditingSourcePath(''); }}
                            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Cancelar</button>
                        </div>
                      )}
                    </div>
                  ))}
                  {(lib.sources || []).length === 0 && (
                    <p className="p-4 text-xs text-slate-500">Esta biblioteca todavía no tiene fuentes registradas.</p>
                  )}
                </div>

                {isAdmin && Number(lib.is_private ?? 0) === 1 && accessLibraryId === lib.id && (
                  <div className="p-4 border-t border-violet-200 dark:border-violet-900/60 bg-violet-50/70 dark:bg-violet-950/20 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">Acceso a «{lib.name}»</p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">Marca únicamente las cuentas que pueden ver esta biblioteca privada.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {users.filter((account) => account.roleName !== 'Administrador').map((account) => (
                        <label key={account.id} className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-violet-200 dark:border-violet-900/60 bg-white dark:bg-[#0B1120] text-xs cursor-pointer">
                          <input type="checkbox" checked={selectedAccessUserIds.includes(account.id)}
                            onChange={() => setSelectedAccessUserIds((previous) => previous.includes(account.id) ? previous.filter((id) => id !== account.id) : [...previous, account.id])} />
                          <span>{account.displayName} (@{account.username})</span>
                        </label>
                      ))}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setAccessLibraryId(null)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Cancelar</button>
                      <button type="button" onClick={() => void handleSavePrivateAccess(lib.id)} className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold">Guardar permisos</button>
                    </div>
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      )}

      {/* ==================== USERS ==================== */}
      {section === 'users' && isAdmin && (
        <div className="space-y-8">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Usuarios y Permisos
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Crea usuarios locales con roles Administrador, Usuario o Invitado y restringe acceso por biblioteca.
            </p>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Crear nuevo usuario local
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="u-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Usuario
                </label>
                <input
                  id="u-name"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>
              <div>
                <label htmlFor="u-display" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nombre visible
                </label>
                <input
                  id="u-display"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>
              <div>
                <label htmlFor="u-pass" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Contraseña
                </label>
                <input
                  id="u-pass"
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>
              <div>
                <label htmlFor="u-role" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Rol
                </label>
                <select
                  id="u-role"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                >
                  <option value="Usuario">Usuario</option>
                  <option value="Invitado">Invitado</option>
                  <option value="Administrador">Administrador</option>
                </select>
              </div>
            </div>

            {libraries.some((library) => Number(library.is_private ?? 0) === 1) && newRoleName !== 'Administrador' && (
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                  Bibliotecas privadas autorizadas (las bibliotecas públicas se comparten con todos los usuarios)
                </p>
                <div className="flex flex-wrap gap-2">
                  {libraries.filter((library) => Number(library.is_private ?? 0) === 1).map((lib) => {
                    const checked = newAllowedLibs.includes(lib.id);
                    return (
                      <label key={lib.id} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewAllowedLibs((prev) =>
                              checked ? prev.filter((id) => id !== lib.id) : [...prev, lib.id]
                            )
                          }
                        />
                        <span>{lib.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
              >
                <UserPlus className="w-4 h-4" />
                <span>Crear usuario</span>
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-3 px-4">Usuario</th>
                  <th className="py-3 px-4">Nombre</th>
                  <th className="py-3 px-4">Rol</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4 font-medium">{u.username}</td>
                    <td className="py-3 px-4">{u.displayName}</td>
                    <td className="py-3 px-4">{u.roleName}</td>
                    <td className="py-3 px-4">
                      {u.isBlocked ? (
                        <span className="text-red-500 text-xs font-medium">Bloqueado</span>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400 text-xs font-medium">Activo</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {u.id !== user.id && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isBlocked: !u.isBlocked }),
                              });
                              await loadSection();
                            }}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                          >
                            {u.isBlocked ? 'Desbloquear' : 'Bloquear'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                              await loadSection();
                            }}
                            aria-label={`Eliminar usuario ${u.username}`}
                            className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== DEVICES ==================== */}
      {section === 'devices' && isAdmin && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Dispositivos Autorizados
          </h1>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-3 px-4">Dispositivo</th>
                  <th className="py-3 px-4">Usuario</th>
                  <th className="py-3 px-4">Tipo / IP</th>
                  <th className="py-3 px-4">Autorización</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {devices.map((d) => (
                  <tr key={String(d.id)}>
                    <td className="py-3 px-4 font-medium">{String(d.device_name)}</td>
                    <td className="py-3 px-4">{String(d.username)}</td>
                    <td className="py-3 px-4 text-xs font-mono">
                      {String(d.device_type)} · {String(d.ip_address || '-')}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {Number(d.is_authorized) === 1 ? (
                        <span className="text-emerald-600 dark:text-emerald-400">Autorizado</span>
                      ) : (
                        <span className="text-amber-500">Pendiente / Bloqueado</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/devices/${d.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isAuthorized: Number(d.is_authorized) !== 1 }),
                          });
                          await loadSection();
                        }}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        {Number(d.is_authorized) === 1 ? 'Revocar' : 'Autorizar'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/devices/${d.id}`, { method: 'DELETE' });
                          await loadSection();
                        }}
                        className="p-1.5 rounded text-red-500"
                        aria-label={`Eliminar dispositivo ${String(d.device_name)}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== SESSIONS ==================== */}
      {section === 'sessions' && isAdmin && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Sesiones Activas ({sessions.length})
          </h1>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-3 px-4">Usuario</th>
                  <th className="py-3 px-4">Dispositivo</th>
                  <th className="py-3 px-4">IP</th>
                  <th className="py-3 px-4">Expira</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sessions.map((s) => (
                  <tr key={String(s.id)}>
                    <td className="py-3 px-4 font-medium">
                      {String(s.username)} ({String(s.role_name)})
                    </td>
                    <td className="py-3 px-4">{String(s.device_name || 'Web')}</td>
                    <td className="py-3 px-4 font-mono text-xs">{String(s.ip_address || '-')}</td>
                    <td className="py-3 px-4 font-mono text-xs">{String(s.expires_at)}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/sessions/${s.id}`, { method: 'DELETE' });
                          await loadSection();
                        }}
                        className="px-2.5 py-1 rounded border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 text-xs"
                      >
                        Cerrar sesión
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TRANSCODING ==================== */}
      {section === 'transcoding' && isAdmin && transcodeInfo && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Transcodificación y Hardware
          </h1>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <StatTile
              label="FFmpeg"
              value={transcodeInfo.capabilities.ffmpegAvailable ? 'Disponible' : 'No detectado'}
              detail={transcodeInfo.capabilities.ffmpegVersion || 'Instala FFmpeg en PATH'}
            />
            <StatTile
              label="FFprobe"
              value={transcodeInfo.capabilities.ffprobeAvailable ? 'Disponible' : 'No detectado'}
            />
            <StatTile
              label="Aceleración GPU"
              value={
                transcodeInfo.capabilities.hwEncoders.length > 0
                  ? transcodeInfo.capabilities.hwEncoders.join(', ')
                  : 'Solo CPU (libx264)'
              }
            />
          </div>

          <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Política de reproducción y límites
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="tc-mode" className="block text-xs font-medium text-slate-500 mb-1">
                  Modo por defecto
                </label>
                <select
                  id="tc-mode"
                  value={String(settings.transcodeMode || 'auto')}
                  onChange={(e) => setSettings({ ...settings, transcodeMode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                >
                  <option value="direct">Direct Play prioritario</option>
                  <option value="auto">Automático (Direct Play + Transcode si hace falta)</option>
                  <option value="always">Transcodificar siempre</option>
                </select>
              </div>
              <div>
                <label htmlFor="tc-qual" className="block text-xs font-medium text-slate-500 mb-1">
                  Calidad máxima al transcodificar
                </label>
                <select
                  id="tc-qual"
                  value={String(settings.transcodeDefaultQuality || '720p')}
                  onChange={(e) => setSettings({ ...settings, transcodeDefaultQuality: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                >
                  <option value="1080p">1080p (5 Mbps)</option>
                  <option value="720p">720p (2.5 Mbps)</option>
                  <option value="480p">480p (1.2 Mbps)</option>
                  <option value="360p">360p (700 kbps)</option>
                </select>
              </div>
              <div>
                <label htmlFor="tc-max" className="block text-xs font-medium text-slate-500 mb-1">
                  Límite simultáneo de transcodificaciones
                </label>
                <input
                  id="tc-max"
                  type="number"
                  min={1}
                  max={8}
                  value={Number(settings.transcodeMaxConcurrent || 2)}
                  onChange={(e) => setSettings({ ...settings, transcodeMaxConcurrent: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm tabular-nums"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void handleSaveSettings({
                    transcodeMode: settings.transcodeMode,
                    transcodeDefaultQuality: settings.transcodeDefaultQuality,
                    transcodeMaxConcurrent: settings.transcodeMaxConcurrent,
                  })
                }
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
              >
                Guardar ajustes de transcodificación
              </button>
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Procesos activos ({transcodeInfo.status.activeCount})
            </h2>
            {transcodeInfo.status.jobs.length === 0 ? (
              <p className="text-sm text-slate-500">Sin procesos de FFmpeg en ejecución.</p>
            ) : (
              transcodeInfo.status.jobs.map((job) => (
                <div key={job.id} className="flex items-center justify-between py-2 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-sm font-medium">{job.title}</p>
                    <p className="text-xs text-slate-500">{job.quality} · {job.hwAccel}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/transcoding/jobs/${job.id}`, { method: 'DELETE' });
                      await loadSection();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs text-red-500 border border-red-300 dark:border-red-900"
                  >
                    <StopCircle className="w-3.5 h-3.5" />
                    <span>Detener</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== NETWORK ==================== */}
      {section === 'network' && stats && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Red y Acceso Local
          </h1>

          <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Direcciones reales detectadas en este equipo
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Usa estas direcciones en el navegador de tu teléfono, tablet, PC o Smart TV dentro de la misma red Wi-Fi o Ethernet. Estas direcciones son locales y no exponen tu servidor a Internet automáticamente.
            </p>
            <div className="space-y-2">
              {stats.server.lanAddresses.length === 0 ? (
                <p className="text-sm text-slate-500">Solo acceso local disponible ({stats.server.localUrl}).</p>
              ) : (
                stats.server.lanAddresses.map((net) => (
                  <div key={net.address} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400">{net.url}</p>
                      <p className="text-xs text-slate-500">Interfaz: {net.interfaceName} · Máscara: {net.netmask}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(net.url)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      {copiedUrl === net.url ? 'Copiado' : 'Copiar dirección'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {isAdmin && (
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Puerto del servidor independiente (Windows / Linux / macOS)
              </h2>
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label htmlFor="net-port" className="block text-xs font-medium text-slate-500 mb-1">
                    Puerto configurado (8787 por defecto)
                  </label>
                  <input
                    id="net-port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={Number(settings.configuredPort || 8787)}
                    onChange={(e) => setSettings({ ...settings, configuredPort: Number(e.target.value) })}
                    className="w-40 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm font-mono tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveSettings({ configuredPort: settings.configuredPort }, 'Puerto guardado para el próximo inicio del servidor local')}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  Guardar puerto
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Para acceso remoto fuera de casa, consulta <code>docs/REMOTE_ACCESS_VPN_PROXY.md</code> para configurar una VPN privada o proxy inverso TLS bajo tu propio control.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ==================== STORAGE ==================== */}
      {section === 'storage' && stats && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Almacenamiento
          </h1>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <StatTile label="Capacidad del volumen" value={formatBytes(stats.storage.totalBytes)} />
            <StatTile label="Espacio disponible" value={formatBytes(stats.storage.freeBytes)} />
            <StatTile label="Catálogo multimedia indexado" value={formatBytes(stats.storage.mediaCatalogBytes)} />
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 space-y-3">
            <h2 className="font-display text-base font-semibold">Uso por biblioteca</h2>
            {stats.storage.libraries.length === 0 ? (
              <p className="text-sm text-slate-500">Sin bibliotecas registradas.</p>
            ) : (
              stats.storage.libraries.map((lib) => (
                <div key={lib.id} className="flex items-center justify-between py-2 border-b border-slate-200 dark:border-slate-800 last:border-0 text-sm">
                  <div>
                    <p className="font-medium">{lib.name}</p>
                    <p className="text-xs text-slate-500 font-mono">{lib.folder_path}</p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-mono text-xs font-semibold">{formatBytes(lib.size_bytes)}</p>
                    <p className="text-xs text-slate-500">{lib.item_count} archivos</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== SECURITY ==================== */}
      {section === 'security' && isAdmin && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Seguridad y Registros de Actividad
          </h1>

          <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.requireDeviceApproval)}
                onChange={(e) => setSettings({ ...settings, requireDeviceApproval: e.target.checked })}
                className="accent-blue-600"
              />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Requerir aprobación manual para nuevos dispositivos
                </p>
                <p className="text-xs text-slate-500">
                  Los usuarios no administradores deberán ser autorizados en la sección Dispositivos antes de reproducir.
                </p>
              </div>
            </label>

            <div>
              <label htmlFor="sec-local" className="block text-xs font-medium text-slate-500 mb-1">
                Hosts locales autorizados expresamente para listas/proxy HLS (separados por coma)
              </label>
              <input
                id="sec-local"
                value={localHostsText}
                onChange={(e) => setLocalHostsText(e.target.value)}
                placeholder="Ej. 192.168.1.40, tvheadend.local"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs font-mono"
              />
            </div>

            <div>
              <label htmlFor="sec-origins" className="block text-xs font-medium text-slate-500 mb-1">
                Orígenes externos autorizados para Proxy HLS (separados por coma, vacío = origen del canal)
              </label>
              <input
                id="sec-origins"
                value={proxyOriginsText}
                onChange={(e) => setProxyOriginsText(e.target.value)}
                placeholder="https://cdn.ejemplo.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs font-mono"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  void handleSaveSettings({
                    requireDeviceApproval: Boolean(settings.requireDeviceApproval),
                    authorizedLocalHosts: localHostsText
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    authorizedProxyOrigins: proxyOriginsText
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
              >
                Guardar políticas de seguridad
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold">Registro reciente de actividad</h2>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {logs.map((lg) => (
                <div key={String(lg.id)} className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{String(lg.action)}</span>
                    {' · '}
                    <span className="text-slate-600 dark:text-slate-300">{String(lg.details)}</span>
                  </div>
                  <div className="text-slate-400 font-mono shrink-0">
                    {String(lg.ip_address || '-')} · {String(lg.created_at)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== BACKUPS ==================== */}
      {section === 'backups' && isAdmin && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Copias de Seguridad
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Genera copias consistentes de la base de datos SQLite en la carpeta local <code>backups/</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await apiFetch<{ backup: { filename: string } }>('/api/admin/backups', {
                  method: 'POST',
                });
                setFeedback(`Copia "${res.backup.filename}" generada correctamente.`);
                await loadSection();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
            >
              <HardDrive className="w-4 h-4" />
              <span>Crear copia ahora</span>
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] divide-y divide-slate-200 dark:divide-slate-800">
            {backups.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No hay copias generadas aún.</div>
            ) : (
              backups.map((bk) => (
                <div key={bk.filename} className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-mono text-sm font-medium">{bk.filename}</p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {formatBytes(bk.sizeBytes)} · {bk.createdAt}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`/api/admin/backups/${encodeURIComponent(bk.filename)}/download?st=${encodeURIComponent(getStreamTicket())}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Descargar</span>
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/admin/backups/${encodeURIComponent(bk.filename)}`, {
                          method: 'DELETE',
                        });
                        await loadSection();
                      }}
                      aria-label={`Eliminar copia ${bk.filename}`}
                      className="p-2 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== DIAGNOSTICS ==================== */}
      {section === 'diagnostics' && isAdmin && diagnostics && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Diagnóstico del Sistema
            </h1>
            <button
              type="button"
              onClick={() => void loadSection()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Re-ejecutar comprobaciones</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <DiagRow
              ok={true}
              title="Entorno Node.js"
              detail={`${(diagnostics.node as { version: string }).version} en ${(diagnostics.node as { platform: string }).platform}`}
            />
            <DiagRow
              ok={(diagnostics.database as { status: string }).status === 'ok' && (diagnostics.database as { writable: boolean }).writable}
              title="Base de datos SQLite y permisos de escritura"
              detail={`Integridad: ${(diagnostics.database as { status: string }).status}`}
            />
            <DiagRow
              ok={(diagnostics.ffmpeg as { ffmpegAvailable: boolean }).ffmpegAvailable}
              title="FFmpeg (transcodificación y miniaturas)"
              detail={(diagnostics.ffmpeg as { ffmpegAvailable: boolean; ffmpegVersion: string }).ffmpegAvailable ? (diagnostics.ffmpeg as { ffmpegVersion: string }).ffmpegVersion : 'No encontrado en PATH'}
            />
            <DiagRow
              ok={(diagnostics.ffmpeg as { ffprobeAvailable: boolean }).ffprobeAvailable}
              title="FFprobe (extracción de metadatos)"
              detail={(diagnostics.ffmpeg as { ffprobeAvailable: boolean }).ffprobeAvailable ? 'Operativo' : 'No encontrado en PATH'}
            />
          </div>
        </div>
      )}

      {/* ==================== ANNOUNCEMENTS ==================== */}
      {section === 'announcements' && isAdmin && (
        <div className="space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Anuncios para los usuarios</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Publica avisos generales que aparecerán en el Inicio de todos los usuarios registrados.</p>
          </div>

          <form onSubmit={handleCreateAnnouncement} className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">Escribir nuevo anuncio</h2>
            <div>
              <label htmlFor="announcement-title" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Título del anuncio</label>
              <input
                id="announcement-title"
                required
                maxLength={140}
                value={announcementTitle}
                onChange={(e) => setAnnouncementTitle(e.target.value)}
                placeholder="Ej. Mantenimiento programado"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
              />
            </div>
            <div>
              <label htmlFor="announcement-message" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Mensaje para los usuarios</label>
              <textarea
                id="announcement-message"
                required
                maxLength={5000}
                rows={5}
                value={announcementMessage}
                onChange={(e) => setAnnouncementMessage(e.target.value)}
                placeholder="Escribe aquí el aviso que quieres mostrar a todos..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm resize-y"
              />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
                <Megaphone className="w-4 h-4" /> Publicar anuncio
              </button>
            </div>
          </form>

          <div className="space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">Historial de anuncios</h2>
            {announcements.length === 0 ? (
              <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">Todavía no has publicado anuncios.</div>
            ) : announcements.map((announcement) => (
              <article key={announcement.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-sm text-slate-900 dark:text-white">{announcement.title}</h3>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full ${announcement.is_active === 1 ? 'bg-emerald-500/10 text-emerald-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>
                        {announcement.is_active === 1 ? 'Publicado' : 'Archivado'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">{announcement.created_at}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/announcements/${announcement.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: announcement.is_active !== 1 }) });
                        await loadSection();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                    >
                      {announcement.is_active === 1 ? 'Archivar' : 'Publicar'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/announcements/${announcement.id}`, { method: 'DELETE' });
                        await loadSection();
                      }}
                      aria-label={`Eliminar anuncio ${announcement.title}`}
                      className="p-2 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{announcement.message}</p>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* ==================== SETTINGS ==================== */}
      {section === 'settings' && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Configuración General
          </h1>

          <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
            <h2 className="font-display text-base font-semibold">Apariencia y perfil</h2>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Tema visual de la interfaz</p>
                <p className="text-xs text-slate-500">Alterna entre modo oscuro cinematográfico y modo claro.</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  onToggleTheme();
                  const next = theme === 'dark' ? 'light' : 'dark';
                  const res = await apiFetch<{ user: ZyUser }>('/api/auth/preferences', {
                    method: 'PATCH',
                    body: JSON.stringify({ preferences: { theme: next } }),
                  });
                  onUserUpdated(res.user);
                }}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium"
              >
                Modo actual: {theme === 'dark' ? 'Oscuro' : 'Claro'}
              </button>
            </div>
          </div>

          {isAdmin && (
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-4">
              <h2 className="font-display text-base font-semibold">Parámetros del servidor ZY SHARE</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cfg-name" className="block text-xs font-medium text-slate-500 mb-1">
                    Nombre comercial del servidor
                  </label>
                  <input
                    id="cfg-name"
                    value={String(settings.serverName || 'ZY SHARE PRIVATE MEDIA SERVER')}
                    onChange={(e) => setSettings({ ...settings, serverName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-agent" className="block text-xs font-medium text-slate-500 mb-1">
                    Agente de metadatos
                  </label>
                  <select
                    id="cfg-agent"
                    value={String(settings.metadataAgent || 'local_ffprobe')}
                    onChange={(e) => setSettings({ ...settings, metadataAgent: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                  >
                    <option value="local_ffprobe">Local FFprobe + nombres de archivo (sin Internet)</option>
                    <option value="filename_only">Solo nombres de archivo</option>
                  </select>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.hlsProxyEnabled !== false}
                  onChange={(e) => setSettings({ ...settings, hlsProxyEnabled: e.target.checked })}
                  className="accent-blue-600"
                />
                <span>Habilitar Proxy HLS seguro en ZY LIVE TV</span>
              </label>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveSettings({
                      serverName: settings.serverName,
                      metadataAgent: settings.metadataAgent,
                      hlsProxyEnabled: settings.hlsProxyEnabled,
                    })
                  }
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  Guardar configuración
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-1">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums truncate">
        {value}
      </p>
      {detail && <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">{detail}</p>}
    </div>
  );
}

function DiagRow({ ok, title, detail }: { ok: boolean; title: string; detail: string }) {
  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex items-start gap-3">
      {ok ? (
        <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
      ) : (
        <XCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
      )}
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">{detail}</p>
      </div>
    </div>
  );
}
