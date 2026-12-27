export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');

export interface BillingProviderResult {
  accepted: boolean;
  xml: string | null;
  cdrCode: string | null;
  cdrDescription: string | null;
  providerResponse: Record<string, unknown>;
  errorMessage: string | null;
}

export interface BillingStatusQuery {
  tipo: string;
  serie: string;
  numero: string;
  ruc: string;
}

export interface BillingProvider {
  isConfigured(): boolean;
  sendInvoice(payload: Record<string, unknown>): Promise<BillingProviderResult>;
  getInvoiceStatus(query: BillingStatusQuery): Promise<BillingProviderResult | null>;
  getInvoicePdf(payload: Record<string, unknown>): Promise<Buffer>;
}

/** Error transitorio (red, timeout, 5xx, autenticacion): el documento queda PENDIENTE. */
export class BillingTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillingTransientError';
  }
}

export type { BillingProvider as BillingProviderContract };
