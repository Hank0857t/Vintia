import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';

export const IDENTITY_LOOKUP = Symbol('IDENTITY_LOOKUP');

export interface IdentityLookupResult {
  name: string;
  address: string | null;
  commercialName: string | null;
  status: string | null;
  condition: string | null;
}

export interface IdentityLookupProvider {
  lookup(documentType: 'DNI' | 'RUC', documentNumber: string): Promise<IdentityLookupResult>;
}

interface ApisperuDniResponse {
  dni?: string;
  nombres?: string;
  apellidoPaterno?: string;
  apellidoMaterno?: string;
}

interface ApisperuRucResponse {
  ruc?: string;
  razonSocial?: string;
  nombreComercial?: string;
  estado?: string;
  condicion?: string;
  direccion?: string;
}

interface ApisperuErrorResponse {
  success?: boolean;
  message?: string;
}

const DEFAULT_BASE_URL = 'https://dniruc.apisperu.com/api/v1';
const TIMEOUT_MS = 8_000;
const UNAVAILABLE_MESSAGE =
  'No se pudo consultar el documento. Intenta de nuevo o ingresa los datos manualmente.';

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isErrorBody(body: unknown): body is ApisperuErrorResponse {
  return typeof body === 'object' && body !== null && 'success' in body && (body as { success?: unknown }).success === false;
}

function parseDni(body: unknown): IdentityLookupResult | null {
  const data = body as ApisperuDniResponse;
  const name = [data.nombres, data.apellidoPaterno, data.apellidoMaterno]
    .map(cleanText)
    .filter((part): part is string => part !== null)
    .join(' ')
    .trim();
  if (!name) return null;
  return { name, address: null, commercialName: null, status: null, condition: null };
}

function parseRuc(body: unknown): IdentityLookupResult | null {
  const data = body as ApisperuRucResponse;
  const name = cleanText(data.razonSocial);
  if (!name) return null;
  return {
    name,
    address: cleanText(data.direccion),
    commercialName: cleanText(data.nombreComercial),
    status: cleanText(data.estado),
    condition: cleanText(data.condicion),
  };
}

/**
 * Adaptador del proveedor Apisperu (`GET /dni/{numero}` y `GET /ruc/{numero}`).
 * El token viaja solo en el servidor y nunca se incluye en mensajes de error.
 */
export class ApisperuIdentityLookup implements IdentityLookupProvider {
  constructor(private readonly getConfig: (key: string) => string | undefined) {}

  async lookup(documentType: 'DNI' | 'RUC', documentNumber: string): Promise<IdentityLookupResult> {
    const token = (this.getConfig('APISPERU_TOKEN') ?? '').trim();
    if (!token) {
      throw new ServiceUnavailableException(
        'La consulta de DNI/RUC no esta configurada. Ingresa los datos manualmente.',
      );
    }
    const configuredBase = (this.getConfig('APISPERU_BASE_URL') ?? '').trim();
    const baseUrl = (configuredBase || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const resource = documentType === 'DNI' ? 'dni' : 'ruc';
    const url = `${baseUrl}/${resource}/${encodeURIComponent(documentNumber)}?token=${encodeURIComponent(token)}`;

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }

    if (isErrorBody(body) || !response.ok) {
      const message = isErrorBody(body) ? (cleanText(body.message) ?? '') : '';
      const notFound = response.status === 404 || /no (se )?(encontr|existe)/i.test(message);
      if (notFound) {
        throw new NotFoundException('No se encontro el documento indicado. Revisa el numero o ingresa los datos manualmente.');
      }
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }

    const parsed = documentType === 'DNI' ? parseDni(body) : parseRuc(body);
    if (!parsed) {
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
    return parsed;
  }
}
