import {
  BillingTransientError,
  type BillingProvider,
  type BillingProviderResult,
  type BillingStatusQuery,
} from './billing-provider';

const DEFAULT_BASE_URL = 'https://facturacion.apisperu.com/api/v1';
const TIMEOUT_MS = 20_000;
const TOKEN_TTL_MS = 23 * 60 * 60 * 1000;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number') return String(value);
  return null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets);
  const record = asRecord(value);
  if (!record) return value;
  const result: JsonRecord = {};
  for (const [key, item] of Object.entries(record)) {
    if (key === 'xml' || key === 'cdrZip') continue;
    result[key] = stripSecrets(item);
  }
  return result;
}

function parseResult(body: unknown, httpOk: boolean): BillingProviderResult {
  const root = asRecord(body) ?? {};
  const sunat = asRecord(root.sunatResponse);
  const cdr = asRecord(sunat?.cdrResponse) ?? asRecord(root.cdrResponse);
  const error = asRecord(sunat?.error) ?? asRecord(root.error);
  const acceptedFlag = cdr ? asBoolean(cdr.accepted) : asBoolean(root.success) ?? httpOk;
  const successFlag = sunat ? asBoolean(sunat.success) : asBoolean(root.success);
  const accepted =
    httpOk &&
    (acceptedFlag === true || (acceptedFlag === null && successFlag === true)) &&
    successFlag !== false;

  const cdrCode = asString(cdr?.code) ?? asString(root.code) ?? asString(error?.code);
  const cdrDescription =
    asString(cdr?.description) ??
    asString(error?.message) ??
    asString(root.message) ??
    (Array.isArray(body)
      ? body
          .map((item) => asString(asRecord(item)?.message))
          .filter((item): item is string => item !== null)
          .join('; ')
      : null);
  const notes = Array.isArray(cdr?.notes)
    ? cdr.notes
        .map((note) => asString(note))
        .filter((note): note is string => note !== null)
        .join('; ')
    : null;
  const errorMessage = accepted
    ? null
    : cdrDescription ?? notes ?? (httpOk ? 'El comprobante fue rechazado por SUNAT.' : 'Error del proveedor de facturacion.');
  return {
    accepted,
    xml: asString(root.xml),
    cdrCode,
    cdrDescription: notes ? `${cdrDescription ?? ''}${cdrDescription ? ' · ' : ''}${notes}` : cdrDescription,
    providerResponse: stripSecrets(body) as Record<string, unknown>,
    errorMessage,
  };
}

/**
 * Adaptador de Apisperu Facturacion (`https://facturacion.apisperu.com/api/v1`).
 * Usa un token de empresa sin caducidad o login usuario/clave con JWT cacheado.
 */
export class ApisperuBillingProvider implements BillingProvider {
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(private readonly getConfig: (key: string) => string | undefined) {}

  private baseUrl(): string {
    const configured = (this.getConfig('APISPERU_BILLING_BASE_URL') ?? '').trim();
    return (configured || DEFAULT_BASE_URL).replace(/\/+$/, '');
  }

  private staticToken(): string | null {
    const value = (this.getConfig('APISPERU_BILLING_TOKEN') ?? '').trim();
    return value.length > 0 ? value : null;
  }

  private credentials(): { username: string; password: string } | null {
    const username = (this.getConfig('APISPERU_BILLING_USERNAME') ?? '').trim();
    const password = (this.getConfig('APISPERU_BILLING_PASSWORD') ?? '').trim();
    return username.length > 0 && password.length > 0 ? { username, password } : null;
  }

  isConfigured(): boolean {
    return this.staticToken() !== null || this.credentials() !== null;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error: unknown) {
      throw new BillingTransientError(
        error instanceof Error && error.name === 'TimeoutError'
          ? 'El proveedor de facturacion no respondio a tiempo.'
          : 'No se pudo conectar con el proveedor de facturacion.',
      );
    }
  }

  private async getToken(forceRefresh = false): Promise<string> {
    const fixed = this.staticToken();
    if (fixed) return fixed;
    const creds = this.credentials();
    if (!creds) {
      throw new BillingTransientError('La facturacion electronica no esta configurada.');
    }
    if (!forceRefresh && this.cachedToken && this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }
    const response = await this.fetchWithTimeout(`${this.baseUrl()}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: creds.username, password: creds.password }),
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new BillingTransientError('Respuesta invalida del proveedor de facturacion.');
    }
    const token = asString(asRecord(body)?.token);
    if (!response.ok || !token) {
      throw new BillingTransientError('No se pudo iniciar sesion en el proveedor de facturacion.');
    }
    this.cachedToken = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return token;
  }

  private async authedFetch(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<Response> {
    const run = async (token: string): Promise<Response> => {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (init.body !== undefined) headers['Content-Type'] = 'application/json';
      return this.fetchWithTimeout(`${this.baseUrl()}${path}`, {
        method: init.method ?? 'GET',
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
    };
    let response = await run(await this.getToken());
    if (response.status === 401 && !this.staticToken()) {
      this.cachedToken = null;
      response = await run(await this.getToken(true));
    }
    return response;
  }

  private async readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (text.length === 0) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  }

  async sendInvoice(payload: Record<string, unknown>): Promise<BillingProviderResult> {
    const response = await this.authedFetch('/invoice/send', { method: 'POST', body: payload });
    if (response.status >= 500) {
      throw new BillingTransientError('El proveedor de facturacion tuvo un error interno.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new BillingTransientError('El token de facturacion electronica no es valido.');
    }
    const body = await this.readJson(response);
    if (response.status === 400) {
      const result = parseResult(body, false);
      return {
        ...result,
        accepted: false,
        errorMessage: result.errorMessage ?? 'El proveedor rechazo los datos del comprobante.',
      };
    }
    if (!response.ok) {
      throw new BillingTransientError('No se pudo enviar el comprobante al proveedor.');
    }
    return parseResult(body, true);
  }

  async getInvoiceStatus(query: BillingStatusQuery): Promise<BillingProviderResult | null> {
    const params = new URLSearchParams({
      tipo: query.tipo,
      serie: query.serie,
      numero: query.numero,
      ruc: query.ruc,
    });
    const response = await this.authedFetch(`/invoice/status?${params.toString()}`);
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new BillingTransientError('No se pudo consultar el estado del comprobante.');
    }
    const body = await this.readJson(response);
    const root = asRecord(body);
    if (!root) return null;
    const cdr = asRecord(root.cdrResponse);
    if (!cdr && asBoolean(root.success) !== true) return null;
    const result = parseResult(body, true);
    return result.cdrCode || result.cdrDescription || cdr ? result : null;
  }

  async getInvoicePdf(payload: Record<string, unknown>): Promise<Buffer> {
    const response = await this.authedFetch('/invoice/pdf', { method: 'POST', body: payload });
    if (!response.ok) {
      throw new BillingTransientError('No se pudo generar el PDF del comprobante.');
    }
    return Buffer.from(await response.arrayBuffer());
  }
}
