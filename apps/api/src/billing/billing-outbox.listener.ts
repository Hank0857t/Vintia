import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type BillingDocumentRequestedEvent,
} from '../common/events/domain-events';
import { BillingTransientError } from './billing-provider';
import { BillingService } from './billing.service';

@Injectable()
export class BillingOutboxListener {
  private readonly logger = new Logger(BillingOutboxListener.name);

  constructor(private readonly billing: BillingService) {}

  @OnEvent(DOMAIN_EVENTS.BILLING_DOCUMENT_REQUESTED)
  async handle(payload: BillingDocumentRequestedEvent): Promise<void> {
    // Sin credenciales no se toca el documento (el reintento manual lo procesa).
    if (!this.billing.isConfigured()) return;
    try {
      await this.billing.processDocument(payload.documentId);
    } catch (error: unknown) {
      if (error instanceof BillingTransientError) throw error;
      this.logger.warn(
        `No se pudo procesar el comprobante #${payload.documentId}: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
    }
  }
}
