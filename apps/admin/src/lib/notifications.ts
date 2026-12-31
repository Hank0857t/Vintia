import { createRandomId } from '@vintia/shared';

export interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const DEVICE_KEY = 'vintia.deviceId';
const SOUND_KEY = 'vintia.sound';

export function getDeviceId(): string {
  const existing = window.localStorage.getItem(DEVICE_KEY);
  if (existing && existing.length >= 8) return existing;
  const created = createRandomId();
  window.localStorage.setItem(DEVICE_KEY, created);
  return created;
}

export function isSoundEnabled(): boolean {
  return window.localStorage.getItem(SOUND_KEY) !== 'off';
}

export function setSoundEnabled(enabled: boolean): void {
  window.localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
}

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  const Ctor = window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
  if (!Ctor) return null;
  audioContext = audioContext ?? new Ctor();
  return audioContext;
}

/** Debe llamarse tras un gesto del usuario para desbloquear el audio del navegador. */
export function primeAudio(): void {
  try {
    const context = getAudioContext();
    if (context && context.state === 'suspended') void context.resume();
  } catch (error: unknown) {
    console.warn('Audio no disponible:', error instanceof Error ? error.message : 'desconocido');
  }
}

/** Campana corta de dos tonos para pedidos nuevos (Web Audio, sin archivos). */
export function playChime(): void {
  if (!isSoundEnabled()) return;
  try {
    const context = getAudioContext();
    if (!context) return;
    if (context.state === 'suspended') void context.resume();
    const now = context.currentTime;
    [880, 1175].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      const start = now + index * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.3);
    });
  } catch (error: unknown) {
    console.warn('No se pudo reproducir el sonido:', error instanceof Error ? error.message : 'desconocido');
  }
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function currentNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(normalized);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

export function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return window
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export async function enablePushSubscription(publicKey: string): Promise<PushSubscription> {
  if (!isPushSupported()) {
    throw new Error('Este navegador no soporta notificaciones Push.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permiso de notificaciones denegado. Habilítalo en los ajustes del navegador.');
  }
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing) return existing;
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
}

export function pushSubscriptionBody(subscription: PushSubscription): {
  endpoint: string;
  deviceId: string;
  keys: { p256dh: string; auth: string };
} {
  const p256dh = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  if (!p256dh || !auth) {
    throw new Error('La suscripción Push no tiene las claves necesarias.');
  }
  return {
    endpoint: subscription.endpoint,
    deviceId: getDeviceId(),
    keys: {
      p256dh: arrayBufferToBase64Url(p256dh),
      auth: arrayBufferToBase64Url(auth),
    },
  };
}

export function getWakeLockApi(): NavigatorWithWakeLock['wakeLock'] | null {
  return (navigator as unknown as NavigatorWithWakeLock).wakeLock ?? null;
}
