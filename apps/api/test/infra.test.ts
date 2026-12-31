import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, PrismaClient } from '@prisma/client';
import { ApisperuBillingProvider } from '../src/billing/apisperu-billing.provider';
import {
  amountToWords,
  buildApisperuInvoicePayload,
  mapTipAfeIgv,
  type BillingDocumentWithItems,
} from '../src/billing/billing-payload';
import { BillingTransientError } from '../src/billing/billing-provider';
import sharp from 'sharp';
import { normalizeImage } from '../src/common/image-processor';
import { MAX_IMAGE_BYTES, parseImageDataUrl } from '../src/common/image-data-url';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { RedisService } from '../src/common/redis/redis.service';
import { ApisperuIdentityLookup } from '../src/fiados/apisperu-identity-lookup';
import { DocumentLookupCache } from '../src/fiados/document-lookup-cache';
import type { PrismaService } from '../src/prisma/prisma.service';
import {
  allocateGroupDiscount,
  createRandomId,
  groupOrderItemsForConsumption,
  type GroupableOrderItem,
} from '@vintia/shared';

const prisma = new PrismaClient();

after(async () => {
  await prisma.$disconnect();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface FakeOutboxRow {
  id: number;
  eventName: string;
  payload: unknown;
  attempts: number;
  availableAt: Date;
  lockedUntil: Date | null;
  processedAt: Date | null;
  lastError: string | null;
}

function createFakePrisma(): { client: PrismaService; rows: FakeOutboxRow[] } {
  const rows: FakeOutboxRow[] = [];
  let nextId = 1;
  const outboxEvent = {
    create: async ({
      data,
    }: {
      data: { eventName: string; payload: unknown; availableAt: Date };
    }): Promise<FakeOutboxRow> => {
      const row: FakeOutboxRow = {
        id: nextId,
        eventName: data.eventName,
        payload: data.payload,
        attempts: 0,
        availableAt: data.availableAt,
        lockedUntil: null,
        processedAt: null,
        lastError: null,
      };
      nextId += 1;
      rows.push(row);
      return { ...row };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: { in: number[] } };
      data: { lockedUntil: Date };
    }): Promise<{ count: number }> => {
      let count = 0;
      for (const row of rows) {
        if (where.id.in.includes(row.id)) {
          row.lockedUntil = data.lockedUntil;
          count += 1;
        }
      }
      return { count };
    },
    findMany: async ({
      where,
    }: {
      where: { id: { in: number[] } };
    }): Promise<FakeOutboxRow[]> =>
      rows
        .filter((row) => where.id.in.includes(row.id))
        .sort((a, b) => a.id - b.id)
        .map((row) => ({ ...row })),
    update: async ({
      where,
      data,
    }: {
      where: { id: number };
      data: {
        processedAt?: Date;
        lockedUntil?: Date | null;
        lastError?: string | null;
        attempts?: { increment: number };
        availableAt?: Date;
      };
    }): Promise<FakeOutboxRow> => {
      const row = rows.find((item) => item.id === where.id);
      if (!row) throw new Error('fila inexistente');
      if (data.processedAt !== undefined) row.processedAt = data.processedAt;
      if (data.lockedUntil !== undefined) row.lockedUntil = data.lockedUntil;
      if (data.lastError !== undefined) row.lastError = data.lastError;
      if (data.availableAt !== undefined) row.availableAt = data.availableAt;
      if (data.attempts !== undefined) row.attempts += data.attempts.increment;
      return { ...row };
    },
    deleteMany: async (): Promise<{ count: number }> => ({ count: 0 }),
  };
  const client = {
    outboxEvent,
    $transaction: async <T>(
      fn: (tx: { outboxEvent: typeof outboxEvent; $queryRaw: () => Promise<Array<{ id: number }>> }) => Promise<T>,
    ): Promise<T> => {
      const tx = {
        outboxEvent,
        $queryRaw: async () =>
          rows
            .filter((row) => row.processedAt === null)
            .sort((a, b) => a.id - b.id)
            .map((row) => ({ id: row.id })),
      };
      return fn(tx);
    },
  };
  return { client: client as unknown as PrismaService, rows };
}

test('outbox: persiste, despacha una sola vez y reintenta si un listener falla', async () => {
  const { client, rows } = createFakePrisma();
  const emitter = new EventEmitter2();
  const outbox = new OutboxService(client, emitter);
  const eventName = 'test.outbox.retry';
  let attempts = 0;
  let received: unknown = null;
  emitter.on(eventName, async (payload: unknown) => {
    attempts += 1;
    if (attempts === 1) throw new Error('fallo simulado');
    received = payload;
  });

  await outbox.enqueue(eventName, { token: 'ok' });
  for (let i = 0; i < 20 && attempts === 0; i += 1) await sleep(10);
  assert.equal(attempts, 1);
  assert.equal(rows[0]?.attempts, 1);
  assert.equal(rows[0]?.processedAt, null);
  assert.match(rows[0]?.lastError ?? '', /fallo simulado/);

  if (rows[0]) rows[0].availableAt = new Date(Date.now() - 1000);
  await outbox.processPending();
  assert.equal(rows[0]?.processedAt !== null, true);
  assert.equal(rows[0]?.lastError, null);
  assert.deepEqual(received, { token: 'ok' });
});

test('caja: existe el indice unico parcial de una caja ABIERTA por local', async () => {
  const rows = await prisma.$queryRaw<Array<{ indexdef: string }>>`
    SELECT indexdef
    FROM pg_indexes
    WHERE tablename = 'CashRegister'
      AND indexname = 'CashRegister_branchId_open_key'
  `;
  assert.equal(rows.length, 1, 'Falta aplicar la migracion del indice unico parcial');
  assert.match(rows[0]?.indexdef ?? '', /UNIQUE INDEX/i);
  assert.match(rows[0]?.indexdef ?? '', /WHERE.*ABIERTA/i);
});

test('redis: sin REDIS_URL queda desactivado y los locks no bloquean', async () => {
  const redis = new RedisService(new ConfigService());
  assert.equal(redis.isEnabled(), false);
  assert.equal(await redis.tryAcquireLock('test:lock', 1000), true);
  assert.equal(await redis.get('test:key'), null);
  assert.equal(await redis.incrementWindowed('test:key', 1000), null);
  assert.equal(await redis.recordFailureWithLockout('test:key', 1000, 5, 5000), null);
  await redis.onModuleDestroy();
});

test('documento: el adaptador Apisperu normaliza DNI/RUC y traduce errores', async () => {
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    requests.push(req.url ?? '');
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.startsWith('/dni/12345678?token=secreto')) {
      res.end(
        JSON.stringify({
          dni: '12345678',
          nombres: 'Maria',
          apellidoPaterno: 'Perez',
          apellidoMaterno: 'Lopez',
          codVerifica: '1',
        }),
      );
      return;
    }
    if (req.url?.startsWith('/ruc/20123456789?token=secreto')) {
      res.end(
        JSON.stringify({
          ruc: '20123456789',
          razonSocial: 'Licoreria Demo SAC',
          nombreComercial: 'Licoreria Demo',
          estado: 'ACTIVO',
          condicion: 'HABIDO',
          direccion: 'Av. Prueba 123',
        }),
      );
      return;
    }
    if (req.url?.startsWith('/dni/00000000')) {
      res.statusCode = 404;
      res.end(JSON.stringify({ success: false, message: 'No se encontro el DNI' }));
      return;
    }
    if (req.url?.startsWith('/dni/99999999')) {
      res.statusCode = 500;
      res.end(JSON.stringify({ success: false, message: 'error interno' }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ success: false, message: 'No se encontro' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const env: Record<string, string> = {
      APISPERU_TOKEN: 'secreto',
      APISPERU_BASE_URL: `http://127.0.0.1:${port}`,
    };
    const lookup = new ApisperuIdentityLookup((key) => env[key]);
    const dni = await lookup.lookup('DNI', '12345678');
    assert.equal(dni.name, 'Maria Perez Lopez');
    assert.equal(dni.address, null);
    const ruc = await lookup.lookup('RUC', '20123456789');
    assert.equal(ruc.name, 'Licoreria Demo SAC');
    assert.equal(ruc.address, 'Av. Prueba 123');
    assert.equal(ruc.commercialName, 'Licoreria Demo');
    assert.equal(ruc.status, 'ACTIVO');
    assert.equal(ruc.condition, 'HABIDO');
    await assert.rejects(() => lookup.lookup('DNI', '00000000'), NotFoundException);
    await assert.rejects(() => lookup.lookup('DNI', '99999999'), ServiceUnavailableException);
    assert.ok(requests.length >= 4);

    const withoutToken = new ApisperuIdentityLookup(() => '');
    await assert.rejects(() => withoutToken.lookup('DNI', '12345678'), ServiceUnavailableException);

    const redis = new RedisService(new ConfigService());
    const cache = new DocumentLookupCache(redis);
    assert.equal(await cache.get(1, 'DNI', '12345678'), null);
    await cache.set(1, 'DNI', '12345678', dni);
    assert.deepEqual(await cache.get(1, 'DNI', '12345678'), dni);
    assert.equal(await cache.get(2, 'DNI', '12345678'), null);
    await redis.onModuleDestroy();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('facturacion: proveedor Apisperu y mapeo de comprobante', async () => {
  let loginCount = 0;
  let lastAuth = '';
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');
      const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
      lastAuth = req.headers.authorization ?? '';
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/auth/login') {
        loginCount += 1;
        res.end(JSON.stringify({ token: 'jwt-1' }));
        return;
      }
      if (req.url === '/invoice/send' && req.method === 'POST') {
        if (body.serie === 'B002') {
          res.statusCode = 400;
          res.end(JSON.stringify([{ message: 'RUC invalido', field: 'ruc' }]));
          return;
        }
        if (body.serie === 'B003') {
          res.end(
            JSON.stringify({
              xml: '<xml-rechazado/>',
              sunatResponse: {
                success: false,
                error: { code: '2335', message: 'Rechazado por SUNAT' },
                cdrResponse: { accepted: false, code: '2335', description: 'Rechazado', notes: ['dato'] },
              },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            xml: '<xml/>',
            hash: 'abc',
            sunatResponse: {
              success: true,
              cdrZip: 'zip',
              cdrResponse: { accepted: true, id: '1', code: '0', description: 'Aceptado', notes: [] },
            },
          }),
        );
        return;
      }
      if (req.url?.startsWith('/invoice/status')) {
        res.end(
          JSON.stringify({
            success: true,
            cdrResponse: { accepted: true, id: '1', code: '0', description: 'Aceptado', notes: [] },
          }),
        );
        return;
      }
      if (req.url === '/invoice/pdf') {
        res.setHeader('Content-Type', 'application/pdf');
        res.end(Buffer.from('%PDF-1.4 demo'));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'no encontrado' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const env: Record<string, string> = {
      APISPERU_BILLING_BASE_URL: `http://127.0.0.1:${port}`,
      APISPERU_BILLING_USERNAME: 'user',
      APISPERU_BILLING_PASSWORD: 'pass',
    };
    const provider = new ApisperuBillingProvider((key) => env[key]);
    assert.equal(provider.isConfigured(), true);

    const accepted = await provider.sendInvoice({ serie: 'B001' });
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.xml, '<xml/>');
    assert.equal(accepted.cdrCode, '0');
    assert.equal(lastAuth, 'Bearer jwt-1');
    assert.equal(loginCount, 1);

    const rejected400 = await provider.sendInvoice({ serie: 'B002' });
    assert.equal(rejected400.accepted, false);
    assert.ok((rejected400.errorMessage ?? '').includes('RUC invalido'));
    assert.equal(loginCount, 1, 'El token de login se cachea');

    const rejectedSunat = await provider.sendInvoice({ serie: 'B003' });
    assert.equal(rejectedSunat.accepted, false);
    assert.equal(rejectedSunat.cdrCode, '2335');
    assert.equal(rejectedSunat.xml, '<xml-rechazado/>');

    const status = await provider.getInvoiceStatus({
      tipo: '03',
      serie: 'B001',
      numero: '1',
      ruc: '20123456789',
    });
    assert.equal(status?.accepted, true);
    const pdf = await provider.getInvoicePdf({ serie: 'B001' });
    assert.ok(pdf.toString('utf8').startsWith('%PDF'));

    const staticProvider = new ApisperuBillingProvider((key) =>
      key === 'APISPERU_BILLING_TOKEN' ? 'empresa-token' : key === 'APISPERU_BILLING_BASE_URL' ? `http://127.0.0.1:${port}` : undefined,
    );
    await staticProvider.sendInvoice({ serie: 'B001' });
    assert.equal(lastAuth, 'Bearer empresa-token');

    const offline = new ApisperuBillingProvider((key) =>
      key === 'APISPERU_BILLING_TOKEN' ? 't' : key === 'APISPERU_BILLING_BASE_URL' ? 'http://127.0.0.1:1' : undefined,
    );
    await assert.rejects(() => offline.sendInvoice({ serie: 'B001' }), BillingTransientError);
    assert.equal(new ApisperuBillingProvider(() => undefined).isConfigured(), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const decimal = (value: number) => new Prisma.Decimal(value);
  const doc = {
    id: 1,
    branchId: 1,
    documentType: 'BOLETA',
    serie: 'B001',
    number: 7,
    issueDate: new Date('2026-12-27T15:00:00.000Z'),
    currency: 'PEN',
    status: 'PENDIENTE',
    checkId: 10,
    customerId: null,
    customerDocumentType: null,
    customerDocumentNumber: null,
    customerName: 'Clientes Varios',
    customerAddress: null,
    customerEmail: null,
    issuerName: 'Licoreria Demo SAC',
    issuerTradeName: 'Licoreria Demo',
    issuerTaxId: '20123456789',
    issuerAddress: 'Av. Prueba 123',
    taxableBase: decimal(100),
    exemptAmount: decimal(30),
    igvAmount: decimal(18),
    total: decimal(148),
    originalDocumentId: null,
    reason: null,
    provider: null,
    externalId: null,
    providerResponse: null,
    pdfUrl: null,
    xmlUrl: null,
    cdrCode: null,
    cdrDescription: null,
    errorMessage: null,
    retryCount: 0,
    acceptedAt: null,
    createdById: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [
      {
        id: 1,
        documentId: 1,
        orderItemId: 5,
        description: 'Botella - Six pack',
        unit: 'UND',
        quantity: decimal(1.5),
        unitPrice: decimal(78.67),
        taxAffectation: 'GRAVADO',
        taxRate: decimal(18),
        priceIncludesIgv: true,
        taxableBase: decimal(100),
        igvAmount: decimal(18),
        lineTotal: decimal(118),
      },
      {
        id: 2,
        documentId: 1,
        orderItemId: 6,
        description: 'Plato preparado',
        unit: 'POR',
        quantity: decimal(2),
        unitPrice: decimal(15),
        taxAffectation: 'EXONERADO',
        taxRate: decimal(0),
        priceIncludesIgv: true,
        taxableBase: decimal(30),
        igvAmount: decimal(0),
        lineTotal: decimal(30),
      },
    ],
  } as unknown as BillingDocumentWithItems;
  const payload = buildApisperuInvoicePayload(doc);
  assert.equal(payload.tipoDoc, '03');
  assert.equal(payload.correlativo, '7');
  assert.equal(payload.fechaEmision, '2026-12-27T10:00:00-05:00');
  assert.deepEqual(payload.client, { tipoDoc: '0', numDoc: '0', rznSocial: 'Clientes Varios' });
  assert.equal(payload.mtoOperGravadas, 100);
  assert.equal(payload.mtoOperExoneradas, 30);
  assert.equal(payload.mtoIGV, 18);
  assert.equal(payload.mtoImpVenta, 148);
  const details = payload.details as Array<Record<string, unknown>>;
  assert.equal(details[0]?.cantidad, 1.5);
  assert.equal(details[0]?.tipAfeIgv, '10');
  assert.equal(details[0]?.unidad, 'NIU');
  assert.equal(details[1]?.tipAfeIgv, '20');
  assert.equal(details[1]?.unidad, 'ZZ');
  assert.equal(mapTipAfeIgv('GRATUITO'), '21');
  assert.equal(mapTipAfeIgv('INAFECTO'), '30');
  assert.equal(mapTipAfeIgv('EXPORTACION'), '40');
  const legends = payload.legends as Array<{ value: string }>;
  assert.equal(legends[0]?.value, 'SON CIENTO CUARENTA Y OCHO CON 00/100 SOLES');
  assert.equal(amountToWords(236.5), 'DOSCIENTOS TREINTA Y SEIS CON 50/100');

  const factura = buildApisperuInvoicePayload({
    ...doc,
    documentType: 'FACTURA',
    serie: 'F001',
    customerDocumentType: 'RUC',
    customerDocumentNumber: '20555555555',
    customerName: 'Empresa Cliente SAC',
  });
  assert.equal((factura.client as Record<string, unknown>).tipoDoc, '6');
  assert.equal((factura.company as Record<string, unknown>).nombreComercial, 'Licoreria Demo');
});

test('consumo: agrupa el mismo producto, presentacion, opciones, canal y nota', () => {
  const make = (patch: Partial<GroupableOrderItem>): GroupableOrderItem => ({
    product: { id: 1, name: 'Pilsen 355ml' },
    presentationId: null,
    presentationName: null,
    saleChannel: 'LOCAL',
    selectedOptions: [],
    notes: null,
    status: 'ENTREGADO',
    quantity: 1,
    unitPrice: '10.00',
    lineTotal: '10.00',
    discountAmount: '0.00',
    accountDiscountAmount: '0.00',
    ...patch,
  });
  const grouped = groupOrderItemsForConsumption([
    make({}),
    make({ quantity: 2, lineTotal: '20.00', status: 'PENDIENTE', discountAmount: '2.00' }),
    make({ quantity: 5, lineTotal: '50.00', status: 'ANULADO' }),
    make({ unitPrice: '11.00', lineTotal: '11.00' }),
    make({ notes: 'sin hielo' }),
    make({ notes: 'sin hielo', quantity: 1, lineTotal: '10.00', status: 'ACEPTADO' }),
    make({
      presentationId: 7,
      presentationName: 'Botella',
      unitPrice: '45.00',
      lineTotal: '45.00',
    }),
    make({
      selectedOptions: [
        { optionId: 9, groupName: 'Extras', optionName: 'Hielo', priceDelta: '2.00' },
      ],
      unitPrice: '12.00',
      lineTotal: '12.00',
    }),
  ]);
  assert.equal(grouped.length, 4);
  assert.deepEqual(
    {
      label: grouped[0]?.label,
      quantity: grouped[0]?.quantity,
      unitPrice: grouped[0]?.unitPrice,
      lineTotal: grouped[0]?.lineTotal,
      discountTotal: grouped[0]?.discountTotal,
    },
    {
      label: 'Pilsen 355ml',
      quantity: 4,
      unitPrice: null,
      lineTotal: '41.00',
      discountTotal: '2.00',
    },
  );
  assert.equal(grouped[1]?.notes, 'sin hielo');
  assert.equal(grouped[1]?.quantity, 2);
  assert.equal(grouped[1]?.lineTotal, '20.00');
  assert.equal(grouped[2]?.label, 'Pilsen 355ml (Botella)');
  assert.equal(grouped[3]?.optionsLabel, 'Hielo (+S/ 2.00)');
});

test('random id: usa randomUUID y cae a getRandomValues o fallback en contexto inseguro', () => {
  assert.equal(createRandomId({ randomUUID: () => 'uuid-1' }), 'uuid-1');
  const fromBytes = createRandomId({
    getRandomValues: (array) => {
      array.fill(0xab);
      return array;
    },
  });
  assert.match(
    fromBytes,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const fallback = createRandomId({});
  assert.ok(fallback.length >= 8 && fallback.length <= 128);
  assert.notEqual(createRandomId({}), fallback);
});

test('descuento agrupado: reparte porcentaje y monto fijo entre comandas originales', () => {
  const targets = [
    { orderItemId: 11, quantity: 1, unitPrice: '10.00' },
    { orderItemId: 12, quantity: 1, unitPrice: '10.00' },
    { orderItemId: 13, quantity: 1, unitPrice: '10.00' },
    { orderItemId: 14, quantity: 1, unitPrice: '10.00' },
  ];
  assert.deepEqual(
    allocateGroupDiscount(targets, { type: 'FIXED', value: 10, affectedQuantity: 2 }),
    [
      { orderItemId: 11, discount: { type: 'FIXED', value: 5, quantity: 1 } },
      { orderItemId: 12, discount: { type: 'FIXED', value: 5, quantity: 1 } },
      { orderItemId: 13, discount: null },
      { orderItemId: 14, discount: null },
    ],
  );
  assert.deepEqual(
    allocateGroupDiscount(
      [
        { orderItemId: 21, quantity: 2, unitPrice: '10.00' },
        { orderItemId: 22, quantity: 2, unitPrice: '10.00' },
      ],
      { type: 'PERCENT', value: 10, affectedQuantity: 2.5 },
    ),
    [
      { orderItemId: 21, discount: { type: 'PERCENT', value: 10, quantity: 2 } },
      { orderItemId: 22, discount: { type: 'PERCENT', value: 10, quantity: 0.5 } },
    ],
  );
  const rounded = allocateGroupDiscount(
    [
      { orderItemId: 31, quantity: 1, unitPrice: '10.00' },
      { orderItemId: 32, quantity: 1, unitPrice: '10.00' },
      { orderItemId: 33, quantity: 1, unitPrice: '10.00' },
    ],
    { type: 'FIXED', value: 1, affectedQuantity: 3 },
  );
  assert.deepEqual(
    rounded.map((entry) => entry.discount?.value),
    [0.33, 0.33, 0.34],
  );
  assert.deepEqual(
    allocateGroupDiscount(targets, { type: 'PERCENT', value: 10, affectedQuantity: 0 }),
    targets.map((target) => ({ orderItemId: target.orderItemId, discount: null })),
  );
});

test('imagenes: sharp recorta GIF animado conservando los fotogramas', async () => {
  const width = 40;
  const height = 20;
  const pages = 2;
  const raw = Buffer.alloc(width * height * pages * 4);
  for (let page = 0; page < pages; page += 1) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = ((page * height + y) * width + x) * 4;
        raw[index] = page === 0 ? 255 : 0;
        raw[index + 1] = page === 0 ? 0 : 255;
        raw[index + 2] = 0;
        raw[index + 3] = 255;
      }
    }
  }
  const gif = await sharp(raw, {
    raw: { width, height: height * pages, channels: 4, pageHeight: height },
  })
    .gif({ loop: 0 })
    .toBuffer();
  const cropped = await normalizeImage(gif, 'gif', 'product', {
    x: 5,
    y: 2,
    width: 10,
    height: 10,
  });
  const meta = await sharp(cropped, { animated: true }).metadata();
  assert.equal(meta.pages, 2, 'El GIF recortado debe conservar sus fotogramas');
  assert.equal(meta.width, 10);
  assert.equal(meta.pageHeight, 10);
});

test('imagenes: parseImageDataUrl acepta hasta 5 MB y rechaza lo que supera el limite', () => {
  assert.equal(MAX_IMAGE_BYTES, 5 * 1024 * 1024);
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const atLimit = Buffer.alloc(MAX_IMAGE_BYTES);
  pngHeader.copy(atLimit);
  const dataUrl = `data:image/png;base64,${atLimit.toString('base64')}`;
  assert.ok(dataUrl.length <= 7_200_000, 'El dataURL de 5 MB debe caber en el esquema Zod');
  const parsed = parseImageDataUrl(dataUrl, 'imagen');
  assert.equal(parsed.bytes.length, MAX_IMAGE_BYTES);
  assert.equal(parsed.format, 'png');

  const overLimit = Buffer.alloc(MAX_IMAGE_BYTES + 1);
  pngHeader.copy(overLimit);
  assert.throws(
    () => parseImageDataUrl(`data:image/png;base64,${overLimit.toString('base64')}`, 'imagen'),
    /5 MB/,
  );
});
