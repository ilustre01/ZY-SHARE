import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Play,
  Film,
  Tv2,
  Music,
  History as HistoryIcon,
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
import { apiFetch, buildGenreImageUrl, buildMediaStreamUrl, buildPosterUrl, buildThumbnailUrl } from '../services/api';
import type { AppSection, MediaItem, MovieRecord, PlaybackQueueItem, SeriesRecord } from '../types/zy';
import { formatBytes, formatDuration } from '../utils/formatters';
import { shuffleMusicTracks } from '../utils/musicMix.ts';
import { MOVIE_GENRES, parseMovieGenres } from '../../shared/movieGenres.ts';
import { SERIES_GENRES, parseSeriesGenres } from '../../shared/seriesGenres.ts';
import { chunkIntoRows } from '../utils/carouselRows.ts';
import { MUSIC_VIDEO_TYPES, parseMusicVideoGenres, type MusicVideoGenre } from '../../shared/musicVideoGenres.ts';

interface CatalogPageProps {
  section: 'movies' | 'series' | 'music' | 'photos' | 'videos';
  isAdmin: boolean;
  searchQuery: string;
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  isPlayerOpen: boolean;
  onAddToQueue: (item: PlaybackQueueItem) => void;
  onNavigate: (sec: AppSection) => void;
}


interface UserMusicPlaylist {
  id: number;
  name: string;
  description: string;
  items: Array<Pick<MediaItem, 'id' | 'file_name' | 'relative_path' | 'duration_sec' | 'thumbnail_path' | 'metadata_json' | 'media_type'>>;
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
  isPlayerOpen,
  onAddToQueue,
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
  const [musicView, setMusicView] = useState<'albums' | 'folders' | 'tracks' | 'playlists' | 'history'>('albums');
  const [musicHistoryItems, setMusicHistoryItems] = useState<MediaItem[]>([]);
  const [videoHistoryItems, setVideoHistoryItems] = useState<MediaItem[]>([]);
  const [selectedMusicGroup, setSelectedMusicGroup] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [favoriteAlbumKeys, setFavoriteAlbumKeys] = useState<string[]>([]);
  const [musicGenreRows, setMusicGenreRows] = useState<MusicVideoGenre[]>([]);
  const [videoGenreRows, setVideoGenreRows] = useState<MusicVideoGenre[]>([]);
  const [selectedMusicGenre, setSelectedMusicGenre] = useState('Todas');
  const [selectedVideoGenre, setSelectedVideoGenre] = useState('Todas');
  const [selectedVideoType, setSelectedVideoType] = useState('Todos');
  const [selectedMusicArtist, setSelectedMusicArtist] = useState('Todos');
  const [selectedMusicAlbum, setSelectedMusicAlbum] = useState('Todos');
  const [selectedVideoArtist, setSelectedVideoArtist] = useState('Todos');
  const [selectedVideoAlbum, setSelectedVideoAlbum] = useState('Todos');
  const [selectedMediaIds, setSelectedMediaIds] = useState<number[]>([]);
  const [showBulkGenreEditor, setShowBulkGenreEditor] = useState(false);
  const [bulkGenreIds, setBulkGenreIds] = useState<number[]>([]);
  const [bulkVideoType, setBulkVideoType] = useState('__keep__');
  const [musicPlaylists, setMusicPlaylists] = useState<UserMusicPlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<number | null>(null);
  const [playlistBusy, setPlaylistBusy] = useState(false);
  const [posterStatus, setPosterStatus] = useState('');
  const musicGroupHistoryRef = useRef(false);
  const seriesDetailHistoryRef = useRef(false);
  const lastHandledScanTimestampRef = useRef(0);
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
      setMusicHistoryItems((previous) => previous.map((item) =>
        item.id === targetId ? { ...item, is_favorite: result.active ? 1 : 0 } : item
      ));
      setVideoHistoryItems((previous) => previous.map((item) =>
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
          `/api/catalog/media?type=${typeParam}${section === 'videos' ? '&musicVideos=1' : ''}&limit=${pageSize}&page=1`
        );
        const allItems = [...firstPage.items];
        const expectedTotal = Math.max(0, Number(firstPage.total) || allItems.length);
        for (let page = 2; allItems.length < expectedTotal; page += 1) {
          const nextPage = await apiFetch<{ items: MediaItem[]; total: number }>(
            `/api/catalog/media?type=${typeParam}${section === 'videos' ? '&musicVideos=1' : ''}&limit=${pageSize}&page=${page}`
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
        if (section === 'music' || section === 'videos') {
          const scope = section === 'music' ? 'music' : 'video';
          const genres = await apiFetch<{ genres: MusicVideoGenre[] }>('/api/catalog/genres?scope=' + scope);
          if (scope === 'music') setMusicGenreRows(genres.genres);
          else setVideoGenreRows(genres.genres);
        }
        if (section === 'music') {
          const [playlists, history] = await Promise.all([
            apiFetch<{ playlists: UserMusicPlaylist[] }>('/api/user/music-playlists'),
            apiFetch<{ items: MediaItem[] }>('/api/user/music-history?type=music&limit=60'),
          ]);
          setMusicPlaylists(playlists.playlists || []);
          setMusicHistoryItems(history.items || []);
        } else if (section === 'videos') {
          const history = await apiFetch<{ items: MediaItem[] }>('/api/user/music-history?type=video&limit=24');
          setVideoHistoryItems(history.items || []);
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedSeries(null);
    setSelectedMusicGroup(null);
    setSelectedPlaylistId(null);
    setSelectedMediaIds([]);
    setSelectedMusicGenre('Todas');
    setSelectedVideoGenre('Todas');
    setSelectedVideoType('Todos');
    setSelectedMusicArtist('Todos');
    setSelectedMusicAlbum('Todos');
    setSelectedVideoArtist('Todos');
    setSelectedVideoAlbum('Todos');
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
    const refreshPlaybackHistory = () => {
      if (section === 'music') {
        void apiFetch<{ items: MediaItem[] }>('/api/user/music-history?type=music&limit=60')
          .then((result) => setMusicHistoryItems(result.items || []))
          .catch(() => {});
      } else if (section === 'videos') {
        void apiFetch<{ items: MediaItem[] }>('/api/user/music-history?type=video&limit=24')
          .then((result) => setVideoHistoryItems(result.items || []))
          .catch(() => {});
      }
    };
    const refreshAfterLibraryScan = (event: Event) => {
      if (section !== 'music' && section !== 'videos') return;
      const progress = (event as CustomEvent<{ status?: string; timestamp?: number }>).detail;
      if (!progress || !['completed', 'partial', 'error'].includes(String(progress.status || ''))) return;
      const timestamp = Number(progress.timestamp) || 0;
      if (timestamp > 0 && timestamp <= lastHandledScanTimestampRef.current) return;
      if (timestamp > 0) lastHandledScanTimestampRef.current = timestamp;
      void loadSectionData();
      if (section === 'music') void loadFavoriteAlbumKeys();
    };
    const refreshWhenPageReturns = () => {
      if (document.visibilityState !== 'hidden' && (section === 'music' || section === 'videos')) {
        void loadSectionData();
      }
    };
    window.addEventListener('zy:favorites-changed', refreshFavorites);
    window.addEventListener('zy:playback-history-changed', refreshPlaybackHistory);
    window.addEventListener('zy:library-scan-progress', refreshAfterLibraryScan);
    window.addEventListener('focus', refreshWhenPageReturns);
    window.addEventListener('popstate', handleBrowserBack);
    return () => {
      window.removeEventListener('zy:favorites-changed', refreshFavorites);
      window.removeEventListener('zy:playback-history-changed', refreshPlaybackHistory);
      window.removeEventListener('zy:library-scan-progress', refreshAfterLibraryScan);
      window.removeEventListener('focus', refreshWhenPageReturns);
      window.removeEventListener('popstate', handleBrowserBack);
      if (musicGroupHistoryRef.current || seriesDetailHistoryRef.current) {
        musicGroupHistoryRef.current = false;
        seriesDetailHistoryRef.current = false;
        window.history.back();
      }
    };
  }, [section]);

  async function reloadMusicPlaylists() {
    const result = await apiFetch<{ playlists: UserMusicPlaylist[] }>('/api/user/music-playlists');
    setMusicPlaylists(result.playlists || []);
  }

  async function createMusicPlaylist() {
    const name = window.prompt('Nombre de la nueva lista de reproducción');
    if (!name?.trim()) return;
    setPlaylistBusy(true);
    try {
      await apiFetch('/api/user/music-playlists', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
      await reloadMusicPlaylists();
    } finally {
      setPlaylistBusy(false);
    }
  }

  async function addTrackToPlaylist(playlistId: number, mediaFileId: number) {
    await apiFetch('/api/user/music-playlists/' + playlistId + '/items', {
      method: 'POST',
      body: JSON.stringify({ mediaFileId }),
    });
    await reloadMusicPlaylists();
  }

  async function removeTrackFromPlaylist(playlistId: number, mediaFileId: number) {
    await apiFetch('/api/user/music-playlists/' + playlistId + '/items/' + mediaFileId, { method: 'DELETE' });
    await reloadMusicPlaylists();
  }

  async function movePlaylistTrack(mediaFileId: number, direction: -1 | 1) {
    if (!selectedPlaylist) return;
    const ids = selectedPlaylist.items.map((item) => item.id);
    const index = ids.indexOf(mediaFileId);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= ids.length) return;
    [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    await apiFetch('/api/user/music-playlists/' + selectedPlaylist.id + '/items/order', {
      method: 'PATCH',
      body: JSON.stringify({ mediaFileIds: ids }),
    });
    await reloadMusicPlaylists();
  }

  async function deleteMusicPlaylist(playlistId: number) {
    if (!window.confirm('¿Eliminar esta lista personal? Las canciones originales no se eliminarán.')) return;
    await apiFetch('/api/user/music-playlists/' + playlistId, { method: 'DELETE' });
    setSelectedPlaylistId(null);
    await reloadMusicPlaylists();
  }

  async function applyBulkGenres() {
    if (selectedMediaIds.length === 0) return;
    const scope = section === 'music' ? 'music' : 'video';
    await apiFetch('/api/admin/music-genres/bulk-assign', {
      method: 'POST',
      body: JSON.stringify({
        scope,
        mediaIds: selectedMediaIds,
        genreIds: bulkGenreIds,
        ...(scope === 'video' && bulkVideoType !== '__keep__' ? { videoType: bulkVideoType } : {}),
      }),
    });
    setShowBulkGenreEditor(false);
    setSelectedMediaIds([]);
    setBulkGenreIds([]);
    setBulkVideoType('__keep__');
    await loadSectionData();
  }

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
      emptyHint: 'Agrega una biblioteca con categoría Películas y escanea tu carpeta local. Los documentales se organizan mediante los géneros de Películas.',
    },
    series: {
      title: 'Series y Episodios',
      emptyTitle: 'No hay series registradas todavía',
      emptyHint: 'Agrega una biblioteca con categoría Series con archivos nombrados como S01E01. Las bibliotecas antiguas de Anime se conservan y siguen siendo compatibles.',
    },
    music: {
      title: 'Música',
      emptyTitle: 'No hay pistas de audio todavía',
      emptyHint: 'Agrega una carpeta de música MP3, FLAC, WAV u OGG desde Bibliotecas.',
    },
    photos: {
      title: 'Fotografías',
      emptyTitle: 'No hay fotografías todavía',
      emptyHint: 'Las bibliotecas antiguas de Fotografías se conservan y siguen siendo compatibles. Para nuevas bibliotecas utiliza las cuatro categorías disponibles.',
    },
    videos: {
      title: 'Vídeos musicales',
      emptyTitle: 'No hay videoclips musicales registrados todavía',
      emptyHint: 'Agrega una biblioteca de videoclips musicales o clasifica archivos disponibles desde la administración.',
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
      ...parseMusicVideoGenres(item.genres_json),
      item.music_video_type || '',
    ].join(' ').toLowerCase();
    return searchable.includes(effectiveQuery);
  });
  const allMusicTracks = filteredMedia.filter((item) => item.media_type === 'music');
  const musicArtists = [...new Set(allMusicTracks.map((item) => {
    const tags = readAudioMetadata(item);
    return tags.album_artist || tags.artist || '';
  }).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const musicAlbums = [...new Set(allMusicTracks.map((item) => readAudioMetadata(item).album || '').filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const musicTracks = allMusicTracks.filter((item) => {
    const tags = readAudioMetadata(item);
    const artist = tags.album_artist || tags.artist || '';
    const genreMatch = selectedMusicGenre === 'Todas' ||
      (selectedMusicGenre === 'Sin género' ? parseMusicVideoGenres(item.genres_json).length === 0 :
        parseMusicVideoGenres(item.genres_json).some((genre) => genre.toLocaleLowerCase() === selectedMusicGenre.toLocaleLowerCase()));
    return genreMatch &&
      (selectedMusicArtist === 'Todos' || artist === selectedMusicArtist) &&
      (selectedMusicAlbum === 'Todos' || tags.album === selectedMusicAlbum);
  });
  const musicGenreCounts = musicGenreRows.map((genre) => ({
    genre: genre.name,
    count: genre.name === 'Sin género'
      ? allMusicTracks.filter((item) => parseMusicVideoGenres(item.genres_json).length === 0).length
      : allMusicTracks.filter((item) => parseMusicVideoGenres(item.genres_json).includes(genre.name)).length,
  }));
  const allMusicVideos = filteredMedia.filter((item) => item.media_type === 'video');
  const videoArtists = [...new Set(allMusicVideos.map((item) => {
    const tags = readAudioMetadata(item);
    return tags.artist || tags.album_artist || '';
  }).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const videoAlbums = [...new Set(allMusicVideos.map((item) => readAudioMetadata(item).album || '').filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const musicVideos = allMusicVideos.filter((item) => {
    const tags = readAudioMetadata(item);
    const artist = tags.artist || tags.album_artist || '';
    const genres = parseMusicVideoGenres(item.genres_json);
    const genreMatch = selectedVideoGenre === 'Todas' ||
      (selectedVideoGenre === 'Sin género' ? genres.length === 0 : genres.includes(selectedVideoGenre));
    const typeMatch = selectedVideoType === 'Todos' || item.music_video_type === selectedVideoType;
    return genreMatch && typeMatch &&
      (selectedVideoArtist === 'Todos' || artist === selectedVideoArtist) &&
      (selectedVideoAlbum === 'Todos' || tags.album === selectedVideoAlbum);
  });
  const videoGenreCounts = videoGenreRows.map((genre) => ({
    genre: genre.name,
    count: genre.name === 'Sin género'
      ? filteredMedia.filter((item) => item.media_type === 'video' && parseMusicVideoGenres(item.genres_json).length === 0).length
      : filteredMedia.filter((item) => item.media_type === 'video' && parseMusicVideoGenres(item.genres_json).includes(genre.name)).length,
  }));
  const musicAlbumGroups = buildMusicGroups(musicTracks, 'album');
  const musicFolderGroups = buildMusicGroups(musicTracks, 'folder');
  const activeMusicGroups = musicView === 'albums' ? musicAlbumGroups : musicFolderGroups;
  const selectedMusicAlbumOrFolder = activeMusicGroups.find((group) => group.key === selectedMusicGroup) || null;
  const selectedPlaylist = musicPlaylists.find((playlist) => playlist.id === selectedPlaylistId) || null;
  const selectedPlaylistTracks = selectedPlaylist
    ? selectedPlaylist.items.map((item) => mediaItems.find((media) => media.id === item.id)).filter((item): item is MediaItem => Boolean(item))
    : [];
  const musicHistoryIds = new Set(musicTracks.map((item) => item.id));
  const filteredMusicHistory = musicHistoryItems.filter((item) => musicHistoryIds.has(item.id));
  const visibleMusicTracks =
    musicView === 'tracks'
      ? musicTracks
      : musicView === 'history'
        ? filteredMusicHistory
        : musicView === 'playlists'
          ? (selectedPlaylist ? selectedPlaylistTracks : [])
          : selectedMusicAlbumOrFolder?.tracks || [];
  const mixMusicTracks = musicView === 'history'
    ? filteredMusicHistory
    : musicView === 'playlists' && selectedPlaylist
      ? selectedPlaylistTracks
      : musicTracks;
  const visibleVideoHistory = videoHistoryItems.filter((item) => musicVideos.some((visible) => visible.id === item.id));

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
      {section === 'music' && allMusicTracks.length > 0 && (
        <div className="space-y-5">
          <section className="space-y-3" aria-label="Explorar música por género">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Explorar géneros musicales</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{musicTracks.length} de {allMusicTracks.length} canciones</p>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[
                { genre: 'Todas', count: allMusicTracks.length },
                ...musicGenreCounts,
              ].map(({ genre, count }) => (
                <button key={genre} type="button" aria-pressed={selectedMusicGenre === genre}
                  onClick={() => { setSelectedMusicGenre(genre); setSelectedMediaIds([]); }}
                  className={'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold ' + (
                    selectedMusicGenre === genre
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-blue-400 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300'
                  )}>
                  <span>{genre}</span>
                  <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] tabular-nums">{count}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {musicGenreRows.filter((genre) => genre.name !== 'Sin género').map((genre) => (
                <button key={genre.id} type="button" onClick={() => setSelectedMusicGenre(genre.name)}
                  className="w-36 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-left hover:border-blue-500 dark:border-slate-800 dark:bg-[#0B1120]">
                  <div className="relative aspect-[16/9] bg-gradient-to-br from-violet-950 via-slate-900 to-blue-950">
                    {genre.image_path ? <img src={buildGenreImageUrl(genre.id)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Music className="absolute inset-0 m-auto h-7 w-7 text-violet-200/70" />}
                  </div>
                  <div className="p-2">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{genre.name}</p>
                    <p className="text-[10px] text-slate-500">{musicGenreCounts.find((item) => item.genre === genre.name)?.count || 0} canciones</p>
                  </div>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Filtrar por artista" value={selectedMusicArtist} onChange={(event) => setSelectedMusicArtist(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                <option value="Todos">Todos los artistas</option>
                {musicArtists.map((artist) => <option key={artist} value={artist}>{artist}</option>)}
              </select>
              <select aria-label="Filtrar por álbum" value={selectedMusicAlbum} onChange={(event) => setSelectedMusicAlbum(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                <option value="Todos">Todos los álbumes</option>
                {musicAlbums.map((album) => <option key={album} value={album}>{album}</option>)}
              </select>
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
              {([
                { id: 'albums', label: 'Álbumes', icon: Music },
                { id: 'folders', label: 'Carpetas', icon: Folder },
                { id: 'tracks', label: 'Canciones', icon: Play },
                { id: 'playlists', label: 'Mis listas', icon: Music },
                { id: 'history', label: 'Historial', icon: HistoryIcon },
              ] as const).map((view) => (
                <button
                  key={view.id}
                  type="button"
                  aria-pressed={musicView === view.id}
                  onClick={() => {
                    if (selectedMusicGroup) closeMusicGroup();
                    else setSelectedMusicGroup(null);
                    if (view.id !== 'playlists') setSelectedPlaylistId(null);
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
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {allMusicTracks.length} canciones · {musicAlbumGroups.length} álbumes · {musicFolderGroups.length} carpetas
              </p>
              <button type="button" disabled={mixMusicTracks.length === 0}
                onClick={() => {
                  const shuffled = shuffleMusicTracks(mixMusicTracks);
                  if (shuffled.length) onPlayMedia(shuffled[0].id, buildMediaQueue(shuffled));
                }}
                className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40">
                Mezclar selección
              </button>
              <button type="button" disabled={playlistBusy} onClick={() => void createMusicPlaylist()}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-500 dark:border-slate-700 dark:text-slate-200 disabled:opacity-50">
                + Nueva lista
              </button>
            </div>
          </div>

          {musicView === 'playlists' && !selectedPlaylist && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {musicPlaylists.length === 0 ? (
                <div className="col-span-full rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">Todavía no tienes listas. Crea una y añade tus canciones.</div>
              ) : musicPlaylists.map((playlist) => (
                <button key={playlist.id} type="button" onClick={() => setSelectedPlaylistId(playlist.id)}
                  className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-500 dark:border-slate-800 dark:bg-[#0B1120]">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{playlist.name}</p>
                  <p className="mt-1 text-xs text-slate-500">{playlist.items.length} canciones</p>
                </button>
              ))}
            </div>
          )}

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

          {(musicView === 'tracks' || musicView === 'history' || selectedMusicAlbumOrFolder || (musicView === 'playlists' && selectedPlaylist)) && (
            <div className="space-y-3">
              {(selectedMusicAlbumOrFolder || selectedPlaylist || musicView === 'history') && (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white truncate">
                      {selectedMusicAlbumOrFolder?.title || selectedPlaylist?.name || 'Reproducidas recientemente'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedMusicAlbumOrFolder?.subtitle || (selectedPlaylist ? (selectedPlaylist.items.length + ' canciones en tu lista') : (filteredMusicHistory.length + ' canciones en tu historial'))}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {selectedPlaylist && <button type="button" onClick={() => void deleteMusicPlaylist(selectedPlaylist.id)}
                      className="rounded-lg border border-red-300 px-2.5 py-2 text-[10px] font-semibold text-red-500 dark:border-red-900/60">Eliminar lista</button>}
                    <button type="button" onClick={() => {
                      if (selectedPlaylist) setSelectedPlaylistId(null);
                      else closeMusicGroup();
                    }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800">
                      <ChevronLeft className="h-3.5 w-3.5" /> Volver
                    </button>
                  </div>
                </div>
              )}
              {isAdmin && selectedMediaIds.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/30 bg-blue-500/5 p-3">
                  <p className="text-xs font-semibold">{selectedMediaIds.length} canciones seleccionadas</p>
                  <button type="button" onClick={() => { setBulkGenreIds([]); setShowBulkGenreEditor(true); }}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">Clasificar seleccionadas</button>
                </div>
              )}
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
                {visibleMusicTracks.length === 0 && (
                  <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                    {musicView === 'history' ? 'Todavía no has reproducido canciones.' : 'No hay canciones en esta selección.'}
                  </p>
                )}
                {visibleMusicTracks.map((track) => {
                  const tags = readAudioMetadata(track);
                  const trackTitle = tags.title || track.file_name.replace(/\.[^.]+$/, '');
                  const artist = tags.album_artist || tags.artist || 'Artista desconocido';
                  const trackNumber = tags.track ? `Pista ${tags.track.split('/')[0]}` : '';
                  return (
                    <div key={track.id} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <div className="flex items-center gap-3 min-w-0">
                        {isAdmin && <input type="checkbox" aria-label={'Seleccionar ' + track.file_name}
                          checked={selectedMediaIds.includes(track.id)}
                          onChange={(event) => setSelectedMediaIds((previous) => event.target.checked ? [...previous, track.id] : previous.filter((id) => id !== track.id))}
                          className="h-4 w-4 shrink-0 accent-blue-600" />}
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
                        {musicView === 'playlists' && selectedPlaylist && (
                          <>
                            <button type="button" disabled={selectedPlaylist.items.findIndex((item) => item.id === track.id) === 0}
                              onClick={() => void movePlaylistTrack(track.id, -1)} aria-label="Mover canción arriba"
                              className="rounded-lg border border-slate-200 px-2 py-1 text-xs disabled:opacity-30 dark:border-slate-700">↑</button>
                            <button type="button" disabled={selectedPlaylist.items.findIndex((item) => item.id === track.id) === selectedPlaylist.items.length - 1}
                              onClick={() => void movePlaylistTrack(track.id, 1)} aria-label="Mover canción abajo"
                              className="rounded-lg border border-slate-200 px-2 py-1 text-xs disabled:opacity-30 dark:border-slate-700">↓</button>
                            <button type="button" onClick={() => void removeTrackFromPlaylist(selectedPlaylist.id, track.id)}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] text-slate-500 dark:border-slate-700">Quitar</button>
                          </>
                        )}
                        {musicView !== 'playlists' && musicPlaylists.length > 0 && (
                          <select aria-label="Añadir a una lista personal" defaultValue=""
                            onChange={(event) => {
                              const playlistId = Number(event.target.value);
                              if (playlistId) void addTrackToPlaylist(playlistId, track.id);
                              event.currentTarget.value = '';
                            }} className="max-w-24 rounded-lg border border-slate-200 bg-transparent px-1 py-2 text-[10px] dark:border-slate-700">
                            <option value="">+ Lista</option>
                            {musicPlaylists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
                          </select>
                        )}
                        {track.linked_media_file_id && (
                          <button type="button" onClick={() => onPlayMedia(Number(track.linked_media_file_id))}
                            className="rounded-lg border border-violet-400/30 px-2 py-1.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">Ver videoclip</button>
                        )}
                        {isPlayerOpen && (
                          <button type="button" onClick={() => onAddToQueue({
                            id: track.id,
                            title: trackTitle,
                            thumbnail_path: track.thumbnail_path,
                            media_type: 'music',
                          })} title="Añadir a continuación"
                            className="rounded-lg border border-slate-200 px-2 py-1.5 text-[10px] font-semibold text-slate-500 hover:border-blue-500 hover:text-blue-500 dark:border-slate-700">A continuación</button>
                        )}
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

      {/* Music videos only */}
      {section === 'videos' && filteredMedia.some((item) => item.media_type === 'video') && (
        <div className="space-y-4">
          {visibleVideoHistory.length > 0 && (
            <section className="space-y-3" aria-label="Videoclips reproducidos recientemente">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Reproducidos recientemente</p>
                <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{visibleVideoHistory.length} vídeos</span>
              </div>
              <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {visibleVideoHistory.map((item) => {
                  const tags = readAudioMetadata(item);
                  const itemTitle = tags.title || item.file_name.replace(/\.[^.]+$/, '');
                  const itemArtist = tags.artist || tags.album_artist || 'Artista desconocido';
                  return (
                    <button key={item.id} type="button" onClick={() => onPlayMedia(item.id, buildMediaQueue(visibleVideoHistory))}
                      className="w-52 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-left dark:border-slate-800 dark:bg-[#0B1120]">
                      <div className="aspect-video bg-slate-900">
                        {item.thumbnail_path ? <img src={buildThumbnailUrl(item.id)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Video className="h-full w-full p-8 text-blue-300" />}
                      </div>
                      <div className="p-2.5">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{itemTitle}</p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{itemArtist}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          <section className="space-y-3" aria-label="Explorar videoclips por género y formato">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Explorar videoclips por género</p>
              <p className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{musicVideos.length} videoclips</p>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[
                { genre: 'Todas', count: filteredMedia.filter((item) => item.media_type === 'video').length },
                ...videoGenreCounts,
              ].map(({ genre, count }) => (
                <button key={genre} type="button" aria-pressed={selectedVideoGenre === genre} onClick={() => setSelectedVideoGenre(genre)}
                  className={'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold ' + (
                    selectedVideoGenre === genre ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-[#0B1120] dark:text-slate-300'
                  )}>
                  {genre}<span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[10px]">{count}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="music-video-type" className="text-xs text-slate-500">Tipo de vídeo musical</label>
              <select id="music-video-type" value={selectedVideoType} onChange={(event) => setSelectedVideoType(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                <option value="Todos">Todos los tipos</option>
                {MUSIC_VIDEO_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
              <select aria-label="Filtrar por artista" value={selectedVideoArtist} onChange={(event) => setSelectedVideoArtist(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                <option value="Todos">Todos los artistas</option>
                {videoArtists.map((artist) => <option key={artist} value={artist}>{artist}</option>)}
              </select>
              <select aria-label="Filtrar por álbum" value={selectedVideoAlbum} onChange={(event) => setSelectedVideoAlbum(event.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#0B1120]">
                <option value="Todos">Todos los álbumes</option>
                {videoAlbums.map((album) => <option key={album} value={album}>{album}</option>)}
              </select>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {videoGenreRows.filter((genre) => genre.name !== 'Sin género').map((genre) => (
                <button key={genre.id} type="button" onClick={() => setSelectedVideoGenre(genre.name)}
                  className="w-36 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-left hover:border-blue-500 dark:border-slate-800 dark:bg-[#0B1120]">
                  <div className="relative aspect-[16/9] bg-gradient-to-br from-blue-950 via-slate-900 to-violet-950">
                    {genre.image_path ? <img src={buildGenreImageUrl(genre.id)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Video className="absolute inset-0 m-auto h-7 w-7 text-blue-200/70" />}
                  </div>
                  <div className="p-2">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{genre.name}</p>
                    <p className="text-[10px] text-slate-500">{videoGenreCounts.find((item) => item.genre === genre.name)?.count || 0} videoclips</p>
                  </div>
                </button>
              ))}
            </div>
          </section>
          {isAdmin && selectedMediaIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/30 bg-blue-500/5 p-3">
              <p className="text-xs font-semibold">{selectedMediaIds.length} videoclips seleccionados</p>
              <button type="button" onClick={() => { setBulkGenreIds([]); setBulkVideoType('__keep__'); setShowBulkGenreEditor(true); }}
                className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">Clasificar seleccionados</button>
            </div>
          )}
          {musicVideos.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0B1120]">
              No hay videoclips con estos filtros. Prueba otro género o tipo.
            </div>
          ) : (
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {musicVideos.map((vid) => {
              const tags = readAudioMetadata(vid);
              const videoTitle = tags.title || vid.file_name.replace(/\.[^.]+$/, '');
              const videoArtist = tags.artist || tags.album_artist || tags.albumartist || '';
              return (
            <article key={vid.id} className="group overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] hover:border-blue-500/50 transition-colors">
              <button type="button" onClick={() => onPlayMedia(vid.id, buildMediaQueue(musicVideos))} className="block w-full text-left">
                <div className="aspect-video bg-slate-900 flex items-center justify-center relative overflow-hidden">
                  {vid.thumbnail_path ? (
                    <img src={buildThumbnailUrl(vid.id)} alt={videoTitle} loading="lazy" decoding="async"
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
                {isAdmin && <input type="checkbox" aria-label={'Seleccionar ' + videoTitle}
                  checked={selectedMediaIds.includes(vid.id)}
                  onChange={(event) => setSelectedMediaIds((previous) => event.target.checked ? [...previous, vid.id] : previous.filter((id) => id !== vid.id))}
                  className="h-4 w-4 shrink-0 accent-blue-600" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{videoTitle}</p>
                   {videoArtist && <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{videoArtist}</p>}
                  <p className="mt-1 truncate text-[10px] text-violet-600 dark:text-violet-300">
                    {vid.music_video_type || (isAdmin ? 'Pendiente de tipo musical' : '')}
                    {parseMusicVideoGenres(vid.genres_json).length ? ' · ' + parseMusicVideoGenres(vid.genres_json).join(', ') : ''}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {formatBytes(vid.size_bytes)}{vid.duration_sec > 0 ? ' · ' + formatDuration(vid.duration_sec) : ''}
                  </p>
                </div>
                {vid.linked_media_file_id && (
                  <button type="button" onClick={() => onPlayMedia(Number(vid.linked_media_file_id))}
                    className="rounded-lg border border-violet-400/30 px-2 py-1.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">Escuchar canción</button>
                )}
                {isPlayerOpen && (
                  <button type="button" onClick={() => onAddToQueue({
                    id: vid.id,
                    title: videoTitle,
                    thumbnail_path: vid.thumbnail_path,
                    media_type: 'video',
                  })} title="Añadir a continuación"
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-[10px] font-semibold text-slate-500 hover:border-blue-500 hover:text-blue-500 dark:border-slate-700">A continuación</button>
                )}
                <button type="button" onClick={() => void toggleFavorite('media', vid.id)}
                  aria-label={vid.is_favorite ? 'Quitar vídeo de favoritos' : 'Añadir vídeo a favoritos'}
                  className={'p-2 rounded-lg shrink-0 ' + (vid.is_favorite ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500')}>
                  <Heart className={'w-4 h-4 ' + (vid.is_favorite ? 'fill-current' : '')} />
                </button>
              </div>
            </article>
              );
            })}
          </div>
          )}
        </div>
      )}

      {showBulkGenreEditor && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <form onSubmit={(event) => { event.preventDefault(); void applyBulkGenres(); }}
            className="max-h-[90dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0B1120]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Clasificación masiva</h2>
                <p className="mt-1 text-xs text-slate-500">{selectedMediaIds.length} elementos seleccionados. Los cambios manuales se conservarán tras futuros escaneos.</p>
              </div>
              <button type="button" onClick={() => setShowBulkGenreEditor(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700">Cerrar</button>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">Géneros asignados</p>
              <div className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-3">
                {(section === 'music' ? musicGenreRows : videoGenreRows).filter((genre) => genre.name !== 'Sin género').map((genre) => (
                  <label key={genre.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input type="checkbox" checked={bulkGenreIds.includes(genre.id)}
                      onChange={(event) => setBulkGenreIds((previous) => event.target.checked
                        ? [...previous, genre.id] : previous.filter((id) => id !== genre.id))}
                      className="h-3.5 w-3.5 rounded accent-blue-600" />
                    <span>{genre.name}</span>
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">Deja todos los géneros desmarcados para guardar los elementos como «Sin género».</p>
            </div>
            {section === 'videos' && (
              <div>
                <label htmlFor="bulk-music-video-type" className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">Tipo de vídeo musical</label>
                <select id="bulk-music-video-type" value={bulkVideoType} onChange={(event) => setBulkVideoType(event.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#060913]">
                  <option value="__keep__">Mantener tipo actual</option>
                  <option value="">Sin especificar / limpiar tipo</option>
                  {MUSIC_VIDEO_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowBulkGenreEditor(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700">Cancelar</button>
              <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">Guardar clasificación</button>
            </div>
          </form>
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
