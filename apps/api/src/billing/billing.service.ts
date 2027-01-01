import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type BillingDocumentStatus, type BillingDocumentType, type Customer, type DocumentType } from '@prisma/client';
import type {
  BillingRequestInput,
  EmitBillingInput,
  ListBillingDocumentsQuery,
  ListBillingSalesQuery,
} from '@vintia/shared';
import { ActivityService } from '../activity/activity.service';
import { resolveDateRange } from '../common/date-range';
import { DOMAIN_EVENTS } from '../common/events/domain-events';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { formatMoney, roundMoney } from '../common/money';
import { OutboxService } from '../common/outbox/outbox.service';
import { lockCatalogName, lockCheckRow } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import {
  BILLING_PROVIDER,
  BillingTransientError,
  type BillingProvider,
  type BillingProviderResult,
} from './billing-provider';
import {
  buildApisperuInvoicePayload,
  mapBillingTypeToSunat,
  type BillingDocumentWithItems,
} from './billing-payload';
import { formatBillingNumber } from './billing-guards';
import { priceAndGroupBillingLines } from './billing-pricing';

export interface BillingDocumentSummary {
  id: number;
  documentType: BillingDocumentType;
  serie: string;
  number: number;
  fullNumber: string;
  status: BillingDocumentStatus;
  total: string;
  cdrCode: string | null;
  cdrDescription: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface BillingDocumentItemResponse {
  id: number;
  orderItemId: number | null;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: string;
  taxAffectation: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
}

export interface BillingDocumentResponse extends BillingDocumentSummary {
  branchId: number;
  checkId: number | null;
  issueDate: Date;
  currency: string;
  customerId: number | null;
  customerDocumentType: DocumentType | null;
  customerDocumentNumber: string | null;
  customerName: string;
  customerAddress: string | null;
  customerEmail: string | null;
  issuerName: string | null;
  issuerTradeName: string | null;
  issuerTaxId: string | null;
  issuerAddress: string | null;
  taxableBase: string;
  exemptAmount: string;
  igvAmount: string;
  acceptedAt: Date | null;
  retryCount: number;
  xmlUrl: string | null;
  pdfUrl: string | null;
  items: BillingDocumentItemResponse[];
}

export interface BillingDocumentListResponse {
  items: BillingDocumentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BillingSaleRow {
  checkId: number;
  sessionId: number;
  label: string | null;
  table: { id: number; number: string; name: string | null; isVirtual: boolean };
  saleDate: Date | null;
  collectedAt: Date;
  /** Total cobrado en la venta (cuenta / mostrador). */
  total: string;
  /** Total que tendrá el comprobante (o el ya emitido si existe). */
  billingTotal: string;
  items: Array<{
    id: number;
    productId: number;
    productName: string;
    presentationName: string | null;
    quantity: number;
    lineTotal: string;
  }>;
  /** Ítems reales de la venta (sin precio para llevar) para el ticket interno. */
  saleItems: Array<{
    id: number;
    productName: string;
    presentationName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  payments: Array<{
    id: number;
    method: string;
    amount: string;
    createdAt: Date;
  }>;
  customer: {
    id: number;
    documentType: DocumentType;
    documentNumber: string;
    name: string;
  } | null;
  billingDocument: BillingDocumentSummary | null;
  billingStatus: 'con_comprobante' | 'sin_comprobante';
}

export interface BillingSalesResponse {
  items: BillingSaleRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface EmitBillingResponse {
  documents: BillingDocumentSummary[];
}

type BillingDocumentPlain = Prisma.BillingDocumentGetPayload<object>;

/** Un documento en proceso más tiempo que esto se considera huérfano y se reintenta. */
const PROCESSING_STALE_MS = 2 * 60 * 1000;

function billingDir(): string {
  return join(process.cwd(), 'storage', 'billing');
}

function billingFileUrl(documentId: number, extension: 'xml' | 'pdf'): string {
  return `/api/comprobantes/${documentId}/${extension}`;
}

function toSummary(doc: BillingDocumentPlain): BillingDocumentSummary {
  return {
    id: doc.id,
    documentType: doc.documentType,
    serie: doc.serie,
    number: doc.number,
    fullNumber: formatBillingNumber(doc.serie, doc.number),
    status: doc.status,
    total: formatMoney(doc.total),
    cdrCode: doc.cdrCode,
    cdrDescription: doc.cdrDescription,
    errorMessage: doc.errorMessage,
    createdAt: doc.createdAt,
  };
}

function toDocumentResponse(doc: BillingDocumentWithItems): BillingDocumentResponse {
  return {
    ...toSummary(doc),
    branchId: doc.branchId,
    checkId: doc.checkId,
    issueDate: doc.issueDate,
    currency: doc.currency,
    customerId: doc.customerId,
    customerDocumentType: doc.customerDocumentType,
    customerDocumentNumber: doc.customerDocumentNumber,
    customerName: doc.customerName,
    customerAddress: doc.customerAddress,
    customerEmail: doc.customerEmail,
    issuerName: doc.issuerName,
    issuerTradeName: doc.issuerTradeName,
    issuerTaxId: doc.issuerTaxId,
    issuerAddress: doc.issuerAddress,
    taxableBase: formatMoney(doc.taxableBase),
    exemptAmount: formatMoney(doc.exemptAmount),
    igvAmount: formatMoney(doc.igvAmount),
    acceptedAt: doc.acceptedAt,
    retryCount: doc.retryCount,
    xmlUrl: doc.xmlUrl,
    pdfUrl: doc.pdfUrl,
    items: doc.items.map((item) => ({
      id: item.id,
      orderItemId: item.orderItemId,
      description: item.description,
      unit: item.unit,
      quantity: Number(item.quantity),
      unitPrice: formatMoney(item.unitPrice),
      taxAffectation: item.taxAffectation,
      taxRate: item.taxRate.toFixed(2),
      priceIncludesIgv: item.priceIncludesIgv,
      taxableBase: formatMoney(item.taxableBase),
      igvAmount: formatMoney(item.igvAmount),
      lineTotal: formatMoney(item.lineTotal),
    })),
  };
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
  ) {}

  isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  async getSummary(documentId: number): Promise<BillingDocumentSummary | null> {
    const doc = await this.prisma.billingDocument.findUnique({ where: { id: documentId } });
    return doc ? toSummary(doc) : null;
  }

  private async branchTimezone(branchId: number): Promise<string> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { timezone: true },
    });
    return branch?.timezone ?? 'America/Lima';
  }

  private async resolveCustomer(
    tx: Prisma.TransactionClient,
    request: BillingRequestInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<Customer | null> {
    const requiresRuc = request.documentType === 'FACTURA';
    if (request.customerId !== undefined) {
      const customer = await tx.customer.findUnique({ where: { id: request.customerId } });
      if (!customer) throw new BadRequestException('El cliente indicado no existe.');
      if (!customer.isActive) {
        throw new BadRequestException(`El cliente "${customer.name}" esta inactivo.`);
      }
      if (requiresRuc && customer.documentType !== 'RUC') {
        throw new BadRequestException('La factura requiere un cliente con RUC.');
      }
      return customer;
    }
    if (request.newCustomer) {
      const data = request.newCustomer;
      if (requiresRuc && data.documentType !== 'RUC') {
        throw new BadRequestException('La factura requiere un cliente con RUC.');
      }
      await lockCatalogName(tx, 'customer-doc', `${data.documentType}:${data.documentNumber}`);
      const existing = await tx.customer.findUnique({
        where: {
          documentType_documentNumber: {
            documentType: data.documentType,
            documentNumber: data.documentNumber,
          },
        },
      });
      if (existing) {
        if (!existing.isActive) {
          throw new BadRequestException('El cliente con ese documento esta inactivo.');
        }
        if (requiresRuc && existing.documentType !== 'RUC') {
          throw new BadRequestException('La factura requiere un cliente con RUC.');
        }
        return existing;
      }
      const created = await tx.customer.create({
        data: {
          documentType: data.documentType,
          documentNumber: data.documentNumber,
          name: data.name.trim(),
          address: data.address ?? null,
          email: data.email ?? null,
          phone: data.phone ?? null,
        },
      });
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'customer.created',
          entityType: 'Customer',
          entityId: String(created.id),
          metadata: {
            documentType: created.documentType,
            documentNumber: created.documentNumber,
            name: created.name,
            address: created.address,
            email: created.email,
            phone: created.phone,
            source: 'comprobante',
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return created;
    }
    if (requiresRuc) {
      throw new BadRequestException('La factura requiere un cliente con RUC.');
    }
    return null;
  }

  /**
   * Crea el BillingDocument PENDIENTE y sus items con snapshot inmutable dentro
   * de la transaccion del cobro o de la bandeja. No envia al proveedor.
   */
  async createForCheckInTx(
    tx: Prisma.TransactionClient,
    params: {
      checkId: number;
      branchId: number;
      actor: AuthUser;
      meta: RequestMeta;
      request: BillingRequestInput;
      /** Solo la bandeja /comprobantes aplica el precio para llevar configurado. */
      applyTakeawayPrice?: boolean;
    },
  ): Promise<BillingDocumentSummary> {
    if (!this.provider.isConfigured()) {
      throw new ServiceUnavailableException(
        'La facturacion electronica no esta configurada. Configura APISPERU_BILLING_TOKEN para emitir comprobantes.',
      );
    }
    const { checkId, branchId, actor, meta, request, applyTakeawayPrice = false } = params;
    await lockCheckRow(tx, checkId);
    const settings = await tx.localSettings.findUnique({ where: { branchId } });
    const taxId = settings?.taxId?.trim() ?? '';
    const issuerName = settings?.businessName?.trim() || settings?.tradeName?.trim() || '';
    const issuerTradeName = settings?.tradeName?.trim() || issuerName;
    const fiscalAddress = settings?.fiscalAddress?.trim() ?? '';
    if (!/^\d{11}$/.test(taxId)) {
      throw new ConflictException(
        'Completa el RUC del emisor (11 digitos) en Configuracion antes de emitir comprobantes.',
      );
    }
    if (!issuerName) {
      throw new ConflictException(
        'Completa el nombre del local en Configuracion antes de emitir comprobantes.',
      );
    }
    if (!fiscalAddress) {
      throw new ConflictException(
        'Completa la direccion fiscal del local en Configuracion antes de emitir comprobantes.',
      );
    }

    const check = await tx.check.findFirst({
      where: { id: checkId, session: { branchId } },
      include: {
        session: { select: { id: true, tableId: true } },
        orderItems: {
          where: { status: { not: 'ANULADO' } },
          orderBy: { id: 'asc' },
          include: {
            product: {
              select: {
                name: true,
                salePrice: true,
                takeawayPrice: true,
                unit: { select: { abbreviation: true } },
              },
            },
            presentation: { select: { salePrice: true, takeawayPrice: true } },
          },
        },
        payments: { select: { id: true }, take: 1 },
        customerDebt: { select: { status: true } },
        customer: true,
      },
    });
    if (!check) throw new NotFoundException('La venta no existe.');
    if (check.status !== 'PAGADA') {
      throw new ConflictException('Solo se emiten comprobantes de ventas pagadas.');
    }
    if (check.customerDebt && check.customerDebt.status !== 'PAGADA') {
      throw new ConflictException(
        'La venta fiada aun tiene deuda pendiente; solo se puede facturar cuando este pagada.',
      );
    }
    if (check.payments.length === 0) {
      throw new ConflictException('La venta no tiene pagos registrados para facturar.');
    }
    if (check.orderItems.length === 0) {
      throw new ConflictException('La venta no tiene productos activos para facturar.');
    }
    const existing = await tx.billingDocument.findFirst({
      where: { checkId, status: { not: 'ANULADO' } },
      select: { serie: true, number: true, status: true },
    });
    if (existing) {
      throw new ConflictException(
        `La venta ya tiene el comprobante electronico ${formatBillingNumber(existing.serie, existing.number)} (${existing.status}).`,
      );
    }

    let customer = await this.resolveCustomer(tx, request, actor, meta);
    if (!customer && check.customer) {
      if (request.documentType === 'FACTURA' && check.customer.documentType !== 'RUC') {
        throw new BadRequestException('La factura requiere un cliente con RUC.');
      }
      customer = check.customer;
    }

    const seriesRows = await tx.$queryRaw<Array<{ id: number; serie: string; nextNumber: number }>>`
      SELECT "id", "serie", "nextNumber" FROM "DocumentSeries"
      WHERE "branchId" = ${branchId}
        AND "documentType" = ${request.documentType}::"BillingDocumentType"
        AND "isActive" = true
      ORDER BY "serie" ASC
      LIMIT 1
      FOR UPDATE
    `;
    const seriesRow = seriesRows[0];
    if (!seriesRow) {
      throw new ConflictException(
        `No hay una serie activa para ${request.documentType === 'BOLETA' ? 'boletas' : 'facturas'}.`,
      );
    }
    const number = seriesRow.nextNumber;
    await tx.documentSeries.update({
      where: { id: seriesRow.id },
      data: { nextNumber: { increment: 1 } },
    });

    const zero = new Prisma.Decimal(0);
    const useTakeawayPrice =
      applyTakeawayPrice && (settings?.useTakeawayPriceForBilling ?? false);
    const lines = priceAndGroupBillingLines(check.orderItems, useTakeawayPrice);
    let taxableBase = zero;
    let exemptAmount = zero;
    let igvTotal = zero;
    let total = zero;
    const itemsData = lines.map((line) => {
      const base = line.taxableBase;
      const igv = line.igvAmount;
      const lineTotal = line.lineTotal;
      if (line.taxAffectation === 'GRAVADO') {
        taxableBase = taxableBase.plus(base);
        igvTotal = igvTotal.plus(igv);
      } else if (
        line.taxAffectation === 'EXONERADO' ||
        line.taxAffectation === 'INAFECTO' ||
        line.taxAffectation === 'EXPORTACION'
      ) {
        exemptAmount = exemptAmount.plus(lineTotal);
      }
      total = total.plus(lineTotal);
      return {
        orderItemId: line.orderItemId,
        description: line.description,
        unit: line.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        taxAffectation: line.taxAffectation,
        taxRate: line.taxRate,
        priceIncludesIgv: line.priceIncludesIgv,
        taxableBase: base,
        igvAmount: igv,
        lineTotal,
      };
    });
    taxableBase = roundMoney(taxableBase);
    exemptAmount = roundMoney(exemptAmount);
    igvTotal = roundMoney(igvTotal);
    total = roundMoney(total);
    if (total.lessThanOrEqualTo(0)) {
      throw new ConflictException('La venta no tiene importe pendiente por facturar.');
    }

    const now = new Date();
    const created = await tx.billingDocument.create({
      data: {
        branchId,
        documentType: request.documentType,
        serie: seriesRow.serie,
        number,
        issueDate: now,
        currency: 'PEN',
        status: 'PENDIENTE',
        checkId: check.id,
        customerId: customer?.id ?? null,
        customerDocumentType: customer?.documentType ?? null,
        customerDocumentNumber: customer?.documentNumber ?? null,
        customerName: customer?.name ?? 'Clientes Varios',
        customerAddress: customer?.address ?? null,
        customerEmail: customer?.email ?? null,
        issuerName,
        issuerTradeName,
        issuerTaxId: taxId,
        issuerAddress: fiscalAddress,
        taxableBase,
        exemptAmount,
        igvAmount: igvTotal,
        total,
        createdById: actor.id,
        items: { create: itemsData },
      },
    });
    if (customer && check.customerId !== customer.id) {
      await tx.check.update({ where: { id: check.id }, data: { customerId: customer.id } });
    }
    await this.activity.record(
      {
        branchId,
        actorType: 'USER',
        actorId: String(actor.id),
        actorName: actor.name,
        action: 'billing.document.created',
        entityType: 'BillingDocument',
        entityId: String(created.id),
        tableId: check.session.tableId,
        sessionId: check.session.id,
        metadata: {
          documentId: created.id,
          checkId: check.id,
          documentType: created.documentType,
          serie: created.serie,
          number: created.number,
          total: formatMoney(created.total),
          customerId: customer?.id ?? null,
          customerName: created.customerName,
          customerDocumentNumber: created.customerDocumentNumber,
        },
      },
      tx,
    );
    await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.BILLING_DOCUMENT_REQUESTED, {
      documentId: created.id,
      branchId,
    });
    return toSummary(created);
  }

  /** Envia un documento PENDIENTE al proveedor y guarda XML/CDR/estado. */
  async processDocument(documentId: number): Promise<BillingDocumentSummary> {
    let current = await this.prisma.billingDocument.findUnique({
      where: { id: documentId },
      include: { items: true },
    });
    if (!current) throw new NotFoundException('El comprobante no existe.');
    if (current.status === 'EN_PROCESO') {
      const staleBefore = new Date(Date.now() - PROCESSING_STALE_MS);
      const reclaimed = await this.prisma.billingDocument.updateMany({
        where: { id: documentId, status: 'EN_PROCESO', updatedAt: { lt: staleBefore } },
        data: {
          status: 'PENDIENTE',
          retryCount: { increment: 1 },
          errorMessage: 'Reintento tras proceso interrumpido.',
        },
      });
      if (reclaimed.count === 0) {
        throw new BillingTransientError('El comprobante se esta enviando; se reintentara.');
      }
      current = await this.prisma.billingDocument.findUniqueOrThrow({
        where: { id: documentId },
        include: { items: true },
      });
    } else if (current.status !== 'PENDIENTE') {
      return toSummary(current);
    }
    const claimed = await this.prisma.billingDocument.updateMany({
      where: { id: documentId, status: 'PENDIENTE' },
      data: { status: 'EN_PROCESO' },
    });
    if (claimed.count === 0) {
      const fresh = await this.prisma.billingDocument.findUniqueOrThrow({
        where: { id: documentId },
      });
      if (fresh.status === 'EN_PROCESO') {
        throw new BillingTransientError('El comprobante se esta enviando; se reintentara.');
      }
      return toSummary(fresh);
    }
    try {
      const payload = buildApisperuInvoicePayload(current);
      let result: BillingProviderResult | null = null;
      if (current.retryCount > 0) {
        result = await this.provider.getInvoiceStatus({
          tipo: mapBillingTypeToSunat(current.documentType),
          serie: current.serie,
          numero: String(current.number),
          ruc: current.issuerTaxId ?? '',
        });
      }
      if (!result) result = await this.provider.sendInvoice(payload);
      let xmlUrl = current.xmlUrl;
      if (result.xml) {
        await mkdir(billingDir(), { recursive: true });
        await writeFile(join(billingDir(), `${current.id}.xml`), result.xml, 'utf8');
        xmlUrl = billingFileUrl(current.id, 'xml');
      }
      const providerResponse = JSON.parse(
        JSON.stringify(result.providerResponse),
      ) as Prisma.InputJsonValue;
      if (result.accepted) {
        const updated = await this.prisma.billingDocument.update({
          where: { id: documentId },
          data: {
            status: 'ACEPTADO',
            xmlUrl,
            cdrCode: result.cdrCode,
            cdrDescription: result.cdrDescription,
            providerResponse,
            errorMessage: null,
            acceptedAt: new Date(),
          },
        });
        await this.activity.record({
          branchId: current.branchId,
          actorType: 'SYSTEM',
          actorId: null,
          actorName: 'Sistema',
          action: 'billing.document.accepted',
          entityType: 'BillingDocument',
          entityId: String(documentId),
          metadata: {
            documentId,
            serie: current.serie,
            number: current.number,
            total: formatMoney(current.total),
            cdrCode: result.cdrCode,
            cdrDescription: result.cdrDescription,
          },
        });
        return toSummary(updated);
      }
      const updated = await this.prisma.billingDocument.update({
        where: { id: documentId },
        data: {
          status: 'RECHAZADO',
          xmlUrl,
          cdrCode: result.cdrCode,
          cdrDescription: result.cdrDescription,
          providerResponse,
          errorMessage: (result.errorMessage ?? 'Comprobante rechazado por SUNAT.').slice(0, 500),
        },
      });
      await this.activity.record({
        branchId: current.branchId,
        actorType: 'SYSTEM',
        actorId: null,
        actorName: 'Sistema',
        action: 'billing.document.rejected',
        entityType: 'BillingDocument',
        entityId: String(documentId),
        metadata: {
          documentId,
          serie: current.serie,
          number: current.number,
          cdrCode: result.cdrCode,
          cdrDescription: result.cdrDescription,
          errorMessage: result.errorMessage,
        },
      });
      return toSummary(updated);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      await this.prisma.billingDocument
        .update({
          where: { id: documentId },
          data: {
            status: 'PENDIENTE',
            retryCount: { increment: 1 },
            errorMessage: message.slice(0, 500),
          },
        })
        .catch(() => undefined);
      if (error instanceof BillingTransientError) throw error;
      throw new BillingTransientError(message);
    }
  }

  /** Emite comprobantes para ventas cobradas seleccionadas en la bandeja. */
  async emitFromSales(
    input: EmitBillingInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<EmitBillingResponse> {
    const documents = await this.prisma.$transaction(async (tx) => {
      const checkIds = Array.from(new Set(input.entries.map((entry) => entry.checkId))).sort(
        (a, b) => a - b,
      );
      for (const checkId of checkIds) {
        await lockCheckRow(tx, checkId);
      }
      const summaries: BillingDocumentSummary[] = [];
      for (const entry of input.entries) {
        const summary = await this.createForCheckInTx(tx, {
          checkId: entry.checkId,
          branchId: actor.branchId,
          actor,
          meta,
          request: entry,
          applyTakeawayPrice: true,
        });
        summaries.push(summary);
      }
      return summaries;
    });
    return { documents };
  }

  async retry(
    documentId: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<BillingDocumentSummary> {
    const doc = await this.prisma.billingDocument.findFirst({
      where: { id: documentId, branchId: actor.branchId },
    });
    if (!doc) throw new NotFoundException('El comprobante no existe.');
    if (doc.status === 'ACEPTADO') {
      throw new ConflictException('El comprobante ya fue aceptado por SUNAT.');
    }
    if (doc.status === 'ANULADO') {
      throw new ConflictException('El comprobante fue descartado.');
    }
    const staleBefore = new Date(Date.now() - PROCESSING_STALE_MS);
    if (doc.status === 'EN_PROCESO' && doc.updatedAt.getTime() > staleBefore.getTime()) {
      throw new ConflictException('El comprobante se esta enviando; espera unos segundos.');
    }
    if (!this.provider.isConfigured()) {
      throw new ServiceUnavailableException(
        'La facturacion electronica no esta configurada. Configura APISPERU_BILLING_TOKEN para emitir comprobantes.',
      );
    }
    const previousStatus = doc.status;
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.billingDocument.updateMany({
        where: {
          id: documentId,
          OR: [
            { status: { in: ['PENDIENTE', 'RECHAZADO'] } },
            { status: 'EN_PROCESO', updatedAt: { lt: staleBefore } },
          ],
        },
        data: {
          status: 'PENDIENTE',
          retryCount: { increment: 1 },
          errorMessage: null,
          cdrCode: null,
          cdrDescription: null,
        },
      });
      if (changed.count === 0) {
        throw new ConflictException('El comprobante cambio de estado. Intenta de nuevo.');
      }
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'billing.document.retried',
          entityType: 'BillingDocument',
          entityId: String(documentId),
          metadata: {
            documentId,
            previousStatus,
            serie: doc.serie,
            number: doc.number,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.BILLING_DOCUMENT_REQUESTED, {
        documentId,
        branchId: actor.branchId,
      });
    });
    try {
      return await this.processDocument(documentId);
    } catch {
      const fresh = await this.prisma.billingDocument.findUniqueOrThrow({
        where: { id: documentId },
      });
      return toSummary(fresh);
    }
  }

  async discard(documentId: number, actor: AuthUser, meta: RequestMeta): Promise<BillingDocumentSummary> {
    const doc = await this.prisma.billingDocument.findFirst({
      where: { id: documentId, branchId: actor.branchId },
    });
    if (!doc) throw new NotFoundException('El comprobante no existe.');
    if (doc.status !== 'RECHAZADO') {
      throw new ConflictException('Solo se puede descartar un comprobante rechazado.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.billingDocument.updateMany({
        where: { id: documentId, status: 'RECHAZADO' },
        data: { status: 'ANULADO' },
      });
      if (changed.count === 0) {
        throw new ConflictException('El comprobante cambio de estado. Intenta de nuevo.');
      }
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'billing.document.discarded',
          entityType: 'BillingDocument',
          entityId: String(documentId),
          metadata: { documentId, serie: doc.serie, number: doc.number },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return tx.billingDocument.findUniqueOrThrow({ where: { id: documentId } });
    });
    return toSummary(updated);
  }

  async getDocument(actor: AuthUser, documentId: number): Promise<BillingDocumentResponse> {
    const doc = await this.prisma.billingDocument.findFirst({
      where: { id: documentId, branchId: actor.branchId },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    if (!doc) throw new NotFoundException('El comprobante no existe.');
    return toDocumentResponse(doc);
  }

  async listDocuments(
    actor: AuthUser,
    query: ListBillingDocumentsQuery,
  ): Promise<BillingDocumentListResponse> {
    const timezone = await this.branchTimezone(actor.branchId);
    const range = resolveDateRange(timezone, query.from, query.to, 30);
    const where: Prisma.BillingDocumentWhereInput = {
      branchId: actor.branchId,
      issueDate: { gte: range.startUtc, lt: range.endUtc },
    };
    if (query.status) where.status = query.status;
    if (query.documentType) where.documentType = query.documentType;
    const search = query.search?.trim();
    if (search) {
      const or: Prisma.BillingDocumentWhereInput[] = [
        { customerName: { contains: search, mode: 'insensitive' } },
        { customerDocumentNumber: { contains: search, mode: 'insensitive' } },
        { serie: { contains: search, mode: 'insensitive' } },
      ];
      const numeric = Number(search);
      if (Number.isInteger(numeric) && numeric > 0) or.push({ number: numeric });
      where.OR = or;
    }
    const [total, docs] = await this.prisma.$transaction([
      this.prisma.billingDocument.count({ where }),
      this.prisma.billingDocument.findMany({
        where,
        orderBy: [{ issueDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: docs.map(toSummary),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Bandeja de ventas cobradas por fecha de cobro con filtro por producto/estado. */
  async listSales(actor: AuthUser, query: ListBillingSalesQuery): Promise<BillingSalesResponse> {
    const timezone = await this.branchTimezone(actor.branchId);
    const range = resolveDateRange(timezone, query.from, query.to, 0);
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: actor.branchId },
      select: { useTakeawayPriceForBilling: true },
    });
    const useTakeawayPrice = settings?.useTakeawayPriceForBilling ?? false;
    const search = query.search?.trim();
    const where: Prisma.CheckWhereInput = {
      session: { branchId: actor.branchId },
      status: 'PAGADA',
      payments: { some: { createdAt: { gte: range.startUtc, lt: range.endUtc } } },
    };
    if (query.productId !== undefined) {
      where.orderItems = {
        some: { productId: query.productId, status: { not: 'ANULADO' } },
      };
    }
    if (search) {
      where.OR = [
        { label: { contains: search, mode: 'insensitive' } },
        { session: { table: { number: { contains: search, mode: 'insensitive' } } } },
        { session: { table: { name: { contains: search, mode: 'insensitive' } } } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
        { customer: { documentNumber: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const candidates = await this.prisma.check.findMany({
      where,
      select: {
        id: true,
        payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
        customerDebt: { select: { status: true } },
        orderItems: {
          where: { status: { not: 'ANULADO' } },
          select: { lineTotal: true },
        },
        billingDocuments: {
          where: { status: { not: 'ANULADO' } },
          take: 1,
          select: { id: true },
        },
      },
    });
    const filtered = candidates
      .map((check) => {
        const latestPayment = check.payments[0];
        if (!latestPayment) return null;
        const collectedAt = latestPayment.createdAt;
        if (collectedAt < range.startUtc || collectedAt >= range.endUtc) return null;
        if (check.customerDebt && check.customerDebt.status !== 'PAGADA') return null;
        if (check.orderItems.length === 0) return null;
        const total = roundMoney(
          check.orderItems.reduce(
            (sum, item) => sum.plus(item.lineTotal),
            new Prisma.Decimal(0),
          ),
        );
        if (total.lessThanOrEqualTo(0)) return null;
        const hasDocument = check.billingDocuments.length > 0;
        if (query.status === 'con_comprobante' && !hasDocument) return null;
        if (query.status === 'sin_comprobante' && hasDocument) return null;
        return { id: check.id, collectedAt };
      })
      .filter((row): row is { id: number; collectedAt: Date } => row !== null)
      .sort((a, b) => b.collectedAt.getTime() - a.collectedAt.getTime());
    const totalRows = filtered.length;
    const start = (query.page - 1) * query.pageSize;
    const pageIds = filtered.slice(start, start + query.pageSize).map((row) => row.id);
    if (pageIds.length === 0) {
      return { items: [], total: totalRows, page: query.page, pageSize: query.pageSize };
    }
    const checks = await this.prisma.check.findMany({
      where: { id: { in: pageIds } },
      include: {
        session: {
          select: {
            id: true,
            table: { select: { id: true, number: true, name: true, isVirtual: true } },
          },
        },
        orderItems: {
          where: { status: { not: 'ANULADO' } },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            productId: true,
            presentationId: true,
            presentationName: true,
            selectedOptions: true,
            quantity: true,
            unitPrice: true,
            taxAffectation: true,
            taxRate: true,
            priceIncludesIgv: true,
            taxableBase: true,
            igvAmount: true,
            lineTotal: true,
            product: {
              select: {
                name: true,
                salePrice: true,
                takeawayPrice: true,
                unit: { select: { abbreviation: true } },
              },
            },
            presentation: { select: { salePrice: true, takeawayPrice: true } },
          },
        },
        payments: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, method: true, amount: true, createdAt: true },
        },
        customer: {
          select: { id: true, documentType: true, documentNumber: true, name: true },
        },
        billingDocuments: {
          where: { status: { not: 'ANULADO' } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { items: { orderBy: { id: 'asc' } } },
        },
      },
    });
    const checkById = new Map(checks.map((check) => [check.id, check]));
    const rows: BillingSaleRow[] = [];
    for (const id of pageIds) {
      const check = checkById.get(id);
      if (!check) continue;
      const latestPayment = check.payments[0];
      if (!latestPayment) continue;
      const total = roundMoney(
        check.orderItems.reduce(
          (sum, item) => sum.plus(item.lineTotal),
          new Prisma.Decimal(0),
        ),
      );
      const existing = check.billingDocuments[0] ?? null;
      const previewLines = priceAndGroupBillingLines(check.orderItems, useTakeawayPrice);
      const saleLines = priceAndGroupBillingLines(check.orderItems, false);
      const previewTotal = roundMoney(
        previewLines.reduce(
          (sum, line) => sum.plus(line.lineTotal),
          new Prisma.Decimal(0),
        ),
      );
      const displayItems =
        existing && existing.items.length > 0
          ? existing.items.map((item) => ({
              id: item.id,
              productId: 0,
              productName: item.description,
              presentationName: null,
              quantity: Number(item.quantity),
              lineTotal: formatMoney(item.lineTotal),
            }))
          : previewLines.map((line, index) => ({
              id: line.orderItemId ?? -(index + 1),
              productId: line.productId,
              productName: line.productName,
              presentationName: line.presentationName,
              quantity: Number(line.quantity),
              lineTotal: formatMoney(line.lineTotal),
            }));
      rows.push({
        checkId: check.id,
        sessionId: check.session.id,
        label: check.label,
        table: check.session.table,
        saleDate: check.closedAt ?? check.createdAt,
        collectedAt: latestPayment.createdAt,
        total: formatMoney(total),
        billingTotal: formatMoney(existing ? existing.total : previewTotal),
        items: displayItems,
        saleItems: saleLines.map((line, index) => ({
          id: line.orderItemId ?? -(index + 1),
          productName: line.productName,
          presentationName: line.presentationName,
          quantity: Number(line.quantity),
          unitPrice: formatMoney(line.unitPrice),
          lineTotal: formatMoney(line.lineTotal),
        })),
        payments: check.payments.map((payment) => ({
          id: payment.id,
          method: payment.method,
          amount: formatMoney(payment.amount),
          createdAt: payment.createdAt,
        })),
        customer: check.customer,
        billingDocument: existing ? toSummary(existing) : null,
        billingStatus: existing ? 'con_comprobante' : 'sin_comprobante',
      });
    }
    return {
      items: rows,
      total: totalRows,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getXml(
    actor: AuthUser,
    documentId: number,
  ): Promise<{ xml: string; filename: string }> {
    const doc = await this.prisma.billingDocument.findFirst({
      where: { id: documentId, branchId: actor.branchId },
      select: { id: true, serie: true, number: true, xmlUrl: true },
    });
    if (!doc) throw new NotFoundException('El comprobante no existe.');
    if (!doc.xmlUrl) {
      throw new NotFoundException('El comprobante aun no tiene XML generado.');
    }
    try {
      const xml = await readFile(join(billingDir(), `${doc.id}.xml`), 'utf8');
      return { xml, filename: `${formatBillingNumber(doc.serie, doc.number)}.xml` };
    } catch {
      throw new NotFoundException('El archivo XML no esta disponible.');
    }
  }

  async getPdf(
    actor: AuthUser,
    documentId: number,
    meta: RequestMeta,
  ): Promise<{ data: Buffer; filename: string }> {
    const doc = await this.prisma.billingDocument.findFirst({
      where: { id: documentId, branchId: actor.branchId },
      include: { items: true },
    });
    if (!doc) throw new NotFoundException('El comprobante no existe.');
    if (doc.status !== 'ACEPTADO') {
      throw new ConflictException('Solo se genera el PDF de comprobantes aceptados.');
    }
    const filename = `${formatBillingNumber(doc.serie, doc.number)}.pdf`;
    const filePath = join(billingDir(), `${doc.id}.pdf`);
    try {
      const data = await readFile(filePath);
      return { data, filename };
    } catch {
      // Se genera bajo demanda con el proveedor.
    }
    let data: Buffer;
    try {
      data = await this.provider.getInvoicePdf(buildApisperuInvoicePayload(doc));
    } catch (error: unknown) {
      throw new ServiceUnavailableException(
        error instanceof Error
          ? error.message
          : 'No se pudo generar el PDF del comprobante.',
      );
    }
    await mkdir(billingDir(), { recursive: true });
    await writeFile(filePath, data);
    await this.prisma.billingDocument.update({
      where: { id: documentId },
      data: { pdfUrl: billingFileUrl(documentId, 'pdf') },
    });
    await this.activity.record({
      branchId: actor.branchId,
      actorType: 'USER',
      actorId: String(actor.id),
      actorName: actor.name,
      action: 'billing.document.pdf_generated',
      entityType: 'BillingDocument',
      entityId: String(documentId),
      metadata: { documentId, serie: doc.serie, number: doc.number },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    });
    return { data, filename };
  }
}
