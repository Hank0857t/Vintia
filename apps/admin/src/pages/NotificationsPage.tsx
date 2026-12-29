import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  BellRing,
  MonitorSmartphone,
  RefreshCw,
  Smartphone,
  Volume2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SectionTabs } from '../components/SectionTabs';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import {
  currentNotificationPermission,
  enablePushSubscription,
  getDeviceId,
  getExistingPushSubscription,
  getWakeLockApi,
  isPushSupported,
  isSoundEnabled,
  playChime,
  primeAudio,
  pushSubscriptionBody,
  setSoundEnabled,
  type WakeLockSentinelLike,
} from '../lib/notifications';
import { usePermissions } from '../lib/permissions';
import { PERMISSIONS } from '@vintia/shared';

interface NotificationStatusResponse {
  enabled: boolean;
  publicKey: string | null;
  subscriptions: number;
}

function isIosDevice(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

const PERMISSION_LABEL: Record<string, { label: string; tone: 'success' | 'danger' | 'accent' | 'neutral' }> = {
  granted: { label: 'Concedido', tone: 'success' },
  denied: { label: 'Denegado', tone: 'danger' },
  default: { label: 'Sin decidir', tone: 'accent' },
  unsupported: { label: 'No soportado', tone: 'neutral' },
};

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 ${
        checked ? 'border-transparent bg-accent' : 'border-line bg-panel'
      }`}
    >
      <span
        className={`absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface transition-transform duration-200 ${
          checked ? 'translate-x-[1.55rem]' : 'translate-x-0.5'
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

export function NotificationsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const allowed = can(PERMISSIONS.notificaciones.pedidos.recibir);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    currentNotificationPermission(),
  );
  const [subscribed, setSubscribed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [soundOn, setSoundOn] = useState(isSoundEnabled());
  const [wakeLockOn, setWakeLockOn] = useState(false);
  const [wakeLockError, setWakeLockError] = useState<string | null>(null);
  const [ios] = useState(isIosDevice());

  const statusQuery = useQuery({
    queryKey: ['notifications', 'status'],
    queryFn: () => api<NotificationStatusResponse>('/notificaciones/estado'),
    enabled: allowed,
  });

  useEffect(() => {
    let active = true;
    void getExistingPushSubscription()
      .then((subscription) => {
        if (active) setSubscribed(subscription !== null);
      })
      .catch((error: unknown) => {
        console.warn('No se pudo consultar la suscripción Push:', error);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!wakeLockOn) return undefined;
    const apiWakeLock = getWakeLockApi();
    if (!apiWakeLock) {
      setWakeLockError('Este navegador no soporta Wake Lock (mantener pantalla encendida).');
      return undefined;
    }
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const acquire = async (): Promise<void> => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        sentinel = await apiWakeLock.request('screen');
        if (cancelled) await sentinel.release();
      } catch (error: unknown) {
        setWakeLockError(
          `No se pudo mantener la pantalla encendida: ${
            error instanceof Error ? error.message : 'error desconocido'
          }`,
        );
      }
    };
    void acquire();
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible' && !sentinel?.released) void acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) void sentinel.release().catch(() => undefined);
    };
  }, [wakeLockOn]);

  useEffect(() => {
    const prime = (): void => primeAudio();
    window.addEventListener('pointerdown', prime, { once: true });
    return () => window.removeEventListener('pointerdown', prime);
  }, []);

  const subscribeMutation = useMutation({
    mutationFn: async () => {
      const status = statusQuery.data;
      if (!status?.enabled || !status.publicKey) {
        throw new Error(
          'Web Push no está configurado en el servidor. Puedes recibir avisos con la app abierta (WebSocket + sonido).',
        );
      }
      const subscription = await enablePushSubscription(status.publicKey);
      const body = pushSubscriptionBody(subscription);
      await api('/notificaciones/suscripciones', {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
      return subscription;
    },
    onSuccess: () => {
      setPermission(currentNotificationPermission());
      setSubscribed(true);
      toast.success('Notificaciones activadas en este dispositivo');
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'status'] });
    },
    onError: (error) => {
      setPermission(currentNotificationPermission());
      toast.error(errorMessage(error));
    },
  });

  const unsubscribeMutation = useMutation({
    mutationFn: async () => {
      const subscription = await getExistingPushSubscription();
      if (!subscription) return;
      await api('/notificaciones/suscripciones', {
        method: 'DELETE',
        body: { endpoint: subscription.endpoint },
        idem: newIdempotencyKey(),
      });
      await subscription.unsubscribe();
    },
    onSuccess: () => {
      setSubscribed(false);
      toast.success('Notificaciones desactivadas en este dispositivo');
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'status'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const testLocalNotification = async (): Promise<void> => {
    if (!isPushSupported() || Notification.permission !== 'granted') {
      toast.error('Primero activa el permiso de notificaciones.');
      return;
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification('Vintia — Prueba', {
        body: 'Las notificaciones del sistema funcionan en este dispositivo.',
        icon: '/icon-192.png',
        tag: 'vintia-test',
      });
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'No se pudo mostrar la notificación.');
    }
  };

  if (!allowed) {
    return (
      <div>
        <PageHeader title="Avisos" />
        <EmptyState
          title="Sin permiso para recibir avisos"
          description="Tu rol no incluye «Recibir notificaciones de pedidos» (notificaciones.pedidos.recibir)."
        />
      </div>
    );
  }

  const status = statusQuery.data;
  const pushConfigured = status?.enabled === true;
  const permissionInfo = PERMISSION_LABEL[permission] ?? PERMISSION_LABEL.unsupported!;
  const deviceId = getDeviceId();

  return (
    <div>
      <PageHeader
        title="Avisos y monitor"
        subtitle="Notificaciones y pantalla fija en este dispositivo."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={statusQuery.isFetching}
            onClick={() => void statusQuery.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Actualizar
          </Button>
        }
      />
      <SectionTabs section="/sistema" />

      {statusQuery.isLoading ? <LoadingBlock /> : null}
      {statusQuery.isError ? (
        <ErrorState
          message={errorMessage(statusQuery.error)}
          onRetry={() => void statusQuery.refetch()}
        />
      ) : null}

      <div className="mb-4 grid gap-4 xl:grid-cols-[1.2fr_1fr_1fr]">
        <Card className="flex min-w-0 flex-col" data-tour="notifications-device">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  subscribed
                    ? 'border-[var(--color-success)]/35 bg-[var(--color-success)]/12 text-[var(--color-success)]'
                    : 'border-line bg-panel text-muted'
                }`}
              >
                <BellRing className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold leading-tight text-ink">
                  Notificaciones
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  {subscribed ? 'Recibiendo avisos en este dispositivo' : 'Sin Web Push en este dispositivo'}
                </p>
              </div>
            </div>
            <Badge tone={subscribed ? 'success' : 'neutral'}>
              {subscribed ? 'Activadas' : 'Desactivadas'}
            </Badge>
          </div>

          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
              <dt className="text-muted">Permiso del navegador</dt>
              <dd>
                {checking ? (
                  '…'
                ) : (
                  <Badge tone={permissionInfo.tone}>{permissionInfo.label}</Badge>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
              <dt className="text-muted">Servidor Web Push</dt>
              <dd>
                <Badge tone={pushConfigured ? 'success' : 'accent'}>
                  {pushConfigured ? 'Configurado' : 'Sin VAPID'}
                </Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Dispositivo</dt>
              <dd className="max-w-[150px] truncate font-mono text-[11px]" title={deviceId}>
                {deviceId}
              </dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
            {!subscribed ? (
              <Button
                loading={subscribeMutation.isPending}
                disabled={!pushConfigured || checking}
                onClick={() => subscribeMutation.mutate()}
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                Activar notificaciones
              </Button>
            ) : (
              <Button
                variant="secondary"
                loading={unsubscribeMutation.isPending}
                onClick={() => unsubscribeMutation.mutate()}
              >
                Desactivar
              </Button>
            )}
            <Button variant="secondary" onClick={() => void testLocalNotification()}>
              Probar
            </Button>
          </div>

          {!checking && !isPushSupported() ? (
            <p className="notice notice-warning mt-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Este navegador no soporta Web Push; los avisos en vivo siguen funcionando con la app abierta.
            </p>
          ) : null}
          {!statusQuery.isLoading && !pushConfigured ? (
            <p className="notice notice-warning mt-3 flex items-start gap-2 text-xs">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Faltan claves VAPID en el servidor para avisos con la app cerrada.
            </p>
          ) : null}
        </Card>

        <Card className="flex min-w-0 flex-col" data-tour="notifications-sound">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  soundOn
                    ? 'border-accent/35 bg-accent/12 text-accent'
                    : 'border-line bg-panel text-muted'
                }`}
              >
                <Volume2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold leading-tight text-ink">
                  Sonido
                </h2>
                <p className="mt-0.5 text-xs text-muted">Campana al recibir pedidos</p>
              </div>
            </div>
            <Toggle
              label="Sonido al recibir pedidos"
              checked={soundOn}
              onChange={(next) => {
                setSoundOn(next);
                setSoundEnabled(next);
                if (next) {
                  primeAudio();
                  playChime();
                }
              }}
            />
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-canvas px-3.5 py-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Estado</p>
              <p
                className={`mt-0.5 text-sm font-semibold ${
                  soundOn ? 'text-[var(--color-success)]' : 'text-muted'
                }`}
              >
                {soundOn ? 'Sonido activado' : 'Sonido desactivado'}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!soundOn}
              onClick={() => {
                primeAudio();
                playChime();
              }}
            >
              Probar sonido
            </Button>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            El aviso se reproduce en este navegador cuando llega un pedido nuevo con la app abierta.
          </p>
        </Card>

        <Card className="flex min-w-0 flex-col">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                  wakeLockOn
                    ? 'border-accent/35 bg-accent/12 text-accent'
                    : 'border-line bg-panel text-muted'
                }`}
              >
                <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold leading-tight text-ink">
                  Monitor fijo
                </h2>
                <p className="mt-0.5 text-xs text-muted">Mantiene la pantalla encendida</p>
              </div>
            </div>
            <Toggle
              label="Monitor fijo (Wake Lock)"
              checked={wakeLockOn}
              onChange={(next) => {
                setWakeLockError(null);
                setWakeLockOn(next);
              }}
            />
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-canvas px-3.5 py-3">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-muted">Wake Lock</p>
              <p
                className={`mt-0.5 text-sm font-semibold ${
                  wakeLockOn ? 'text-[var(--color-success)]' : 'text-muted'
                }`}
              >
                {wakeLockOn ? 'Pantalla activa' : 'Desactivado'}
              </p>
            </div>
            <Badge tone={wakeLockOn ? 'success' : 'neutral'}>
              {wakeLockOn ? 'Activo' : 'Inactivo'}
            </Badge>
          </div>
          {wakeLockError ? (
            <p className="notice notice-warning mt-3 text-xs">{wakeLockError}</p>
          ) : null}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Úsalo en una tablet o monitor de barra/cocina con la pantalla de <strong>Pedidos</strong> abierta.
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className={ios ? 'border-amber-500/40 bg-amber-500/5' : ''}>
          <h2 className="font-display flex items-center gap-2 text-base font-semibold text-ink">
            <Smartphone className="h-4 w-4 text-accent" aria-hidden="true" />
            Instalar en iPhone / iPad
          </h2>
          <ol className="mt-3 space-y-2 text-sm text-ink">
            <li className="flex gap-2.5">
              <span className="font-mono flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel text-[11px] font-semibold text-muted">1</span>
              Abre el panel en Safari y toca <strong>Compartir</strong>.
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel text-[11px] font-semibold text-muted">2</span>
              Elige <strong>Añadir a pantalla de inicio</strong>.
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel text-[11px] font-semibold text-muted">3</span>
              Abre Vintia desde el icono y pulsa <strong>Activar notificaciones</strong>.
            </li>
          </ol>
          <p className="mt-3 text-xs text-muted">
            iOS 16.4+ requiere la PWA instalada para Web Push; con la app abierta el WebSocket y el sonido funcionan igual.
          </p>
        </Card>

        <Card>
          <h2 className="font-display flex items-center gap-2 text-base font-semibold text-ink">
            <Bell className="h-4 w-4 text-accent" aria-hidden="true" />
            Cómo llegan los avisos
          </h2>
          <div className="mt-3 space-y-2.5">
            <div className="flex items-start gap-3 rounded-xl bg-canvas px-3.5 py-3">
              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-[var(--color-success)]" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">App abierta</p>
                <p className="text-xs text-muted">WebSocket en vivo, sonido y contador en el menú.</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl bg-canvas px-3.5 py-3">
              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">App cerrada o en segundo plano</p>
                <p className="text-xs text-muted">Web Push del sistema con la PWA instalada.</p>
              </div>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted">
            {status ? `${status.subscriptions} dispositivo(s) suscrito(s) en este local.` : null}
          </p>
        </Card>
      </div>
    </div>
  );
}
