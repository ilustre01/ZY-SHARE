import { useEffect, useRef, useState, type FormEvent } from 'react';
import Hls from 'hls.js';
import {
  Tv,
  Heart,
  Search,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Plus,
  RefreshCw,
  Trash2,
  Shield,
  Radio,
  Upload,
  Link2,
  FileText,
  Sliders,
  Play,
} from 'lucide-react';
import { apiFetch, buildHlsProxyUrl } from '../services/api';
import type { PlaylistRecord, TVCategory, TVChannel } from '../types/zy';

interface LiveTvPageProps {
  mode: 'livetv' | 'playlists' | 'channels';
  isAdmin: boolean;
  onNavigateMode: (next: 'livetv' | 'playlists' | 'channels') => void;
}

export function LiveTvPage({ mode, isAdmin, onNavigateMode }: LiveTvPageProps) {
  const [channels, setChannels] = useState<TVChannel[]>([]);
  const [recentChannels, setRecentChannels] = useState<TVChannel[]>([]);
  const [categories, setCategories] = useState<TVCategory[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [activeChannel, setActiveChannel] = useState<TVChannel | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [adminChannelSearch, setAdminChannelSearch] = useState('');
  const [adminChannelPage, setAdminChannelPage] = useState(0);
  const [streamError, setStreamError] = useState('');
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; height: number; bitrate: number }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState(-1);

  // Import Playlist State
  const [plName, setPlName] = useState('');
  const [plSourceType, setPlSourceType] = useState<'pasted' | 'url_m3u' | 'url_m3u8' | 'file_m3u' | 'file_m3u8'>('pasted');
  const [plUrl, setPlUrl] = useState('');
  const [plRawContent, setPlRawContent] = useState('');
  const [plBusy, setPlBusy] = useState(false);
  const [plMessage, setPlMessage] = useState('');
  const [plError, setPlError] = useState('');

  // Custom Category State
  const [newCategoryName, setNewCategoryName] = useState('');

  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const playerWrapperRef = useRef<HTMLDivElement>(null);

  async function loadAll() {
    setLoading(true);
    setLoadError('');
    try {
      // Load only the data required by the current view. The admin channel
      // inventory can be very large; fetching playlists there was unnecessary.
      if (mode === 'playlists') {
        const plRes = await apiFetch<{ playlists: PlaylistRecord[] }>('/api/livetv/playlists');
        setPlaylists(plRes.playlists);
      } else {
        const requests: Array<Promise<unknown>> = [
          apiFetch<{ channels: TVChannel[]; recentChannels: TVChannel[] }>(
            `/api/livetv/channels?includeInactive=${mode === 'channels' ? '1' : '0'}`
          ),
          apiFetch<{ categories: TVCategory[] }>('/api/livetv/categories'),
        ];
        const [chValue, catValue] = await Promise.all(requests);
        const chRes = chValue as { channels: TVChannel[]; recentChannels: TVChannel[] };
        const catRes = catValue as { categories: TVCategory[] };
        setChannels(chRes.channels);
        setRecentChannels(chRes.recentChannels);
        setCategories(catRes.categories);
        if (!activeChannel && chRes.channels.length > 0) {
          const firstActive = chRes.channels.find((c) => c.is_active === 1);
          if (firstActive) setActiveChannel(firstActive);
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'No se pudo cargar la información de TV.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [mode]);

  // Attach HLS.js or native playback when activeChannel changes
  useEffect(() => {
    const video = videoRef.current;
    if (mode !== 'livetv' || !video || !activeChannel) return;

    setStreamError('');
    setHlsLevels([]);
    setSelectedHlsLevel(-1);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const playbackUrl =
      activeChannel.use_proxy === 1
        ? buildHlsProxyUrl(activeChannel.id)
        : activeChannel.stream_url;

    const isHls =
      activeChannel.is_hls === 1 ||
      playbackUrl.toLowerCase().includes('.m3u8') ||
      activeChannel.use_proxy === 1;

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        // A slightly deeper buffer is more stable for regular IPTV HLS streams
        // than low-latency mode on Wi-Fi and variable home connections.
        lowLatencyMode: false,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        maxBufferHole: 0.5,
        liveSyncDurationCount: 4,
        liveMaxLatencyDurationCount: 12,
        maxLiveSyncPlaybackRate: 1.1,
        manifestLoadingTimeOut: 20_000,
        manifestLoadingMaxRetry: 5,
        manifestLoadingRetryDelay: 1_000,
        levelLoadingTimeOut: 20_000,
        levelLoadingMaxRetry: 5,
        levelLoadingRetryDelay: 1_000,
        fragLoadingTimeOut: 30_000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 1_000,
        fragLoadingMaxRetryTimeout: 15_000,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const levels = data.levels.map((l, idx) => ({
          index: idx,
          height: l.height || 0,
          bitrate: l.bitrate || 0,
        }));
        setHlsLevels(levels);
        void video.play().catch(() => {});
      });

      hls.on(Hls.Events.FRAG_LOADED, () => setStreamError(''));
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          setStreamError('Conexión inestable. ZY SHARE está intentando recuperar la transmisión...');
          hls.startLoad(-1);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          setStreamError('La transmisión no es compatible o la fuente dejó de responder.');
        }
      });

      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || !isHls) {
      video.src = playbackUrl;
      void video.play().catch(() => {});
    } else {
      setStreamError('Este navegador no soporta la reproducción directa de este flujo HLS.');
    }

    void apiFetch('/api/playback/progress', {
      method: 'POST',
      body: JSON.stringify({
        channelId: activeChannel.id,
        title: activeChannel.name,
        mode: activeChannel.use_proxy === 1 ? 'Proxy HLS' : 'Directo HLS',
      }),
    }).catch(() => {});

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      void apiFetch('/api/playback/stop', {
        method: 'POST',
        body: JSON.stringify({ itemType: 'livetv', itemId: activeChannel.id }),
      }).catch(() => {});
    };
  }, [activeChannel?.id, activeChannel?.use_proxy, mode]);

  function handleQualityChange(levelIndex: number) {
    setSelectedHlsLevel(levelIndex);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
  }

  const filteredChannels = channels.filter((ch) => {
    if (mode === 'livetv' && ch.is_active === 0) return false;
    if (selectedCategoryId !== null && ch.category_id !== selectedCategoryId) return false;
    if (favoritesOnly && ch.is_favorite !== 1) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      if (!ch.name.toLowerCase().includes(q) && !ch.group_title.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  function stepChannel(delta: number) {
    if (filteredChannels.length === 0) return;
    const idx = activeChannel
      ? filteredChannels.findIndex((c) => c.id === activeChannel.id)
      : -1;
    const nextIdx =
      idx === -1
        ? 0
        : (idx + delta + filteredChannels.length) % filteredChannels.length;
    setActiveChannel(filteredChannels[nextIdx]);
  }

  async function toggleChannelFavorite(channel: TVChannel) {
    const res = await apiFetch<{ active: boolean }>('/api/user/favorites', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'channel', targetId: channel.id }),
    });
    setChannels((prev) =>
      prev.map((c) => (c.id === channel.id ? { ...c, is_favorite: res.active ? 1 : 0 } : c))
    );
    if (activeChannel?.id === channel.id) {
      setActiveChannel({ ...activeChannel, is_favorite: res.active ? 1 : 0 });
    }
  }

  async function handlePlaylistSubmit(e: FormEvent) {
    e.preventDefault();
    setPlError('');
    setPlMessage('');
    setPlBusy(true);
    try {
      const res = await apiFetch<{ playlist: { name: string; channelCount: number } }>('/api/livetv/playlists', {
        method: 'POST',
        body: JSON.stringify({
          name: plName,
          sourceType: plSourceType,
          sourceUrl: plUrl,
          rawContent: plRawContent,
        }),
      });
      setPlMessage(`Lista "${res.playlist.name}" importada con ${res.playlist.channelCount} canales.`);
      setPlName('');
      setPlUrl('');
      setPlRawContent('');
      await loadAll();
    } catch (err) {
      setPlError(err instanceof Error ? err.message : 'Error al importar lista');
    } finally {
      setPlBusy(false);
    }
  }

  function handleFileImport(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setPlRawContent(text);
      if (!plName.trim()) {
        setPlName(file.name.replace(/\.(m3u8?|txt)$/i, ''));
      }
      setPlSourceType(file.name.toLowerCase().endsWith('.m3u8') ? 'file_m3u8' : 'file_m3u');
    };
    reader.readAsText(file);
  }

  async function handleRefreshPlaylist(id: number) {
    setPlError('');
    try {
      await apiFetch(`/api/livetv/playlists/${id}/refresh`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setPlError(err instanceof Error ? err.message : 'Error al actualizar');
    }
  }

  async function handleTogglePlaylist(pl: PlaylistRecord) {
    await apiFetch(`/api/livetv/playlists/${pl.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: pl.is_active !== 1 }),
    });
    await loadAll();
  }

  async function handleDeletePlaylist(id: number) {
    await apiFetch(`/api/livetv/playlists/${id}`, { method: 'DELETE' });
    await loadAll();
  }

  async function handleCreateCategory(e: FormEvent) {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    await apiFetch('/api/livetv/categories', {
      method: 'POST',
      body: JSON.stringify({ name: newCategoryName.trim() }),
    });
    setNewCategoryName('');
    await loadAll();
  }

  async function handleUpdateChannel(ch: TVChannel, patch: Record<string, unknown>) {
    await apiFetch(`/api/livetv/channels/${ch.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadAll();
  }

  // ==================== PLAYLISTS M3U/M3U8 VIEW ====================
  if (mode === 'playlists') {
    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Listas IPTV M3U y M3U8
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Importa listas por URL, archivo local o contenido pegado. ZY SHARE únicamente muestra canales reales de tus listas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateMode('livetv')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
          >
            <Tv className="w-4 h-4" />
            <span>Ir a ZY LIVE TV</span>
          </button>
        </div>

        {isAdmin && (
          <form
            onSubmit={handlePlaylistSubmit}
            className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-5"
          >
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Importar nueva lista M3U / M3U8
            </h2>

            {plError && (
              <div role="alert" className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">
                {plError}
              </div>
            )}
            {plMessage && (
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-sm text-emerald-700 dark:text-emerald-300">
                {plMessage}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="pl-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Nombre de la lista
                </label>
                <input
                  id="pl-name"
                  required
                  value={plName}
                  onChange={(e) => setPlName(e.target.value)}
                  placeholder="Ej. Canales Locales o Noticias"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Origen de la lista
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'pasted', label: 'Pegar texto', icon: FileText },
                    { id: 'url_m3u', label: 'URL M3U/M3U8', icon: Link2 },
                    { id: 'file_m3u', label: 'Archivo', icon: Upload },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPlSourceType(opt.id as typeof plSourceType)}
                      className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        plSourceType === opt.id || (opt.id === 'file_m3u' && plSourceType === 'file_m3u8') || (opt.id === 'url_m3u' && plSourceType === 'url_m3u8')
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <opt.icon className="w-3.5 h-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {(plSourceType === 'url_m3u' || plSourceType === 'url_m3u8') && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label htmlFor="pl-url" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    URL remota (HTTP / HTTPS)
                  </label>
                  <input
                    id="pl-url"
                    type="url"
                    required
                    value={plUrl}
                    onChange={(e) => setPlUrl(e.target.value)}
                    placeholder="https://ejemplo.com/lista.m3u"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="pl-kind" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Tipo de URL
                  </label>
                  <select
                    id="pl-kind"
                    value={plSourceType}
                    onChange={(e) => setPlSourceType(e.target.value as 'url_m3u' | 'url_m3u8')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                  >
                    <option value="url_m3u">Lista de canales M3U</option>
                    <option value="url_m3u8">Transmisión o lista M3U8</option>
                  </select>
                </div>
              </div>
            )}

            {(plSourceType === 'file_m3u' || plSourceType === 'file_m3u8') && (
              <div>
                <label htmlFor="pl-file" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Seleccionar archivo .m3u o .m3u8
                </label>
                <input
                  id="pl-file"
                  type="file"
                  accept=".m3u,.m3u8,text/plain"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileImport(file);
                  }}
                  className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-600 file:text-white hover:file:bg-blue-700"
                />
              </div>
            )}

            {(plSourceType === 'pasted' || plRawContent.length > 0) && (
              <div>
                <label htmlFor="pl-raw" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Contenido M3U / M3U8
                </label>
                <textarea
                  id="pl-raw"
                  rows={5}
                  value={plRawContent}
                  onChange={(e) => setPlRawContent(e.target.value)}
                  placeholder={'#EXTM3U\n#EXTINF:-1 tvg-id="canal1" group-title="Noticias",Canal Noticias\nhttps://ejemplo.com/stream.m3u8'}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs font-mono"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={plBusy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>{plBusy ? 'Importando...' : 'Importar lista'}</span>
              </button>
            </div>
          </form>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Listas registradas ({playlists.length})
            </h2>
          </div>
          {playlists.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No hay listas M3U/M3U8 importadas todavía.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {playlists.map((pl) => (
                <div key={pl.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-slate-900 dark:text-white">
                      {pl.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {pl.source_type} · {pl.channel_count} canales · {pl.is_active === 1 ? 'Activa' : 'Desactivada'} · Actualizada {pl.last_updated_at}
                    </p>
                    {pl.last_error && (
                      <p className="text-xs text-red-500 mt-1">{pl.last_error}</p>
                    )}
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePlaylist(pl)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {pl.is_active === 1 ? 'Desactivar' : 'Activar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRefreshPlaylist(pl.id)}
                        aria-label={`Actualizar ${pl.name}`}
                        className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePlaylist(pl.id)}
                        aria-label={`Eliminar ${pl.name}`}
                        className="p-2 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // The administrator can browse the complete inventory, including disabled and unpublished channels.
  const adminFilteredChannels = channels.filter((channel) => {
    const query = adminChannelSearch.trim().toLocaleLowerCase();
    const searchable = `${channel.name} ${channel.group_title || ''} ${channel.playlist_name || ''} ${channel.category_name || ''}`.toLocaleLowerCase();
    return !query || searchable.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').includes(query.normalize('NFD').replace(/[\\u0300-\\u036f]/g, ''));
  });
  const adminPageSize = 100;
  const adminPageCount = Math.max(1, Math.ceil(adminFilteredChannels.length / adminPageSize));
  const adminVisibleChannels = adminFilteredChannels.slice(adminChannelPage * adminPageSize, (adminChannelPage + 1) * adminPageSize);

  // ==================== CHANNELS & CATEGORIES ADMIN VIEW ====================
  if (mode === 'channels') {
    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Administración de Canales y Categorías
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Organiza categorías personalizadas, activa el proxy HLS seguro por canal y habilita o deshabilita señales.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateMode('livetv')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
          >
            <Tv className="w-4 h-4" />
            <span>Ver ZY LIVE TV</span>
          </button>
        </div>

        {loadError && (
          <div role="alert" className="p-4 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
            <span>No se pudo cargar el panel de canales: {loadError}</span>
            <button type="button" onClick={() => void loadAll()} className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 font-medium">Reintentar</button>
          </div>
        )}

        {loading && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-sm text-slate-500">Cargando inventario de canales…</div>
        )}

        <div className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/20 p-4 space-y-2">
          <label htmlFor="admin-tv-channel-search" className="block text-sm font-semibold text-slate-900 dark:text-white">
            Buscar canales de TV
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="admin-tv-channel-search"
              type="search"
              value={adminChannelSearch}
              onChange={(e) => { setAdminChannelSearch(e.target.value); setAdminChannelPage(0); }}
              placeholder="Escribe el nombre del canal, grupo, categoría o lista..."
              aria-label="Buscar canales por nombre, grupo, categoría o lista"
              autoComplete="off"
              className="w-full pl-9 pr-24 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {adminChannelSearch && (
              <button
                type="button"
                onClick={() => { setAdminChannelSearch(''); setAdminChannelPage(0); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Limpiar
              </button>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {adminFilteredChannels.length.toLocaleString()} resultados. La búsqueda revisa todos los canales, no solo la página visible.
          </p>
        </div>

        {isAdmin && (
          <form onSubmit={handleCreateCategory} className="flex flex-wrap items-end gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
            <div className="flex-1 min-w-[220px]">
              <label htmlFor="new-tv-cat" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nueva categoría personalizada
              </label>
              <input
                id="new-tv-cat"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Ej. Regionales, Cine Clásico"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
            >
              Crear categoría
            </button>
          </form>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden">
          <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Inventario completo de canales</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{adminFilteredChannels.length.toLocaleString()} canales · se muestran {adminVisibleChannels.length} por página</p>
            </div>

          </div>
          <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Canal</th>
                <th className="py-3 px-4 font-medium">Categoría</th>
                <th className="py-3 px-4 font-medium">Lista</th>
                <th className="py-3 px-4 font-medium">Proxy HLS</th>
                <th className="py-3 px-4 font-medium">Estado</th>
                <th className="py-3 px-4 font-medium">Visible para usuarios</th>
                <th className="py-3 px-4 font-medium text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {adminFilteredChannels.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    No hay canales registrados. Importa primero una lista M3U/M3U8.
                  </td>
                </tr>
              ) : (
                adminVisibleChannels.map((ch) => (
                  <tr key={ch.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">{ch.name}</td>
                    <td className="py-3 px-4">
                      {isAdmin ? (
                        <select
                          aria-label={`Categoría de ${ch.name}`}
                          value={ch.category_id ?? ''}
                          onChange={(e) =>
                            void handleUpdateChannel(ch, { categoryId: Number(e.target.value) })
                          }
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs"
                        >
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        ch.category_name || ch.group_title
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">{ch.playlist_name}</td>
                    <td className="py-3 px-4">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateChannel(ch, { useProxy: ch.use_proxy !== 1 })}
                          className={`px-2.5 py-1 rounded text-xs font-medium ${
                            ch.use_proxy === 1
                              ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {ch.use_proxy === 1 ? 'Proxy activo' : 'Directo'}
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateChannel(ch, { isActive: ch.is_active !== 1 })}
                          className={`px-2.5 py-1 rounded text-xs font-medium ${
                            ch.is_active === 1
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500'
                          }`}
                        >
                          {ch.is_active === 1 ? 'Activo' : 'Oculto'}
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateChannel(ch, { isPublished: ch.is_published !== 1 })}
                          className={`px-2.5 py-1 rounded text-xs font-medium ${
                            ch.is_published === 1
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          }`}
                          title={ch.is_published === 1 ? 'Ocultar este canal a los usuarios' : 'Publicar este canal para los usuarios'}
                        >
                          {ch.is_published === 1 ? 'Publicado' : 'Solo administrador'}
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {isAdmin && (
                        <>
                        <button
                          type="button"
                          onClick={() => { setActiveChannel(ch); onNavigateMode('livetv'); }}
                          title={`Reproducir ${ch.name} en el panel de TV`}
                          aria-label={`Reproducir canal ${ch.name}`}
                          className="p-1.5 rounded text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/livetv/channels/${ch.id}`, { method: 'DELETE' });
                            await loadAll();
                          }}
                          aria-label={`Eliminar canal ${ch.name}`}
                          className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
          {adminPageCount > 1 && (
            <div className="px-4 py-3 flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
              <span className="text-xs text-slate-500 dark:text-slate-400">Página {adminChannelPage + 1} de {adminPageCount}</span>
              <div className="flex gap-2">
                <button type="button" disabled={adminChannelPage === 0} onClick={() => setAdminChannelPage((page) => Math.max(0, page - 1))} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs disabled:opacity-40">Anterior</button>
                <button type="button" disabled={adminChannelPage + 1 >= adminPageCount} onClick={() => setAdminChannelPage((page) => Math.min(adminPageCount - 1, page + 1))} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs disabled:opacity-40">Siguiente</button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== MAIN ZY LIVE TV PLAYER & GUIDE ====================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">ZY LIVE TV</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {channels.length} canales disponibles · Reproductor HLS y guía en tiempo real
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigateMode('playlists')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800/70"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Listas M3U/M3U8</span>
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigateMode('channels')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800/70"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Gestionar canales</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="h-96 rounded-2xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
      ) : channels.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 relative min-h-[240px]">
            <img
              src="/src/assets/images/zy_livetv_standby_1796280616159.jpg"
              alt="Estudio ZY LIVE TV"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
          </div>
          <div className="lg:col-span-6 p-8 flex flex-col justify-center space-y-4">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Sin canales importados todavía
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {isAdmin
                ? 'Importa una lista M3U o una transmisión HLS M3U8 para comenzar a ver televisión en vivo. Las listas externas requieren conectividad a Internet en el servidor o cliente.'
                : 'Todavía no hay canales publicados. El administrador del servidor agregará los canales disponibles para los usuarios.'}
            </p>
            {isAdmin && (
              <div>
                <button
                  type="button"
                  onClick={() => onNavigateMode('playlists')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  <Plus className="w-4 h-4" />
                  <span>Importar lista M3U/M3U8</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Player Column */}
          <div className="lg:col-span-8 space-y-4">
            <div
              ref={playerWrapperRef}
              className="relative aspect-video rounded-2xl overflow-hidden bg-black border border-slate-800"
            >
              <video
                ref={videoRef}
                controls
                playsInline
                preload="auto"
                className="w-full h-full object-contain"
              />
              {streamError && (
                <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <Radio className="w-8 h-8 text-amber-400" />
                  <p className="text-sm text-slate-200 max-w-md">{streamError}</p>
                  {isAdmin && activeChannel && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleUpdateChannel(activeChannel, {
                          useProxy: activeChannel.use_proxy !== 1,
                        }).then(() =>
                          setActiveChannel({
                            ...activeChannel,
                            use_proxy: activeChannel.use_proxy === 1 ? 0 : 1,
                          })
                        )
                      }
                      className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                    >
                      {activeChannel.use_proxy === 1
                        ? 'Probar reproducción directa'
                        : 'Activar Proxy HLS Seguro'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeChannel && (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  {activeChannel.tvg_logo ? (
                    <img
                      src={activeChannel.tvg_logo}
                      alt={activeChannel.name}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-lg object-contain bg-slate-900 p-1 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-blue-600/15 text-blue-500 flex items-center justify-center shrink-0">
                      <Tv className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white truncate">
                      {activeChannel.name}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {activeChannel.category_name || activeChannel.group_title}
                      {' · '}
                      {activeChannel.use_proxy === 1 ? 'Proxy HLS seguro' : 'Reproducción directa'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {hlsLevels.length > 1 && (
                    <select
                      aria-label="Calidad de transmisión"
                      value={selectedHlsLevel}
                      onChange={(e) => handleQualityChange(Number(e.target.value))}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-xs tabular-nums"
                    >
                      <option value={-1}>Calidad automática</option>
                      {hlsLevels.map((lvl) => (
                        <option key={lvl.index} value={lvl.index}>
                          {lvl.height ? `${lvl.height}p` : `${Math.round(lvl.bitrate / 1000)} kbps`}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() => stepChannel(-1)}
                    aria-label="Canal anterior"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Anterior</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stepChannel(1)}
                    aria-label="Siguiente canal"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span>Siguiente</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleChannelFavorite(activeChannel)}
                    aria-label={activeChannel.is_favorite === 1 ? 'Quitar canal de favoritos' : 'Añadir canal a favoritos'}
                    className={`p-2 rounded-lg border ${
                      activeChannel.is_favorite === 1
                        ? 'border-blue-500 text-blue-500 bg-blue-500/10'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${activeChannel.is_favorite === 1 ? 'fill-current' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void playerWrapperRef.current?.requestFullscreen().catch(() => {})}
                    aria-label="Pantalla completa televisión"
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Maximize className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {recentChannels.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Últimos canales vistos
                </h3>
                <div className="flex flex-wrap gap-2">
                  {recentChannels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setActiveChannel(ch)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-xs font-medium hover:border-blue-500/50"
                    >
                      {ch.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Guide Sidebar */}
          <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] overflow-hidden flex flex-col max-h-[680px]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar canal..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060913] text-sm"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId(null);
                    setFavoritesOnly(false);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                    selectedCategoryId === null && !favoritesOnly
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setFavoritesOnly((f) => !f)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                    favoritesOnly
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Favoritos
                </button>
                {categories
                  .filter((c) => (c.channel_count || 0) > 0)
                  .map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setFavoritesOnly(false);
                        setSelectedCategoryId(cat.id);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedCategoryId === cat.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {filteredChannels.map((ch) => {
                const isSelected = activeChannel?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setActiveChannel(ch)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                      isSelected
                        ? 'bg-blue-600/10 dark:bg-blue-600/15'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {ch.tvg_logo ? (
                        <img
                          src={ch.tvg_logo}
                          alt={ch.name}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded object-contain bg-slate-900 p-0.5 shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <Tv className="w-4 h-4 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {ch.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {ch.category_name || ch.group_title}
                        </p>
                      </div>
                    </div>
                    {ch.use_proxy === 1 && (
                      <Shield className="w-3.5 h-3.5 text-blue-500 shrink-0" aria-label="Proxy activo" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
