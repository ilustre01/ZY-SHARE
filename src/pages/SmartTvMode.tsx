import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Film, Tv, Music, Image as ImageIcon, Play } from 'lucide-react';
import { apiFetch, buildThumbnailUrl } from '../services/api';
import type { MediaItem, PlaybackQueueItem, TVChannel } from '../types/zy';
import { ZyShareLogo } from '../components/ZyShareLogo';

interface SmartTvModeProps {
  onExit: () => void;
  onPlayMedia: (mediaId: number, queue?: PlaybackQueueItem[]) => void;
  onOpenLiveTv: () => void;
}

export function SmartTvMode({ onExit, onPlayMedia, onOpenLiveTv }: SmartTvModeProps) {
  const [tab, setTab] = useState<'media' | 'tv'>('media');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [channels, setChannels] = useState<TVChannel[]>([]);
  const [focusIdx, setFocusIdx] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void Promise.all([
      apiFetch<{ items: MediaItem[] }>('/api/catalog/media?type=all&limit=40'),
      apiFetch<{ channels: TVChannel[] }>('/api/livetv/channels'),
    ]).then(([mRes, cRes]) => {
      setItems(mRes.items);
      setChannels(cRes.channels);
    });
  }, []);

  const totalCount = tab === 'media' ? items.length : channels.length;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        onExit();
        return;
      }
      if (totalCount === 0) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusIdx((i) => Math.min(totalCount - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusIdx((i) => Math.min(totalCount - 1, i + 3));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusIdx((i) => Math.max(0, i - 3));
      } else if (e.key === 'Enter') {
        const el = gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-tv-tile]')[focusIdx];
        el?.click();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [focusIdx, totalCount, onExit]);

  return (
    <div className="min-h-[100dvh] bg-[#040711] text-slate-100 p-8 sm:p-12 flex flex-col gap-8">
      <header className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <ZyShareLogo size={42} subtitle="Modo Smart TV" />
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setTab('media');
                setFocusIdx(0);
              }}
              className={`px-6 py-3 rounded-xl text-lg font-semibold transition-colors ${
                tab === 'media' ? 'bg-blue-600 text-white' : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              Biblioteca Multimedia ({items.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('tv');
                setFocusIdx(0);
              }}
              className={`px-6 py-3 rounded-xl text-lg font-semibold transition-colors ${
                tab === 'tv' ? 'bg-blue-600 text-white' : 'bg-white/10 text-slate-300 hover:bg-white/15'
              }`}
            >
              ZY LIVE TV ({channels.length})
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-3 px-6 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-lg font-semibold text-white"
        >
          <ArrowLeft className="w-5 h-5" />
          <span>Salir del modo TV (Esc)</span>
        </button>
      </header>

      <p className="text-sm text-slate-400">
        Navegación con flechas del teclado o control remoto · Seleccionar con OK / Enter · Volver con Esc.
      </p>

      {tab === 'media' ? (
        items.length === 0 ? (
          <div className="p-12 rounded-2xl border border-white/10 bg-[#0B1120] text-center text-lg text-slate-300">
            No hay elementos multimedia en las bibliotecas autorizadas.
          </div>
        ) : (
          <div ref={gridRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {items.map((item, idx) => {
              const title =
                item.movie_title ||
                (item.series_title ? `${item.series_title} · T${item.season_number}E${item.episode_number}` : item.file_name);
              const focused = idx === focusIdx;
              return (
                <button
                  key={item.id}
                  data-tv-tile
                  type="button"
                  onClick={() => onPlayMedia(item.id, items.map((entry) => ({ id: entry.id, title: entry.movie_title || entry.episode_title || entry.file_name, thumbnail_path: entry.thumbnail_path, media_type: entry.media_type })))}
                  className={`text-left rounded-2xl overflow-hidden border-2 transition-transform ${
                    focused
                      ? 'border-blue-500 scale-[1.02] bg-[#0F172A]'
                      : 'border-white/10 bg-[#0B1120] hover:border-white/30'
                  }`}
                >
                  <div className="aspect-video bg-slate-900 flex items-center justify-center relative">
                    {item.thumbnail_path ? (
                      <img
                        src={buildThumbnailUrl(item.id)}
                        alt={title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : item.media_type === 'music' ? (
                      <Music className="w-12 h-12 text-violet-400" />
                    ) : item.media_type === 'photo' ? (
                      <ImageIcon className="w-12 h-12 text-blue-400" />
                    ) : (
                      <Film className="w-12 h-12 text-blue-400" />
                    )}
                    <div className="absolute bottom-3 right-3 p-3 rounded-full bg-blue-600 text-white">
                      <Play className="w-5 h-5 fill-current" />
                    </div>
                  </div>
                  <div className="p-5">
                    <p className="text-xl font-bold text-white truncate">{title}</p>
                    <p className="text-sm text-slate-400 mt-1">{item.library_name}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )
      ) : channels.length === 0 ? (
        <div className="p-12 rounded-2xl border border-white/10 bg-[#0B1120] text-center text-lg text-slate-300">
          No hay canales de ZY LIVE TV cargados.
        </div>
      ) : (
        <div ref={gridRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {channels.map((ch, idx) => {
            const focused = idx === focusIdx;
            return (
              <button
                key={ch.id}
                data-tv-tile
                type="button"
                onClick={onOpenLiveTv}
                className={`p-6 rounded-2xl border-2 text-left flex items-center gap-5 transition-transform ${
                  focused
                    ? 'border-blue-500 scale-[1.02] bg-[#0F172A]'
                    : 'border-white/10 bg-[#0B1120] hover:border-white/30'
                }`}
              >
                <div className="w-16 h-16 rounded-xl bg-blue-600/20 text-blue-400 flex items-center justify-center shrink-0">
                  <Tv className="w-8 h-8" />
                </div>
                <div className="min-w-0">
                  <p className="text-xl font-bold text-white truncate">{ch.name}</p>
                  <p className="text-sm text-slate-400 mt-1 truncate">{ch.category_name || ch.group_title}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
