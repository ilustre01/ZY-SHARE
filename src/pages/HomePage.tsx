import { useEffect, useRef, useState } from 'react';
import { Play, Tv, FolderPlus, Film, Music, Video, ArrowRight, Megaphone, Heart, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch, buildPosterUrl, buildThumbnailUrl } from '../services/api';
import type { AppSection, MediaItem, PlaybackQueueItem } from '../types/zy';
import { formatDuration } from '../utils/formatters';

interface HomeCatalogResponse {
  recentCatalogItems: Array<{
    item_type: 'movie' | 'series';
    item_id: number;
    media_file_id: number;
    title: string;
    year: number | null;
    added_at: string;
  }>;
  recentlyPlayedMusicVideos: MediaItem[];
  continueWatching: Array<{
    position_sec: number;
    duration_sec: number;
    media_file_id: number;
    file_name: string;
    media_type: string;
    thumbnail_path: string;
    movie_title?: string;
    episode_title?: string;
    season_number?: number;
    episode_number?: number;
    series_title?: string;
  }>;
  recentlyAdded: MediaItem[];
  mostPlayed: MediaItem[];
  favorites: Array<{
    target_type: string;
    target_id: number;
    media_file_id?: number;
    file_name?: string;
    media_type?: string;
    thumbnail_path?: string;
    movie_title?: string;
    series_title?: string;
  }>;
  myList: Array<{
    target_type: string;
    target_id: number;
    media_file_id?: number;
    file_name?: string;
    media_type?: string;
    thumbnail_path?: string;
    movie_title?: string;
    series_title?: string;
  }>;
  recommendations: MediaItem[];
  sectionErrors?: string[];
}

interface HomePageProps {
  isAdmin: boolean;
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  onNavigate: (section: AppSection) => void;
}

export function HomePage({ isAdmin, onPlayMedia, onNavigate }: HomePageProps) {
  const [data, setData] = useState<HomeCatalogResponse | null>(null);
  const [announcements, setAnnouncements] = useState<Array<{ id: number; title: string; message: string; created_at: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [favoriteMediaIds, setFavoriteMediaIds] = useState<Set<number>>(new Set());

  async function loadHomeCatalog(initial = false) {
    if (initial) setLoading(true);
    try {
      const response = await apiFetch<Partial<HomeCatalogResponse>>('/api/catalog/home');
      setData({
        recentCatalogItems: Array.isArray(response.recentCatalogItems) ? response.recentCatalogItems : [],
        recentlyPlayedMusicVideos: Array.isArray(response.recentlyPlayedMusicVideos) ? response.recentlyPlayedMusicVideos : [],
        continueWatching: Array.isArray(response.continueWatching) ? response.continueWatching : [],
        recentlyAdded: Array.isArray(response.recentlyAdded) ? response.recentlyAdded : [],
        mostPlayed: Array.isArray(response.mostPlayed) ? response.mostPlayed : [],
        favorites: Array.isArray(response.favorites) ? response.favorites : [],
        myList: Array.isArray(response.myList) ? response.myList : [],
        recommendations: Array.isArray(response.recommendations) ? response.recommendations : [],
        sectionErrors: Array.isArray(response.sectionErrors) ? response.sectionErrors : [],
      });
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar Inicio');
    } finally {
      setLoading(false);
    }
  }

  async function loadFavoriteIds() {
    try {
      const favorites = await apiFetch<{ videos: Array<{ id: number }>; music: Array<{ id: number }> }>('/api/user/favorites');
      setFavoriteMediaIds(new Set([...(favorites.videos || []), ...(favorites.music || [])].map((item) => item.id)));
    } catch {
      setFavoriteMediaIds(new Set());
    }
  }

  async function toggleMediaFavorite(mediaId: number) {
    try {
      const result = await apiFetch<{ active: boolean }>('/api/user/favorites', {
        method: 'POST',
        body: JSON.stringify({ targetType: 'media', targetId: mediaId }),
      });
      setFavoriteMediaIds((previous) => {
        const next = new Set(previous);
        if (result.active) next.add(mediaId);
        else next.delete(mediaId);
        return next;
      });
      window.dispatchEvent(new Event('zy:favorites-changed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el favorito');
    }
  }

  useEffect(() => {
    void loadHomeCatalog(true);
    void loadFavoriteIds();
    apiFetch<{ announcements: Array<{ id: number; title: string; message: string; created_at: string }> }>('/api/announcements')
      .then((res) => setAnnouncements(Array.isArray(res.announcements) ? res.announcements : []))
      .catch(() => setAnnouncements([]));
    const refreshFavorites = () => {
      void loadHomeCatalog(false);
      void loadFavoriteIds();
    };
    const refreshPlaybackHistory = () => { void loadHomeCatalog(false); };
    window.addEventListener('zy:favorites-changed', refreshFavorites);
    window.addEventListener('zy:playback-history-changed', refreshPlaybackHistory);
    return () => {
      window.removeEventListener('zy:favorites-changed', refreshFavorites);
      window.removeEventListener('zy:playback-history-changed', refreshPlaybackHistory);
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div role="alert" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
        <p>{error}</p>
        <button type="button" onClick={() => void loadHomeCatalog(true)}
          className="rounded-lg border border-current px-3 py-2 text-xs font-semibold hover:bg-black/5">
          Reintentar cargar Inicio
        </button>
      </div>
    );
  }

  const hasMedia =
    (data?.recentCatalogItems.length || 0) > 0 || (data?.recentlyAdded.length || 0) > 0 || (data?.continueWatching.length || 0) > 0 ||
    (data?.recentlyPlayedMusicVideos.length || 0) > 0 ||
    (data?.recommendations.length || 0) > 0 || (data?.mostPlayed.length || 0) > 0;
  const recentByCategory = new Map<string, MediaItem[]>();
  for (const item of data?.recentlyAdded || []) {
    if (item.media_type !== 'music' && item.media_type !== 'video') continue;
    const category = item.library_category || (item.media_type === 'music' ? 'Música' : 'Vídeos');
    const group = recentByCategory.get(category) || [];
    group.push(item);
    recentByCategory.set(category, group);
  }

  return (
    <div className="space-y-10">
      {error && data && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          No se pudieron actualizar algunos datos de Inicio. Se conserva el contenido cargado anteriormente.
          <button type="button" onClick={() => void loadHomeCatalog(false)} className="ml-2 underline">Reintentar</button>
        </div>
      )}
      {data && (data.sectionErrors?.length || 0) > 0 && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Algunas secciones no están disponibles: {data.sectionErrors!.join(', ')}. El resto de Inicio se ha cargado; los detalles están registrados en el servidor.
        </div>
      )}
      {announcements.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-blue-500" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Anuncios del administrador</h2>
          </div>
          {announcements.map((announcement) => (
            <article key={announcement.id} className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/25 space-y-1">
              <h3 className="font-semibold text-sm text-slate-900 dark:text-white">{announcement.title}</h3>
              <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{announcement.message}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{announcement.created_at}</p>
            </article>
          ))}
        </section>
      )}
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-[#0B1120] min-h-[260px] flex items-end">
        <img
          src="/src/assets/images/zy_cinema_backdrop_1796280615356.jpg"
          alt="ZY SHARE Centro Multimedia Privado"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#060913]/95 via-[#060913]/70 to-transparent" />
        <div className="relative z-10 p-6 sm:p-10 max-w-2xl space-y-4">
          <p className="text-xs font-medium text-blue-400">
            ZY SHARE PRIVATE MEDIA SERVER · ZY INTERTECHNOLOGY
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight [text-wrap:balance]">
            {hasMedia
              ? 'Tu biblioteca multimedia privada lista para reproducir.'
              : 'Conecta tus carpetas locales y listas de televisión.'}
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            {hasMedia
              ? 'Reproducción directa en red local, guardado automático de progreso y televisión en vivo M3U/M3U8.'
              : 'Agrega una carpeta de películas, series, música o vídeos desde tu computadora, o importa una lista M3U en ZY LIVE TV.'}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('libraries')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-4 h-4" />
                <span>Administrar bibliotecas</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('livetv')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Tv className="w-4 h-4" />
              <span>Abrir ZY LIVE TV</span>
            </button>
          </div>
        </div>
      </section>

      {!hasMedia && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              1. Agrega tus carpetas locales
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Autoriza directorios reales de tu disco duro para Películas, Series, Música o Vídeos musicales.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('libraries')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline pt-1"
              >
                <span>Ir a Bibliotecas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              2. Importa canales en ZY LIVE TV
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Carga tus propias listas M3U/M3U8 por URL, archivo o texto pegado para ver televisión en vivo.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('playlists')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline pt-1"
              >
                <span>Gestionar listas M3U</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              3. Conecta otros dispositivos
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Consulta tu dirección IP local real en el panel de Red para abrir ZY SHARE desde Android, PC o Smart TV.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('network')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline pt-1"
              >
                <span>Ver direcciones de red</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </section>
      )}

      {data && data.recentlyPlayedMusicVideos.length > 0 && (
        <MediaRowSection
          title="Reproducido recientemente · Música y videoclips"
          items={data.recentlyPlayedMusicVideos}
          onPlayMedia={onPlayMedia}
          favoriteMediaIds={favoriteMediaIds}
          onToggleFavorite={toggleMediaFavorite}
        />
      )}

      {/* Continue Watching */}
      {data && data.continueWatching.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Continuar viendo
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {data.continueWatching.map((item) => {
              const title =
                item.movie_title ||
                (item.series_title
                  ? `${item.series_title} · T${item.season_number}E${item.episode_number}`
                  : item.file_name);
              const pct =
                item.duration_sec > 0
                  ? Math.min(100, Math.round((item.position_sec / item.duration_sec) * 100))
                  : 0;

              return (
                <article key={item.media_file_id} className="group relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
                  <button
                    type="button"
                    onClick={() => onPlayMedia(item.media_file_id, data.continueWatching.map((entry) => ({ id: entry.media_file_id, title: entry.movie_title || entry.episode_title || entry.file_name, thumbnail_path: entry.thumbnail_path, media_type: entry.media_type as MediaItem['media_type'] })))}
                    className="block w-full text-left"
                  >
                    <div className="relative aspect-video bg-slate-900 overflow-hidden">
                      {item.thumbnail_path ? (
                        <img src={buildThumbnailUrl(item.media_file_id)} alt={title} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-900 to-blue-950/60"><Film className="w-8 h-8 text-blue-400/70" /></div>
                      )}
                      <div className="absolute inset-0 bg-black/25 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <span className="p-3 rounded-full bg-blue-600 text-white shadow-lg"><Play className="w-5 h-5 fill-current" /></span>
                      </div>
                      <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20"><div className="h-full bg-blue-500" style={{ width: `${pct}%` }} /></div>
                    </div>
                    <div className="p-3 pr-12">
                      <p className="font-medium text-sm text-slate-900 dark:text-white truncate">{title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">{formatDuration(item.position_sec)} / {formatDuration(item.duration_sec)}</p>
                    </div>
                  </button>
                  <button type="button" onClick={() => void toggleMediaFavorite(item.media_file_id)}
                    aria-label={favoriteMediaIds.has(item.media_file_id) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                    className={'absolute right-2 bottom-2 p-2 rounded-lg ' + (favoriteMediaIds.has(item.media_file_id) ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                    <Heart className={'w-4 h-4 ' + (favoriteMediaIds.has(item.media_file_id) ? 'fill-current' : '')} />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {data && data.recentCatalogItems.length > 0 && (
        <RecentCatalogSection
          items={data.recentCatalogItems}
          onPlayMedia={onPlayMedia}
          onNavigate={onNavigate}
        />
      )}

      {/* Other recent library media: music and personal videos. Photos are intentionally excluded. */}
      {/* Recently Added, grouped by each enabled library category */}
      {Array.from(recentByCategory.entries()).map(([category, items]) => (
        <MediaRowSection
          key={category}
          title={`Novedades · ${category}`}
          items={items}
          onPlayMedia={onPlayMedia}
          favoriteMediaIds={favoriteMediaIds}
          onToggleFavorite={toggleMediaFavorite}
        />
      ))}

      {/* Most Played */}
      {data && data.mostPlayed.length > 0 && (
        <MediaRowSection
          title="Más reproducidas"
          items={data.mostPlayed}
          onPlayMedia={onPlayMedia}
          favoriteMediaIds={favoriteMediaIds}
          onToggleFavorite={toggleMediaFavorite}
        />
      )}

      {/* Favorites */}
      {data && data.favorites.filter((f) => f.media_file_id).length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Favoritos
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {data.favorites
              .filter((f) => f.media_file_id)
              .map((fav) => {
                const title = fav.movie_title || fav.series_title || fav.file_name || 'Elemento';
                return (
                  <button
                    key={`${fav.target_type}-${fav.target_id}`}
                    type="button"
                    onClick={() => onPlayMedia(fav.media_file_id!)}
                    className="group text-left rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors"
                  >
                    <div className="aspect-video bg-slate-900 flex items-center justify-center">
                      {fav.thumbnail_path ? (
                        <img
                          src={buildThumbnailUrl(fav.media_file_id!)}
                          alt={title}
                        loading="lazy"
                        decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-7 h-7 text-slate-500" />
                      )}
                    </div>
                    <div className="p-3">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{title}</p>
                    </div>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {/* My List */}
      {data && data.myList.filter((m) => m.media_file_id).length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Mi lista
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {data.myList
              .filter((m) => m.media_file_id)
              .map((item) => {
                const title = item.movie_title || item.series_title || item.file_name || 'Elemento';
                return (
                  <button
                    key={`${item.target_type}-${item.target_id}`}
                    type="button"
                    onClick={() => onPlayMedia(item.media_file_id!)}
                    className="group text-left rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors"
                  >
                    <div className="aspect-video bg-slate-900 flex items-center justify-center">
                      {item.thumbnail_path ? (
                        <img
                          src={buildThumbnailUrl(item.media_file_id!)}
                          alt={title}
                        loading="lazy"
                        decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-7 h-7 text-slate-500" />
                      )}
                    </div>
                    <div className="p-3">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{title}</p>
                    </div>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {/* Library-based recommendations */}
      {data && data.recommendations.length > 0 && (
        <MediaRowSection
          title="Recomendado de tus bibliotecas"
          items={data.recommendations}
          onPlayMedia={onPlayMedia}
          favoriteMediaIds={favoriteMediaIds}
          onToggleFavorite={toggleMediaFavorite}
        />
      )}
    </div>
  );
}

function RecentCatalogSection({
  items,
  onPlayMedia,
  onNavigate,
}: {
  items: HomeCatalogResponse['recentCatalogItems'];
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  onNavigate: (section: AppSection) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const scroll = (direction: -1 | 1) => {
    const track = trackRef.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth, behavior: 'smooth' });
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Recién agregados</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Películas y series incorporadas recientemente</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => scroll(-1)} aria-label="Ver contenido anterior"
            className="rounded-full border border-slate-200 bg-white p-2 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => scroll(1)} aria-label="Ver contenido siguiente"
            className="rounded-full border border-slate-200 bg-white p-2 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div ref={trackRef} className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => (
          <article key={`${item.item_type}-${item.item_id}`}
            className="group min-w-0 shrink-0 basis-[calc((100%-0.75rem)/2)] snap-start sm:basis-[calc((100%-2rem)/3)] lg:basis-[calc((100%-4rem)/5)]">
            <button type="button"
              onClick={() => item.item_type === 'movie'
                ? onPlayMedia(item.media_file_id, [{ id: item.media_file_id, title: item.title, media_type: 'movie' }])
                : onNavigate('series')}
              className="block w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition-colors hover:border-blue-500/60 dark:border-slate-800 dark:bg-[#0B1120]">
              <div className="relative aspect-[2/3] overflow-hidden bg-gradient-to-br from-blue-950 via-slate-900 to-violet-950">
                <img src={buildPosterUrl(item.item_type, item.item_id)} alt={item.title}
                  loading="lazy" decoding="async"
                  onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                <span className="absolute left-2 top-2 rounded-md bg-black/70 px-2 py-1 text-[10px] font-semibold text-white">
                  {item.item_type === 'movie' ? 'PELÍCULA' : 'SERIE'}
                </span>
              </div>
              <div className="space-y-1 p-3">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{item.title}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{item.year || 'Año no disponible'}</p>
              </div>
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

function MediaRowSection({
  title,
  items,
  onPlayMedia,
  favoriteMediaIds,
  onToggleFavorite,
}: {
  title: string;
  items: MediaItem[];
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  favoriteMediaIds: Set<number>;
  onToggleFavorite: (mediaId: number) => Promise<void>;
}) {
  return (
    <section className="space-y-4">
      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">{title}</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {items.map((item) => {
          const mediaId = item.media_file_id || item.id;
          let tags: Record<string, string> = {};
          try { tags = JSON.parse(item.metadata_json || '{}') as Record<string, string>; } catch { /* filename fallback */ }
          const displayTitle = item.movie_title ||
            (item.series_title
              ? item.series_title + ' · T' + item.season_number + 'E' + item.episode_number
              : tags.title || item.file_name);
          const displayArtist = tags.artist || tags.album_artist || '';
          const isFavorite = favoriteMediaIds.has(mediaId);

          return (
            <article key={mediaId} className="relative group rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
              <button type="button" onClick={() => {
                const isMusicItem = item.media_type === 'music';
                const queue = items.filter((entry) => (entry.media_type === 'music') === isMusicItem && entry.media_type !== 'photo')
                  .map((entry) => ({
                    id: entry.media_file_id || entry.id,
                    title: entry.movie_title || entry.episode_title || entry.file_name,
                    thumbnail_path: entry.thumbnail_path,
                    media_type: entry.media_type,
                  }));
                onPlayMedia(mediaId, queue);
              }} className="block w-full text-left">
                <div className="relative aspect-video bg-slate-900 overflow-hidden flex items-center justify-center">
                  {item.thumbnail_path ? (
                    <img src={buildThumbnailUrl(mediaId)} alt={displayTitle} loading="lazy" decoding="async"
                      referrerPolicy="no-referrer" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                  ) : item.media_type === 'music' ? (
                    <Music className="w-8 h-8 text-violet-400/70" />
                  ) : item.media_type === 'video' ? (
                    <Video className="w-8 h-8 text-blue-400/70" />
                  ) : (
                    <Film className="w-8 h-8 text-blue-400/70" />
                  )}
                  <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <span className="p-2.5 rounded-full bg-blue-600 text-white"><Play className="w-4 h-4 fill-current" /></span>
                  </div>
                </div>
                <div className="p-3 pr-12">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{displayTitle}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                    {item.media_type === 'movie'
                      ? 'Película'
                      : item.media_type === 'episode'
                        ? 'Episodio'
                        : item.media_type === 'music'
                          ? 'Música'
                          : item.media_type === 'photo'
                            ? 'Fotografía'
                            : 'Vídeo'}
                    {displayArtist ? ' · ' + displayArtist : ''}
                    {item.duration_sec > 0 ? ' · ' + formatDuration(item.duration_sec) : ''}
                  </p>
                </div>
              </button>
              <button type="button" onClick={() => void onToggleFavorite(mediaId)}
                aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                className={'absolute right-2 bottom-2 p-2 rounded-lg ' + (isFavorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                <Heart className={'w-4 h-4 ' + (isFavorite ? 'fill-current' : '')} />
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
