import { create } from 'zustand';
import type { GuideStatus } from '@vintia/shared';
import { api, newIdempotencyKey } from './api';
import { useAuthStore } from './auth-store';

export interface GuideProgressItem {
  guideId: string;
  version: number;
  status: GuideStatus;
  updatedAt: string;
}

const LOCAL_PREFIX = 'vintia.guides.progress.';

function storageKey(userId: number): string {
  return `${LOCAL_PREFIX}${userId}`;
}

function isGuideProgressItem(value: unknown): value is GuideProgressItem {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.guideId === 'string' &&
    typeof record.version === 'number' &&
    (record.status === 'COMPLETED' || record.status === 'SKIPPED') &&
    typeof record.updatedAt === 'string'
  );
}

function readLocalProgress(userId: number): Record<string, GuideProgressItem> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const progress: Record<string, GuideProgressItem> = {};
    for (const [guideId, item] of Object.entries(parsed)) {
      if (isGuideProgressItem(item)) progress[guideId] = item;
    }
    return progress;
  } catch {
    return {};
  }
}

function writeLocalProgress(
  userId: number,
  progress: Record<string, GuideProgressItem>,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(progress));
  } catch {
    // Sin almacenamiento local: el progreso sigue en memoria y en el servidor.
  }
}

/** Fusiona servidor y caché local; gana la versión mayor y COMPLETED sobre SKIPPED. */
function mergeProgress(
  server: Record<string, GuideProgressItem>,
  local: Record<string, GuideProgressItem>,
): Record<string, GuideProgressItem> {
  const merged: Record<string, GuideProgressItem> = { ...server };
  for (const [guideId, item] of Object.entries(local)) {
    const current = merged[guideId];
    if (!current) {
      merged[guideId] = item;
      continue;
    }
    if (item.version > current.version) {
      merged[guideId] = item;
    } else if (
      item.version === current.version &&
      item.status === 'COMPLETED' &&
      current.status !== 'COMPLETED'
    ) {
      merged[guideId] = item;
    }
  }
  return merged;
}

interface GuideState {
  progress: Record<string, GuideProgressItem>;
  loadedFor: number | null;
  pendingGuideId: string | null;
  helpOpen: boolean;
  loadProgress: (userId: number) => Promise<void>;
  markGuide: (guideId: string, version: number, status: GuideStatus) => Promise<void>;
  requestGuide: (guideId: string) => void;
  consumePendingGuide: () => string | null;
  setHelpOpen: (open: boolean) => void;
  reset: () => void;
}

export const useGuidesStore = create<GuideState>((set, get) => ({
  progress: {},
  loadedFor: null,
  pendingGuideId: null,
  helpOpen: false,
  loadProgress: async (userId) => {
    const local = readLocalProgress(userId);
    try {
      const data = await api<{ items: GuideProgressItem[] }>('/guias/progreso');
      const server: Record<string, GuideProgressItem> = {};
      for (const item of data.items) server[item.guideId] = item;
      const progress = mergeProgress(server, local);
      set({ progress, loadedFor: userId });
      writeLocalProgress(userId, progress);

      // Sube al servidor lo que solo existía en la caché local (p. ej. si falló
      // un guardado justo antes de cerrar sesión).
      for (const item of Object.values(progress)) {
        const remote = server[item.guideId];
        const pending =
          !remote ||
          item.version > remote.version ||
          (item.version === remote.version &&
            item.status === 'COMPLETED' &&
            remote.status !== 'COMPLETED');
        if (!pending) continue;
        void api<GuideProgressItem>('/guias/progreso', {
          method: 'PUT',
          idem: newIdempotencyKey(),
          body: { guideId: item.guideId, version: item.version, status: item.status },
        }).catch(() => undefined);
      }
    } catch (error: unknown) {
      console.warn('No se pudo cargar el progreso de las guías:', error);
      set({ progress: local, loadedFor: userId });
    }
  },
  markGuide: async (guideId, version, status) => {
    const userId = useAuthStore.getState().user?.id ?? null;
    const optimistic: GuideProgressItem = {
      guideId,
      version,
      status,
      updatedAt: new Date().toISOString(),
    };
    const apply = (item: GuideProgressItem): void => {
      const progress = { ...get().progress, [guideId]: item };
      set({ progress });
      if (userId !== null) writeLocalProgress(userId, progress);
    };
    apply(optimistic);
    try {
      const saved = await api<GuideProgressItem>('/guias/progreso', {
        method: 'PUT',
        idem: newIdempotencyKey(),
        body: { guideId, version, status },
      });
      const latest = get().progress[guideId];
      // Evita que una respuesta SKIPPED tardía pise un COMPLETED más reciente.
      if (
        latest &&
        latest.version === saved.version &&
        latest.status === 'COMPLETED' &&
        saved.status !== 'COMPLETED'
      ) {
        return;
      }
      apply(saved);
    } catch (error: unknown) {
      console.warn('No se pudo guardar el progreso de la guía:', error);
      // Se conserva el progreso optimista y la caché local para no repetir la guía.
    }
  },
  requestGuide: (guideId) => set({ pendingGuideId: guideId, helpOpen: false }),
  consumePendingGuide: () => {
    const pending = get().pendingGuideId;
    if (pending) set({ pendingGuideId: null });
    return pending;
  },
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  reset: () =>
    set({ progress: {}, loadedFor: null, pendingGuideId: null, helpOpen: false }),
}));
