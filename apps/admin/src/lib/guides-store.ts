import { create } from 'zustand';
import type { GuideStatus } from '@vintia/shared';
import { api, newIdempotencyKey } from './api';

export interface GuideProgressItem {
  guideId: string;
  version: number;
  status: GuideStatus;
  updatedAt: string;
}

interface GuideState {
  progress: Record<string, GuideProgressItem>;
  loaded: boolean;
  pendingGuideId: string | null;
  loadProgress: () => Promise<void>;
  markGuide: (guideId: string, version: number, status: GuideStatus) => Promise<void>;
  requestGuide: (guideId: string) => void;
  consumePendingGuide: () => string | null;
  reset: () => void;
}

export const useGuidesStore = create<GuideState>((set, get) => ({
  progress: {},
  loaded: false,
  pendingGuideId: null,
  loadProgress: async () => {
    try {
      const data = await api<{ items: GuideProgressItem[] }>('/guias/progreso');
      const progress: Record<string, GuideProgressItem> = {};
      for (const item of data.items) progress[item.guideId] = item;
      set({ progress, loaded: true });
    } catch (error: unknown) {
      console.warn('No se pudo cargar el progreso de las guías:', error);
      set({ loaded: true });
    }
  },
  markGuide: async (guideId, version, status) => {
    const previous = get().progress[guideId];
    set((state) => ({
      progress: {
        ...state.progress,
        [guideId]: { guideId, version, status, updatedAt: new Date().toISOString() },
      },
    }));
    try {
      const saved = await api<GuideProgressItem>('/guias/progreso', {
        method: 'PUT',
        idem: newIdempotencyKey(),
        body: { guideId, version, status },
      });
      set((state) => ({ progress: { ...state.progress, [guideId]: saved } }));
    } catch (error: unknown) {
      console.warn('No se pudo guardar el progreso de la guía:', error);
      if (previous) {
        set((state) => ({ progress: { ...state.progress, [guideId]: previous } }));
      }
    }
  },
  requestGuide: (guideId) => set({ pendingGuideId: guideId }),
  consumePendingGuide: () => {
    const pending = get().pendingGuideId;
    if (pending) set({ pendingGuideId: null });
    return pending;
  },
  reset: () => set({ progress: {}, loaded: false, pendingGuideId: null }),
}));
