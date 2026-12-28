import { create } from 'zustand';
import type { AuthTokens, MeResponse } from './types';

/** La sesión del panel se cierra automáticamente tras 3 días sin uso. */
export const SESSION_IDLE_MS = 3 * 24 * 60 * 60 * 1000;
const SESSION_STORAGE_KEY = 'vintia.admin.session';
const TOUCH_THROTTLE_MS = 30_000;

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: MeResponse;
  lastSeenAt: number;
}

function readStoredSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('formato inválido');
    }
    const record = parsed as Record<string, unknown>;
    const user = record.user as Partial<MeResponse> | null | undefined;
    const valid =
      typeof record.accessToken === 'string' &&
      record.accessToken.length > 0 &&
      typeof record.refreshToken === 'string' &&
      record.refreshToken.length > 0 &&
      typeof record.lastSeenAt === 'number' &&
      Number.isFinite(record.lastSeenAt) &&
      typeof user === 'object' &&
      user !== null &&
      typeof user.id === 'number' &&
      Array.isArray(user.permissions);
    if (!valid) throw new Error('sesión inválida');
    const stored = parsed as StoredSession;
    if (Date.now() - stored.lastSeenAt >= SESSION_IDLE_MS) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return stored;
  } catch {
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Almacenamiento no disponible: la sesión sigue solo en memoria.
    }
    return null;
  }
}

function writeStoredSession(session: StoredSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Almacenamiento no disponible o lleno: la sesión sigue solo en memoria.
  }
}

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: MeResponse | null;
  lastSeenAt: number | null;
  persistSession: boolean;
  setPersistSession: (value: boolean) => void;
  setTokens: (tokens: AuthTokens) => void;
  setUser: (user: MeResponse | null) => void;
  setSession: (tokens: AuthTokens, user: MeResponse) => void;
  touch: () => void;
  expireIfStale: () => boolean;
  clear: () => void;
}

const storedSession = readStoredSession();
const initialNow = Date.now();

/**
 * Sesión del personal persistida en `localStorage` para sobrevivir recargas y
 * cierre del navegador, con cierre automático tras `SESSION_IDLE_MS` de inactividad.
 */
export const useAuthStore = create<AuthState>((set, get) => ({
  accessToken: storedSession?.accessToken ?? null,
  refreshToken: storedSession?.refreshToken ?? null,
  user: storedSession?.user ?? null,
  lastSeenAt: storedSession ? initialNow : null,
  persistSession: true,
  setPersistSession: (value) => set({ persistSession: value }),
  setTokens: (tokens) =>
    set({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      lastSeenAt: Date.now(),
    }),
  setUser: (user) => set({ user }),
  setSession: (tokens, user) =>
    set({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user,
      lastSeenAt: Date.now(),
    }),
  touch: () => {
    const state = get();
    if (!state.accessToken || !state.refreshToken || !state.user) return;
    const now = Date.now();
    const lastSeenAt = state.lastSeenAt ?? 0;
    if (now - lastSeenAt < TOUCH_THROTTLE_MS) return;
    set({ lastSeenAt: now });
  },
  expireIfStale: () => {
    const state = get();
    if (!state.accessToken || !state.refreshToken || !state.user) return false;
    if (state.lastSeenAt !== null && Date.now() - state.lastSeenAt < SESSION_IDLE_MS) {
      return false;
    }
    state.clear();
    return true;
  },
  clear: () => {
    set({ accessToken: null, refreshToken: null, user: null, lastSeenAt: null });
  },
}));

if (storedSession) {
  writeStoredSession({ ...storedSession, lastSeenAt: initialNow });
}

useAuthStore.subscribe((state) => {
  if (
    state.persistSession &&
    state.accessToken &&
    state.refreshToken &&
    state.user &&
    state.lastSeenAt !== null
  ) {
    writeStoredSession({
      accessToken: state.accessToken,
      refreshToken: state.refreshToken,
      user: state.user,
      lastSeenAt: state.lastSeenAt,
    });
  } else {
    writeStoredSession(null);
  }
});
