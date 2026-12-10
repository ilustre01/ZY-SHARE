import { useEffect, useRef, useState } from 'react';
import {
  Home,
  Film,
  Tv2,
  Music,
  Video,
  Tv,
  ListVideo,
  Sliders,
  LayoutDashboard,
  FolderOpen,
  Users,
  MonitorSmartphone,
  KeyRound,
  Cpu,
  Wifi,
  HardDrive,
  Shield,
  DatabaseBackup,
  Activity,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  Search,
  MonitorPlay,
  ChevronLeft,
  Megaphone,
  Heart,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { ZyShareLogo } from './components/ZyShareLogo';
import { LiveTvPage } from './live-tv/LiveTvPage';
import { AdminConsolePage } from './admin/AdminConsolePages';
import { CatalogPage } from './pages/CatalogPages';
import { HomePage } from './pages/HomePage';
import { FavoritesPage } from './pages/FavoritesPage';
import { SmartTvMode } from './pages/SmartTvMode';
import { MediaPlayerModal } from './player/MediaPlayerModal';
import { apiFetch, clearSessionCredentials, getAuthToken } from './services/api';
import type { AppSection, PlaybackQueueItem, ZyUser } from './types/zy';

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loading: boolean;
    initialized: boolean;
    envPasscodeActive: boolean;
  }>({ loading: true, initialized: true, envPasscodeActive: false });

  const [user, setUser] = useState<ZyUser | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [section, setSection] = useState<AppSection>('home');
  const [previousSection, setPreviousSection] = useState<AppSection | null>(null);
  const [smartTvMode, setSmartTvMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [playingMediaId, setPlayingMediaId] = useState<number | null>(null);
  const [playbackQueue, setPlaybackQueue] = useState<PlaybackQueueItem[]>([]);
  const playerHistoryEntryRef = useRef(false);
  const playerScrollYRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  function openMediaPlayer(mediaId: number, queue: PlaybackQueueItem[] = []) {
    if (playingMediaId === null) {
      playerScrollYRef.current = window.scrollY;
      const currentState = window.history.state && typeof window.history.state === 'object'
        ? window.history.state as Record<string, unknown>
        : {};
      window.history.pushState({ ...currentState, zySharePlayer: true }, '', window.location.href);
      playerHistoryEntryRef.current = true;
    }
    setPlaybackQueue(queue);
    setPlayingMediaId(mediaId);
  }

  function addMediaToPlaybackQueue(item: PlaybackQueueItem) {
    if (playingMediaId === null || item.id === playingMediaId) return;
    setPlaybackQueue((current) => {
      const withCurrent = current.some((entry) => entry.id === playingMediaId)
        ? current
        : [{ id: playingMediaId, title: 'En reproducción', media_type: 'video' as const }, ...current];
      if (withCurrent.some((entry) => entry.id === item.id)) return withCurrent;
      return [...withCurrent, item];
    });
  }

  function updatePlaybackQueue(nextQueue: PlaybackQueueItem[]) {
    setPlaybackQueue(nextQueue);
  }

  function switchPlayerMedia(nextId: number) {
    setPlayingMediaId(nextId);
    setPlaybackQueue((current) => {
      if (current.some((item) => item.id === nextId)) return current;
      const currentIndex = current.findIndex((item) => item.id === playingMediaId);
      const next = [...current];
      const replacement: PlaybackQueueItem = {
        id: nextId,
        title: 'En reproducción',
        media_type: 'video',
      };
      if (currentIndex >= 0) next[currentIndex] = replacement;
      else next.push(replacement);
      return next;
    });
  }

  function closeMediaPlayer() {
    if (playerHistoryEntryRef.current) {
      window.history.back();
      return;
    }
    setPlayingMediaId(null);
    setPlaybackQueue([]);
  }

  useEffect(() => {
    function handleBrowserBack() {
      if (!playerHistoryEntryRef.current) return;
      playerHistoryEntryRef.current = false;
      setPlayingMediaId(null);
      setPlaybackQueue([]);
      const scrollY = playerScrollYRef.current;
      window.requestAnimationFrame(() => window.scrollTo(0, scrollY));
    }
    window.addEventListener('popstate', handleBrowserBack);
    return () => window.removeEventListener('popstate', handleBrowserBack);
  }, []);

  async function updateAutoPlayNext(enabled: boolean) {
    setUser((current) => current ? {
      ...current,
      preferences: { ...current.preferences, autoPlayNext: enabled },
    } : current);
    try {
      await apiFetch('/api/auth/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: { autoPlayNext: enabled } }),
      });
    } catch {
      // Keep the selected value for the current session if persistence fails.
    }
  }

  useEffect(() => {
    apiFetch<{ initialized: boolean; envPasscodeActive: boolean }>('/api/auth/status')
      .then((res) => {
        setAuthStatus({
          loading: false,
          initialized: res.initialized,
          envPasscodeActive: res.envPasscodeActive,
        });
      })
      .catch(() => {
        setAuthStatus({ loading: false, initialized: true, envPasscodeActive: false });
      });
  }, []);

  useEffect(() => {
    const isAdminUser = Boolean(user?.permissions.admin || user?.roleName === 'Administrador');
    if (user && !isAdminUser && section === 'playlists') {
      setSection('livetv');
    }
  }, [user?.id, user?.permissions.admin, user?.roleName, section]);

  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
    const handleMessage = (event: MessageEvent<string>) => {
      try {
        const message = JSON.parse(event.data) as {
          event?: string;
          payload?: Record<string, unknown>;
          ts?: number;
        };
        if (message.event !== 'scan_progress' || !message.payload) return;
        window.dispatchEvent(new CustomEvent('zy:library-scan-progress', {
          detail: { ...message.payload, timestamp: message.ts || Date.now() },
        }));
      } catch {
        // Ignore malformed or unrelated WebSocket messages without interrupting playback.
      }
    };
    ws.addEventListener('message', handleMessage);
    return () => {
      ws.removeEventListener('message', handleMessage);
      ws.close();
    };
  }, [user?.id]);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearSessionCredentials();
    setUser(null);
    setSmartTvMode(false);
    if (playerHistoryEntryRef.current) {
      playerHistoryEntryRef.current = false;
      window.history.replaceState({}, '', window.location.href);
    }
    setPlayingMediaId(null);
    setPlaybackQueue([]);
    setSection('home');
    const st = await apiFetch<{ initialized: boolean; envPasscodeActive: boolean }>('/api/auth/status');
    setAuthStatus({ loading: false, ...st });
  }

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  if (authStatus.loading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 dark:bg-[#060913] flex items-center justify-center">
        <div className="text-sm text-slate-500 dark:text-slate-400">Iniciando ZY SHARE...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        initialized={authStatus.initialized}
        envPasscodeActive={authStatus.envPasscodeActive}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(loggedUser) => {
          setUser(loggedUser);
          if (loggedUser.preferences?.theme === 'light' || loggedUser.preferences?.theme === 'dark') {
            setTheme(loggedUser.preferences.theme);
          }
          setAuthStatus((prev) => ({ ...prev, initialized: true }));
        }}
      />
    );
  }

  if (smartTvMode) {
    return (
      <>
        <SmartTvMode
          onExit={() => setSmartTvMode(false)}
          onPlayMedia={(id, queue) => openMediaPlayer(id, queue)}
          onOpenLiveTv={() => {
            setSmartTvMode(false);
            setSection('livetv');
          }}
        />
        {playingMediaId !== null && (
          <MediaPlayerModal
            mediaId={playingMediaId}
            isAdmin={Boolean(user.permissions.admin || user.roleName === 'Administrador')}
            onClose={closeMediaPlayer}
            onSwitchMedia={switchPlayerMedia}
            queue={playbackQueue}
            onQueueChange={updatePlaybackQueue}
            autoPlayNext={user.preferences.autoPlayNext !== false}
            onAutoPlayNextChange={updateAutoPlayNext}
          />
        )}
      </>
    );
  }

  const isAdmin = Boolean(user.permissions.admin || user.roleName === 'Administrador');

  const mediaNav: Array<{ id: AppSection; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Inicio', icon: Home },
    { id: 'movies', label: 'Películas', icon: Film },
    { id: 'series', label: 'Series', icon: Tv2 },
    { id: 'music', label: 'Música', icon: Music },
    { id: 'videos', label: 'Vídeos musicales', icon: Video },
    { id: 'favorites', label: 'Mis favoritos', icon: Heart },
    { id: 'livetv', label: 'ZY LIVE TV', icon: Tv },
    ...(isAdmin ? [{ id: 'playlists' as AppSection, label: 'Listas M3U/M3U8', icon: ListVideo }] : []),
  ];

  const adminNav: Array<{ id: AppSection; label: string; icon: typeof Home }> = isAdmin
    ? [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'libraries', label: 'Bibliotecas', icon: FolderOpen },
        { id: 'channels', label: 'Canales TV', icon: Sliders },
        { id: 'users', label: 'Usuarios', icon: Users },
        { id: 'announcements', label: 'Anuncios', icon: Megaphone },
        { id: 'devices', label: 'Dispositivos', icon: MonitorSmartphone },
        { id: 'sessions', label: 'Sesiones', icon: KeyRound },
        { id: 'transcoding', label: 'Transcodificación', icon: Cpu },
        { id: 'network', label: 'Red', icon: Wifi },
        { id: 'storage', label: 'Almacenamiento', icon: HardDrive },
        { id: 'security', label: 'Seguridad', icon: Shield },
        { id: 'backups', label: 'Copias de seguridad', icon: DatabaseBackup },
        { id: 'diagnostics', label: 'Diagnóstico', icon: Activity },
        { id: 'settings', label: 'Configuración', icon: Settings },
      ]
    : [{ id: 'settings', label: 'Preferencias', icon: Settings }];

  function navigateTo(next: AppSection) {
    if (next !== section) setPreviousSection(section);
    setSection(next);
    setMobileMenuOpen(false);
  }

  function navigateBack() {
    if (!previousSection) {
      setSection('home');
      return;
    }
    setSection(previousSection);
    setPreviousSection(null);
  }

  return (
    <div className="min-h-[100dvh] bg-slate-50 dark:bg-[#060913] text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-[100dvh] w-64 shrink-0 border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B1120] flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
          <ZyShareLogo size={30} subtitle="Private Media Server" />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Cerrar menú lateral"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav aria-label="Navegación principal" className="flex-1 overflow-y-auto p-3 space-y-6">
          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-slate-400 dark:text-slate-500 mb-1.5">
              Multimedia y TV
            </p>
            {mediaNav.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <item.icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-slate-400 dark:text-slate-500 mb-1.5">
              {isAdmin ? 'Servidor y Administración' : 'Cuenta'}
            </p>
            {adminNav.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <item.icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
          ZY INTERTECHNOLOGY
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-[#0B1120]/85 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={navigateBack}
              aria-label="Volver a la sección anterior"
              title="Atrás"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú lateral"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="relative max-w-md w-full hidden sm:block">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && globalSearch.trim()) {
                    setSection('movies');
                  }
                }}
                placeholder="Buscar en películas, series, música o vídeos..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060913] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSmartTvMode(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <MonitorPlay className="w-3.5 h-3.5" />
              <span>Modo Smart TV</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
              <img
                src={user.avatar}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover border border-slate-300 dark:border-slate-700"
              />
              <div className="leading-tight">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">{user.displayName}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{user.roleName}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Cerrar sesión"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 dark:hover:text-red-400"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-7xl w-full mx-auto">
          {section === 'home' && (
            <HomePage
              isAdmin={isAdmin}
              onPlayMedia={(id, queue) => openMediaPlayer(id, queue)}
              onNavigate={navigateTo}
            />
          )}

          {(section === 'movies' ||
            section === 'series' ||
            section === 'music' ||
            section === 'videos') && (
            <CatalogPage
              section={section}
              isAdmin={isAdmin}
              searchQuery={globalSearch}
              onPlayMedia={(id, queue) => openMediaPlayer(id, queue)}
              isPlayerOpen={playingMediaId !== null}
              onAddToQueue={addMediaToPlaybackQueue}
              onNavigate={navigateTo}
            />
          )}

          {section === 'favorites' && <FavoritesPage onPlayMedia={(id, queue) => openMediaPlayer(id, queue)} />}

          {(section === 'livetv' || (section === 'playlists' && isAdmin) || (section === 'channels' && isAdmin)) && (
            <LiveTvPage
              mode={section}
              isAdmin={isAdmin}
              onNavigateMode={(next) => setSection(next)}
            />
          )}

          {(section === 'dashboard' ||
            section === 'libraries' ||
            section === 'users' ||
            section === 'announcements' ||
            section === 'devices' ||
            section === 'sessions' ||
            section === 'transcoding' ||
            section === 'network' ||
            section === 'storage' ||
            section === 'security' ||
            section === 'backups' ||
            section === 'diagnostics' ||
            section === 'settings') && (
            <AdminConsolePage
              section={section}
              user={user}
              theme={theme}
              onToggleTheme={toggleTheme}
              onUserUpdated={(updated) => setUser(updated)}
            />
          )}
        </main>
      </div>

      {playingMediaId !== null && (
        <MediaPlayerModal
          mediaId={playingMediaId}
          isAdmin={isAdmin}
          onClose={closeMediaPlayer}
          onSwitchMedia={(nextId) => setPlayingMediaId(nextId)}
          queue={playbackQueue}
          onQueueChange={updatePlaybackQueue}
          autoPlayNext={user.preferences.autoPlayNext !== false}
          onAutoPlayNextChange={updateAutoPlayNext}
        />
      )}
    </div>
  );
}
