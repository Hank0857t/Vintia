import { DateTime } from 'luxon';
import type { BillingDocumentItem, Prisma } from '@prisma/client';

export type BillingDocumentWithItems = Prisma.BillingDocumentGetPayload<{
  include: { items: true };
}>;

const LIMA_ZONE = 'America/Lima';

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round10(value: number): number {
  return Math.round((value + Number.EPSILON) * 1e10) / 1e10;
}

const UNITS = [
  'CERO',
  'UNO',
  'DOS',
  'TRES',
  'CUATRO',
  'CINCO',
  'SEIS',
  'SIETE',
  'OCHO',
  'NUEVE',
  'DIEZ',
  'ONCE',
  'DOCE',
  'TRECE',
  'CATORCE',
  'QUINCE',
  'DIECISEIS',
  'DIECISIETE',
  'DIECIOCHO',
  'DIECINUEVE',
  'VEINTE',
  'VEINTIUNO',
  'VEINTIDOS',
  'VEINTITRES',
  'VEINTICUATRO',
  'VEINTICINCO',
  'VEINTISEIS',
  'VEINTISIETE',
  'VEINTIOCHO',
  'VEINTINUEVE',
];
const TENS = ['', '', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = [
  '',
  'CIENTO',
  'DOSCIENTOS',
  'TRESCIENTOS',
  'CUATROCIENTOS',
  'QUINIENTOS',
  'SEISCIENTOS',
  'SETECIENTOS',
  'OCHOCIENTOS',
  'NOVECIENTOS',
];

function under100(value: number): string {
  if (value < 30) return UNITS[value] ?? 'CERO';
  const ten = Math.floor(value / 10);
  const unit = value % 10;
  const prefix = TENS[ten] ?? '';
  return unit === 0 ? prefix : `${prefix} Y ${UNITS[unit] ?? ''}`;
}

function under1000(value: number): string {
  if (value === 100) return 'CIEN';
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  const prefix = HUNDREDS[hundred] ?? '';
  const restText = rest > 0 ? under100(rest) : '';
  if (prefix.length === 0) return restText;
  return restText.length === 0 ? prefix : `${prefix} ${restText}`;
}

function integerToWords(value: number): string {
  if (value === 0) return 'CERO';
  if (value < 1000) return under1000(value);
  if (value < 1_000_000) {
    const thousands = Math.floor(value / 1000);
    const rest = value % 1000;
    const prefix = thousands === 1 ? 'MIL' : `${under1000(thousands)} MIL`;
    return rest > 0 ? `${prefix} ${under1000(rest)}` : prefix;
  }
  const millions = Math.floor(value / 1_000_000);
  const rest = value % 1_000_000;
  const prefix =
    millions === 1 ? 'UN MILLON' : `${integerToWords(millions)} MILLONES`;
  return rest > 0 ? `${prefix} ${integerToWords(rest)}` : prefix;
}

/** Importe en letras sin "SON" ni moneda: "CIENTO DIECIOCHO CON 00/100". */
export function amountToWords(total: number): string {
  const rounded = round2(total);
  const integer = Math.floor(rounded);
  const cents = Math.round((rounded - integer) * 100);
  return `${integerToWords(integer)} CON ${String(cents).padStart(2, '0')}/100`;
}

export function mapBillingTypeToSunat(documentType: string): string {
  if (documentType === 'BOLETA') return '03';
  if (documentType === 'FACTURA') return '01';
  throw new Error(`Tipo de comprobante no soportado para envio: ${documentType}`);
}

export function mapClientTipoDoc(documentType: string | null): string {
  if (!documentType) return '0';
  if (documentType === 'DNI') return '1';
  if (documentType === 'RUC') return '6';
  if (documentType === 'CE') return '4';
  if (documentType === 'PASAPORTE') return '7';
  return '0';
}

export function mapTipAfeIgv(taxAffectation: string): string {
  if (taxAffectation === 'GRAVADO') return '10';
  if (taxAffectation === 'INAFECTO') return '30';
  if (taxAffectation === 'EXPORTACION') return '40';
  if (taxAffectation === 'GRATUITO') return '21';
  return '20';
}

export function mapSunatUnit(unit: string): string {
  const normalized = unit.trim().toUpperCase();
  if (normalized === 'KG') return 'KGM';
  if (normalized === 'L' || normalized === 'LT' || normalized === 'LITRO') return 'LTR';
  if (normalized === 'POR') return 'ZZ';
  return 'NIU';
}

export function formatLimaIssueDate(date: Date): string {
  return (
    DateTime.fromJSDate(date, { zone: 'utc' })
      .setZone(LIMA_ZONE)
      .toFormat("yyyy-MM-dd'T'HH:mm:ssZZ") ?? date.toISOString()
  );
}

function linePayload(item: BillingDocumentItem): Record<string, unknown> {
  const quantity = Number(item.quantity);
  const base = Number(item.taxableBase);
  const igv = Number(item.igvAmount);
  const lineTotal = Number(item.lineTotal);
  const isGravado = item.taxAffectation === 'GRAVADO';
  const safeQty = quantity > 0 ? quantity : 1;
  return {
    unidad: mapSunatUnit(item.unit),
    cantidad: quantity,
    codProducto: item.orderItemId !== null ? `P${item.orderItemId}` : `P${item.id}`,
    descripcion: item.description,
    mtoValorUnitario: round10(base / safeQty),
    mtoPrecioUnitario: round10(lineTotal / safeQty),
    descuento: 0,
    mtoValorVenta: base,
    mtoBaseIgv: isGravado ? base : 0,
    igv: round2(igv),
    porcentajeIgv: isGravado ? Number(item.taxRate) : 0,
    tipAfeIgv: mapTipAfeIgv(item.taxAffectation),
    totalImpuestos: round2(igv),
  };
}

/** Arma el JSON de `POST /invoice/send` de Apisperu desde el snapshot del comprobante. */
export function buildApisperuInvoicePayload(doc: BillingDocumentWithItems): Record<string, unknown> {
  const details = doc.items.map(linePayload);
  let gravadas = 0;
  let exoneradas = 0;
  let inafectas = 0;
  let exportacion = 0;
  let gratuitas = 0;
  let igvTotal = 0;
  for (const item of doc.items) {
    const base = Number(item.taxableBase);
    const line = Number(item.lineTotal);
    if (item.taxAffectation === 'GRAVADO') {
      gravadas += base;
      igvTotal += Number(item.igvAmount);
    } else if (item.taxAffectation === 'EXONERADO') {
      exoneradas += line;
    } else if (item.taxAffectation === 'INAFECTO') {
      inafectas += line;
    } else if (item.taxAffectation === 'EXPORTACION') {
      exportacion += line;
    } else {
      gratuitas += line;
    }
  }
  gravadas = round2(gravadas);
  exoneradas = round2(exoneradas);
  inafectas = round2(inafectas);
  exportacion = round2(exportacion);
  gratuitas = round2(gratuitas);
  igvTotal = round2(igvTotal);
  const valorVenta = round2(gravadas + exoneradas + inafectas + exportacion);
  const total = round2(valorVenta + igvTotal);

  const client = doc.customerDocumentType
    ? {
        tipoDoc: mapClientTipoDoc(doc.customerDocumentType),
        numDoc: doc.customerDocumentNumber ?? '0',
        rznSocial: doc.customerName,
        ...(doc.customerAddress ? { address: { direccion: doc.customerAddress } } : {}),
        ...(doc.customerEmail ? { email: doc.customerEmail } : {}),
      }
    : {
        tipoDoc: '0',
        numDoc: '0',
        rznSocial: doc.customerName || 'Clientes Varios',
      };

  return {
    ublVersion: '2.1',
    tipoOperacion: '0101',
    tipoDoc: mapBillingTypeToSunat(doc.documentType),
    serie: doc.serie,
    correlativo: String(doc.number),
    fechaEmision: formatLimaIssueDate(doc.issueDate),
    formaPago: { moneda: 'PEN', tipo: 'Contado' },
    tipoMoneda: 'PEN',
    client,
    company: {
      ruc: doc.issuerTaxId ?? '',
      razonSocial: doc.issuerName ?? '',
      nombreComercial: doc.issuerTradeName ?? doc.issuerName ?? '',
      address: { direccion: doc.issuerAddress ?? '' },
    },
    mtoOperGravadas: gravadas,
    mtoOperExoneradas: exoneradas,
    mtoOperInafectas: inafectas,
    mtoOperExportacion: exportacion,
    mtoOperGratuitas: gratuitas,
    mtoIGV: igvTotal,
    totalImpuestos: igvTotal,
    valorVenta,
    subTotal: total,
    mtoImpVenta: total,
    details,
    legends: [
      {
        code: '1000',
        value: `SON ${amountToWords(total)} SOLES`,
      },
    ],
  };
}
