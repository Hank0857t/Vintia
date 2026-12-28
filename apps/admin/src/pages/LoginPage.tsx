import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  UserRound,
  Users,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { LoginInput } from '@vintia/shared';
import { loginSchema } from '@vintia/shared';
import { ThemeToggle } from '../components/ThemeToggle';
import { api, errorMessage, login } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { applyBrandTab } from '../lib/brand-tab';
import { firstAccessibleRoute } from '../routes.config';
import '../login.css';

interface PublicBrand {
  name: string;
  logoUrl: string | null;
  loginImageUrl: string | null;
}

function VintiaMark({ className }: { className?: string }): React.JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gradient = `v-mark-${uid}`;
  const highlight = `v-highlight-${uid}`;
  return (
    <svg viewBox="0 0 120 84" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe1ec" />
          <stop offset="0.28" stopColor="#ff9cc2" />
          <stop offset="0.62" stopColor="#f05d82" />
          <stop offset="1" stopColor="#8d2d55" />
        </linearGradient>
        <linearGradient id={highlight} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.85" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.08" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <path d="M7 8h32l21 46 21-46h32L73 76H47L7 8Z" fill={`url(#${gradient})`} />
      <path d="M7 8h32l21 46-7 22L7 8Z" fill="#ffffff" fillOpacity="0.16" />
      <path d="M113 8H81L60 54l27 22L113 8Z" fill="#3b1024" fillOpacity="0.2" />
      <path
        d="M39 8 60 54 81 8"
        fill="none"
        stroke={`url(#${highlight})`}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M47 76h26"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function AuthArtwork({
  brandName,
  logoUrl,
  loginImageUrl,
}: {
  brandName: string;
  logoUrl: string | null;
  loginImageUrl: string | null;
}): React.JSX.Element {
  if (loginImageUrl) {
    return (
      <section className="login-art login-art-cover" aria-hidden="true">
        <img src={loginImageUrl} alt="" className="login-art-cover-img" />
      </section>
    );
  }
  return (
    <section className="login-art" aria-hidden="true">
      <svg
        className="login-art-ribbons"
        viewBox="0 0 700 800"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id="login-ribbon-pink" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff89ba" stopOpacity="0.72" />
            <stop offset="0.45" stopColor="#d85a91" stopOpacity="0.42" />
            <stop offset="1" stopColor="#7a4ecb" stopOpacity="0.55" />
          </linearGradient>
          <linearGradient id="login-ribbon-violet" x1="1" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d98bff" stopOpacity="0.5" />
            <stop offset="0.5" stopColor="#a55be1" stopOpacity="0.3" />
            <stop offset="1" stopColor="#ff7cae" stopOpacity="0.6" />
          </linearGradient>
          <filter id="login-ribbon-blur">
            <feGaussianBlur stdDeviation="10" />
          </filter>
        </defs>
        <g fill="none" strokeLinecap="round" filter="url(#login-ribbon-blur)" opacity="0.7">
          <path
            d="M-60 255C120 185 160 25 305-45 390 68 450 250 370 390 310 494 150 428 190 280 226 142 450 86 760 180"
            stroke="url(#login-ribbon-pink)"
            strokeWidth="72"
          />
          <path
            d="M-70 704C105 606 192 760 372 784 532 806 612 612 780 636"
            stroke="url(#login-ribbon-violet)"
            strokeWidth="78"
          />
          <path
            d="M540 805C590 690 634 572 706 512"
            stroke="url(#login-ribbon-pink)"
            strokeWidth="64"
          />
        </g>
        <g fill="none" strokeLinecap="round">
          <path
            d="M-60 255C120 185 160 25 305-45 390 68 450 250 370 390 310 494 150 428 190 280 226 142 450 86 760 180"
            stroke="url(#login-ribbon-pink)"
            strokeWidth="46"
            opacity="0.68"
          />
          <path
            d="M-60 255C120 185 160 25 305-45 390 68 450 250 370 390 310 494 150 428 190 280 226 142 450 86 760 180"
            stroke="rgba(255,255,255,0.34)"
            strokeWidth="2"
          />
          <path
            d="M-70 704C105 606 192 760 372 784 532 806 612 612 780 636"
            stroke="url(#login-ribbon-violet)"
            strokeWidth="44"
            opacity="0.62"
          />
          <path
            d="M-70 704C105 606 192 760 372 784 532 806 612 612 780 636"
            stroke="rgba(255,255,255,0.3)"
            strokeWidth="2"
          />
          <path
            d="M540 805C590 690 634 572 706 512"
            stroke="url(#login-ribbon-pink)"
            strokeWidth="34"
            opacity="0.52"
          />
          <path
            d="M540 805C590 690 634 572 706 512"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1.5"
          />
        </g>
      </svg>

      <svg className="login-cube" viewBox="0 0 100 100">
        <defs>
          <linearGradient id="login-cube-top" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffd9ee" stopOpacity="0.72" />
            <stop offset="1" stopColor="#e05c9a" stopOpacity="0.28" />
          </linearGradient>
          <linearGradient id="login-cube-left" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#dc8cff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#7f3b8f" stopOpacity="0.3" />
          </linearGradient>
          <linearGradient id="login-cube-right" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff9ac5" stopOpacity="0.5" />
            <stop offset="1" stopColor="#623083" stopOpacity="0.36" />
          </linearGradient>
        </defs>
        <polygon points="50 5 94 30 50 55 6 30" fill="url(#login-cube-top)" />
        <polygon points="6 30 50 55 50 96 6 70" fill="url(#login-cube-left)" />
        <polygon points="94 30 50 55 50 96 94 70" fill="url(#login-cube-right)" />
        <path
          d="M6 30 50 55 94 30M50 55v41M6 30v40l44 26 44-26V30"
          fill="none"
          stroke="rgba(255,255,255,0.62)"
          strokeWidth="1.2"
        />
        <path d="M20 26 58 12" stroke="rgba(255,255,255,0.55)" strokeWidth="2" strokeLinecap="round" />
      </svg>

      <div className="login-card login-card-top">
        <div className="login-card-head">
          <span className="login-card-icon">
            <CalendarDays className="h-4 w-4" />
          </span>
          <div className="flex flex-1 flex-col gap-1.5">
            <span className="login-skeleton w-24" />
            <span className="login-skeleton light w-16" />
          </div>
        </div>
        <div className="login-card-row">
          <CalendarDays className="h-3 w-3" />
          <span>Registra · 01:00–19:00</span>
        </div>
        <div className="login-card-row">
          <UserRound className="h-3 w-3" />
          <span>Marco Nourige</span>
        </div>
      </div>

      <div className="login-card login-card-bottom">
        <div className="login-card-head">
          <span className="login-card-icon" style={{ background: 'rgba(232, 90, 138, 0.18)', color: '#f28ab0' }}>
            <Clock3 className="h-4 w-4" />
          </span>
          <div className="flex flex-1 flex-col gap-1.5">
            <span className="login-skeleton w-20" />
            <span className="login-skeleton light w-28" />
          </div>
        </div>
        <div className="login-card-row">
          <span className="login-card-avatar">LU</span>
          <span className="flex-1">Luis · Entrada</span>
          <span className="font-mono text-[0.6rem] text-white/60">09:00</span>
        </div>
        <div className="login-card-row">
          <span className="login-card-avatar" style={{ background: 'linear-gradient(145deg, #f1c08e, #8f5b76)' }}>
            MA
          </span>
          <span className="flex-1">Marco · Salida</span>
          <span className="font-mono text-[0.6rem] text-white/60">17:00</span>
        </div>
      </div>

      <div className="login-card login-card-bottom-right">
        <div className="login-card-head">
          <span className="login-card-icon" style={{ background: 'rgba(169, 112, 232, 0.18)', color: '#c79af5' }}>
            <Users className="h-4 w-4" />
          </span>
          <div className="flex flex-1 flex-col gap-1.5">
            <span className="login-skeleton w-16" />
            <span className="login-skeleton light w-24" />
          </div>
        </div>
        <div className="login-card-row">
          <span className="login-card-avatar">AN</span>
          <div className="flex flex-1 flex-col gap-1">
            <span className="login-skeleton w-28" />
            <span className="login-skeleton light w-20" />
          </div>
        </div>
        <div className="login-card-row">
          <span className="login-card-avatar" style={{ background: 'linear-gradient(145deg, #f0a8bd, #76516c)' }}>
            SO
          </span>
          <div className="flex flex-1 flex-col gap-1">
            <span className="login-skeleton w-24" />
            <span className="login-skeleton light w-16" />
          </div>
        </div>
      </div>

      <div className="login-art-inner">
        <div className="login-art-brand">
          {logoUrl ? (
            <img src={logoUrl} alt="" className="login-art-logo" />
          ) : (
            <VintiaMark className="login-art-mark" />
          )}
          <p className="login-art-word">{brandName.toUpperCase()}</p>
          <p className="login-art-title">Panel del Personal</p>
          <p className="login-art-copy">
            Conectando a nuestro equipo. Gestiona tu jornada, accede a tus herramientas y
            optimiza tu día en un solo lugar.
          </p>
        </div>
      </div>
    </section>
  );
}

export function LoginPage(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const brandQuery = useQuery({
    queryKey: ['public-brand'],
    queryFn: () => api<PublicBrand>('/publico/marca', { skipRefresh: true }),
    staleTime: 0,
    retry: false,
  });
  const brandName = brandQuery.data?.name?.trim() || 'Vintia';
  const logoUrl = brandQuery.data?.logoUrl ?? null;
  const loginImageUrl = brandQuery.data?.loginImageUrl ?? null;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    if (!brandQuery.data) return;
    applyBrandTab(brandName, logoUrl);
  }, [brandQuery.data, brandName, logoUrl]);

  if (user) {
    return <Navigate to={firstAccessibleRoute(user) ?? '/403'} replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      useAuthStore.getState().setPersistSession(remember);
      const me = await login(values.email, values.password);
      toast.success(`Bienvenido, ${me.name}`);
      navigate(firstAccessibleRoute(me) ?? '/403', { replace: true });
    } catch (error) {
      const message = errorMessage(error);
      setServerError(message);
    }
  });

  const year = new Date().getFullYear();

  return (
    <main className="login-page">
      <AuthArtwork brandName={brandName} logoUrl={logoUrl} loginImageUrl={loginImageUrl} />

      <section className="login-panel">
        <div className="login-theme">
          <ThemeToggle />
        </div>

        <div className="login-panel-main">
          <div className="login-form-wrap">
            <div className="login-brand">
              {logoUrl ? (
                <img src={logoUrl} alt="" className="login-brand-logo" />
              ) : (
                <VintiaMark className="login-brand-mark" />
              )}
              <span className="login-brand-name">{brandName.toUpperCase()}</span>
            </div>
            <h1 className="login-heading">Panel del personal</h1>
            <p className="login-subtitle">Ingresa con tu correo y contraseña.</p>

            <form className="login-form" onSubmit={(event) => void onSubmit(event)} noValidate>
              <div className="login-field">
                <div className="login-label-row">
                  <label className="login-label" htmlFor="email">
                    Correo electrónico
                  </label>
                </div>
                <div className="login-input-shell">
                  <Mail className="login-input-icon" aria-hidden="true" />
                  <input
                    id="email"
                    type="email"
                    autoComplete="username"
                    placeholder="tu@local.pe"
                    aria-invalid={Boolean(errors.email)}
                    aria-describedby={errors.email ? 'email-error' : undefined}
                    className="login-input"
                    {...register('email')}
                  />
                </div>
                {errors.email ? (
                  <p id="email-error" className="login-field-error">
                    {errors.email.message}
                  </p>
                ) : null}
              </div>

              <div className="login-field">
                <div className="login-label-row">
                  <label className="login-label" htmlFor="password">
                    Contraseña
                  </label>
                  <button
                    type="button"
                    className="login-link"
                    onClick={() =>
                      toast.info('Pide a un administrador del local que restablezca tu contraseña.')
                    }
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
                <div className="login-input-shell">
                  <LockKeyhole className="login-input-icon" aria-hidden="true" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="••••••••••••"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'password-error' : undefined}
                    className="login-input login-input-password"
                    {...register('password')}
                  />
                  <button
                    type="button"
                    className="login-eye"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {errors.password ? (
                  <p id="password-error" className="login-field-error">
                    {errors.password.message}
                  </p>
                ) : null}
              </div>

              <label className="login-remember">
                <input
                  type="checkbox"
                  className="login-checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                Recordar sesión
              </label>

              {serverError ? (
                <p role="alert" className="login-error-box">
                  {serverError}
                </p>
              ) : null}

              <button type="submit" className="login-submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                Ingresar
                {!isSubmitting ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : null}
              </button>

              <p className="login-note">
                {remember
                  ? 'Tu sesión queda activa en este dispositivo y se cierra automáticamente tras 3 días sin uso.'
                  : 'Tu sesión se cerrará al cerrar este navegador.'}
              </p>
            </form>
          </div>
        </div>

        <footer className="login-footer">
          ¿Necesitas ayuda?{' '}
          <button
            type="button"
            className="login-link"
            onClick={() =>
              toast.info('Contacta al administrador del local para recibir ayuda con tu acceso.')
            }
          >
            Contactar a Soporte
          </button>{' '}
          · <strong>Vintia © {year}</strong>
        </footer>
      </section>
    </main>
  );
}
