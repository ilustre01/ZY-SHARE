import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Play,
  Film,
  Tv2,
  Music,
  Image as ImageIcon,
  Video,
  Edit3,
  ChevronLeft,
  ChevronRight,
  Search,
  FolderPlus,
  Folder,
  Heart,
  ImagePlus,
} from 'lucide-react';
import { apiFetch, buildMediaStreamUrl, buildPosterUrl, buildThumbnailUrl } from '../services/api';
import type { AppSection, MediaItem, MovieRecord, PlaybackQueueItem, SeriesRecord } from '../types/zy';
import { formatBytes, formatDuration } from '../utils/formatters';
import { MOVIE_GENRES, parseMovieGenres } from '../../shared/movieGenres.ts';
import { SERIES_GENRES, parseSeriesGenres } from '../../shared/seriesGenres.ts';
import { chunkIntoRows } from '../utils/carouselRows.ts';

interface CatalogPageProps {
  section: 'movies' | 'series' | 'music' | 'photos' | 'videos';
  isAdmin: boolean;
  searchQuery: string;
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  onNavigate: (sec: AppSection) => void;
}


interface MusicGroup {
  key: string;
  title: string;
  subtitle: string;
  year: string;
  tracks: MediaItem[];
}

function readAudioMetadata(item: MediaItem): Record<string, string> {
  try {
    const parsed = JSON.parse(item.metadata_json || '{}') as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key.toLowerCase(), String(value ?? '').trim()])
    );
  } catch {
    return {};
  }
}

function getMusicFolder(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : 'Raíz';
}

function buildMusicGroups(items: MediaItem[], mode: 'album' | 'folder'): MusicGroup[] {
  const groups = new Map<string, MusicGroup>();
  for (const track of items) {
    const tags = readAudioMetadata(track);
    const folder = getMusicFolder(track.relative_path || track.file_name);
    const album = tags.album || folder.split('/').pop() || 'Sin álbum';
    const artist = tags.album_artist || tags.albumartist || tags.artist || 'Artista desconocido';
    const useAlbumTags = mode === 'album' && Boolean(tags.album);
    const key = useAlbumTags
      ? `album:${artist.toLowerCase()}:${album.toLowerCase()}`
      : `folder:${folder.toLowerCase()}`;
    const title = useAlbumTags ? album : (mode === 'folder' ? folder : album);
    const subtitle = useAlbumTags ? artist : (tags.album ? `${artist} · ${album}` : 'Agrupado por carpeta');
    const existing = groups.get(key);
    if (existing) {
      existing.tracks.push(track);
    } else {
      groups.set(key, {
        key,
        title,
        subtitle,
        year: tags.date || tags.year || '',
        tracks: [track],
      });
    }
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      tracks: [...group.tracks].sort((a, b) => {
        const aTags = readAudioMetadata(a);
        const bTags = readAudioMetadata(b);
        const aNumber = Number((aTags.track || '').split('/')[0].replace(/[^0-9]/g, '')) || Number.MAX_SAFE_INTEGER;
        const bNumber = Number((bTags.track || '').split('/')[0].replace(/[^0-9]/g, '')) || Number.MAX_SAFE_INTEGER;
        return aNumber - bNumber || a.file_name.localeCompare(b.file_name);
      }),
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function CatalogPage({
  section,
  isAdmin,
  searchQuery,
  onPlayMedia,
  onNavigate,
}: CatalogPageProps) {
  const [movies, setMovies] = useState<MovieRecord[]>([]);
  const [seriesList, setSeriesList] = useState<SeriesRecord[]>([]);
  const [selectedSeries, setSelectedSeries] = useState<{
    series: SeriesRecord;
    seasons: Array<{ id: number; season_number: number; title: string; poster_path?: string }>;
    episodes: Array<{
      id: number;
      media_file_id: number;
      season_number: number;
      episode_number: number;
      title: string;
      duration_sec: number;
      thumbnail_path: string;
      position_sec?: number;
      is_favorite?: number;
    }>;
  } | null>(null);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [editingMovie, setEditingMovie] = useState<MovieRecord | null>(null);
  const [localFilter, setLocalFilter] = useState('');
  const [selectedMovieGenre, setSelectedMovieGenre] = useState('Todas');
  const [selectedSeriesGenre, setSelectedSeriesGenre] = useState('Todas');
  const [editingSeries, setEditingSeries] = useState<SeriesRecord | null>(null);
  const [musicView, setMusicView] = useState<'albums' | 'folders' | 'tracks'>('albums');
  const [selectedMusicGroup, setSelectedMusicGroup] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [favoriteAlbumKeys, setFavoriteAlbumKeys] = useState<string[]>([]);
  const [posterStatus, setPosterStatus] = useState('');
  const musicGroupHistoryRef = useRef(false);
  const seriesDetailHistoryRef = useRef(false);
  const movieCarouselRefs = useRef(new Map<number, HTMLDivElement>());
  const seriesCarouselRefs = useRef(new Map<number, HTMLDivElement>());

  function scrollCatalogRow(
    refs: { current: Map<number, HTMLDivElement> },
    rowIndex: number,
    direction: -1 | 1,
  ) {
    const row = refs.current.get(rowIndex);
    if (!row) return;
    const firstCard = row.firstElementChild as HTMLElement | null;
    const cardStep = firstCard ? firstCard.getBoundingClientRect().width + 12 : row.clientWidth;
    row.scrollBy({ left: direction * Math.max(cardStep * 2, row.clientWidth * 0.8), behavior: 'smooth' });
  }

  const effectiveQuery = (localFilter || searchQuery).trim().toLowerCase();

  async function loadFavoriteAlbumKeys() {
    try {
      const response = await apiFetch<{ albums: Array<{ album_key: string }> }>('/api/user/favorites');
      setFavoriteAlbumKeys(response.albums.map((album) => album.album_key));
    } catch {
      setFavoriteAlbumKeys([]);
    }
  }

  async function toggleFavorite(targetType: 'media' | 'series', targetId: number) {
    const result = await apiFetch<{ active: boolean }>('/api/user/favorites', {
      method: 'POST',
      body: JSON.stringify({ targetType, targetId }),
    });
    if (targetType === 'media') {
      setMovies((previous) => previous.map((movie) =>
        movie.media_file_id === targetId ? { ...movie, is_favorite: result.active ? 1 : 0 } : movie
      ));
      setMediaItems((previous) => previous.map((item) =>
        item.id === targetId ? { ...item, is_favorite: result.active ? 1 : 0 } : item
      ));
      setSelectedSeries((previous) => previous ? {
        ...previous,
        episodes: previous.episodes.map((episode) =>
          episode.media_file_id === targetId ? { ...episode, is_favorite: result.active ? 1 : 0 } : episode
        ),
      } : previous);
    } else {
      setSeriesList((previous) => previous.map((series) =>
        series.id === targetId ? { ...series, is_favorite: result.active ? 1 : 0 } : series
      ));
      setSelectedSeries((previous) => previous ? {
        ...previous,
        series: { ...previous.series, is_favorite: result.active ? 1 : 0 },
      } : previous);
    }
  }

  async function toggleAlbumFavorite(group: MusicGroup) {
    const result = await apiFetch<{ active: boolean }>('/api/user/favorite-albums', {
      method: 'POST',
      body: JSON.stringify({ albumKey: group.key, title: group.title, artist: group.subtitle }),
    });
    setFavoriteAlbumKeys((previous) => result.active
      ? [...previous.filter((key) => key !== group.key), group.key]
      : previous.filter((key) => key !== group.key));
  }

  function buildMediaQueue(items: MediaItem[]): PlaybackQueueItem[] {
    return items.map((item) => ({
      id: item.id,
      title: item.movie_title || item.episode_title || item.file_name.replace(/\.[^.]+$/, ''),
      thumbnail_path: item.thumbnail_path,
      media_type: item.media_type,
    }));
  }


  function pushCatalogSubview(kind: 'music' | 'series') {
    const currentState = window.history.state && typeof window.history.state === 'object'
      ? window.history.state as Record<string, unknown>
      : {};
    window.history.pushState({
      ...currentState,
      zyShareMusicSubview: kind === 'music' || Boolean(currentState.zyShareMusicSubview),
      zyShareSeriesSubview: kind === 'series' || Boolean(currentState.zyShareSeriesSubview),
    }, '', window.location.href);
    if (kind === 'music') musicGroupHistoryRef.current = true;
    else seriesDetailHistoryRef.current = true;
  }

  function closeMusicGroup() {
    if (musicGroupHistoryRef.current) {
      window.history.back();
      return;
    }
    setSelectedMusicGroup(null);
  }

  function closeSeriesDetail() {
    if (seriesDetailHistoryRef.current) {
      window.history.back();
      return;
    }
    setSelectedSeries(null);
  }

  function openMusicGroup(groupKey: string) {
    if (!musicGroupHistoryRef.current) pushCatalogSubview('music');
    setSelectedMusicGroup(groupKey);
  }

  async function loadSectionData() {
    setLoading(true);
    try {
      if (section === 'movies') {
        const res = await apiFetch<{ movies: MovieRecord[] }>('/api/catalog/movies');
        setMovies(res.movies);
      } else if (section === 'series') {
        const res = await apiFetch<{ series: SeriesRecord[] }>('/api/catalog/series');
        setSeriesList(res.series);
      } else {
        const typeParam = section === 'music' ? 'music' : section === 'photos' ? 'photo' : 'video';
        const pageSize = 200;
        const firstPage = await apiFetch<{ items: MediaItem[]; total: number }>(
          `/api/catalog/media?type=${typeParam}&limit=${pageSize}&page=1`
        );
        const allItems = [...firstPage.items];
        const expectedTotal = Math.max(0, Number(firstPage.total) || allItems.length);
        for (let page = 2; allItems.length < expectedTotal; page += 1) {
          const nextPage = await apiFetch<{ items: MediaItem[]; total: number }>(
            `/api/catalog/media?type=${typeParam}&limit=${pageSize}&page=${page}`
          );
          if (nextPage.items.length === 0) {
            throw new Error(`El catálogo devolvió ${allItems.length} de ${expectedTotal} elementos. Vuelve a cargar la biblioteca.`);
          }
          allItems.push(...nextPage.items);
        }
        // A rescan during pagination can shift page boundaries; deduplicate by
        // the stable MediaFiles ID before committing the completed catalogue.
        const uniqueItems = [...new Map(allItems.map((item) => [item.id, item])).values()];
        if (uniqueItems.length < expectedTotal) {
          throw new Error(`Carga incompleta del catálogo: ${uniqueItems.length} de ${expectedTotal} elementos.`);
        }
        setMediaItems(uniqueItems);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedSeries(null);
    setSelectedMusicGroup(null);
    setSelectedMovieGenre('Todas');
    setSelectedSeriesGenre('Todas');
    void loadSectionData();
    if (section === 'music') void loadFavoriteAlbumKeys();
    const refreshFavorites = () => {
      void loadSectionData();
      if (section === 'music') void loadFavoriteAlbumKeys();
    };
    const handleBrowserBack = (event: PopStateEvent) => {
      const state = event.state && typeof event.state === 'object'
        ? event.state as Record<string, unknown>
        : {};
      if (musicGroupHistoryRef.current && !state.zyShareMusicSubview) {
        musicGroupHistoryRef.current = false;
        setSelectedMusicGroup(null);
      }
      if (seriesDetailHistoryRef.current && !state.zyShareSeriesSubview) {
        seriesDetailHistoryRef.current = false;
        setSelectedSeries(null);
      }
    };
    window.addEventListener('zy:favorites-changed', refreshFavorites);
    window.addEventListener('popstate', handleBrowserBack);
    return () => {
      window.removeEventListener('zy:favorites-changed', refreshFavorites);
      window.removeEventListener('popstate', handleBrowserBack);
      if (musicGroupHistoryRef.current || seriesDetailHistoryRef.current) {
        musicGroupHistoryRef.current = false;
        seriesDetailHistoryRef.current = false;
        window.history.back();
      }
    };
  }, [section]);

  async function openSeriesDetail(seriesId: number) {
    const res = await apiFetch<NonNullable<typeof selectedSeries>>(`/api/catalog/series/${seriesId}`);
    if (!seriesDetailHistoryRef.current) pushCatalogSubview('series');
    setSelectedSeries(res);
  }

  async function handlePosterUpload(kind: 'movie' | 'series' | 'season', id: number, file: File) {
    setPosterStatus('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPosterStatus('Formato no compatible. Utiliza JPG, PNG o WebP.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setPosterStatus('La imagen no puede superar los 10 MB.');
      return;
    }

    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('No se pudo leer la imagen'));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
        reader.readAsDataURL(file);
      });

      await apiFetch(`/api/catalog/posters/${kind}/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ fileName: file.name, base64Data }),
      });

      if (kind === 'series' || kind === 'season') {
        if (selectedSeries) {
          const refreshed = await apiFetch<NonNullable<typeof selectedSeries>>(
            `/api/catalog/series/${selectedSeries.series.id}`
          );
          setSelectedSeries(refreshed);
        } else {
          await loadSectionData();
        }
      } else {
        await loadSectionData();
      }
      setPosterStatus('Portada actualizada correctamente.');
    } catch (err) {
      setPosterStatus(err instanceof Error ? err.message : 'No se pudo guardar la portada.');
    }
  }

  async function saveMovieMetadata(e: FormEvent) {
    e.preventDefault();
    if (!editingMovie) return;
    await apiFetch(`/api/catalog/movies/${editingMovie.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: editingMovie.title,
        overview: editingMovie.overview,
        year: editingMovie.year,
        rating: editingMovie.rating,
        genres: parseMovieGenres(editingMovie.genres_json),
      }),
    });
    setEditingMovie(null);
    void loadSectionData();
  }

  async function saveSeriesMetadata(e: FormEvent) {
    e.preventDefault();
    if (!editingSeries) return;
    await apiFetch(`/api/catalog/series/${editingSeries.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: editingSeries.title,
        overview: editingSeries.overview,
        year: editingSeries.year,
        genres: parseSeriesGenres(editingSeries.genres_json),
      }),
    });
    const editedId = editingSeries.id;
    setEditingSeries(null);
    await loadSectionData();
    if (selectedSeries?.series.id === editedId) {
      const refreshed = await apiFetch<NonNullable<typeof selectedSeries>>(`/api/catalog/series/${editedId}`);
      setSelectedSeries(refreshed);
    }
  }

  const sectionMeta: Record<typeof section, { title: string; emptyTitle: string; emptyHint: string }> = {
    movies: {
      title: 'Películas',
      emptyTitle: 'No hay películas registradas todavía',
      emptyHint: 'Agrega una biblioteca con categoría Películas o Documentales y escanea tu carpeta local.',
    },
    series: {
      title: 'Series y Episodios',
      emptyTitle: 'No hay series registradas todavía',
      emptyHint: 'Agrega una biblioteca con categoría Series o Anime con archivos nombrados como S01E01.',
    },
    music: {
      title: 'Música y Audio',
      emptyTitle: 'No hay pistas de audio todavía',
      emptyHint: 'Agrega una carpeta de música MP3, FLAC, WAV u OGG desde Bibliotecas.',
    },
    photos: {
      title: 'Fotografías',
      emptyTitle: 'No hay fotografías todavía',
      emptyHint: 'Agrega una biblioteca de Fotografías para explorar tus álbumes locales.',
    },
    videos: {
      title: 'Vídeos Personales',
      emptyTitle: 'No hay vídeos personales todavía',
      emptyHint: 'Agrega una biblioteca de Vídeos personales o Otras bibliotecas.',
    },
  };

  if (loading) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-52 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
        ))}
      </div>
    );
  }

  // Series Detail View
  if (section === 'series' && selectedSeries) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={closeSeriesDetail}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Volver a Series</span>
        </button>

        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] space-y-2">
          <div className="flex items-start gap-4">
            <div className="w-24 sm:w-32 aspect-[2/3] rounded-xl overflow-hidden shrink-0 bg-gradient-to-br from-blue-950 via-slate-900 to-violet-950 flex items-center justify-center">
              {selectedSeries.series.poster_path ? (
                <img src={buildPosterUrl('series', selectedSeries.series.id)} alt={selectedSeries.series.title}
                  loading="lazy" decoding="async" onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  className="w-full h-full object-cover" />
              ) : <Tv2 className="w-9 h-9 text-blue-200/70" />}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">{selectedSeries.series.title}</h1>
                <button type="button" onClick={() => void toggleFavorite('series', selectedSeries.series.id)} aria-label={selectedSeries.series.is_favorite ? 'Quitar serie de favoritos' : 'Añadir serie a favoritos'} className={'p-2 rounded-lg border shrink-0 ' + (selectedSeries.series.is_favorite ? 'text-rose-500 border-rose-400/40 bg-rose-500/10' : 'text-slate-400 border-slate-200 dark:border-slate-700')}>
                  <Heart className={'w-4 h-4 ' + (selectedSeries.series.is_favorite ? 'fill-current' : '')} />
                </button>
              </div>
              {isAdmin && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer hover:border-blue-500">
                  <ImagePlus className="w-3.5 h-3.5" /> Cambiar portada
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (file) void handlePosterUpload('series', selectedSeries.series.id, file);
                      event.currentTarget.value = '';
                    }} />
                </label>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {selectedSeries.seasons.length} temporadas · {selectedSeries.episodes.length} episodios
            {selectedSeries.series.year ? ` · ${selectedSeries.series.year}` : ''}
          </p>
          {selectedSeries.series.overview && (
            <p className="text-sm text-slate-700 dark:text-slate-300 pt-2">{selectedSeries.series.overview}</p>
          )}
        </div>

        {selectedSeries.seasons.map((season) => {
          const eps = selectedSeries.episodes.filter((e) => e.season_number === season.season_number);
          return (
            <div key={season.id} className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-14 aspect-[2/3] rounded-lg overflow-hidden bg-gradient-to-br from-blue-950 to-violet-950 shrink-0 flex items-center justify-center">
                  {season.poster_path ? (
                    <img src={buildPosterUrl('season', season.id)} alt={season.title} loading="lazy" decoding="async"
                      onError={(event) => { event.currentTarget.style.display = 'none'; }}
                      className="w-full h-full object-cover" />
                  ) : <Tv2 className="w-5 h-5 text-blue-200/70" />}
                </div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex-1">
                  {season.title}
                </h2>
                {isAdmin && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer hover:border-blue-500">
                    <ImagePlus className="w-3.5 h-3.5" /> Portada
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) void handlePosterUpload('season', season.id, file);
                        event.currentTarget.value = '';
                      }} />
                  </label>
                )}
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                {eps.map((ep) => (
                  <div key={ep.id} className="flex items-center justify-between gap-4 p-4 hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-28 aspect-video rounded-lg overflow-hidden bg-slate-900 shrink-0 flex items-center justify-center">
                        {ep.thumbnail_path ? (
                          <img
                            src={buildThumbnailUrl(ep.media_file_id)}
                            alt={ep.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Tv2 className="w-5 h-5 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          E{String(ep.episode_number).padStart(2, '0')} · {ep.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {ep.duration_sec > 0 ? formatDuration(ep.duration_sec) : 'Duración pendiente'}
                          {ep.position_sec && ep.position_sec > 0 ? ` · Visto hasta ${formatDuration(ep.position_sec)}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => void toggleFavorite('media', ep.media_file_id)} aria-label={ep.is_favorite ? 'Quitar episodio de favoritos' : 'Añadir episodio a favoritos'} className={'p-2 rounded-lg ' + (ep.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                        <Heart className={'w-4 h-4 ' + (ep.is_favorite ? 'fill-current' : '')} />
                      </button>
                      <button type="button" onClick={() => onPlayMedia(ep.media_file_id, selectedSeries.episodes.map((episode) => ({ id: episode.media_file_id, title: episode.title, thumbnail_path: episode.thumbnail_path, media_type: 'episode' })))} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shrink-0 transition-colors">
                        <Play className="w-3.5 h-3.5 fill-current" /> <span>Reproducir</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const filteredMovies = movies.filter((movie) => {
    const genres = parseMovieGenres(movie.genres_json);
    const matchesQuery = !effectiveQuery ||
      [movie.title, ...genres].join(' ').toLowerCase().includes(effectiveQuery);
    const matchesGenre = selectedMovieGenre === 'Todas' ||
      (selectedMovieGenre === 'Sin clasificar'
        ? genres.length === 0
        : genres.some((genre) => genre.toLocaleLowerCase() === selectedMovieGenre.toLocaleLowerCase()));
    return matchesQuery && matchesGenre;
  });
  const movieGenreCounts = MOVIE_GENRES.map((genre) => ({
    genre,
    count: movies.filter((movie) => parseMovieGenres(movie.genres_json)
      .some((movieGenre) => movieGenre.toLocaleLowerCase() === genre.toLocaleLowerCase())).length,
  }));
  const unclassifiedMovieCount = movies.filter((movie) => parseMovieGenres(movie.genres_json).length === 0).length;
  const filteredSeries = seriesList.filter((series) => {
    const genres = parseSeriesGenres(series.genres_json);
    const matchesQuery = !effectiveQuery ||
      [series.title, ...genres].join(' ').toLowerCase().includes(effectiveQuery);
    const matchesGenre = selectedSeriesGenre === 'Todas' ||
      (selectedSeriesGenre === 'Sin categoría'
        ? genres.length === 0
        : genres.some((genre) => genre.toLocaleLowerCase() === selectedSeriesGenre.toLocaleLowerCase()));
    return matchesQuery && matchesGenre;
  });
  const seriesGenreCounts = SERIES_GENRES.map((genre) => ({
    genre,
    count: seriesList.filter((series) => parseSeriesGenres(series.genres_json)
      .some((seriesGenre) => seriesGenre.toLocaleLowerCase() === genre.toLocaleLowerCase())).length,
  }));
  const unclassifiedSeriesCount = seriesList.filter((series) => parseSeriesGenres(series.genres_json).length === 0).length;
  const movieRows = chunkIntoRows(filteredMovies, 5);
  const seriesRows = chunkIntoRows(filteredSeries, 5);
  const filteredMedia = mediaItems.filter((item) => {
    if (!effectiveQuery) return true;
    const tags = readAudioMetadata(item);
    const searchable = [
      item.file_name,
      tags.title,
      tags.artist,
      tags.album_artist,
      tags.album,
      tags.genre,
    ].join(' ').toLowerCase();
    return searchable.includes(effectiveQuery);
  });
  const musicTracks = filteredMedia.filter((item) => item.media_type === 'music');
  const musicAlbumGroups = buildMusicGroups(musicTracks, 'album');
  const musicFolderGroups = buildMusicGroups(musicTracks, 'folder');
  const activeMusicGroups = musicView === 'albums' ? musicAlbumGroups : musicFolderGroups;
  const selectedMusicAlbumOrFolder = activeMusicGroups.find((group) => group.key === selectedMusicGroup) || null;
  const visibleMusicTracks =
    musicView === 'tracks'
      ? musicTracks
      : selectedMusicAlbumOrFolder?.tracks || [];

  const isEmpty =
    (section === 'movies' && movies.length === 0) ||
    (section === 'series' && seriesList.length === 0) ||
    (section !== 'movies' && section !== 'series' && filteredMedia.length === 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          {sectionMeta[section].title}
        </h1>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder={`Filtrar en ${sectionMeta[section].title.toLowerCase()}...`}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {posterStatus && (
        <p role="status" className="text-xs text-blue-600 dark:text-blue-300">{posterStatus}</p>
      )}

      {section === 'series' && seriesList.length > 0 && (
        <section className="space-y-3" aria-label="Categorías de series">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Explorar por género</p>
            <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{filteredSeries.length} de {seriesList.length} series</p>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
            {[
              { genre: 'Todas', count: seriesList.length },
              ...seriesGenreCounts,
              { genre: 'Sin categoría', count: unclassifiedSeriesCount },
            ].map(({ genre, count }) => (
              <button key={genre} type="button" aria-pressed={selectedSeriesGenre === genre}
                onClick={() => setSelectedSeriesGenre(genre)}
                className={'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ' + (
                  selectedSeriesGenre === genre
                    ? 'border-blue-500 bg-blue-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-blue-400 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300'
                )}>
                <span>{genre}</span>
                <span className={'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ' + (
                  selectedSeriesGenre === genre
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                )}>{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {section === 'movies' && movies.length > 0 && (
        <section className="space-y-3" aria-label="Categorías de películas">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Explorar por género
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredMovies.length} de {movies.length} películas
            </p>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
            {[
              { genre: 'Todas', count: movies.length },
              ...movieGenreCounts,
              { genre: 'Sin clasificar', count: unclassifiedMovieCount },
            ].map(({ genre, count }) => (
              <button
                key={genre}
                type="button"
                aria-pressed={selectedMovieGenre === genre}
                onClick={() => setSelectedMovieGenre(genre)}
                className={'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ' + (
                  selectedMovieGenre === genre
                    ? 'border-blue-500 bg-blue-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-blue-400 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300'
                )}
              >
                <span>{genre}</span>
                <span className={'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ' + (
                  selectedMovieGenre === genre
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                )}>{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {isEmpty && (
        <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] text-center space-y-3">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
            {sectionMeta[section].emptyTitle}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {sectionMeta[section].emptyHint}
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('libraries')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium mt-2"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Ir a Bibliotecas</span>
            </button>
          )}
        </div>
      )}

      {section === 'movies' && movies.length > 0 && filteredMovies.length === 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-8 text-center">
          <Film className="mx-auto mb-3 h-8 w-8 text-slate-400" />
          <p className="text-sm font-semibold text-slate-800 dark:text-white">No hay películas con estos filtros</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Prueba otra categoría o limpia la búsqueda.</p>
          <button type="button" onClick={() => { setSelectedMovieGenre('Todas'); setLocalFilter(''); }}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">
            Ver todas las películas
          </button>
        </div>
      )}

      {/* Movies carousel: 5 cards on desktop, touch-scrollable on smaller screens */}
      {section === 'movies' && filteredMovies.length > 0 && (
        <section className="space-y-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">{filteredMovies.length} películas · {movieRows.length} filas independientes</p>
          {movieRows.map((row, rowIndex) => (
            <div key={row[0].id} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Fila {rowIndex + 1}</p>
                <div className="flex items-center gap-1.5">
                  <button type="button" aria-label={`Películas fila ${rowIndex + 1}, anteriores`}
                    onClick={() => scrollCatalogRow(movieCarouselRefs, rowIndex, -1)}
                    className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label={`Películas fila ${rowIndex + 1}, siguientes`}
                    onClick={() => scrollCatalogRow(movieCarouselRefs, rowIndex, 1)}
                    className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div
                ref={(element) => {
                  if (element) movieCarouselRefs.current.set(rowIndex, element);
                  else movieCarouselRefs.current.delete(rowIndex);
                }}
                className="flex gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {row.map((mv) => (
            <div
              key={mv.id}
              className="min-w-0 shrink-0 basis-[calc((100%-0.75rem)/2)] sm:basis-[calc((100%-2rem)/3)] lg:basis-[calc((100%-4rem)/5)] snap-start rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] flex flex-col"
            >
              <button
                type="button"
                onClick={() => onPlayMedia(mv.media_file_id, filteredMovies.map((movie) => ({ id: movie.media_file_id, title: movie.title, thumbnail_path: movie.thumbnail_path, media_type: 'movie' })))}
                className="group relative aspect-[2/3] bg-slate-900 overflow-hidden flex items-center justify-center"
              >
                {mv.thumbnail_path ? (
                  <img
                    src={buildThumbnailUrl(mv.media_file_id)}
                    alt={mv.title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <Film className="w-8 h-8 text-blue-400/70" />
                )}
                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <span className="p-3 rounded-full bg-blue-600 text-white">
                    <Play className="w-5 h-5 fill-current" />
                  </span>
                </div>
              </button>
              <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold text-sm text-slate-900 dark:text-white line-clamp-1">{mv.title}</h2>
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => void toggleFavorite('media', mv.media_file_id)} aria-label={mv.is_favorite ? 'Quitar película de favoritos' : 'Añadir película a favoritos'} className={'p-1 rounded ' + (mv.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                        <Heart className={'w-4 h-4 ' + (mv.is_favorite ? 'fill-current' : '')} />
                      </button>
                    {isAdmin && (
                      <>
                        <label title="Cambiar portada" className="p-1 rounded text-slate-400 hover:text-blue-500 cursor-pointer">
                          <ImagePlus className="w-3.5 h-3.5" />
                          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              if (file) void handlePosterUpload('movie', mv.id, file);
                              event.currentTarget.value = '';
                            }} />
                        </label>
                        <button
                          type="button"
                          onClick={() => setEditingMovie(mv)}
                          aria-label={`Editar metadatos de ${mv.title}`}
                          className="p-1 rounded text-slate-400 hover:text-blue-500"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                    {mv.year || 'Sin año'}
                    {mv.duration_sec > 0 ? ` · ${formatDuration(mv.duration_sec)}` : ''}
                    {mv.resolution ? ` · ${mv.resolution}` : ''}
                    {mv.format ? ` · ${mv.format}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {parseMovieGenres(mv.genres_json).slice(0, 3).map((genre) => (
                      <span key={genre} className="rounded-full border border-blue-200/70 bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-300">
                        {genre}
                      </span>
                    ))}
                    {parseMovieGenres(mv.genres_json).length === 0 && (
                      <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                        Sin clasificar
                      </span>
                    )}
                  </div>
                  {mv.overview && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 line-clamp-2">
                      {mv.overview}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onPlayMedia(mv.media_file_id, filteredMovies.map((movie) => ({ id: movie.media_file_id, title: movie.title, thumbnail_path: movie.thumbnail_path, media_type: 'movie' })))}
                  className="w-full py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
                >
                  Reproducir
                </button>
              </div>
            </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {section === 'series' && seriesList.length > 0 && filteredSeries.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0B1120]">
          <Tv2 className="mx-auto mb-3 h-8 w-8 text-slate-400" />
          <p className="text-sm font-semibold text-slate-800 dark:text-white">No hay series en esta categoría</p>
          <button type="button" onClick={() => { setSelectedSeriesGenre('Todas'); setLocalFilter(''); }}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">Ver todas las series</button>
        </div>
      )}

      {/* Series carousel */}
      {section === 'series' && filteredSeries.length > 0 && (
        <section className="space-y-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">{filteredSeries.length} series · {seriesRows.length} filas independientes</p>
          {seriesRows.map((row, rowIndex) => (
            <div key={row[0].id} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Fila {rowIndex + 1}</p>
                <div className="flex items-center gap-1.5">
                  <button type="button" aria-label={`Series fila ${rowIndex + 1}, anteriores`}
                    onClick={() => scrollCatalogRow(seriesCarouselRefs, rowIndex, -1)}
                    className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label={`Series fila ${rowIndex + 1}, siguientes`}
                    onClick={() => scrollCatalogRow(seriesCarouselRefs, rowIndex, 1)}
                    className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-500 hover:text-blue-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300">
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div
                ref={(element) => {
                  if (element) seriesCarouselRefs.current.set(rowIndex, element);
                  else seriesCarouselRefs.current.delete(rowIndex);
                }}
                className="flex gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {row.map((sr) => (
            <article key={sr.id} className="min-w-0 shrink-0 basis-[calc((100%-0.75rem)/2)] sm:basis-[calc((100%-2rem)/3)] lg:basis-[calc((100%-4rem)/5)] snap-start rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
              <button type="button" onClick={() => openSeriesDetail(sr.id)} className="w-full text-left">
                <div className="relative aspect-[2/3] bg-gradient-to-br from-blue-950 via-slate-900 to-violet-950 flex items-center justify-center overflow-hidden">
                  {sr.poster_path ? (
                    <img src={buildPosterUrl('series', sr.id)} alt={sr.title} loading="lazy" decoding="async"
                      onError={(event) => { event.currentTarget.style.display = 'none'; }}
                      className="absolute inset-0 w-full h-full object-cover" />
                  ) : <Tv2 className="w-10 h-10 text-blue-200/70" />}
                </div>
                <div className="p-3 space-y-2">
                  <h2 className="font-display font-semibold text-base text-slate-900 dark:text-white truncate">{sr.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{sr.season_count} temporadas · {sr.episode_count} episodios</p>
                  <div className="flex flex-wrap gap-1">
                    {parseSeriesGenres(sr.genres_json).slice(0, 2).map((genre) => (
                      <span key={genre} className="rounded-full border border-blue-200/70 bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-300">{genre}</span>
                    ))}
                    {parseSeriesGenres(sr.genres_json).length === 0 && (
                      <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400">Sin categoría</span>
                    )}
                  </div>
                </div>
              </button>
              <div className="px-3 pb-3 flex items-center justify-between">
                {isAdmin ? (
                  <button type="button" onClick={() => setEditingSeries(sr)} aria-label={`Editar metadatos de ${sr.title}`}
                    className="rounded-lg p-2 text-slate-400 hover:text-blue-500">
                    <Edit3 className="h-4 w-4" />
                  </button>
                ) : <span />}
                <button type="button" onClick={() => void toggleFavorite('series', sr.id)} aria-label={sr.is_favorite ? 'Quitar serie de favoritos' : 'Añadir serie a favoritos'} className={'p-2 rounded-lg ' + (sr.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                  <Heart className={'w-4 h-4 ' + (sr.is_favorite ? 'fill-current' : '')} />
                </button>
              </div>
            </article>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Music: albums, folders and tracks */}
      {section === 'music' && musicTracks.length > 0 && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
              {([
                { id: 'albums', label: 'Álbumes', icon: Music },
                { id: 'folders', label: 'Carpetas', icon: Folder },
                { id: 'tracks', label: 'Canciones', icon: Play },
              ] as const).map((view) => (
                <button
                  key={view.id}
                  type="button"
                  aria-pressed={musicView === view.id}
                  onClick={() => {
                    if (selectedMusicGroup) closeMusicGroup();
                    else setSelectedMusicGroup(null);
                    setMusicView(view.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    musicView === view.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <view.icon className="w-3.5 h-3.5" />
                  {view.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {musicTracks.length} canciones · {musicAlbumGroups.length} álbumes · {musicFolderGroups.length} carpetas
            </p>
          </div>

          {(musicView === 'albums' || musicView === 'folders') && !selectedMusicAlbumOrFolder && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {activeMusicGroups.map((group) => {
                const coverTrack = group.tracks.find((track) => Boolean(track.thumbnail_path)) || group.tracks[0];
                const isAlbumFavorite = musicView === 'albums' && favoriteAlbumKeys.includes(group.key);
                return (
                  <article key={group.key} className="relative group overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
                    <button type="button" onClick={() => openMusicGroup(group.key)} className="w-full text-left">
                      <div className="relative aspect-square bg-gradient-to-br from-violet-950 via-slate-900 to-blue-950 flex items-center justify-center overflow-hidden">
                        {musicView === 'folders' ? (
                          <Folder className="w-12 h-12 text-blue-200/70" />
                        ) : (
                          <Music className="w-12 h-12 text-violet-200/80" />
                        )}
                        {coverTrack?.thumbnail_path && (
                          <img
                            src={buildThumbnailUrl(coverTrack.id)}
                            alt={group.title}
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.style.display = 'none'; }}
                            className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
                        <span className="absolute bottom-2 right-2 px-2 py-1 rounded-md bg-black/65 text-white text-[10px]">{group.tracks.length} pistas</span>
                      </div>
                      <div className="p-3 space-y-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{group.title}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{group.subtitle}</p>
                        {group.year && <p className="text-[11px] text-slate-400">{group.year}</p>}
                      </div>
                    </button>
                    {musicView === 'albums' && (
                      <button type="button" onClick={() => void toggleAlbumFavorite(group)}
                        aria-label={isAlbumFavorite ? 'Quitar álbum de favoritos' : 'Añadir álbum a favoritos'}
                        className={'absolute top-2 right-2 p-2 rounded-full bg-black/65 transition-colors ' + (isAlbumFavorite ? 'text-rose-400' : 'text-white hover:text-rose-300')}>
                        <Heart className={'w-4 h-4 ' + (isAlbumFavorite ? 'fill-current' : '')} />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {(musicView === 'tracks' || selectedMusicAlbumOrFolder) && (
            <div className="space-y-3">
              {selectedMusicAlbumOrFolder && (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white truncate">
                      {selectedMusicAlbumOrFolder.title}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{selectedMusicAlbumOrFolder.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={closeMusicGroup}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Volver
                  </button>
                </div>
              )}
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                {visibleMusicTracks.map((track) => {
                  const tags = readAudioMetadata(track);
                  const trackTitle = tags.title || track.file_name.replace(/\.[^.]+$/, '');
                  const artist = tags.album_artist || tags.artist || 'Artista desconocido';
                  const trackNumber = tags.track ? `Pista ${tags.track.split('/')[0]}` : '';
                  return (
                    <div key={track.id} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-gradient-to-br from-violet-950 to-blue-950 flex items-center justify-center">
                          {track.thumbnail_path ? (
                            <img
                              src={buildThumbnailUrl(track.id)}
                              alt={trackTitle}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Music className="w-5 h-5 text-violet-200/80" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{trackTitle}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {artist}{tags.album ? ` · ${tags.album}` : ''}{trackNumber ? ` · ${trackNumber}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-400 tabular-nums">
                            {track.extension.slice(1).toUpperCase()} · {formatBytes(track.size_bytes)}
                            {track.duration_sec > 0 ? ` · ${formatDuration(track.duration_sec)}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => void toggleFavorite('media', track.id)}
                          aria-label={track.is_favorite ? 'Quitar canción de favoritos' : 'Añadir canción a favoritos'}
                          className={'p-2 rounded-lg ' + (track.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                          <Heart className={'w-4 h-4 ' + (track.is_favorite ? 'fill-current' : '')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onPlayMedia(track.id, buildMediaQueue(visibleMusicTracks))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Escuchar</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Photos Grid */}
      {section === 'photos' && filteredMedia.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {filteredMedia.map((photo) => (
            <button
              key={photo.id}
              type="button"
              onClick={() => onPlayMedia(photo.id)}
              className="group text-left rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors"
            >
              <div className="aspect-square bg-slate-900 overflow-hidden flex items-center justify-center">
                <img
                  src={photo.thumbnail_path ? buildThumbnailUrl(photo.id) : buildMediaStreamUrl(photo.id)}
                  alt={photo.file_name}
                            loading="lazy"
                            decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="p-2.5">
                <p className="text-xs font-medium text-slate-900 dark:text-white truncate">{photo.file_name}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Videos Grid */}
      {section === 'videos' && filteredMedia.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredMedia.map((vid) => (
            <article key={vid.id} className="group overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
              <button type="button" onClick={() => onPlayMedia(vid.id, buildMediaQueue(filteredMedia))} className="block w-full text-left">
                <div className="aspect-video bg-slate-900 flex items-center justify-center relative overflow-hidden">
                  {vid.thumbnail_path ? (
                    <img src={buildThumbnailUrl(vid.id)} alt={vid.file_name} loading="lazy" decoding="async"
                      referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  ) : (
                    <Video className="w-8 h-8 text-blue-400/70" />
                  )}
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <span className="p-2.5 rounded-full bg-blue-600 text-white"><Play className="w-4 h-4 fill-current" /></span>
                  </div>
                </div>
              </button>
              <div className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{vid.file_name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {formatBytes(vid.size_bytes)}{vid.duration_sec > 0 ? ' · ' + formatDuration(vid.duration_sec) : ''}
                  </p>
                </div>
                <button type="button" onClick={() => void toggleFavorite('media', vid.id)}
                  aria-label={vid.is_favorite ? 'Quitar vídeo de favoritos' : 'Añadir vídeo a favoritos'}
                  className={'p-2 rounded-lg shrink-0 ' + (vid.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                  <Heart className={'w-4 h-4 ' + (vid.is_favorite ? 'fill-current' : '')} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editingSeries && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={saveSeriesMetadata}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120]">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Editar serie y categorías</h2>
            <div>
              <label htmlFor="sr-title" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Título</label>
              <input id="sr-title" required value={editingSeries.title}
                onChange={(event) => setEditingSeries({ ...editingSeries, title: event.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#060913]" />
            </div>
            <div>
              <label htmlFor="sr-year" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Año</label>
              <input id="sr-year" type="number" value={editingSeries.year ?? ''}
                onChange={(event) => setEditingSeries({ ...editingSeries, year: event.target.value ? Number(event.target.value) : null })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#060913]" />
            </div>
            <div>
              <label htmlFor="sr-overview" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Sinopsis</label>
              <textarea id="sr-overview" rows={3} value={editingSeries.overview}
                onChange={(event) => setEditingSeries({ ...editingSeries, overview: event.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#060913]" />
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">Categorías</p>
              <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-3">
                {SERIES_GENRES.map((genre) => {
                  const selectedGenres = parseSeriesGenres(editingSeries.genres_json);
                  return (
                    <label key={genre} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input type="checkbox" checked={selectedGenres.includes(genre)}
                        onChange={() => {
                          const nextGenres = selectedGenres.includes(genre)
                            ? selectedGenres.filter((item) => item !== genre)
                            : [...selectedGenres, genre];
                          setEditingSeries({ ...editingSeries, genres_json: JSON.stringify(nextGenres) });
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                      <span>{genre}</span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">Las series sin metadatos quedan en «Sin categoría» hasta que puedas asignarles una.</p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingSeries(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-700">Cancelar</button>
              <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">Guardar cambios</button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Movie Metadata Editor Modal */}
      {editingMovie && (
        <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={saveMovieMetadata}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Editar metadatos manualmente
            </h2>
            <div>
              <label htmlFor="mv-title" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Título
              </label>
              <input
                id="mv-title"
                required
                value={editingMovie.title}
                onChange={(e) => setEditingMovie({ ...editingMovie, title: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mv-year" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Año
                </label>
                <input
                  id="mv-year"
                  type="number"
                  value={editingMovie.year ?? ''}
                  onChange={(e) =>
                    setEditingMovie({
                      ...editingMovie,
                      year: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>
              <div>
                <label htmlFor="mv-rating" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Clasificación
                </label>
                <input
                  id="mv-rating"
                  value={editingMovie.rating}
                  onChange={(e) => setEditingMovie({ ...editingMovie, rating: e.target.value })}
                  placeholder="PG-13, +16, etc."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="mv-overview" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Sinopsis
              </label>
              <textarea
                id="mv-overview"
                rows={3}
                value={editingMovie.overview}
                onChange={(e) => setEditingMovie({ ...editingMovie, overview: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-sm"
              />
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">Géneros de la película</p>
              <div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-3">
                {MOVIE_GENRES.map((genre) => {
                  const selectedGenres = parseMovieGenres(editingMovie.genres_json);
                  return (
                    <label key={genre} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={selectedGenres.includes(genre)}
                        onChange={() => {
                          const nextGenres = selectedGenres.includes(genre)
                            ? selectedGenres.filter((item) => item !== genre)
                            : [...selectedGenres, genre];
                          setEditingMovie({ ...editingMovie, genres_json: JSON.stringify(nextGenres) });
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>{genre}</span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">La clasificación automática se puede corregir manualmente.</p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMovie(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
              >
                Guardar cambios
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
