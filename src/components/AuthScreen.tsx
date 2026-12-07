import { useState, type FormEvent } from 'react';
import { Lock, Monitor, ShieldCheck, Sun, Moon, ArrowRight } from 'lucide-react';
import { apiFetch, setSessionCredentials } from '../services/api';
import type { ZyUser } from '../types/zy';
import { ZyShareLogo } from './ZyShareLogo';

interface AuthScreenProps {
  initialized: boolean;
  envPasscodeActive: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (user: ZyUser) => void;
}

export function AuthScreen({
  initialized,
  envPasscodeActive,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthScreenProps) {
  const [username, setUsername] = useState(initialized ? '' : 'admin');
  const [displayName, setDisplayName] = useState(initialized ? '' : 'Administrador');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [deviceName, setDeviceName] = useState(() =>
    typeof navigator !== 'undefined' ? `${navigator.platform || 'Web'} Browser` : 'Cliente Web'
  );
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (!username.trim() || !password) {
      setError('Ingresa usuario y contraseña');
      return;
    }

    if (!initialized && password !== confirmPassword) {
      setError('Las contraseñas no coinciden');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = initialized ? '/api/auth/login' : '/api/auth/setup';
      const payload = initialized
        ? { username: username.trim(), password, deviceName: deviceName.trim() }
        : {
            username: username.trim(),
            displayName: displayName.trim() || username.trim(),
            password,
            deviceName: deviceName.trim(),
          };

      const res = await apiFetch<{
        token: string;
        streamTicket: string;
        csrfToken: string;
        user: ZyUser;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSessionCredentials(res.token, res.streamTicket, res.csrfToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-slate-50 dark:bg-[#060913] text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-6 px-6 py-4 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-[#0B1120]/80 backdrop-blur-md">
        <ZyShareLogo size={32} />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <section className="relative hidden lg:flex lg:col-span-7 overflow-hidden bg-[#060913]">
          <img
            src="/src/assets/images/zy_cinema_backdrop_1796280615356.jpg"
            alt="Sala cinematográfica privada ZY SHARE"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#060913] via-[#060913]/55 to-[#060913]/30" />
          <div className="relative z-10 flex flex-col justify-end p-12 max-w-2xl">
            <p className="text-xs font-medium tracking-wide text-blue-400 mb-3">
              ZY INTERTECHNOLOGY · SERVIDOR LOCAL AUTOGESTIONADO
            </p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance] mb-4">
              Tu computadora, convertida en un centro multimedia privado.
            </h1>
            <p className="text-base text-slate-300 leading-relaxed mb-8">
              Administra bibliotecas de películas, series, música y fotografías sin depender de la nube. Conecta televisores, tablets, teléfonos y otros equipos en tu red local.
            </p>
            <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/10 text-sm">
              <div>
                <p className="font-semibold text-white">Streaming HTTP Range</p>
                <p className="text-slate-400 mt-1">Reproducción por bloques y transcodificación FFmpeg opcional.</p>
              </div>
              <div>
                <p className="font-semibold text-white">ZY LIVE TV</p>
                <p className="text-slate-400 mt-1">Listas M3U y M3U8 con proxy HLS seguro y guía de canales.</p>
              </div>
              <div>
                <p className="font-semibold text-white">Control local total</p>
                <p className="text-slate-400 mt-1">Usuarios, roles, dispositivos autorizados y funcionamiento offline.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10 bg-white dark:bg-[#0B1120]">
          <div className="w-full max-w-md space-y-6">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400 mb-2">
                {initialized ? <Lock className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                <span>{initialized ? 'Acceso al servidor privado' : 'Configuración inicial del servidor'}</span>
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {initialized ? 'Iniciar sesión en ZY SHARE' : 'Crear cuenta de administrador'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                {initialized
                  ? 'Ingresa tus credenciales locales para acceder a las bibliotecas autorizadas.'
                  : 'Define el usuario administrador principal para proteger el acceso a tu servidor y comenzar a agregar bibliotecas.'}
              </p>
            </div>

            {envPasscodeActive && initialized && (
              <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-xs text-blue-800 dark:text-blue-200">
                Clave de administrador configurada mediante variable de entorno activa.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="auth-username" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Usuario
                </label>
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {!initialized && (
                <div>
                  <label htmlFor="auth-displayname" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Nombre visible
                  </label>
                  <input
                    id="auth-displayname"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Administrador Principal"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Contraseña
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={initialized ? 'current-password' : 'new-password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {!initialized && (
                <div>
                  <label htmlFor="auth-confirm" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Confirmar contraseña
                  </label>
                  <input
                    id="auth-confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite la contraseña"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-device" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Nombre de este dispositivo
                </label>
                <div className="relative">
                  <Monitor className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="auth-device"
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#060913] text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium text-sm transition-colors"
              >
                <span>
                  {submitting
                    ? 'Procesando...'
                    : initialized
                      ? 'Entrar al servidor'
                      : 'Completar instalación y entrar'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <p className="text-xs text-slate-500 dark:text-slate-400 pt-4 border-t border-slate-200 dark:border-slate-800">
              ZY SHARE PRIVATE MEDIA SERVER · ZY INTERTECHNOLOGY
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
