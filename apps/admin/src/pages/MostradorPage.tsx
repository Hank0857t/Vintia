import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, Printer, Receipt, RefreshCw, Search, ShoppingBag, Trash2, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS, type PaymentMethod } from '@vintia/shared';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  QuantityInput,
  Select,
} from '../components/ui';
import { BillingFields, billingSelectionPayload, EMPTY_BILLING_SELECTION, type BillingSelection } from '../components/BillingFields';
import { Combobox } from '../components/Combobox';
import { DatePicker } from '../components/DatePicker';
import { CollapsibleSection } from '../components/Disclosure';
import {
  ProductOptionsDialog,
  type AdminOptionSelection,
} from '../components/ProductOptionsDialog';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { formatDateTime, formatQty, formatQtyExact, parseQty, roundQty } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { printInternalTicket, type TicketData, type TicketPayment } from '../lib/ticket';
import type {
  CustomerListResponse,
  ProductListResponse,
  ProductOptionGroupResponse,
  SelectedOptionResponse,
  TakeawaySaleListResponse,
  TakeawaySaleResponse,
} from '../lib/types';

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'EFECTIVO', label: 'Efectivo' },
  { value: 'TARJETA', label: 'Tarjeta' },
  { value: 'YAPE_PLIN', label: 'Yape/Plin' },
  { value: 'OTRO', label: 'Otros' },
];

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  YAPE_PLIN: 'Yape/Plin',
  OTRO: 'Otros',
};

function salePaymentLabel(sale: TakeawaySaleResponse): string {
  if (sale.debt) {
    return `Fiado${sale.customer ? ` · ${sale.customer.name}` : ''}`;
  }
  return sale.paymentMethod
    ? PAYMENT_LABEL[sale.paymentMethod] ?? sale.paymentMethod
    : 'Pago';
}

function canReturnSale(sale: TakeawaySaleResponse): boolean {
  return (
    sale.status === 'PAGADA' &&
    !sale.debt &&
    !sale.billing &&
    Number(sale.netTotal) > 0 &&
    sale.items.some((item) => item.status !== 'ANULADO' && item.quantity > 0)
  );
}

interface SaleVariant {
  key: string;
  productId: number;
  presentationId: number | null;
  name: string;
  brandName: string | null;
  categoryName: string;
  imageUrl: string | null;
  unit: string;
  presentationDetail: string | null;
  searchText: string;
  price: string;
  stock: number;
  factor: number;
  taxAffectation: 'GRAVADO' | 'EXONERADO' | 'INAFECTO' | 'EXPORTACION' | 'GRATUITO';
  taxRate: string;
  priceIncludesIgv: boolean;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  presentationVolumeDiscountMinQuantity: string | null;
  presentationVolumeDiscountPercent: string | null;
  optionGroups: ProductOptionGroupResponse[];
}

interface SaleLine {
  key: string;
  productId: number;
  presentationId: number | null;
  name: string;
  price: string;
  stock: number;
  factor: number;
  quantity: number;
  notes: string;
  taxAffectation: 'GRAVADO' | 'EXONERADO' | 'INAFECTO' | 'EXPORTACION' | 'GRATUITO';
  taxRate: string;
  priceIncludesIgv: boolean;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  presentationVolumeDiscountMinQuantity: string | null;
  presentationVolumeDiscountPercent: string | null;
  discountType: '' | 'PERCENT' | 'FIXED';
  discountValue: string;
  discountQuantity: string;
  optionIds: number[];
  options: SelectedOptionResponse[];
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Descuento automatico por volumen (unidad base) si no hay descuento manual. */
function autoVolumeDiscountFor(line: SaleLine): number {
  if (line.discountType !== '') return 0;
  const ownPresentation = Boolean(
    line.presentationVolumeDiscountMinQuantity && line.presentationVolumeDiscountPercent,
  );
  const minRaw = ownPresentation
    ? line.presentationVolumeDiscountMinQuantity
    : line.volumeDiscountMinQuantity;
  const percentRaw = ownPresentation
    ? line.presentationVolumeDiscountPercent
    : line.volumeDiscountPercent;
  if (!minRaw || !percentRaw) return 0;
  const min = Number(minRaw);
  const percent = Number(percentRaw);
  if (!Number.isFinite(min) || !Number.isFinite(percent) || min <= 0 || percent <= 0) return 0;
  const threshold = ownPresentation
    ? line.quantity
    : roundQty(line.quantity * line.factor);
  if (threshold < min) return 0;
  return round2((Number(line.price) * line.quantity * Math.min(100, percent)) / 100);
}

function productDiscountFor(line: SaleLine): number {
  if (line.discountType === '') return autoVolumeDiscountFor(line);
  if (line.discountValue.trim() === '') return 0;
  const value = Number(line.discountValue);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const requested =
    line.discountQuantity.trim() === '' ? line.quantity : Number(line.discountQuantity);
  if (!Number.isFinite(requested) || requested <= 0) return 0;
  const affected = Math.min(line.quantity, requested);
  const grossAffected = round2(Number(line.price) * affected);
  if (line.discountType === 'PERCENT') {
    return round2((grossAffected * Math.min(100, value)) / 100);
  }
  return round2(Math.min(value, grossAffected));
}

function linePreviewTotal(line: SaleLine): number {
  const gross = round2(Number(line.price) * line.quantity);
  const net = Math.max(0, round2(gross - productDiscountFor(line)));
  if (line.taxAffectation === 'GRATUITO' || net <= 0) return 0;
  if (line.taxAffectation !== 'GRAVADO') return net;
  if (line.priceIncludesIgv) return net;
  return round2(net + (net * Number(line.taxRate)) / 100);
}

function saleTicketData(sale: TakeawaySaleResponse, label: string): TicketData {
  const payments: TicketPayment[] = sale.debt
    ? [{ label: 'Fiado', amount: sale.debt.balance }]
    : [
        {
          label: sale.paymentMethod ? PAYMENT_LABEL[sale.paymentMethod] ?? sale.paymentMethod : 'Pago',
          amount: sale.status === 'ANULADA' ? sale.total : sale.netTotal,
          reference: sale.reference,
        },
      ];
  return {
    kindLabel: 'Mostrador',
    reference: `#${sale.id}`,
    dateText: formatDateTime(sale.paidAt),
    items: sale.items
      .filter((item) => item.status !== 'ANULADO' && item.quantity > 0)
      .map((item) => {
        const discount = Number(item.discountAmount) + Number(item.accountDiscountAmount);
        return {
          name: `${item.productName}${item.presentationName ? ` (${item.presentationName})` : ''}`,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountAmount: discount > 0 ? discount.toFixed(2) : undefined,
          lineTotal: item.lineTotal,
          notes:
            [
              item.selectedOptions
                .map((option) =>
                  Number(option.priceDelta) > 0
                    ? `${option.optionName} (+S/ ${option.priceDelta})`
                    : option.optionName,
                )
                .join(' · '),
              item.notes,
            ]
              .filter(Boolean)
              .join(' · ') || undefined,
        };
      }),
    total: sale.status === 'ANULADA' ? sale.total : sale.netTotal,
    payments,
    customerName: sale.customer?.name ?? null,
    debtText: sale.debt ? `Saldo fiado S/ ${sale.debt.balance}` : null,
    cashReceived: sale.cashReceived,
    changeAmount: sale.changeAmount,
    status: sale.status === 'ANULADA' ? 'ANULADA' : 'PAGADA',
    footer: label,
  };
}

export function MostradorPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const canSell =
    can(PERMISSIONS.mostrador.vender) || can(PERMISSIONS.mesas.cuentas.cobrar);
  const canAnnull = can(PERMISSIONS.mostrador.anular);
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<SaleLine[]>([]);
  const [optionTarget, setOptionTarget] = useState<SaleVariant | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const canFiado = can(PERMISSIONS.fiados.autorizar);
  const [method, setMethod] = useState<PaymentMethod | 'FIADO'>('EFECTIVO');
  const [reference, setReference] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [fiadoCustomerId, setFiadoCustomerId] = useState('');
  const [fiadoDueDate, setFiadoDueDate] = useState('');
  const [fiadoNotes, setFiadoNotes] = useState('');
  const [checkDiscountType, setCheckDiscountType] = useState<'' | 'PERCENT' | 'FIXED'>('');
  const [checkDiscountValue, setCheckDiscountValue] = useState('');
  const [saleReason, setSaleReason] = useState('');
  const [saleError, setSaleError] = useState<string | null>(null);
  const [billingSelection, setBillingSelection] = useState<BillingSelection>(EMPTY_BILLING_SELECTION);
  const [lastSale, setLastSale] = useState<TakeawaySaleResponse | null>(null);
  const [annulSale, setAnnulSale] = useState<TakeawaySaleResponse | null>(null);
  const [annulReason, setAnnulReason] = useState('');
  const [annulError, setAnnulError] = useState<string | null>(null);
  const [returnSale, setReturnSale] = useState<TakeawaySaleResponse | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [returnLines, setReturnLines] = useState<
    Record<number, { selected: boolean; quantity: number }>
  >({});

  const productsQuery = useQuery({
    queryKey: ['products', 'for-mostrador'],
    queryFn: () =>
      api<ProductListResponse>('/productos?page=1&pageSize=100&isActive=true'),
    enabled: canSell,
  });
  const salesQuery = useQuery({
    queryKey: ['mostrador', 'ventas'],
    queryFn: () => api<TakeawaySaleListResponse>('/mostrador/ventas?page=1&pageSize=8'),
    enabled: canSell,
  });

  const customersQuery = useQuery({
    queryKey: ['clientes', 'for-mostrador'],
    queryFn: () => api<CustomerListResponse>('/clientes?page=1&pageSize=100&isActive=true'),
    enabled: canSell && canFiado,
  });
  const customerOptions = useMemo(
    () =>
      (customersQuery.data?.items ?? []).map((customer) => ({
        value: String(customer.id),
        label: customer.name,
        description: `${customer.documentType} ${customer.documentNumber} · Deuda S/ ${customer.totalDebt}${customer.creditLimit ? ` · Límite S/ ${customer.creditLimit}` : ' · Sin límite'}`,
        keywords: `${customer.documentNumber} ${customer.phone ?? ''} ${customer.email ?? ''}`,
      })),
    [customersQuery.data],
  );

  const variants = useMemo<SaleVariant[]>(() => {
    const products = productsQuery.data?.items ?? [];
    return products.flatMap((product) => {
      const baseStock = Number(product.stock.quantity);
      const brandName = product.brand?.name ?? null;
      const categoryName = product.category.name;
      const base: SaleVariant = {
        key: `${product.id}:0`,
        productId: product.id,
        presentationId: null,
        name: product.name,
        brandName,
        categoryName,
        imageUrl: product.imageUrl,
        unit: product.unit,
        presentationDetail: null,
        searchText: `${product.name} ${brandName ?? ''} ${categoryName} ${product.sku ?? ''} ${product.barcode ?? ''}`,
        price: product.takeawayPrice,
        stock: roundQty(baseStock),
        factor: 1,
        taxAffectation: product.taxAffectation,
        taxRate: product.taxRate,
        priceIncludesIgv: product.priceIncludesIgv,
        volumeDiscountMinQuantity: product.volumeDiscountMinQuantity,
        volumeDiscountPercent: product.volumeDiscountPercent,
        presentationVolumeDiscountMinQuantity: null,
        presentationVolumeDiscountPercent: null,
        optionGroups: product.optionGroups ?? [],
      };
      const extras = product.presentations
        .filter((presentation) => presentation.isActive)
        .map((presentation) => {
          const factor = Number(presentation.factor);
          return {
            key: `${product.id}:${presentation.id}`,
            productId: product.id,
            presentationId: presentation.id,
            name: `${product.name} (${presentation.name})`,
            brandName,
            categoryName,
            imageUrl: product.imageUrl,
            unit: product.unit,
            presentationDetail: `${formatQty(factor)} ${product.unit}`,
            searchText: `${product.name} ${presentation.name} ${brandName ?? ''} ${categoryName} ${product.sku ?? ''} ${product.barcode ?? ''}`,
            price: presentation.takeawayPrice,
            stock: roundQty(baseStock / factor),
            factor,
            taxAffectation: product.taxAffectation,
            taxRate: product.taxRate,
            priceIncludesIgv: product.priceIncludesIgv,
            volumeDiscountMinQuantity: product.volumeDiscountMinQuantity,
            volumeDiscountPercent: product.volumeDiscountPercent,
            presentationVolumeDiscountMinQuantity:
              presentation.volumeDiscountMinQuantity,
            presentationVolumeDiscountPercent: presentation.volumeDiscountPercent,
            optionGroups: product.optionGroups ?? [],
          };
        });
      return [base, ...extras];
    });
  }, [productsQuery.data]);

  const filteredVariants = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return variants;
    return variants.filter((variant) => variant.searchText.toLowerCase().includes(term));
  }, [variants, search]);

  const subtotal = round2(lines.reduce((sum, line) => sum + linePreviewTotal(line), 0));
  let checkDiscountAmount = 0;
  if (checkDiscountType !== '' && checkDiscountValue.trim() !== '') {
    const value = Number(checkDiscountValue);
    if (Number.isFinite(value) && value > 0) {
      if (checkDiscountType === 'PERCENT') {
        checkDiscountAmount = round2((subtotal * Math.min(100, value)) / 100);
      } else {
        checkDiscountAmount = round2(Math.min(value, subtotal));
      }
    }
  }
  const total = Math.max(0, round2(subtotal - checkDiscountAmount));
  const itemCount = roundQty(lines.reduce((sum, line) => sum + line.quantity, 0));
  const receivedNumber = cashReceived.trim() === '' ? null : Number(cashReceived);
  const changePreview =
    receivedNumber !== null && Number.isFinite(receivedNumber)
      ? round2(receivedNumber - total)
      : null;

  const addVariant = (variant: SaleVariant, selection?: AdminOptionSelection): void => {
    if (variant.stock <= 0) return;
    if (variant.optionGroups.length > 0 && !selection) {
      setOptionTarget(variant);
      return;
    }
    const optionIds = selection?.optionIds ?? [];
    const options = selection?.options ?? [];
    const optionKey = [...optionIds].sort((a, b) => a - b).join(',');
    const key = `${variant.key}:${optionKey}`;
    const delta = options.reduce((sum, option) => sum + Number(option.priceDelta), 0);
    const price = (Number(variant.price) + delta).toFixed(2);
    setSaleError(null);
    setLines((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        return current.map((line) =>
          line.key === key
            ? { ...line, quantity: Math.min(variant.stock, roundQty(line.quantity + 1)) }
            : line,
        );
      }
      return [
        ...current,
        {
          key,
          productId: variant.productId,
          presentationId: variant.presentationId,
          name: variant.name,
          price,
          stock: variant.stock,
          factor: variant.factor,
          quantity: 1,
          notes: '',
          taxAffectation: variant.taxAffectation,
          taxRate: variant.taxRate,
          priceIncludesIgv: variant.priceIncludesIgv,
          volumeDiscountMinQuantity: variant.volumeDiscountMinQuantity,
          volumeDiscountPercent: variant.volumeDiscountPercent,
          presentationVolumeDiscountMinQuantity:
            variant.presentationVolumeDiscountMinQuantity,
          presentationVolumeDiscountPercent: variant.presentationVolumeDiscountPercent,
          discountType: '',
          discountValue: '',
          discountQuantity: '',
          optionIds,
          options,
        },
      ];
    });
  };

  const setQuantity = (key: string, quantity: number): void => {
    setLines((current) =>
      current.map((line) =>
        line.key === key
          ? { ...line, quantity: Math.max(0.001, Math.min(line.stock, roundQty(quantity))) }
          : line,
      ),
    );
  };

  const updateLine = (key: string, patch: Partial<SaleLine>): void => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  };

  const createSale = useMutation({
    mutationFn: async () => {
      setSaleError(null);
      if (lines.length === 0) throw new Error('Agrega al menos un producto.');
      if (total <= 0) throw new Error('La venta no tiene importe a cobrar.');
      const items = lines.map((line) => {
        let discount:
          | { type: 'PERCENT' | 'FIXED'; value: number; quantity?: number }
          | undefined;
        if (line.discountType !== '') {
          const value = Number(line.discountValue);
          if (!Number.isFinite(value) || value < 0) {
            throw new Error(`Ingresa un descuento valido para ${line.name}.`);
          }
          if (line.discountType === 'PERCENT' && value > 100) {
            throw new Error(`El porcentaje de ${line.name} no puede superar 100%.`);
          }
          let quantity: number | undefined;
          if (line.discountQuantity.trim() !== '') {
            const parsedQty = parseQty(line.discountQuantity);
            if (parsedQty === null || parsedQty > line.quantity) {
              throw new Error(
                `La cantidad con descuento de ${line.name} debe ser mayor a 0 y no superar ${formatQtyExact(line.quantity)}.`,
              );
            }
            quantity = parsedQty;
          }
          if (line.discountType === 'FIXED') {
            const maxDiscount = round2(Number(line.price) * (quantity ?? line.quantity));
            if (value > maxDiscount) {
              throw new Error(
                `El descuento fijo de ${line.name} no puede superar S/ ${maxDiscount.toFixed(2)}.`,
              );
            }
          }
          discount = {
            type: line.discountType,
            value,
            ...(quantity !== undefined ? { quantity } : {}),
          };
        }
        return {
          productId: line.productId,
          ...(line.presentationId !== null ? { presentationId: line.presentationId } : {}),
          quantity: line.quantity,
          ...(line.optionIds.length > 0 ? { optionIds: line.optionIds } : {}),
          notes: line.notes.trim() || null,
          ...(discount ? { discount } : {}),
        };
      });
      let checkDiscount:
        | { type: 'PERCENT' | 'FIXED'; value: number }
        | null = null;
      if (checkDiscountType !== '') {
        const value = Number(checkDiscountValue);
        if (!Number.isFinite(value) || value < 0) {
          throw new Error('Ingresa un valor de descuento por cuenta valido.');
        }
        if (checkDiscountType === 'PERCENT' && value > 100) {
          throw new Error('El descuento por cuenta no puede superar 100%.');
        }
        checkDiscount = { type: checkDiscountType, value };
      }
      const common = {
        items,
        checkDiscount,
        reason: saleReason.trim() || null,
      };
      if (method === 'FIADO') {
        const customerId = Number(fiadoCustomerId);
        if (!Number.isInteger(customerId) || customerId <= 0) {
          throw new Error('Selecciona un cliente para fiar la venta.');
        }
        return api<TakeawaySaleResponse>('/mostrador/ventas', {
          method: 'POST',
          idem: newIdempotencyKey(),
          body: {
            ...common,
            fiado: {
              customerId,
              dueDate: fiadoDueDate.trim() || null,
              notes: fiadoNotes.trim() || null,
            },
          },
        });
      }
      const payment: { method: PaymentMethod; reference: string | null; cashReceived?: number } = {
        method,
        reference: reference.trim() || null,
      };
      if (method === 'EFECTIVO' && cashReceived.trim() !== '') {
        const received = Number(cashReceived);
        if (!Number.isFinite(received) || received < total) {
          throw new Error(
            `El efectivo recibido debe cubrir el total (S/ ${total.toFixed(2)}).`,
          );
        }
        payment.cashReceived = received;
      }
      const billing = billingSelectionPayload(billingSelection);
      return api<TakeawaySaleResponse>('/mostrador/ventas', {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: {
          ...common,
          payment,
          ...(billing ? { billing } : {}),
        },
      });
    },
    onSuccess: (sale) => {
      setLastSale(sale);
      setPayOpen(false);
      setLines([]);
      setReference('');
      setCashReceived('');
      setMethod('EFECTIVO');
      setFiadoCustomerId('');
      setFiadoDueDate('');
      setFiadoNotes('');
      setCheckDiscountType('');
      setCheckDiscountValue('');
      setSaleReason('');
      setSaleError(null);
      setBillingSelection(EMPTY_BILLING_SELECTION);
      if (sale.billing) {
        toast.success(
          sale.billing.status === 'ACEPTADO'
            ? `Comprobante ${sale.billing.fullNumber} aceptado`
            : `Comprobante ${sale.billing.fullNumber}: ${sale.billing.status}`,
        );
      } else {
        toast.success(sale.debt ? 'Venta fiada registrada' : 'Venta de mostrador registrada');
        if (userSettings?.autoPrintTicket !== false) {
          try {
            printInternalTicket(saleTicketData(sale, 'Gracias por su compra'), userSettings ?? {});
          } catch {
            // La impresion no bloquea el cobro.
          }
        }
      }
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      void queryClient.invalidateQueries({ queryKey: ['mostrador'] });
      void queryClient.invalidateQueries({ queryKey: ['fiados'] });
      void queryClient.invalidateQueries({ queryKey: ['clientes'] });
      void queryClient.invalidateQueries({ queryKey: ['comprobantes'] });
    },
    onError: (error) => setSaleError(errorMessage(error)),
  });

  const annulMutation = useMutation({
    mutationFn: async () => {
      setAnnulError(null);
      if (!annulSale) throw new Error('Venta no seleccionada.');
      const reason = annulReason.trim();
      if (reason.length < 3) {
        throw new Error('Indica el motivo de anulacion (minimo 3 caracteres).');
      }
      return api<TakeawaySaleResponse>(`/mostrador/ventas/${annulSale.id}/anular`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { reason },
      });
    },
    onSuccess: () => {
      toast.success('Venta anulada y stock devuelto');
      setAnnulSale(null);
      setAnnulReason('');
      setAnnulError(null);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      void queryClient.invalidateQueries({ queryKey: ['mostrador'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (error) => setAnnulError(errorMessage(error)),
  });

  const returnMutation = useMutation({
    mutationFn: async () => {
      setReturnError(null);
      if (!returnSale) throw new Error('Venta no seleccionada.');
      const reason = returnReason.trim();
      if (reason.length < 3) {
        throw new Error('Indica el motivo de la devolucion (minimo 3 caracteres).');
      }
      const items = Object.entries(returnLines)
        .filter(([, line]) => line.selected && line.quantity > 0)
        .map(([orderItemId, line]) => ({
          orderItemId: Number(orderItemId),
          quantity: roundQty(line.quantity),
        }));
      if (items.length === 0) {
        throw new Error('Selecciona al menos un producto y su cantidad a devolver.');
      }
      return api<TakeawaySaleResponse>(`/mostrador/ventas/${returnSale.id}/devolver`, {
        method: 'POST',
        idem: newIdempotencyKey(),
        body: { items, reason },
      });
    },
    onSuccess: () => {
      toast.success('Devolucion registrada');
      setReturnSale(null);
      setReturnReason('');
      setReturnLines({});
      setReturnError(null);
      setLastSale(null);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['cash'] });
      void queryClient.invalidateQueries({ queryKey: ['mostrador'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => setReturnError(errorMessage(error)),
  });

  const openReturnSale = (sale: TakeawaySaleResponse): void => {
    setReturnSale(sale);
    setReturnReason('');
    setReturnError(null);
    const next: Record<number, { selected: boolean; quantity: number }> = {};
    for (const item of sale.items) {
      if (item.status !== 'ANULADO' && item.quantity > 0) {
        next[item.id] = { selected: false, quantity: item.quantity };
      }
    }
    setReturnLines(next);
  };

  if (!canSell) {
    return <ErrorState message="No tienes permiso para vender en mostrador." />;
  }

  const handlePrint = (sale: TakeawaySaleResponse): void => {
    try {
      printInternalTicket(saleTicketData(sale, 'Gracias por su compra'), userSettings ?? {});
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handlePrintConsumption = (): void => {
    if (lines.length === 0) return;
    try {
      const items = lines.map((line) => {
        const discount = productDiscountFor(line);
        const optionsLabel = line.options
          .map((option) =>
            Number(option.priceDelta) > 0
              ? `${option.optionName} (+S/ ${option.priceDelta})`
              : option.optionName,
          )
          .join(' · ');
        const notes = [optionsLabel, line.notes.trim()].filter(Boolean).join(' · ');
        return {
          name: line.name,
          quantity: line.quantity,
          unitPrice: line.price,
          discountAmount: discount > 0 ? discount.toFixed(2) : undefined,
          lineTotal: linePreviewTotal(line).toFixed(2),
          notes: notes || undefined,
        };
      });
      printInternalTicket(
        {
          kindLabel: 'Mostrador',
          reference: 'Consumo',
          dateText: formatDateTime(new Date()),
          items,
          total: total.toFixed(2),
          payments: [],
          debtText:
            checkDiscountAmount > 0
              ? `Descuento por cuenta -S/ ${checkDiscountAmount.toFixed(2)}`
              : null,
          footer: 'Ticket de consumo · No es comprobante de pago',
        },
        userSettings ?? {},
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className={lines.length > 0 ? 'pb-24 xl:pb-0' : undefined}>
      <PageHeader
        title="Mostrador"
        subtitle="Ventas para llevar con cobro inmediato."
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card data-tour="mostrador-search">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <Input
                aria-label="Buscar producto para mostrador"
                placeholder="Buscar por nombre, marca o categoría…"
                value={search}
                className="h-10 pl-9"
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </Card>

          {productsQuery.isLoading ? <LoadingBlock /> : null}
          {productsQuery.isError ? (
            <ErrorState
              message={errorMessage(productsQuery.error)}
              onRetry={() => void productsQuery.refetch()}
            />
          ) : null}
          {productsQuery.data && filteredVariants.length === 0 ? (
            <EmptyState
              title="Sin productos disponibles"
              description="Crea productos con stock para vender en mostrador."
            />
          ) : null}
          {filteredVariants.length > 0 ? (
            <div data-tour="mostrador-products" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredVariants.map((variant) => {
                const inCart = lines.find((line) => line.key === variant.key);
                const soldOut = variant.stock <= 0;
                const maxed = inCart ? inCart.quantity >= variant.stock : false;
                return (
                  <button
                    key={variant.key}
                    type="button"
                    disabled={soldOut || maxed}
                    onClick={() => addVariant(variant)}
                    className={cn(
                      'group relative flex items-stretch gap-3 rounded-2xl border border-line bg-surface p-3 text-left transition-all duration-200 hover:border-accent/50 hover:bg-panel/30 disabled:cursor-not-allowed disabled:opacity-55',
                      inCart && 'border-accent/60 bg-accent/[0.04]',
                    )}
                  >
                    <span className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-canvas">
                      <span
                        className="font-display text-xl leading-none text-muted"
                        aria-hidden="true"
                      >
                        {(variant.name.trim().slice(0, 1) || 'P').toUpperCase()}
                      </span>
                      {variant.imageUrl ? (
                        <img
                          src={variant.imageUrl}
                          alt=""
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.style.display = 'none';
                          }}
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : null}
                      {soldOut ? (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[9px] font-bold uppercase tracking-wide text-white">
                          Agotado
                        </span>
                      ) : null}
                      {inCart ? (
                        <span className="absolute right-1 top-1 rounded-full bg-accent px-1.5 py-0.5 text-[9px] font-bold leading-none text-accent-ink shadow-sm">
                          x{formatQty(inCart.quantity)}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                      <span className="min-w-0">
                        <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink">
                          {variant.name}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted">
                          {variant.brandName ?? 'Sin marca'} · {variant.categoryName}
                        </span>
                      </span>
                      <span className="mt-2 flex items-end justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted">
                            Stock
                          </span>
                          <span
                            className={cn(
                              'font-mono block text-xs font-semibold',
                              soldOut ? 'text-[var(--color-danger)]' : 'text-ink',
                            )}
                          >
                            {formatQty(variant.stock)}{' '}
                            <span className="font-sans text-[10px] font-normal text-muted">
                              {variant.presentationDetail ?? variant.unit}
                            </span>
                          </span>
                        </span>
                        <span className="font-mono shrink-0 text-sm font-semibold tabular-nums text-ink">
                          S/ {variant.price}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {salesQuery.data && salesQuery.data.items.length > 0 ? (
            <CollapsibleSection
              title="Últimas ventas"
              description="Reimprime, devuelve o anula ventas recientes."
              dataTour="mostrador-sales"
              badge={<Badge tone="neutral">{salesQuery.data.items.length}</Badge>}
            >
              <ul className="divide-y divide-line">
                {salesQuery.data.items.map((sale) => (
                  <li
                    key={sale.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">
                        {sale.items
                          .filter((item) => item.status !== 'ANULADO' && item.quantity > 0)
                          .map(
                            (item) =>
                              `${formatQty(item.quantity)} x ${item.productName}${item.presentationName ? ` (${item.presentationName})` : ''}`,
                          )
                          .join(', ') || 'Venta anulada'}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted">
                        {formatDateTime(sale.paidAt)} · {salePaymentLabel(sale)}
                        {sale.status === 'ANULADA' ? <Badge tone="danger">Anulada</Badge> : null}
                        {Number(sale.refundedAmount) > 0 && sale.status !== 'ANULADA' ? (
                          <Badge tone="accent">Devuelto S/ {sale.refundedAmount}</Badge>
                        ) : null}
                        {sale.debt && sale.debt.status !== 'ANULADA' ? (
                          <Badge tone={sale.debt.status === 'PAGADA' ? 'success' : 'accent'}>
                            Saldo S/ {sale.debt.balance}
                          </Badge>
                        ) : null}
                      </span>
                    </span>
                    <span className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end">
                      <span className="font-mono font-semibold text-ink">
                        S/ {sale.status === 'ANULADA' ? sale.total : sale.netTotal}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Imprimir ticket de la venta ${sale.id}`}
                        onClick={() => handlePrint(sale)}
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      {canAnnull && canReturnSale(sale) ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openReturnSale(sale)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Devolver
                        </Button>
                      ) : null}
                      {canAnnull && sale.status === 'PAGADA' ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setAnnulSale(sale);
                            setAnnulReason('');
                            setAnnulError(null);
                          }}
                        >
                          Anular
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </CollapsibleSection>
          ) : null}
        </div>

        <aside id="mostrador-cart" className="scroll-mt-20 space-y-4">
          <Card className="p-4" data-tour="mostrador-cart">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <ShoppingBag className="h-4 w-4 text-accent" aria-hidden="true" />
                Venta
              </h2>
              <Badge tone={itemCount > 0 ? 'accent' : 'neutral'}>
                {formatQty(itemCount)} items
              </Badge>
            </div>

            {lines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line px-3 py-8 text-center">
                <p className="text-xs text-muted">Agrega productos para cobrar.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {lines.map((line) => {
                  const autoDiscount = autoVolumeDiscountFor(line);
                  return (
                    <div
                      key={line.key}
                      className="rounded-xl border border-line bg-canvas/50 p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-ink">{line.name}</p>
                          {line.options.length > 0 ? (
                            <p className="mt-0.5 truncate text-[10px] text-muted">
                              {line.options
                                .map((option) =>
                                  Number(option.priceDelta) > 0
                                    ? `${option.optionName} (+S/ ${option.priceDelta})`
                                    : option.optionName,
                                )
                                .join(' · ')}
                            </p>
                          ) : null}
                          <p className="font-mono mt-0.5 text-[11px] text-muted">
                            S/ {line.price} c/u
                            {autoDiscount > 0
                              ? ` · Volumen -S/ ${productDiscountFor(line).toFixed(2)}`
                              : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Quitar ${line.name}`}
                          onClick={() =>
                            setLines((current) => current.filter((item) => item.key !== line.key))
                          }
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex h-8 items-center rounded-lg border border-line bg-surface">
                          <button
                            type="button"
                            aria-label={`Quitar una unidad de ${line.name}`}
                            onClick={() => {
                              if (line.quantity <= 1) {
                                setLines((current) =>
                                  current.filter((item) => item.key !== line.key),
                                );
                              } else {
                                setQuantity(line.key, roundQty(line.quantity - 1));
                              }
                            }}
                            className="flex h-full w-8 items-center justify-center text-muted hover:text-ink"
                          >
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <QuantityInput
                            aria-label={`Cantidad de ${line.name}`}
                            value={line.quantity}
                            max={line.stock}
                            className="h-8 w-16 rounded-lg border-0 bg-transparent px-1 py-0 text-center text-xs font-semibold"
                            onChange={(value) => setQuantity(line.key, value)}
                          />
                          <button
                            type="button"
                            aria-label={`Agregar una unidad de ${line.name}`}
                            disabled={line.quantity >= line.stock}
                            onClick={() =>
                              setQuantity(
                                line.key,
                                Math.min(line.stock, roundQty(line.quantity + 1)),
                              )
                            }
                            className="flex h-full w-8 items-center justify-center text-muted hover:text-ink disabled:opacity-35"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <span className="font-mono text-xs font-semibold text-ink">
                          S/ {linePreviewTotal(line).toFixed(2)}
                        </span>
                      </div>
                      <Input
                        aria-label={`Nota para ${line.name}`}
                        placeholder="Nota (opcional)"
                        value={line.notes}
                        maxLength={200}
                        className="mt-2 h-8 rounded-lg px-2 py-1 text-xs"
                        onChange={(event) =>
                          updateLine(line.key, { notes: event.target.value })
                        }
                      />
                      <details className="mt-2 rounded-lg border border-line bg-surface/60 px-2.5 py-2">
                        <summary className="cursor-pointer text-[11px] font-semibold text-accent">
                          {line.discountType !== ''
                            ? `Descuento: ${line.discountType === 'PERCENT' ? `${line.discountValue}%` : `S/ ${line.discountValue}`}`
                            : 'Descuento por producto'}
                        </summary>
                        <div className="mt-2 grid grid-cols-[1fr_80px_85px] gap-1.5">
                          <Select
                            aria-label={`Tipo de descuento de ${line.name}`}
                            value={line.discountType}
                            onChange={(event) =>
                              updateLine(line.key, {
                                discountType: event.target.value as '' | 'PERCENT' | 'FIXED',
                              })
                            }
                            className="h-8 rounded-lg bg-canvas px-2 py-0 text-[11px]"
                          >
                            <option value="">Sin descuento</option>
                            <option value="PERCENT">%</option>
                            <option value="FIXED">S/</option>
                          </Select>
                          <Input
                            aria-label={`Valor de descuento de ${line.name}`}
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={line.discountType === ''}
                            placeholder={line.discountType === 'PERCENT' ? '%' : 'S/'}
                            value={line.discountValue}
                            className="h-8 rounded-lg px-2 py-1 text-[11px]"
                            onChange={(event) =>
                              updateLine(line.key, { discountValue: event.target.value })
                            }
                          />
                          <Input
                            aria-label={`Cantidad con descuento de ${line.name}`}
                            type="text"
                            inputMode="decimal"
                            disabled={line.discountType === ''}
                            placeholder="Toda"
                            value={line.discountQuantity}
                            className="h-8 rounded-lg px-2 py-1 text-[11px]"
                            onChange={(event) =>
                              updateLine(line.key, { discountQuantity: event.target.value })
                            }
                          />
                        </div>
                        <p className="mt-1 text-[10px] text-muted">
                          Cantidad vacia = todas las unidades de la linea. Acepta decimales.
                        </p>
                      </details>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-4 space-y-3 border-t border-line pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Total
                </span>
                <span className="font-mono text-xl font-semibold text-ink">
                  S/ {total.toFixed(2)}
                </span>
              </div>
              <div className="space-y-2">
                <Button
                  className="h-11 w-full"
                  loading={createSale.isPending}
                  disabled={lines.length === 0}
                  onClick={() => {
                    setSaleError(null);
                    setCashReceived('');
                    setFiadoCustomerId('');
                    setFiadoDueDate('');
                    setFiadoNotes('');
                    setMethod('EFECTIVO');
                    setBillingSelection(EMPTY_BILLING_SELECTION);
                    setPayOpen(true);
                  }}
                >
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  Cobrar S/ {total.toFixed(2)}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 w-full"
                  disabled={lines.length === 0}
                  onClick={handlePrintConsumption}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  Imprimir consumo
                </Button>
              </div>
            </div>
          </Card>
        </aside>
      </div>

      {lines.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur xl:hidden">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] text-muted">
                {formatQty(itemCount)} ítem{Math.abs(itemCount - 1) < 0.0001 ? '' : 's'}
              </p>
              <p className="font-mono text-lg font-semibold leading-tight text-ink">
                S/ {total.toFixed(2)}
              </p>
            </div>
            <Button
              type="button"
              className="shrink-0"
              onClick={() => {
                document
                  .getElementById('mostrador-cart')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              Ver venta
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={payOpen}
        onOpenChange={(open) => {
          if (!createSale.isPending) {
            setPayOpen(open);
            if (!open) setSaleError(null);
          }
        }}
        title="Cobrar venta"
        description="Elige como paga la persona."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={createSale.isPending}
              onClick={() => setPayOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              loading={createSale.isPending}
              disabled={lines.length === 0}
              onClick={() => createSale.mutate()}
            >
              Confirmar cobro S/ {total.toFixed(2)}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-medium text-muted">Metodo de pago</p>
            <div className="grid grid-cols-2 gap-2">
              {[
                ...PAYMENT_METHODS,
                ...(canFiado
                  ? [{ value: 'FIADO' as const, label: 'Fiar' }]
                  : []),
              ].map((option) => {
                const active = method === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMethod(option.value)}
                    className={`rounded-xl border px-3 py-3 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line bg-canvas text-muted hover:border-accent/50 hover:text-ink'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
          {method === 'FIADO' ? (
            <div className="space-y-3 rounded-xl border border-line bg-canvas/40 p-3">
              <Field label="Cliente" htmlFor="mostrador-fiado-customer">
                <Combobox
                  id="mostrador-fiado-customer"
                  value={fiadoCustomerId}
                  onChange={setFiadoCustomerId}
                  options={customerOptions}
                  placeholder="Selecciona el cliente..."
                  searchPlaceholder="Buscar por nombre, documento o teléfono..."
                  emptyMessage="Sin clientes"
                  loading={customersQuery.isLoading}
                  aria-label="Cliente para fiado"
                />
              </Field>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="Vencimiento (opcional)" htmlFor="mostrador-fiado-due">
                  <DatePicker
                    id="mostrador-fiado-due"
                    value={fiadoDueDate}
                    onChange={(event) => setFiadoDueDate(event.target.value)}
                    placeholder="Sin vencimiento"
                  />
                </Field>
                <Field label="Nota (opcional)" htmlFor="mostrador-fiado-notes">
                  <Input
                    id="mostrador-fiado-notes"
                    value={fiadoNotes}
                    maxLength={200}
                    placeholder="Ej. Paga el viernes"
                    onChange={(event) => setFiadoNotes(event.target.value)}
                  />
                </Field>
              </div>
              <p className="text-[11px] text-muted">
                La venta queda como deuda del cliente; el cobro posterior se registra en Deudas y entra a caja.
              </p>
            </div>
          ) : null}
          {method !== 'FIADO' ? (
            <BillingFields
              value={billingSelection}
              onChange={setBillingSelection}
              disabled={createSale.isPending}
            />
          ) : null}
          {method === 'EFECTIVO' ? (
            <Field label="Efectivo recibido (opcional)" htmlFor="mostrador-cash">
              <Input
                id="mostrador-cash"
                type="number"
                min="0"
                step="0.01"
                placeholder={`Exacto S/ ${total.toFixed(2)}`}
                value={cashReceived}
                onChange={(event) => setCashReceived(event.target.value)}
              />
              {changePreview !== null ? (
                changePreview >= 0 ? (
                  <p className="text-[11px] font-semibold text-emerald-300">
                    Vuelto: S/ {changePreview.toFixed(2)}
                  </p>
                ) : (
                  <p className="text-[11px] font-semibold text-amber-300">
                    Falta S/ {Math.abs(changePreview).toFixed(2)} para cubrir el total.
                  </p>
                )
              ) : (
                <p className="text-[11px] text-muted">
                  Deja vacio si entrega el monto exacto.
                </p>
              )}
            </Field>
          ) : null}
          <CollapsibleSection
            title="Más opciones"
            description="Descuento por cuenta, motivo y referencia"
            className="bg-canvas/30"
          >
          <div>
            <p className="mb-2 text-xs font-medium text-muted">Descuento por cuenta</p>
            <div className="grid grid-cols-[1fr_130px] gap-2">
              <Select
                aria-label="Tipo de descuento de cuenta"
                value={checkDiscountType}
                onChange={(event) =>
                  setCheckDiscountType(event.target.value as '' | 'PERCENT' | 'FIXED')
                }
                className="h-10 rounded-lg bg-canvas px-2.5 py-0 text-sm"
              >
                <option value="">Sin descuento</option>
                <option value="PERCENT">Porcentaje (%)</option>
                <option value="FIXED">Monto fijo (S/)</option>
              </Select>
              <Input
                aria-label="Valor de descuento de cuenta"
                type="number"
                min="0"
                step="0.01"
                disabled={checkDiscountType === ''}
                placeholder={checkDiscountType === 'PERCENT' ? '%' : 'S/'}
                value={checkDiscountValue}
                onChange={(event) => setCheckDiscountValue(event.target.value)}
              />
            </div>
          </div>
          {method !== 'FIADO' ? (
            <Field label="Referencia (opcional)" htmlFor="mostrador-reference">
              <Input
                id="mostrador-reference"
                placeholder={
                  method === 'EFECTIVO'
                    ? 'Sin referencia'
                    : 'Nro. voucher, telefono o comprobante'
                }
                value={reference}
                maxLength={100}
                onChange={(event) => setReference(event.target.value)}
              />
            </Field>
          ) : null}
          <Field label="Motivo del descuento (opcional)" htmlFor="mostrador-reason">
            <Input
              id="mostrador-reason"
              value={saleReason}
              maxLength={200}
              placeholder="Ej. Cliente frecuente o promocion"
              onChange={(event) => setSaleReason(event.target.value)}
            />
          </Field>
          </CollapsibleSection>
          <div className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2.5">
            <span className="text-sm text-muted">Total a cobrar</span>
            <span className="font-mono text-xl font-semibold text-ink">
              S/ {total.toFixed(2)}
            </span>
          </div>
          {saleError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {saleError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={lastSale !== null}
        onOpenChange={(open) => {
          if (!open) setLastSale(null);
        }}
        title="Venta registrada"
        description="Mostrador · Para llevar"
        footer={
          <>
            {lastSale && canAnnull && lastSale.status === 'PAGADA' ? (
              <Button
                variant="danger"
                onClick={() => {
                  setAnnulSale(lastSale);
                  setAnnulReason('');
                  setAnnulError(null);
                  setLastSale(null);
                }}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Anular venta
              </Button>
            ) : null}
            {lastSale && canAnnull && canReturnSale(lastSale) ? (
              <Button
                variant="secondary"
                onClick={() => {
                  const sale = lastSale;
                  setLastSale(null);
                  openReturnSale(sale);
                }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Devolver productos
              </Button>
            ) : null}
            {lastSale ? (
              <Button variant="secondary" onClick={() => handlePrint(lastSale)}>
                <Printer className="h-4 w-4" aria-hidden="true" />
                Imprimir ticket
              </Button>
            ) : null}
            <Button onClick={() => setLastSale(null)}>Listo</Button>
          </>
        }
      >
        {lastSale ? (
          <div className="space-y-3">
            <ul className="space-y-1.5">
              {lastSale.items
                .filter((item) => item.status !== 'ANULADO' && item.quantity > 0)
                .map((item) => (
                <li key={item.id} className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0 text-ink">
                    {formatQty(item.quantity)} x {item.productName}
                    {item.presentationName ? ` (${item.presentationName})` : ''}
                    {Number(item.discountAmount) + Number(item.accountDiscountAmount) > 0 ? (
                      <span className="block text-[11px] text-accent">
                        Descuento -S/{' '}
                        {(
                          Number(item.discountAmount) + Number(item.accountDiscountAmount)
                        ).toFixed(2)}
                      </span>
                    ) : null}
                  </span>
                  <span className="font-mono shrink-0 text-ink">S/ {item.lineTotal}</span>
                </li>
              ))}
            </ul>
            <div className="flex justify-between border-t border-line pt-2 text-sm font-semibold">
              <span>Total</span>
              <span className="font-mono">S/ {lastSale.netTotal}</span>
            </div>
            {Number(lastSale.refundedAmount) > 0 ? (
              <p className="text-xs text-accent">
                Devuelto acumulado: S/ {lastSale.refundedAmount}
              </p>
            ) : null}
            <p className="text-xs text-muted">
              Pago: {salePaymentLabel(lastSale)}
              {lastSale.reference ? ` · Ref. ${lastSale.reference}` : ''}
            </p>
            {lastSale.debt ? (
              <div className="space-y-1 rounded-xl border border-line bg-canvas/60 px-3 py-2 text-xs">
                {lastSale.customer ? (
                  <p className="flex justify-between text-muted">
                    <span>Cliente</span>
                    <span className="text-ink">{lastSale.customer.name}</span>
                  </p>
                ) : null}
                <p className="flex justify-between font-semibold text-amber-300">
                  <span>Saldo fiado</span>
                  <span className="font-mono">S/ {lastSale.debt.balance}</span>
                </p>
              </div>
            ) : null}
            {lastSale.billing ? (
              <div className="space-y-1 rounded-xl border border-line bg-canvas/60 px-3 py-2 text-xs">
                <p className="flex justify-between font-semibold text-ink">
                  <span>
                    {lastSale.billing.documentType === 'FACTURA' ? 'Factura' : 'Boleta'}{' '}
                    {lastSale.billing.fullNumber}
                  </span>
                  <span
                    className={
                      lastSale.billing.status === 'ACEPTADO'
                        ? 'text-emerald-300'
                        : lastSale.billing.status === 'RECHAZADO'
                          ? 'text-red-300'
                          : 'text-amber-300'
                    }
                  >
                    {lastSale.billing.status}
                  </span>
                </p>
                {lastSale.billing.errorMessage ? (
                  <p className="text-red-300">{lastSale.billing.errorMessage}</p>
                ) : null}
                <p className="text-muted">
                  Descarga XML/PDF o reintenta el envio en la ruta Comprobantes.
                </p>
              </div>
            ) : null}
            {lastSale.cashReceived ? (
              <div className="space-y-1 rounded-xl border border-line bg-canvas/60 px-3 py-2 text-xs">
                <p className="flex justify-between text-muted">
                  <span>Efectivo recibido</span>
                  <span className="font-mono text-ink">S/ {lastSale.cashReceived}</span>
                </p>
                <p className="flex justify-between font-semibold text-emerald-300">
                  <span>Vuelto</span>
                  <span className="font-mono">S/ {lastSale.changeAmount ?? '0.00'}</span>
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={returnSale !== null}
        onOpenChange={(open) => {
          if (!returnMutation.isPending && !open) {
            setReturnSale(null);
            setReturnError(null);
          }
        }}
        title="Devolver productos"
        description={
          returnSale
            ? `Venta mostrador #${returnSale.id} · Devolvera stock y registrara un egreso en caja.`
            : undefined
        }
        wide
        footer={
          <>
            <Button
              variant="secondary"
              disabled={returnMutation.isPending}
              onClick={() => {
                setReturnSale(null);
                setReturnError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={returnMutation.isPending}
              onClick={() => returnMutation.mutate()}
            >
              Confirmar devolucion
            </Button>
          </>
        }
      >
        {returnSale ? (
          <div className="space-y-4">
            <ul className="space-y-2">
              {returnSale.items
                .filter((item) => item.status !== 'ANULADO' && item.quantity > 0)
                .map((item) => {
                  const row = returnLines[item.id] ?? {
                    selected: false,
                    quantity: item.quantity,
                  };
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-3 py-2.5 text-sm"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-amber-500"
                          checked={row.selected}
                          aria-label={`Seleccionar ${item.productName}`}
                          onChange={(event) =>
                            setReturnLines((current) => ({
                              ...current,
                              [item.id]: {
                                ...row,
                                selected: event.target.checked,
                              },
                            }))
                          }
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">
                            {item.productName}
                            {item.presentationName ? ` (${item.presentationName})` : ''}
                          </span>
                          <span className="text-xs text-muted">
                            Vendidas: {formatQty(item.quantity)} · S/ {item.lineTotal}
                          </span>
                        </span>
                      </label>
                      {row.selected ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted">Devolver</span>
                          <QuantityInput
                            aria-label={`Cantidad a devolver de ${item.productName}`}
                            value={row.quantity}
                            max={item.quantity}
                            onChange={(value) =>
                              setReturnLines((current) => ({
                                ...current,
                                [item.id]: { ...row, quantity: value },
                              }))
                            }
                            className="h-8 w-20 text-center text-xs"
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
            <Field label="Motivo de la devolucion" htmlFor="mostrador-return-reason">
              <Input
                id="mostrador-return-reason"
                value={returnReason}
                maxLength={300}
                placeholder="Ej. Producto en mal estado o cliente desistio"
                onChange={(event) => setReturnReason(event.target.value)}
              />
            </Field>
            {returnError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
              >
                {returnError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={annulSale !== null}
        onOpenChange={(open) => {
          if (!annulMutation.isPending && !open) {
            setAnnulSale(null);
            setAnnulError(null);
          }
        }}
        title="Anular venta de mostrador"
        description={
          annulSale
            ? annulSale.debt
              ? 'Se devolvera el stock y se anulara la deuda del cliente (solo si no tiene abonos).'
              : `Se devolvera el stock y se registrara un egreso en caja por S/ ${annulSale.total}.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="secondary"
              disabled={annulMutation.isPending}
              onClick={() => {
                setAnnulSale(null);
                setAnnulError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={annulMutation.isPending}
              onClick={() => annulMutation.mutate()}
            >
              Confirmar anulacion
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Motivo de anulacion" htmlFor="annul-reason">
            <Input
              id="annul-reason"
              value={annulReason}
              maxLength={300}
              placeholder="Ej. Cliente desistio o error de cobro"
              onChange={(event) => setAnnulReason(event.target.value)}
            />
          </Field>
          {annulError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {annulError}
            </p>
          ) : null}
        </div>
      </Dialog>

      {optionTarget ? (
        <ProductOptionsDialog
          key={`${optionTarget.key}-${optionTarget.productId}`}
          open={optionTarget !== null}
          productName={optionTarget.name}
          optionGroups={optionTarget.optionGroups}
          basePrice={optionTarget.price}
          onClose={() => setOptionTarget(null)}
          onConfirm={(selection) => {
            addVariant(optionTarget, selection);
            setOptionTarget(null);
          }}
        />
      ) : null}
    </div>
  );
}
