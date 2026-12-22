import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { LoginInput } from '@vintia/shared';
import { loginSchema } from '@vintia/shared';
import { ThemeToggle } from '../components/ThemeToggle';
import { Button, Card, Field, Input } from '../components/ui';
import { errorMessage, login } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { firstAccessibleRoute } from '../routes.config';

export function LoginPage(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  if (user) {
    return <Navigate to={firstAccessibleRoute(user) ?? '/403'} replace />;
  }

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      const me = await login(values.email, values.password);
      toast.success(`Bienvenido, ${me.name}`);
      navigate(firstAccessibleRoute(me) ?? '/403', { replace: true });
    } catch (error) {
      const message = errorMessage(error);
      setServerError(message);
    }
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-promo text-3xl font-normal leading-none tracking-wide text-accent">
              Vintia
            </p>
            <h1 className="font-display mt-1 text-2xl font-semibold tracking-tight">
              Panel del personal
            </h1>
            <p className="mt-1 text-sm text-muted">Ingresa con tu correo y contraseña.</p>
          </div>
          <ThemeToggle />
        </div>
        <Card>
          <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
            <Field label="Correo electrónico" htmlFor="email" error={errors.email?.message}>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                placeholder="tu@local.pe"
                aria-invalid={Boolean(errors.email)}
                {...register('email')}
              />
            </Field>
            <Field label="Contraseña" htmlFor="password" error={errors.password?.message}>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                aria-invalid={Boolean(errors.password)}
                {...register('password')}
              />
            </Field>
            {serverError ? (
              <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {serverError}
              </p>
            ) : null}
            <Button type="submit" className="w-full" loading={isSubmitting}>
              Ingresar
            </Button>
          </form>
        </Card>
        <p className="mt-4 text-center text-xs text-slate-500">
          Tu sesión queda activa en este dispositivo y se cierra automáticamente tras 3 días sin
          uso.
        </p>
      </div>
    </main>
  );
}
