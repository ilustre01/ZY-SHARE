import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Subtitles,
  Settings2,
  X,
  Heart,
  Bookmark,
  ListMusic,
} from 'lucide-react';
import {
  apiFetch,
  buildMediaStreamUrl,
  buildSubtitleUrl,
  buildThumbnailUrl,
} from '../services/api';
import type { MediaItem, PlaybackQueueItem, SubtitleTrack } from '../types/zy';
import { getNextQueueItem as resolveNextQueueItem, getPreviousQueueItem as resolvePreviousQueueItem } from './playbackQueue';
import { formatBytes, formatDuration } from '../utils/formatters';
import { choosePreferredSubtitleIndex } from '../../shared/subtitleLanguages.ts';

interface MediaPlayerModalProps {
  mediaId: number;
  onClose: () => void;
  onSwitchMedia: (nextMediaId: number) => void;
  isAdmin: boolean;
  queue?: PlaybackQueueItem[];
  onQueueChange: (queue: PlaybackQueueItem[]) => void;
  autoPlayNext: boolean;
  onAutoPlayNextChange: (enabled: boolean) => void;
}

interface MediaDetailPayload {
  media: MediaItem;
  linkedMediaFileId?: number | null;
  movie?: { title: string; overview: string; year: number | null; resolution: string } | null;
  episode?: {
    title: string;
    series_title: string;
    season_number: number;
    episode_number: number;
    overview: string;
  } | null;
  nextEpisode?: { media_file_id: number; title: string; season_number: number; episode_number: number; thumbnail_path?: string } | null;
  prevEpisode?: { media_file_id: number; title: string; season_number: number; episode_number: number; thumbnail_path?: string } | null;
  history?: { position_sec: number; duration_sec: number; completed: number } | null;
  isFavorite: boolean;
  inMyList: boolean;
  nativePlayable: boolean;
  preferredSubtitleLanguage?: string;
}

export function MediaPlayerModal({
  mediaId,
  onClose,
  onSwitchMedia,
  queue = [],
  onQueueChange,
  autoPlayNext,
  onAutoPlayNextChange,
}: MediaPlayerModalProps) {
  const [detail, setDetail] = useState<MediaDetailPayload | null>(null);
  // Keep the previous media source mounted while the next item's metadata loads.
  // This is essential because browsers bind fullscreen to the existing video node.
  const [streamMediaId, setStreamMediaId] = useState(mediaId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [streamMode, setStreamMode] = useState<'direct' | 'direct_stream' | 'transcode'>('direct');
  const [transcodeQuality, setTranscodeQuality] = useState('720p');
  const [activeSubIndex, setActiveSubIndex] = useState<number | null>(null);
  const [preferredSubtitleLanguage, setPreferredSubtitleLanguage] = useState('es');
  const [audioTrackIdx, setAudioTrackIdx] = useState(0);
  const [audioTracks, setAudioTracks] = useState<Array<{ id: string; label: string }>>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showQueuePanel, setShowQueuePanel] = useState(false);
  const [nextPrompt, setNextPrompt] = useState<PlaybackQueueItem | null>(null);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const lastSavedRef = useRef(0);
  const endedMediaIdRef = useRef<number | null>(null);
  const autoSwitchStartedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setActiveSubIndex(null);
    setNextPrompt(null);
    setNextCountdown(null);
    endedMediaIdRef.current = null;
    autoSwitchStartedRef.current = false;
    lastSavedRef.current = 0;

    apiFetch<MediaDetailPayload>(`/api/catalog/media/${mediaId}`)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        setStreamMediaId(mediaId);
        setStreamMode(res.nativePlayable || res.media.media_type === 'music' ? 'direct' : 'transcode');
        const preferredLanguage = res.preferredSubtitleLanguage || 'es';
        setPreferredSubtitleLanguage(preferredLanguage);
        let availableSubtitles: SubtitleTrack[] = [];
        try {
          availableSubtitles = JSON.parse(res.media.subtitles_json || '[]') as SubtitleTrack[];
        } catch {
          availableSubtitles = [];
        }
        setActiveSubIndex(choosePreferredSubtitleIndex(availableSubtitles, preferredLanguage));
        const resumePos =
          res.history && !res.history.completed && res.history.position_sec > 2
            ? res.history.position_sec
            : 0;
        setCurrentTime(resumePos);
        setDuration(res.media.duration_sec || 0);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'No se pudo cargar el archivo');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      void apiFetch('/api/playback/stop', {
        method: 'POST',
        body: JSON.stringify({ itemType: 'media', itemId: mediaId }),
      }).catch(() => {});
    };
  }, [mediaId]);

  const mediaMetadata = (() => {
    try {
      return detail?.media.metadata_json ? JSON.parse(detail.media.metadata_json) as Record<string, string> : {};
    } catch {
      return {};
    }
  })();
  const mediaArtist = mediaMetadata.album_artist || mediaMetadata.artist || mediaMetadata.performer || '';
  const metadataTitle = mediaMetadata.title || detail?.media.file_name.replace(/\.[^.]+$/, '') || '';
  const title = detail
    ? detail.movie?.title ||
      (detail.episode
        ? `${detail.episode.series_title} · T${detail.episode.season_number}E${detail.episode.episode_number} — ${detail.episode.title}`
        : (detail.media.media_type === 'music' || detail.media.media_type === 'video' ? metadataTitle : detail.media.file_name))
    : 'Cargando...';

  const historyNotifiedForMediaRef = useRef<number | null>(null);

  useEffect(() => {
    historyNotifiedForMediaRef.current = null;
  }, [streamMediaId]);

  function saveProgress(pos: number, dur: number, completed = false) {
    if (!detail) return;
    const shouldNotifyHistory = completed ||
      (pos <= 2 && historyNotifiedForMediaRef.current !== streamMediaId);
    if (pos <= 2) historyNotifiedForMediaRef.current = streamMediaId;
    void apiFetch('/api/playback/progress', {
      method: 'POST',
      body: JSON.stringify({
        mediaFileId: streamMediaId,
        positionSec: pos,
        durationSec: dur,
        completed,
        title,
        mode: streamMode === 'direct' ? 'Direct Play' : streamMode === 'direct_stream' ? 'Direct Stream' : `Transcode ${transcodeQuality}`,
      }),
    }).then(() => {
      if (shouldNotifyHistory) window.dispatchEvent(new Event('zy:playback-history-changed'));
    }).catch(() => {});
  }

  function getActiveElement(): HTMLMediaElement | null {
    if (detail?.media.media_type === 'music') return audioRef.current;
    return videoRef.current;
  }

  function getNextQueueItem(): PlaybackQueueItem | null {
    return resolveNextQueueItem(queue, mediaId, detail?.episode ? detail.nextEpisode : null);
  }

  function getPreviousQueueItem(): PlaybackQueueItem | null {
    return resolvePreviousQueueItem(queue, mediaId, detail?.episode ? detail.prevEpisode : null);
  }

  function moveQueueItem(mediaItemId: number, direction: -1 | 1) {
    const currentIndex = queue.findIndex((item) => item.id === mediaItemId);
    const activeIndex = queue.findIndex((item) => item.id === mediaId);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || currentIndex === activeIndex || nextIndex < 0 || nextIndex >= queue.length) return;
    if (nextIndex === activeIndex) return;
    const next = [...queue];
    [next[currentIndex], next[nextIndex]] = [next[nextIndex], next[currentIndex]];
    onQueueChange(next);
  }

  function removeQueueItem(mediaItemId: number) {
    if (mediaItemId === mediaId) return;
    onQueueChange(queue.filter((item) => item.id !== mediaItemId));
  }

  function switchToMedia(nextId: number) {
    saveProgress(currentTime, duration);
    setNextPrompt(null);
    setNextCountdown(null);
    onSwitchMedia(nextId);
  }

  function switchToNext() {
    if (!nextPrompt || autoSwitchStartedRef.current) return;
    autoSwitchStartedRef.current = true;
    const nextId = nextPrompt.id;
    setNextPrompt(null);
    setNextCountdown(null);
    onSwitchMedia(nextId);
  }

  function handleMediaEnded() {
    if (endedMediaIdRef.current === mediaId) return;
    endedMediaIdRef.current = mediaId;
    saveProgress(duration, duration, true);
    const next = getNextQueueItem();
    if (!next) return;
    autoSwitchStartedRef.current = false;
    setNextPrompt(next);
    setNextCountdown(autoPlayNext ? 8 : null);
  }

  function cancelNext() {
    setNextPrompt(null);
    setNextCountdown(null);
  }

  useEffect(() => {
    if (!nextPrompt || nextCountdown === null) return;
    if (nextCountdown <= 0) {
      switchToNext();
      return;
    }
    const timer = window.setTimeout(() => setNextCountdown((value) =>
      value === null ? null : Math.max(0, value - 1)
    ), 1000);
    return () => window.clearTimeout(timer);
  }, [nextPrompt, nextCountdown]);

  useEffect(() => {
    if (!nextPrompt) return;
    setNextCountdown(autoPlayNext ? 8 : null);
  }, [autoPlayNext]);

  function togglePlay() {
    const el = getActiveElement();
    if (!el) return;
    if (el.paused) {
      void el.play();
    } else {
      el.pause();
    }
  }

  function seekRelative(delta: number) {
    const el = getActiveElement();
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || duration || 0, el.currentTime + delta));
  }

  function handleSeekBar(val: number) {
    const el = getActiveElement();
    if (!el) return;
    el.currentTime = val;
    setCurrentTime(val);
  }

  function handleVolumeChange(val: number) {
    setVolume(val);
    setMuted(val === 0);
    const el = getActiveElement();
    if (el) {
      el.volume = val;
      el.muted = val === 0;
    }
  }

  function toggleMute() {
    const el = getActiveElement();
    const next = !muted;
    setMuted(next);
    if (el) el.muted = next;
  }

  function changeSpeed(rate: number) {
    setPlaybackRate(rate);
    const el = getActiveElement();
    if (el) el.playbackRate = rate;
  }

  async function toggleFullscreen() {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container) return;

    // iOS Safari exposes a native fullscreen method on the video element
    // instead of the standard Fullscreen API.
    const legacyVideo = video as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitDisplayingFullscreen?: boolean;
      webkitExitFullscreen?: () => void;
    }) | null;

    if (document.fullscreenElement || legacyVideo?.webkitDisplayingFullscreen) {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      } else if (legacyVideo?.webkitDisplayingFullscreen) {
        try { legacyVideo.webkitExitFullscreen?.(); } catch { /* Safari handles the transition */ }
      }
      setIsFullscreen(false);
      return;
    }

    if (legacyVideo?.webkitEnterFullscreen) {
      try {
        legacyVideo.webkitEnterFullscreen();
        setIsFullscreen(true);
        return;
      } catch { /* Fall back to the standard API */ }
    }

    // Request fullscreen on the actual video surface. Some browsers reject a
    // fullscreen request for a fixed modal container, while accepting the video.
    const videoWithFullscreen = video as (HTMLVideoElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    const useVideoTarget = Boolean(videoWithFullscreen && (videoWithFullscreen.requestFullscreen || videoWithFullscreen.webkitRequestFullscreen));
    const target: HTMLElement = useVideoTarget && video ? video : container;
    const targetWithFullscreen = target as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    const request = target.requestFullscreen || targetWithFullscreen.webkitRequestFullscreen;
    if (request) {
      try {
        await request.call(target);
        setIsFullscreen(true);
      } catch {
        setError('El navegador bloqueó la pantalla completa. Pulsa el botón desde el reproductor y comprueba que el navegador esté actualizado.');
      }
    } else {
      setError('Este navegador no permite pantalla completa en este dispositivo. Puedes usar la opción de pantalla completa del navegador.');
    }
  }

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(
      document.fullscreenElement ||
      (videoRef.current as (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }) | null)?.webkitDisplayingFullscreen
    ));
    document.addEventListener('fullscreenchange', syncFullscreen);
    const video = videoRef.current as (HTMLVideoElement & { addEventListener: (name: string, listener: () => void) => void; removeEventListener: (name: string, listener: () => void) => void }) | null;
    video?.addEventListener('webkitbeginfullscreen', syncFullscreen);
    video?.addEventListener('webkitendfullscreen', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      video?.removeEventListener('webkitbeginfullscreen', syncFullscreen);
      video?.removeEventListener('webkitendfullscreen', syncFullscreen);
    };
  }, [detail, mediaId]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        seekRelative(10);
      } else if (e.key === 'ArrowLeft') {
        seekRelative(-10);
      } else if (e.key.toLowerCase() === 'f') {
        void toggleFullscreen();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function applySubtitleTrack(index: number | null) {
    const video = videoRef.current;
    if (!video) return;
    for (let trackIndex = 0; trackIndex < video.textTracks.length; trackIndex += 1) {
      video.textTracks[trackIndex].mode = index === trackIndex ? 'showing' : 'disabled';
    }
  }

  async function updatePreferredSubtitleLanguage(language: string) {
    setPreferredSubtitleLanguage(language);
    const nextIndex = choosePreferredSubtitleIndex(subtitles, language);
    setActiveSubIndex(nextIndex);
    applySubtitleTrack(nextIndex);
    try {
      await apiFetch('/api/auth/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: { preferredSubtitleLanguage: language } }),
      });
    } catch {
      setError('No se pudo guardar el idioma preferido de subtítulos.');
    }
  }

  useEffect(() => {
    // The video element stays mounted when switching episodes. Re-apply the new
    // episode's default after React updates its individual <track> children.
    applySubtitleTrack(activeSubIndex);
  }, [activeSubIndex, streamMediaId, detail?.media.subtitles_json]);

  async function toggleFavorite() {
    if (!detail) return;
    const res = await apiFetch<{ active: boolean }>('/api/user/favorites', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'media', targetId: mediaId }),
    });
    setDetail({ ...detail, isFavorite: res.active });
    window.dispatchEvent(new Event('zy:favorites-changed'));
  }

  async function toggleMyList() {
    if (!detail) return;
    const res = await apiFetch<{ active: boolean }>('/api/user/mylist', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'media', targetId: mediaId }),
    });
    setDetail({ ...detail, inMyList: res.active });
  }

  const subtitles: SubtitleTrack[] = (() => {
    if (!detail?.media.subtitles_json) return [];
    try {
      return JSON.parse(detail.media.subtitles_json) as SubtitleTrack[];
    } catch {
      return [];
    }
  })();

  const streamUrl = detail
    ? buildMediaStreamUrl(streamMediaId, {
        mode: streamMode,
        quality: transcodeQuality,
        start: streamMode !== 'direct' ? currentTime : 0,
      })
    : '';

  const isPhoto = detail?.media.media_type === 'photo';
  const isMusic = detail?.media.media_type === 'music';
  const previousQueueItem = getPreviousQueueItem();
  const followingQueueItem = getNextQueueItem();

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Reproductor: ${title}`}
      className="fixed top-0 left-0 right-0 h-[100dvh] z-50 bg-[#04060E]/95 backdrop-blur-md flex flex-col text-slate-100"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/10 bg-[#060913]/90">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-white truncate">{title}</h2>
          {detail && (
            <p className="text-xs text-slate-400 tabular-nums">
              {(detail.media.media_type === 'music' || detail.media.media_type === 'video') && mediaArtist ? <>{mediaArtist}{' · '}</> : null}
              {detail.media.extension.toUpperCase().replace('.', '')}
              {' · '}
              {formatBytes(detail.media.size_bytes)}
              {detail.media.width > 0 ? ` · ${detail.media.width}×${detail.media.height}` : ''}
              {detail.media.video_codec ? ` · ${detail.media.video_codec}` : ''}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {detail && (
            <>
              <button
                type="button"
                onClick={() => setShowQueuePanel((visible) => !visible)}
                aria-label="Gestionar cola de reproducción"
                aria-pressed={showQueuePanel}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
              >
                <ListMusic className="h-4 w-4" />
                Cola <span className="rounded-full bg-white/10 px-1.5 py-0.5 tabular-nums">{queue.length}</span>
              </button>
              {detail.linkedMediaFileId && (
                <button
                  type="button"
                  onClick={() => switchToMedia(Number(detail.linkedMediaFileId))}
                  className="rounded-lg border border-violet-400/30 px-3 py-2 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/15"
                >
                  {isMusic ? 'Ver videoclip' : 'Escuchar canción'}
                </button>
              )}
              <button
                type="button"
                onClick={toggleFavorite}
                aria-label={detail.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                className={`p-2 rounded-lg border transition-colors ${
                  detail.isFavorite
                    ? 'border-blue-500/60 bg-blue-600/20 text-blue-300'
                    : 'border-white/10 hover:bg-white/10 text-slate-300'
                }`}
              >
                <Heart className={`w-4 h-4 ${detail.isFavorite ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={toggleMyList}
                aria-label={detail.inMyList ? 'Quitar de mi lista' : 'Añadir a mi lista'}
                className={`p-2 rounded-lg border transition-colors ${
                  detail.inMyList
                    ? 'border-violet-500/60 bg-violet-600/20 text-violet-300'
                    : 'border-white/10 hover:bg-white/10 text-slate-300'
                }`}
              >
                <Bookmark className={`w-4 h-4 ${detail.inMyList ? 'fill-current' : ''}`} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              saveProgress(currentTime, duration);
              onClose();
            }}
            aria-label="Cerrar reproductor"
            className="p-2 rounded-lg border border-white/10 hover:bg-white/10 text-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Media Viewport */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden p-4">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
            <div className="px-4 py-2 rounded-xl border border-white/10 bg-[#0B1120]/80 backdrop-blur text-sm text-slate-200">
              Preparando el siguiente contenido…
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="absolute inset-x-4 top-4 z-20 mx-auto max-w-md p-4 rounded-xl border border-red-500/40 bg-red-950/90 text-sm text-red-200 shadow-xl">
            {error}
          </div>
        )}

        {!loading && !error && detail && isPhoto && (
          <img
            src={streamUrl}
            alt={detail.media.file_name}
            referrerPolicy="no-referrer"
            className="max-h-full max-w-full object-contain rounded-lg shadow-2xl"
          />
        )}

        {!loading && !error && detail && isMusic && (
          <div className="w-full max-w-lg p-8 rounded-2xl border border-white/10 bg-[#0B1120] text-center space-y-5">
            <img
              src="/src/assets/images/zy_avatar_obsidian_1796280616321.jpg"
              alt={detail.media.file_name}
              referrerPolicy="no-referrer"
              className="w-40 h-40 mx-auto rounded-xl object-cover border border-white/10"
            />
            <div>
              <h3 className="font-display text-lg font-semibold text-white truncate">
                {detail.media.file_name}
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Audio local · {detail.media.audio_codec || detail.media.extension.slice(1).toUpperCase()}
              </p>
            </div>
            <audio
              ref={audioRef}
              key={`${mediaId}-${streamMode}`}
              src={streamUrl}
              autoPlay
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => {
                if (streamMode !== 'transcode') {
                  setError('');
                  setCurrentTime(audioRef.current?.currentTime || currentTime);
                  setStreamMode('transcode');
                } else {
                  setError('No se pudo reproducir ni convertir este audio. Comprueba que FFmpeg esté disponible en el servidor y revisa sus registros.');
                }
              }}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                setDuration(el.duration || detail.media.duration_sec || 0);
                if (currentTime > 0 && currentTime < el.duration) el.currentTime = currentTime;
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                if (Math.abs(t - lastSavedRef.current) >= 5) {
                  lastSavedRef.current = t;
                  saveProgress(t, e.currentTarget.duration || duration);
                }
              }}
              onEnded={handleMediaEnded}
              className="hidden"
            />
          </div>
        )}

        {detail && !isPhoto && !isMusic && (
          <video
            ref={videoRef}
            src={streamUrl}
            autoPlay
            playsInline
            controls={isFullscreen}
            crossOrigin="anonymous"
            onClick={togglePlay}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={(e) => {
              if (streamMode !== 'transcode') {
                setError('');
                setCurrentTime(e.currentTarget.currentTime || currentTime);
                setStreamMode('transcode');
              } else {
                setError('No se pudo reproducir el vídeo ni convertirlo a un formato compatible. Comprueba FFmpeg y consulta los registros del servidor para ver el error exacto.');
              }
            }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDuration(v.duration || detail.media.duration_sec || 0);
              if (streamMode === 'direct' && currentTime > 0 && currentTime < v.duration) {
                v.currentTime = currentTime;
              }
              v.playbackRate = playbackRate;
              const rawTracks = (v as unknown as { audioTracks?: ArrayLike<{ id: string; label: string; enabled: boolean }> }).audioTracks;
              if (rawTracks && rawTracks.length > 0) {
                const list: Array<{ id: string; label: string }> = [];
                for (let i = 0; i < rawTracks.length; i++) {
                  list.push({ id: rawTracks[i].id || String(i), label: rawTracks[i].label || `Pista ${i + 1}` });
                }
                setAudioTracks(list);
              }
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              if (Math.abs(t - lastSavedRef.current) >= 5) {
                lastSavedRef.current = t;
                saveProgress(t, e.currentTarget.duration || duration);
              }
            }}
            onEnded={handleMediaEnded}
            className="max-h-full max-w-full w-full h-full object-contain rounded-lg"
          >
            {subtitles.map((sub, idx) => (
              <track
                key={sub.path}
                kind="subtitles"
                label={sub.label}
                srcLang={sub.lang || 'es'}
                src={buildSubtitleUrl(streamMediaId, idx)}
                default={activeSubIndex === idx}
                onLoad={(event) => {
                  event.currentTarget.track.mode = activeSubIndex === idx ? 'showing' : 'disabled';
                }}
              />
            ))}
          </video>
        )}

        {/* Settings Overlay */}
        {showSettingsMenu && detail && !isPhoto && (
          <div className="absolute bottom-4 right-5 w-72 p-4 rounded-xl border border-white/15 bg-[#0B1120]/95 backdrop-blur-xl shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Ajustes de reproducción</span>
              <button type="button" onClick={() => setShowSettingsMenu(false)} className="text-slate-400 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-slate-200 font-medium">Reproducción automática</p>
                <p className="text-[11px] text-slate-400">Continuar con el siguiente elemento de la cola</p>
              </div>
              <button type="button" onClick={() => onAutoPlayNextChange(!autoPlayNext)}
                aria-pressed={autoPlayNext}
                className={'px-3 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 ' + (autoPlayNext ? 'bg-blue-600 text-white' : 'bg-white/10 text-slate-300')}>
                {autoPlayNext ? 'Activada' : 'Desactivada'}
              </button>
            </div>

            {!isMusic && (
              <div>
                <p className="text-slate-400 mb-1.5">Modo de streaming</p>
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { id: 'direct', label: 'Direct Play' },
                    { id: 'direct_stream', label: 'Remux' },
                    { id: 'transcode', label: 'Transcode' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setStreamMode(m.id as 'direct' | 'direct_stream' | 'transcode')}
                      className={`px-2 py-1.5 rounded-md font-medium transition-colors ${
                        streamMode === m.id ? 'bg-blue-600 text-white' : 'bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {streamMode === 'transcode' && !isMusic && (
              <div>
                <p className="text-slate-400 mb-1.5">Calidad objetivo</p>
                <div className="grid grid-cols-4 gap-1">
                  {['1080p', '720p', '480p', '360p'].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setTranscodeQuality(q)}
                      className={`px-2 py-1.5 rounded-md font-medium tabular-nums ${
                        transcodeQuality === q ? 'bg-blue-600 text-white' : 'bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <p className="text-slate-400 mb-1.5">Velocidad</p>
              <div className="grid grid-cols-5 gap-1">
                {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => changeSpeed(r)}
                    className={`px-1.5 py-1.5 rounded-md font-medium tabular-nums ${
                      playbackRate === r ? 'bg-blue-600 text-white' : 'bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>
            </div>

            {audioTracks.length > 1 && (
              <div>
                <p className="text-slate-400 mb-1.5">Pista de audio</p>
                <select
                  value={audioTrackIdx}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setAudioTrackIdx(idx);
                    const v = videoRef.current as unknown as {
                      audioTracks?: Array<{ enabled: boolean }>;
                    } | null;
                    if (v?.audioTracks) {
                      for (let i = 0; i < v.audioTracks.length; i++) {
                        v.audioTracks[i].enabled = i === idx;
                      }
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-white"
                >
                  {audioTracks.map((t, i) => (
                    <option key={t.id} value={i} className="bg-slate-900">
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isMusic && (
              <div>
                <p className="text-slate-400 mb-1.5">Idioma preferido automático</p>
                <select
                  value={preferredSubtitleLanguage}
                  onChange={(event) => void updatePreferredSubtitleLanguage(event.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-white"
                >
                  <option value="es" className="bg-slate-900">Español</option>
                  <option value="en" className="bg-slate-900">English</option>
                  <option value="fr" className="bg-slate-900">Français</option>
                  <option value="de" className="bg-slate-900">Deutsch</option>
                  <option value="it" className="bg-slate-900">Italiano</option>
                  <option value="pt" className="bg-slate-900">Português</option>
                  <option value="nl" className="bg-slate-900">Nederlands</option>
                  <option value="ru" className="bg-slate-900">Русский</option>
                  <option value="ja" className="bg-slate-900">日本語</option>
                  <option value="zh" className="bg-slate-900">中文</option>
                  <option value="ko" className="bg-slate-900">한국어</option>
                  <option value="ar" className="bg-slate-900">العربية</option>
                  <option value="auto" className="bg-slate-900">Automático</option>
                </select>
              </div>
            )}

            {subtitles.length > 0 && (
              <div>
                <p className="text-slate-400 mb-1.5">Pista de subtítulos de este vídeo</p>
                <select
                  value={activeSubIndex === null ? '' : String(activeSubIndex)}
                  onChange={(e) => {
                    const val = e.target.value === '' ? null : Number(e.target.value);
                    setActiveSubIndex(val);
                    applySubtitleTrack(val);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-md bg-white/5 border border-white/10 text-white"
                >
                  <option value="" className="bg-slate-900">Desactivados</option>
                  {subtitles.map((s, idx) => (
                    <option key={s.path} value={idx} className="bg-slate-900">
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
        {nextPrompt && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(92%,420px)] p-4 rounded-2xl border border-white/15 bg-[#0B1120]/95 backdrop-blur-xl shadow-2xl space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-900 shrink-0 flex items-center justify-center">
                {nextPrompt.thumbnail_path ? (
                  <img src={buildThumbnailUrl(nextPrompt.id)} alt={nextPrompt.title} className="w-full h-full object-cover" />
                ) : <Play className="w-6 h-6 text-blue-300" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wide text-blue-300">Siguiente contenido</p>
                <p className="text-sm font-semibold text-white truncate">{nextPrompt.title}</p>
                <p className="text-xs text-slate-400">{nextCountdown !== null ? 'Comienza en ' + nextCountdown + ' s' : 'Reproducción automática desactivada'}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={switchToNext} className="flex-1 inline-flex justify-center items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">
                <Play className="w-3.5 h-3.5 fill-current" /> Reproducir ahora
              </button>
              <button type="button" onClick={cancelNext} className="px-3 py-2 rounded-lg border border-white/15 text-slate-200 text-xs">Cancelar</button>
            </div>
            <button type="button" onClick={() => onAutoPlayNextChange(!autoPlayNext)} className="text-xs text-slate-400 hover:text-white">
              {autoPlayNext ? 'Desactivar reproducción automática' : 'Activar reproducción automática'}
            </button>
          </div>
        )}
      </div>

      {/* Transport Controls */}
      {!isPhoto && detail && (
        <div className="px-5 py-3.5 border-t border-white/10 bg-[#060913]/95 space-y-2.5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums text-slate-300 w-14 text-right">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              aria-label="Posición de reproducción"
              min={0}
              max={Math.max(duration, 1)}
              step={1}
              value={Math.min(currentTime, Math.max(duration, 1))}
              onChange={(e) => handleSeekBar(Number(e.target.value))}
              className="flex-1 accent-blue-500 h-1.5 cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums text-slate-400 w-14">
              {formatDuration(duration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {previousQueueItem && (
                <button
                  type="button"
                  onClick={() => switchToMedia(previousQueueItem.id)}
                  aria-label="Episodio anterior"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => seekRelative(-10)}
                aria-label="Retroceder 10 segundos"
                className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pausar' : 'Reproducir'}
                className="p-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
              </button>
              <button
                type="button"
                onClick={() => seekRelative(10)}
                aria-label="Adelantar 10 segundos"
                className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              {followingQueueItem && (
                <button
                  type="button"
                  onClick={() => switchToMedia(followingQueueItem.id)}
                  aria-label={isMusic ? 'Siguiente canción' : 'Siguiente contenido'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>{isMusic ? 'Siguiente canción' : detail.episode ? 'Siguiente episodio' : 'Siguiente'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  aria-label="Volumen"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="w-20 accent-blue-500 h-1.5 cursor-pointer"
                />
              </div>

              {subtitles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSettingsMenu((s) => !s)}
                  aria-label="Subtítulos disponibles"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200"
                >
                  <Subtitles className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSettingsMenu((s) => !s)}
                aria-label="Opciones de reproducción y transcodificación"
                className="p-2 rounded-lg hover:bg-white/10 text-slate-200"
              >
                <Settings2 className="w-4 h-4" />
              </button>

              {!isMusic && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200"
                >
                  {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {showQueuePanel && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-label="Cola de reproducción"
            className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0B1120] shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 p-4">
              <div>
                <h3 className="font-display text-base font-semibold text-white">Cola de reproducción</h3>
                <p className="mt-1 text-xs text-slate-400">{queue.length} elementos · Los cambios se aplican inmediatamente</p>
              </div>
              <button type="button" onClick={() => setShowQueuePanel(false)}
                className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:bg-white/10">Cerrar</button>
            </div>
            {queue.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">La cola está vacía. Añade canciones o videoclips desde la biblioteca mientras reproduces.</div>
            ) : (
              <ol className="min-h-0 space-y-1 overflow-y-auto p-3">
                {queue.map((item, index) => {
                  const active = item.id === mediaId;
                  return (
                    <li key={item.id} className={'flex items-center gap-3 rounded-xl border p-3 ' + (
                      active ? 'border-blue-500/50 bg-blue-500/10' : 'border-white/5 bg-white/[0.02]'
                    )}>
                      <span className="w-6 shrink-0 text-center text-xs tabular-nums text-slate-500">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-100">{item.title}</p>
                        <p className="mt-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                          {active ? 'Reproduciendo ahora' : item.media_type === 'music' ? 'Canción' : item.media_type === 'video' ? 'Vídeo musical' : 'En cola'}
                        </p>
                      </div>
                      {!active && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" disabled={index <= 0 || queue[index - 1]?.id === mediaId}
                            onClick={() => moveQueueItem(item.id, -1)} aria-label={'Mover ' + item.title + ' antes'}
                            className="rounded border border-white/10 px-2 py-1 text-xs text-slate-300 disabled:opacity-25">↑</button>
                          <button type="button" disabled={index >= queue.length - 1}
                            onClick={() => moveQueueItem(item.id, 1)} aria-label={'Mover ' + item.title + ' después'
                            }
                            className="rounded border border-white/10 px-2 py-1 text-xs text-slate-300 disabled:opacity-25">↓</button>
                          <button type="button" onClick={() => removeQueueItem(item.id)} aria-label={'Quitar ' + item.title}
                            className="rounded border border-white/10 px-2 py-1 text-xs text-red-300 hover:bg-red-500/10">×</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      )}

    </div>
  );
}
