import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, MonitorSmartphone, Smartphone, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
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

  return (
    <div>
      <PageHeader
        title="Avisos y monitor"
        subtitle="Configura las notificaciones de pedidos en este dispositivo y el modo monitor fijo para barra o cocina."
      />

      {statusQuery.isLoading ? <LoadingBlock /> : null}
      {statusQuery.isError ? (
        <ErrorState
          message={errorMessage(statusQuery.error)}
          onRetry={() => void statusQuery.refetch()}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <div className="flex items-start justify-between gap-3" data-tour="notifications-device">
            <div>
              <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-ink">
                <Bell className="h-4 w-4 text-accent" aria-hidden="true" />
                Notificaciones en este dispositivo
              </h2>
              <p className="mt-1 text-sm text-muted">
                Con la app abierta recibes los pedidos por WebSocket con sonido y contador. Con la
                app cerrada o en segundo plano, el aviso llega por Web Push (PWA instalada).
              </p>
            </div>
            <Badge tone={subscribed ? 'success' : 'neutral'}>
              {subscribed ? 'Activadas' : 'Desactivadas'}
            </Badge>
          </div>

          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between gap-3 border-b border-line pb-2">
              <dt className="text-muted">Permiso del navegador</dt>
              <dd className="font-medium">{checking ? '…' : permission === 'unsupported' ? 'No soportado' : permission}</dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-line pb-2">
              <dt className="text-muted">Web Push en el servidor</dt>
              <dd className="font-medium">{pushConfigured ? 'Configurado' : 'Sin claves VAPID (solo app abierta)'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Dispositivo</dt>
              <dd className="max-w-[200px] truncate font-mono text-xs">{getDeviceId()}</dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap gap-2">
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
                Desactivar en este dispositivo
              </Button>
            )}
            <Button variant="secondary" onClick={() => void testLocalNotification()}>
              Probar notificación
            </Button>
          </div>
          {!checking && !isPushSupported() ? (
            <p className="mt-3 text-xs text-amber-300">
              Este navegador no soporta Web Push. Los avisos en vivo (WebSocket + sonido) siguen
              funcionando con la app abierta.
            </p>
          ) : null}
          {!statusQuery.isLoading && !pushConfigured ? (
            <p className="mt-3 text-xs text-amber-300">
              El servidor no tiene claves VAPID configuradas: las notificaciones Push con la app
              cerrada no se enviarán hasta configurarlas en <code>.env</code>.
            </p>
          ) : null}
        </Card>

        <Card>
          <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-ink">
            <Volume2 className="h-4 w-4 text-accent" aria-hidden="true" />
            Sonido y monitor fijo
          </h2>
          <label
            className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm"
            data-tour="notifications-sound"
          >
            <span>
              <span className="font-medium">Sonido al recibir pedidos</span>
              <span className="block text-xs text-muted">Campana corta en este navegador.</span>
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--color-accent)]"
              checked={soundOn}
              onChange={(event) => {
                setSoundOn(event.target.checked);
                setSoundEnabled(event.target.checked);
                if (event.target.checked) {
                  primeAudio();
                  playChime();
                }
              }}
            />
          </label>
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
            <span>
              <span className="flex items-center gap-1.5 font-medium">
                <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />
                Monitor fijo (Wake Lock)
              </span>
              <span className="block text-xs text-muted">
                Mantiene encendida la pantalla de la tablet o monitor de barra/cocina.
              </span>
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--color-accent)]"
              checked={wakeLockOn}
              onChange={(event) => {
                setWakeLockError(null);
                setWakeLockOn(event.target.checked);
              }}
            />
          </label>
          {wakeLockError ? <p className="mt-2 text-xs text-amber-300">{wakeLockError}</p> : null}
          <p className="mt-3 text-xs text-muted">
            En el monitor fijo deja esta pantalla abierta en <strong>Pedidos</strong>; el contador
            del menú y el sonido se actualizan en vivo.
          </p>
        </Card>

        <Card className={ios ? 'border-amber-500/40 bg-amber-500/5 lg:col-span-2' : 'lg:col-span-2'}>
          <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-ink">
            <Smartphone className="h-4 w-4 text-accent" aria-hidden="true" />
            Ayuda para iPhone / iPad (iOS 16.4 o superior)
          </h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-ink">
            <li>Abre el panel en Safari y toca el botón <strong>Compartir</strong>.</li>
            <li>Elige <strong>Añadir a pantalla de inicio</strong> y confirma.</li>
            <li>Abre Vintia desde el icono de la pantalla de inicio (no desde Safari).</li>
            <li>
              Entra a <strong>Avisos</strong> y pulsa <strong>Activar notificaciones</strong>.
            </li>
          </ol>
          <p className="mt-3 text-xs text-muted">
            En iPhone, las notificaciones Push solo funcionan con la PWA instalada en la pantalla
            de inicio. Mientras la app esté abierta, el WebSocket y el sonido funcionan igual.
          </p>
        </Card>
      </div>
    </div>
  );
}
