import { createRandomId } from '@vintia/shared';
import { useAuthStore } from './auth-store';
import type { AuthTokens, MeResponse } from './types';

const API_URL = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  idem?: string;
  headers?: Record<string, string>;
  /** Evita el intento de refresh (login/refresh). */
  skipRefresh?: boolean;
}

export function newIdempotencyKey(): string {
  return createRandomId();
}

let refreshPromise: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  const { refreshToken, setTokens } = useAuthStore.getState();
  if (!refreshToken) return false;
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) return false;
    const tokens = (await response.json()) as AuthTokens;
    setTokens(tokens);
    return true;
  } catch {
    return false;
  }
}

async function parseError(response: Response): Promise<ApiError> {
  const text = await response.text();
  let message = `Error ${response.status}`;
  let details: Array<{ path: string; message: string }> | undefined;
  try {
    const body = JSON.parse(text) as {
      message?: string | string[];
      details?: Array<{ path: string; message: string }>;
    };
    if (Array.isArray(body.message)) message = body.message.join(' ');
    else if (typeof body.message === 'string') message = body.message;
    details = body.details;
  } catch {
    if (text.length > 0) message = text.slice(0, 200);
  }
  if (details && details.length > 0) {
    message = `${message} (${details.map((item) => item.message).join('; ')})`;
  }
  return new ApiError(response.status, message, details);
}

async function fetchWithAuth(
  path: string,
  options: RequestOptions = {},
  accept = 'application/json',
): Promise<Response> {
  const execute = async (): Promise<Response> => {
    const headers: Record<string, string> = { Accept: accept, ...(options.headers ?? {}) };
    const token = useAuthStore.getState().accessToken;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.idem) headers['Idempotency-Key'] = options.idem;
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    return fetch(`${API_URL}${path}`, { method: options.method ?? 'GET', headers, body });
  };

  let response = await execute();
  if (response.status === 401 && !options.skipRefresh) {
    // Single-flight: varias peticiones que expiran a la vez comparten un único refresh.
    if (!refreshPromise) {
      refreshPromise = refreshSession().finally(() => {
        refreshPromise = null;
      });
    }
    const refreshed = await refreshPromise;
    if (refreshed) {
      response = await execute();
    } else {
      useAuthStore.getState().clear();
      throw await parseError(response);
    }
  }

  if (!response.ok) throw await parseError(response);
  return response;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await fetchWithAuth(path, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (text.length === 0) return undefined as T;
  return JSON.parse(text) as T;
}

export interface CsvDownload {
  filename: string;
  content: string;
  truncated: boolean;
}

export async function downloadCsv(path: string, fallbackName: string): Promise<CsvDownload> {
  const response = await fetchWithAuth(path, {}, 'text/csv');
  const content = await response.text();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return {
    filename: match?.[1] ?? fallbackName,
    content,
    truncated: response.headers.get('X-Export-Truncated') === 'true',
  };
}

export interface BinaryDownload {
  filename: string;
  blob: Blob;
}

export async function downloadFile(path: string, fallbackName: string): Promise<BinaryDownload> {
  const response = await fetchWithAuth(path, {}, '*/*');
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return {
    filename: match?.[1] ?? fallbackName,
    blob: await response.blob(),
  };
}

export async function login(email: string, password: string): Promise<MeResponse> {
  const tokens = await api<AuthTokens>('/auth/login', {
    method: 'POST',
    body: { email, password },
    skipRefresh: true,
  });
  useAuthStore.getState().setTokens(tokens);
  const me = await api<MeResponse>('/auth/me');
  useAuthStore.getState().setUser(me);
  return me;
}

export async function logout(): Promise<void> {
  const { refreshToken } = useAuthStore.getState();
  try {
    await api<{ success: true }>('/auth/logout', {
      method: 'POST',
      body: { refreshToken: refreshToken ?? undefined },
      skipRefresh: true,
    });
  } catch {
    // Si el token ya no vale, igual cerramos la sesión local.
  } finally {
    useAuthStore.getState().clear();
  }
}

export async function refreshMe(): Promise<MeResponse> {
  const me = await api<MeResponse>('/auth/me');
  useAuthStore.getState().setUser(me);
  return me;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Ocurrió un error inesperado.';
}
