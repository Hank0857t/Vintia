import { create } from 'zustand';
import type { AuthTokens, MeResponse } from './types';

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: MeResponse | null;
  setTokens: (tokens: AuthTokens) => void;
  setUser: (user: MeResponse | null) => void;
  setSession: (tokens: AuthTokens, user: MeResponse) => void;
  clear: () => void;
}

/**
 * Sesión del personal en memoria (sin persistencia): recargar la página exige
 * iniciar sesión otra vez, evitando guardar tokens en localStorage/sessionStorage.
 */
export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  refreshToken: null,
  user: null,
  setTokens: (tokens) =>
    set({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }),
  setUser: (user) => set({ user }),
  setSession: (tokens, user) =>
    set({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user,
    }),
  clear: () => set({ accessToken: null, refreshToken: null, user: null }),
}));
