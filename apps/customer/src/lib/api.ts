import { useGuestStore } from './store';

const API_URL = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  idem?: string;
  auth?: boolean;
  headers?: Record<string, string>;
}

async function parseError(response: Response): Promise<ApiError> {
  const text = await response.text();
  let message = `Error ${response.status}`;
  try {
    const body = JSON.parse(text) as {
      message?: string | string[];
      details?: Array<{ path: string; message: string }>;
    };
    if (Array.isArray(body.message)) message = body.message.join(' ');
    else if (typeof body.message === 'string') message = body.message;
    if (body.details && body.details.length > 0) {
      message = `${message} (${body.details.map((item) => item.message).join('; ')})`;
    }
  } catch {
    if (text.length > 0) message = text.slice(0, 200);
  }
  return new ApiError(response.status, message);
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) };
  if (options.auth !== false) {
    const token = useGuestStore.getState().session?.token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  if (options.idem) headers['Idempotency-Key'] = options.idem;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });

  if (!response.ok) {
    const error = await parseError(response);
    if (response.status === 401 && options.auth !== false) {
      useGuestStore.getState().clearSession();
    }
    throw error;
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (text.length === 0) return undefined as T;
  return JSON.parse(text) as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Ocurrió un error inesperado. Inténtalo nuevamente.';
}
