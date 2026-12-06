import { useEffect, useMemo, useState } from 'react';
import { Film, Heart, Music, Play, Search, Tv2 } from 'lucide-react';
import { apiFetch, buildThumbnailUrl } from '../services/api';
import type { MediaItem, PlaybackQueueItem } from '../types/zy';

interface FavoriteSeries {
  id: number;
  title: string;
  overview: string;
  year: number | null;
  episode_count: number;
  first_media_file_id?: number;
  thumbnail_path?: string;
}

interface FavoriteAlbum {
  album_key: string;
  title: string;
  artist: string;
  tracks: MediaItem[];
}

interface FavoritesResponse {
  videos: MediaItem[];
  music: MediaItem[];
  series: FavoriteSeries[];
  albums: FavoriteAlbum[];
}

interface FavoritesPageProps {
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
}

function titleOf(item: MediaItem): string {
  return item.movie_title || item.episode_title ||
    item.file_name?.replace(/\.[^.]+$/, '') || 'Contenido multimedia';
}

function queueOf(items: MediaItem[]): PlaybackQueueItem[] {
  return items.map((item) => ({
    id: item.id,
    title: titleOf(item),
    thumbnail_path: item.thumbnail_path,
    media_type: item.media_type,
  }));
}

function orderAlbumTracks(items: MediaItem[]): MediaItem[] {
  return [...items].sort((a, b) => {
    const getTrack = (item: MediaItem) => {
      try {
        const tags = JSON.parse(item.metadata_json || '{}') as Record<string, string>;
        return Number((tags.track || '').split('/')[0].replace(/[^0-9]/g, '')) || Number.MAX_SAFE_INTEGER;
      } catch {
        return Number.MAX_SAFE_INTEGER;
      }
    };
    return getTrack(a) - getTrack(b) || a.file_name.localeCompare(b.file_name);
  });
}


function musicTitle(item: MediaItem): string {
  try {
    const tags = JSON.parse(item.metadata_json || '{}') as Record<string, string>;
    return tags.title || item.file_name.replace(/\.[^.]+$/, '');
  } catch {
    return item.file_name.replace(/\.[^.]+$/, '');
  }
}

export function FavoritesPage({ onPlayMedia }: FavoritesPageProps) {
  const [data, setData] = useState<FavoritesResponse>({ videos: [], music: [], series: [], albums: [] });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'videos' | 'music'>('videos');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadFavorites() {
    setLoading(true);
    try {
      const result = await apiFetch<FavoritesResponse>('/api/user/favorites');
      setData(result);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los favoritos');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFavorites();
    const refresh = () => void loadFavorites();
    window.addEventListener('zy:favorites-changed', refresh);
    return () => window.removeEventListener('zy:favorites-changed', refresh);
  }, []);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const videos = useMemo(() => data.videos.filter((item) =>
    !normalizedQuery || [titleOf(item), item.file_name, item.series_title || '', item.library_name || '']
      .join(' ').toLocaleLowerCase().includes(normalizedQuery)
  ), [data.videos, normalizedQuery]);
  const music = useMemo(() => data.music.filter((item) =>
    !normalizedQuery || [musicTitle(item), item.file_name, item.metadata_json || '']
      .join(' ').toLocaleLowerCase().includes(normalizedQuery)
  ), [data.music, normalizedQuery]);
  const series = useMemo(() => data.series.filter((item) =>
    !normalizedQuery || [item.title, item.overview || ''].join(' ').toLocaleLowerCase().includes(normalizedQuery)
  ), [data.series, normalizedQuery]);
  const albums = useMemo(() => data.albums.filter((item) =>
    !normalizedQuery || [item.title, item.artist].join(' ').toLocaleLowerCase().includes(normalizedQuery)
  ), [data.albums, normalizedQuery]);

  async function removeFavorite(item: MediaItem) {
    await apiFetch('/api/user/favorites', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'media', targetId: item.id }),
    });
    await loadFavorites();
  }

  async function removeSeries(item: FavoriteSeries) {
    await apiFetch('/api/user/favorites', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'series', targetId: item.id }),
    });
    await loadFavorites();
  }

  async function removeAlbum(album: FavoriteAlbum) {
    await apiFetch('/api/user/favorite-albums', {
      method: 'POST',
      body: JSON.stringify({ albumKey: album.album_key, title: album.title, artist: album.artist }),
    });
    await loadFavorites();
  }

  if (loading) {
    return <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
      {[1, 2, 3, 4, 5].map((item) => <div key={item} className="h-48 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />)}
    </div>;
  }

  if (error) {
    return <div role="alert" className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300">{error}</div>;
  }

  const totalVideos = data.videos.length + data.series.length;
  const totalMusic = data.music.length + data.albums.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Mis favoritos</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Tu colección personal, guardada en tu cuenta</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar en favoritos..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-sm" />
        </div>
      </div>

      <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
        <button type="button" onClick={() => setCategory('videos')} aria-pressed={category === 'videos'}
          className={'inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ' + (category === 'videos' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300')}>
          <Film className="w-4 h-4" /> Favoritos de videos <span className="text-xs opacity-75">{totalVideos}</span>
        </button>
        <button type="button" onClick={() => setCategory('music')} aria-pressed={category === 'music'}
          className={'inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ' + (category === 'music' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300')}>
          <Music className="w-4 h-4" /> Favoritos de música <span className="text-xs opacity-75">{totalMusic}</span>
        </button>
      </div>

      {category === 'videos' && (
        <div className="space-y-6">
          {videos.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Películas y vídeos</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {videos.map((item) => (
                  <article key={item.id} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                    <button type="button" onClick={() => onPlayMedia(item.id, queueOf(videos))}
                      className="group relative block w-full aspect-video bg-slate-900 text-left">
                      {item.thumbnail_path ? <img src={buildThumbnailUrl(item.id)} alt={titleOf(item)} loading="lazy" className="w-full h-full object-cover" /> : <Film className="w-8 h-8 m-auto text-blue-400/70" />}
                      <span className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 group-hover:opacity-100"><Play className="w-8 h-8 text-white fill-current" /></span>
                    </button>
                    <div className="p-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate text-slate-900 dark:text-white">{titleOf(item)}</p>
                        {item.movie_overview && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{item.movie_overview}</p>}
                      </div>
                      <button type="button" onClick={() => void removeFavorite(item)} aria-label="Quitar de favoritos"
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 shrink-0"><Heart className="w-4 h-4 fill-current" /></button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
          {series.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Series</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {series.map((item) => (
                  <article key={item.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-4 space-y-3">
                    <div className="h-24 rounded-lg bg-blue-950/40 flex items-center justify-center">{item.first_media_file_id ? <img src={buildThumbnailUrl(item.first_media_file_id)} alt={item.title} className="w-full h-full object-cover rounded-lg" /> : <Tv2 className="w-8 h-8 text-blue-300" />}</div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm truncate text-slate-900 dark:text-white">{item.title}</p>
                        <p className="text-xs text-slate-500">{item.episode_count} episodios</p>
                        {item.overview && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{item.overview}</p>}
                      </div>
                      <button type="button" onClick={() => void removeSeries(item)} aria-label="Quitar serie de favoritos" className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg"><Heart className="w-4 h-4 fill-current" /></button>
                    </div>
                    <button type="button" disabled={!item.first_media_file_id} onClick={() => item.first_media_file_id && onPlayMedia(item.first_media_file_id)}
                      className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium">Reproducir serie</button>
                  </article>
                ))}
              </div>
            </section>
          )}
          {videos.length === 0 && series.length === 0 && <EmptyFavorites />}
        </div>
      )}

      {category === 'music' && (
        <div className="space-y-6">
          {albums.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Álbumes</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {albums.map((album) => {
                  const orderedTracks = orderAlbumTracks(album.tracks);
                  const cover = orderedTracks.find((track) => Boolean(track.thumbnail_path)) || orderedTracks[0];
                  const queue = queueOf(orderedTracks);
                  return (
                    <article key={album.album_key} className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                      <button type="button" onClick={() => orderedTracks[0] && onPlayMedia(orderedTracks[0].id, queue)}
                        className="group relative block w-full aspect-square bg-gradient-to-br from-violet-950 to-blue-950">
                        {cover?.thumbnail_path && <img src={buildThumbnailUrl(cover.id)} alt={album.title} loading="lazy" className="w-full h-full object-cover" />}
                        <span className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 group-hover:opacity-100"><Play className="w-8 h-8 text-white fill-current" /></span>
                      </button>
                      <div className="p-3 flex items-start justify-between gap-2">
                        <div className="min-w-0"><p className="text-sm font-semibold truncate text-slate-900 dark:text-white">{album.title}</p><p className="text-xs text-slate-500 truncate">{album.artist} · {album.tracks.length} pistas</p></div>
                        <button type="button" onClick={() => void removeAlbum(album)} aria-label="Quitar álbum de favoritos" className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg"><Heart className="w-4 h-4 fill-current" /></button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
          {music.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Canciones</h2>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                {music.map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <button type="button" onClick={() => onPlayMedia(item.id, queueOf(music))} className="min-w-0 flex items-center gap-3 text-left">
                      <div className="w-11 h-11 rounded-lg bg-violet-950/50 overflow-hidden shrink-0">{item.thumbnail_path && <img src={buildThumbnailUrl(item.id)} alt="" className="w-full h-full object-cover" />}</div>
                      <span className="min-w-0"><span className="block text-sm font-medium text-slate-900 dark:text-white truncate">{musicTitle(item)}</span><span className="block text-xs text-slate-500">{item.file_name}</span></span>
                    </button>
                    <button type="button" onClick={() => void removeFavorite(item)} aria-label="Quitar canción de favoritos" className="p-2 text-rose-500 hover:bg-rose-500/10 rounded-lg"><Heart className="w-4 h-4 fill-current" /></button>
                  </div>
                ))}
              </div>
            </section>
          )}
          {albums.length === 0 && music.length === 0 && <EmptyFavorites />}
        </div>
      )}
    </div>
  );
}

function EmptyFavorites() {
  return <div className="p-10 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500">Todavía no has añadido elementos a esta categoría de favoritos.</div>;
}
