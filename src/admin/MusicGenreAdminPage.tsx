import { useEffect, useState, type FormEvent } from 'react';
import { Music2, Video, Plus, Pencil, Trash2, ImagePlus, RefreshCw, Check, X } from 'lucide-react';
import { apiFetch, buildGenreImageUrl } from '../services/api';
import { parseMusicVideoGenres } from '../../shared/musicVideoGenres.ts';

interface GenreRecord {
  id: number;
  scope: 'music' | 'video';
  name: string;
  slug: string;
  image_path: string;
  sort_order: number;
  is_custom: number;
  media_count: number;
}
interface PendingRecord { media_type: string; total: number }
interface MediaCandidate {
  id: number;
  file_name: string;
  metadata_json: string;
  media_type: string;
  music_video_type: string;
  genres_json?: string;
  linked_media_file_id?: number | null;
  has_manual_override?: number;
  indexed_title?: string;
  indexed_artist?: string;
}

export function MusicGenreAdminPage() {
  const [genres, setGenres] = useState<GenreRecord[]>([]);
  const [pending, setPending] = useState<PendingRecord[]>([]);
  const [songCandidates, setSongCandidates] = useState<MediaCandidate[]>([]);
  const [videoCandidates, setVideoCandidates] = useState<MediaCandidate[]>([]);
  const [pendingVideoCandidates, setPendingVideoCandidates] = useState<MediaCandidate[]>([]);
  const [linkSongId, setLinkSongId] = useState('');
  const [linkVideoId, setLinkVideoId] = useState('');
  const [candidateQuery, setCandidateQuery] = useState('');
  const [selectedPendingIds, setSelectedPendingIds] = useState<number[]>([]);
  const [pendingGenreIds, setPendingGenreIds] = useState<number[]>([]);
  const [pendingVideoType, setPendingVideoType] = useState('__keep__');
  const [scope, setScope] = useState<'music' | 'video'>('music');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await apiFetch<{ genres: GenreRecord[]; pending: PendingRecord[] }>('/api/admin/music-genres');
      setGenres(result.genres);
      setPending(result.pending || []);
      const query = candidateQuery.trim() ? '&q=' + encodeURIComponent(candidateQuery.trim()) : '';
      const [songs, videos, pendingVideos] = await Promise.all([
        apiFetch<{ items: MediaCandidate[] }>('/api/admin/music-video-candidates?kind=music' + query),
        apiFetch<{ items: MediaCandidate[] }>('/api/admin/music-video-candidates?kind=video' + query),
        apiFetch<{ items: MediaCandidate[] }>('/api/admin/music-video-candidates?kind=video&eligibleOnly=1' + query),
      ]);
      setSongCandidates(songs.items);
      setVideoCandidates(videos.items);
      setPendingVideoCandidates(pendingVideos.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los géneros');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function createGenre(event: FormEvent) {
    event.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiFetch('/api/admin/music-genres', {
        method: 'POST',
        body: JSON.stringify({ scope, name }),
      });
      setName('');
      setFeedback('Género creado correctamente.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el género');
    }
  }

  async function saveRename(id: number) {
    setError('');
    setFeedback('');
    try {
      await apiFetch('/api/admin/music-genres/' + id, {
        method: 'PATCH',
        body: JSON.stringify({ name: editingName }),
      });
      setEditingId(null);
      setFeedback('Nombre actualizado.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el nombre');
    }
  }

  async function deleteGenre(genre: GenreRecord) {
    if (!window.confirm('¿Eliminar el género "' + genre.name + '"? Los archivos permanecerán intactos y quedarán pendientes de clasificación.')) return;
    setBusyId(genre.id);
    setError('');
    setFeedback('');
    try {
      const result = await apiFetch<{ affectedMedia: number }>('/api/admin/music-genres/' + genre.id, { method: 'DELETE' });
      setFeedback('Género eliminado. ' + result.affectedMedia + ' elementos conservados sin clasificación.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el género');
    } finally {
      setBusyId(null);
    }
  }

  function candidateLabel(item: MediaCandidate): string {
    let tags: Record<string, string> = {};
    try { tags = JSON.parse(item.metadata_json || '{}') as Record<string, string>; } catch { /* filename fallback */ }
    const title = item.indexed_title || tags.title || item.file_name.replace(/\.[^.]+$/, '');
    const artist = item.indexed_artist || tags.artist || tags.album_artist || 'Artista desconocido';
    return artist + ' — ' + title + ' (#' + item.id + ')';
  }

  async function saveManualLink() {
    if (!linkSongId || !linkVideoId) {
      setError('Selecciona la canción y el videoclip que deseas relacionar.');
      return;
    }
    setError('');
    setFeedback('');
    try {
      await apiFetch('/api/admin/music-video-links', {
        method: 'POST',
        body: JSON.stringify({ songMediaId: Number(linkSongId), videoMediaId: Number(linkVideoId) }),
      });
      setFeedback('Canción y videoclip relacionados correctamente.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la relación');
    }
  }

  async function applyPendingClassification() {
    if (selectedPendingIds.length === 0) return;
    const body = {
      scope,
      mediaIds: selectedPendingIds,
      genreIds: pendingGenreIds,
      ...(scope === 'video' && pendingVideoType !== '__keep__' ? { videoType: pendingVideoType } : {}),
    };
    try {
      await apiFetch('/api/admin/music-genres/bulk-assign', { method: 'POST', body: JSON.stringify(body) });
      setSelectedPendingIds([]);
      setPendingGenreIds([]);
      setPendingVideoType('__keep__');
      setFeedback('Clasificación manual guardada para los elementos seleccionados.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo clasificar la selección');
    }
  }

  async function clearManualLink(songId: number) {
    await apiFetch('/api/admin/music-video-links/' + songId, { method: 'DELETE' });
    setFeedback('Relación eliminada.');
    await load();
  }

  async function uploadImage(id: number, file: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError('Utiliza una imagen JPG, PNG o WebP de hasta 10 MB.');
      return;
    }
    const base64Data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No se pudo leer la imagen'));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
      reader.readAsDataURL(file);
    });
    try {
      await apiFetch('/api/admin/music-genres/' + id + '/image', {
        method: 'PUT',
        body: JSON.stringify({ base64Data }),
      });
      setFeedback('Imagen del género actualizada.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la imagen');
    }
  }

  const visible = genres.filter((genre) => genre.scope === scope);
  const pendingCount = pending.find((entry) => entry.media_type === scope)?.total || 0;
  const visibleCandidates = scope === 'music' ? songCandidates : pendingVideoCandidates;
  const unclassifiedCandidates = visibleCandidates.filter((item) => item.has_manual_override !== 1 && parseMusicVideoGenres(item.genres_json).length === 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Géneros musicales y videoclips</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Administra los géneros de Música y Vídeos musicales, sus portadas y las asignaciones a cada archivo multimedia.</p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">
          <RefreshCw className="h-3.5 w-3.5" /> Actualizar
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120]">
          <p className="text-xs text-slate-500">Géneros de Música</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{genres.filter((item) => item.scope === 'music').length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120]">
          <p className="text-xs text-slate-500">Géneros de Vídeos</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{genres.filter((item) => item.scope === 'video').length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120]">
          <p className="text-xs text-slate-500">Pendientes de clasificar ({scope === 'music' ? 'Música' : 'Vídeos'})</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{pendingCount}</p>
        </div>
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={() => { setScope('music'); setSelectedPendingIds([]); setPendingGenreIds([]); }} aria-pressed={scope === 'music'}
          className={'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ' + (scope === 'music' ? 'bg-blue-600 text-white' : 'border border-slate-200 dark:border-slate-700')}>
          <Music2 className="h-4 w-4" /> Música
        </button>
        <button type="button" onClick={() => { setScope('video'); setSelectedPendingIds([]); setPendingGenreIds([]); }} aria-pressed={scope === 'video'}
          className={'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ' + (scope === 'video' ? 'bg-blue-600 text-white' : 'border border-slate-200 dark:border-slate-700')}>
          <Video className="h-4 w-4" /> Vídeos musicales
        </button>
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Elementos pendientes de clasificación</h2>
            <p className="mt-1 text-xs text-slate-500">Se muestran los elementos sin género detectado dentro de los resultados cargados. Selecciona solo contenido que pertenezca a esta sección.</p>
          </div>
          <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-600">{unclassifiedCandidates.length} candidatos sin género</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {unclassifiedCandidates.slice(0, 60).map((item) => (
            <label key={item.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700">
              <input type="checkbox" checked={selectedPendingIds.includes(item.id)}
                onChange={(event) => setSelectedPendingIds((previous) => event.target.checked
                  ? [...previous, item.id] : previous.filter((id) => id !== item.id))}
                className="h-4 w-4 shrink-0 accent-blue-600" />
              <span className="min-w-0 flex-1 truncate">{candidateLabel(item)}</span>
            </label>
          ))}
        </div>
        {unclassifiedCandidates.length > 60 && <p className="text-[11px] text-slate-500">Se muestran 60 elementos de los resultados actuales. Usa el buscador para acotar la lista.</p>}
        {selectedPendingIds.length > 0 && (
          <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
            <p className="text-xs font-semibold">{selectedPendingIds.length} seleccionados para clasificar</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visible.filter((genre) => genre.name !== 'Sin género').map((genre) => (
                <label key={genre.id} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={pendingGenreIds.includes(genre.id)}
                    onChange={(event) => setPendingGenreIds((previous) => event.target.checked
                      ? [...previous, genre.id] : previous.filter((id) => id !== genre.id))}
                    className="h-3.5 w-3.5 accent-blue-600" />
                  {genre.name}
                </label>
              ))}
            </div>
            {scope === 'video' && (
              <select value={pendingVideoType} onChange={(event) => setPendingVideoType(event.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#060913]">
                <option value="__keep__">Mantener tipo actual</option>
                <option value="">Sin tipo específico / limpiar tipo</option>
                {['Videoclips oficiales','Lyric Videos','Visualizers','Audio oficial','Presentaciones en vivo','Conciertos','Sesiones acústicas','Videos de baile','Freestyle','Detrás de cámaras'].map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
            )}
            <p className="text-[11px] text-slate-500">Dejar todos los géneros desmarcados guarda una decisión manual «Sin género» y evita futuras reclasificaciones automáticas.</p>
            <button type="button" onClick={() => void applyPendingClassification()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">Guardar clasificación manual</button>
          </div>
        )}
      </section>

      <form onSubmit={createGenre} className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120] sm:flex-row">
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required
          placeholder={scope === 'music' ? 'Nuevo género musical' : 'Nuevo género para videoclips'}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700" />
        <button type="submit" className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          <Plus className="h-4 w-4" /> Crear género
        </button>
      </form>

      {feedback && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{feedback}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {loading ? <p className="py-8 text-center text-sm text-slate-500">Cargando catálogo de géneros…</p> : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((genre) => (
            <article key={genre.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#0B1120]">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-blue-950 via-slate-900 to-violet-950">
                {genre.image_path && <img src={buildGenreImageUrl(genre.id)} alt="" className="h-full w-full object-cover" />}
                <label title="Cambiar imagen" className="absolute bottom-1 right-1 cursor-pointer rounded-md bg-black/70 p-1 text-white">
                  <ImagePlus className="h-3 w-3" />
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) void uploadImage(genre.id, file);
                    event.currentTarget.value = '';
                  }} />
                </label>
              </div>
              <div className="min-w-0 flex-1">
                {editingId === genre.id ? (
                  <div className="flex items-center gap-1">
                    <input autoFocus value={editingName} onChange={(event) => setEditingName(event.target.value)}
                      className="min-w-0 w-full rounded border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-700" />
                    <button type="button" onClick={() => void saveRename(genre.id)} aria-label="Guardar nombre" className="p-1 text-emerald-500"><Check className="h-4 w-4" /></button>
                    <button type="button" onClick={() => setEditingId(null)} aria-label="Cancelar" className="p-1 text-slate-400"><X className="h-4 w-4" /></button>
                  </div>
                ) : (
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{genre.name}</p>
                )}
                <p className="mt-1 text-xs text-slate-500">{genre.media_count} elementos · {genre.is_custom ? 'Personalizado' : 'Predefinido'}</p>
              </div>
              {genre.name !== 'Sin género' && (
                <div className="flex shrink-0 flex-col gap-1">
                  <button type="button" onClick={() => { setEditingId(genre.id); setEditingName(genre.name); }} title="Cambiar nombre" className="rounded-lg p-2 text-slate-400 hover:text-blue-500"><Pencil className="h-4 w-4" /></button>
                  <button type="button" disabled={busyId === genre.id} onClick={() => void deleteGenre(genre)} title="Eliminar género" className="rounded-lg p-2 text-slate-400 hover:text-red-500 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0B1120]">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Relación manual entre canción y videoclip</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Selecciona una coincidencia fiable. Las asociaciones automáticas ambiguas no se crean.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input value={candidateQuery} onChange={(event) => setCandidateQuery(event.target.value)} placeholder="Buscar por artista, título o nombre de archivo"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700" />
          <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">Buscar</button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Canción
            <select value={linkSongId} onChange={(event) => setLinkSongId(event.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#060913]">
              <option value="">Seleccionar canción</option>
              {songCandidates.map((item) => <option key={item.id} value={item.id}>{candidateLabel(item)}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Videoclip
            <select value={linkVideoId} onChange={(event) => setLinkVideoId(event.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-[#060913]">
              <option value="">Seleccionar videoclip</option>
              {videoCandidates.map((item) => <option key={item.id} value={item.id}>{candidateLabel(item)}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void saveManualLink()} className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">Guardar relación manual</button>
          <span className="text-xs text-slate-500">{songCandidates.length} canciones y {videoCandidates.length} vídeos en los resultados (máximo 300 por tipo).</span>
        </div>
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Relaciones actuales</p>
          {[...songCandidates.filter((item) => item.linked_media_file_id), ...videoCandidates.filter((item) => item.linked_media_file_id)]
            .filter((item, index, rows) => rows.findIndex((row) => row.id === item.id) === index)
            .slice(0, 20)
            .map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                <p className="min-w-0 truncate text-xs text-slate-700 dark:text-slate-300">{candidateLabel(item)} ↔ #{item.linked_media_file_id}</p>
                <button type="button" onClick={() => void clearManualLink(item.media_type === 'music' ? item.id : Number(item.linked_media_file_id))}
                  className="shrink-0 rounded border border-slate-200 px-2 py-1 text-[10px] text-red-500 dark:border-slate-700">Desvincular</button>
              </div>
            ))}
        </div>
      </section>

      <p className="text-xs text-slate-500 dark:text-slate-400">Las decisiones manuales se conservan después de escaneos posteriores. Eliminar una categoría no elimina canciones ni videoclips.</p>
    </div>
  );
}
