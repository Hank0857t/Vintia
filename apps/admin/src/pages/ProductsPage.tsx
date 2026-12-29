import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { PERMISSIONS, type TaxAffectation } from '@vintia/shared';
import {
  CatalogQuickSelect,
  type QuickCatalogField,
} from '../components/CatalogQuickSelect';
import { CollapsibleSection, MenuItem, MoreMenu } from '../components/Disclosure';
import { Combobox } from '../components/Combobox';
import { ImageCropDialog, type ImageCropRect } from '../components/ImageCropDialog';
import {
  ProductOptionsEditor,
  type OptionGroupDraft,
} from '../components/ProductOptionsEditor';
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
  Select,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { formatQty } from '../lib/format';
import { useAuthStore } from '../lib/auth-store';
import { usePermissions } from '../lib/permissions';
import { useDebouncedValue } from '../lib/use-debounced-value';
import type {
  AreaResponse,
  BrandResponse,
  CategoryResponse,
  ProductListResponse,
  ProductPresentationResponse,
  ProductResponse,
  UnitResponse,
} from '../lib/types';

interface ProductForm {
  name: string;
  categoryId: string;
  brandId: string;
  areaId: string;
  taxAffectation: TaxAffectation;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string;
  volumeDiscountPercent: string;
  cost: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  unitId: string;
  minStock: string;
  initialStock: string;
  initialStockReason: string;
  isActive: boolean;
  priceChangeReason: string;
}

const CATEGORY_QUICK_FIELDS: readonly QuickCatalogField[] = [
  {
    key: 'description',
    label: 'Descripción (opcional)',
    placeholder: 'Ej. cervezas, pisco, bebidas',
    maxLength: 250,
    wide: true,
    type: 'textarea',
  },
];

const AREA_QUICK_FIELDS: readonly QuickCatalogField[] = [
  { key: 'color', label: 'Color', type: 'color' },
];

const UNIT_QUICK_FIELDS: readonly QuickCatalogField[] = [
  {
    key: 'abbreviation',
    label: 'Abreviatura',
    placeholder: 'Ej. UND, BOT, CJA',
    maxLength: 10,
  },
];

const TAX_AFFECTATION_LABEL: Record<TaxAffectation, string> = {
  GRAVADO: 'Gravado (IGV)',
  EXONERADO: 'Exonerado',
  INAFECTO: 'Inafecto al IGV',
  EXPORTACION: 'Exportación',
  GRATUITO: 'Gratuito (cortesía)',
};

const TAX_AFFECTATION_SHORT: Record<TaxAffectation, string> = {
  GRAVADO: 'Gravado',
  EXONERADO: 'Exonerado',
  INAFECTO: 'Inafecto',
  EXPORTACION: 'Exportación',
  GRATUITO: 'Gratuito',
};

const EMPTY_FORM: ProductForm = {
  name: '',
  categoryId: '',
  brandId: '',
  areaId: '',
  taxAffectation: 'EXONERADO',
  salePrice: '',
  takeawayPrice: '',
  volumeDiscountMinQuantity: '',
  volumeDiscountPercent: '',
  cost: '0',
  taxRate: '18',
  priceIncludesIgv: true,
  unitId: '',
  minStock: '0',
  initialStock: '0',
  initialStockReason: '',
  isActive: true,
  priceChangeReason: '',
};

function parsePresentationVolume(
  minRaw: string,
  percentRaw: string,
): { minQuantity: number | null; percent: number | null } {
  const min = minRaw.trim();
  const pct = percentRaw.trim();
  if ((min === '') !== (pct === '')) {
    throw new Error('Indica la cantidad minima y el porcentaje del descuento por volumen.');
  }
  if (min === '') return { minQuantity: null, percent: null };
  const minQuantity = Number(min);
  const percent = Number(pct);
  if (!Number.isFinite(minQuantity) || minQuantity <= 0) {
    throw new Error('La cantidad minima del descuento por volumen debe ser mayor a cero.');
  }
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
    throw new Error('El porcentaje del descuento por volumen debe estar entre 0.01 y 100.');
  }
  return { minQuantity, percent };
}

function PresentationManager({
  productId,
  unit,
  presentations,
  onChange,
}: {
  productId: number | null;
  unit: string;
  presentations: ProductPresentationResponse[];
  onChange: (next: ProductPresentationResponse[]) => void;
}): React.JSX.Element {
  const [name, setName] = useState('');
  const [factor, setFactor] = useState('1');
  const [salePrice, setSalePrice] = useState('');
  const [takeawayPrice, setTakeawayPrice] = useState('');
  const [volumeMin, setVolumeMin] = useState('');
  const [volumePercent, setVolumePercent] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editFactor, setEditFactor] = useState('1');
  const [editPrice, setEditPrice] = useState('');
  const [editTakeaway, setEditTakeaway] = useState('');
  const [editVolumeMin, setEditVolumeMin] = useState('');
  const [editVolumePercent, setEditVolumePercent] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const create = async (): Promise<void> => {
    const trimmed = name.trim();
    const numericFactor = Number(factor);
    const numericPrice = Number(salePrice);
    const numericTakeaway = takeawayPrice.trim() === '' ? undefined : Number(takeawayPrice);
    if (trimmed.length < 2) {
      toast.error('El nombre de la presentacion es obligatorio.');
      return;
    }
    if (!Number.isFinite(numericFactor) || numericFactor <= 0) {
      toast.error('El factor debe ser mayor a cero.');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      toast.error('Ingresa un precio valido.');
      return;
    }
    if (numericTakeaway !== undefined && (!Number.isFinite(numericTakeaway) || numericTakeaway < 0)) {
      toast.error('Ingresa un precio para llevar valido.');
      return;
    }
    let volume: { minQuantity: number | null; percent: number | null };
    try {
      volume = parsePresentationVolume(volumeMin, volumePercent);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Descuento por volumen invalido.');
      return;
    }
    if (productId === null) {
      if (
        presentations.some(
          (presentation) => presentation.name.trim().toLowerCase() === trimmed.toLowerCase(),
        )
      ) {
        toast.error('Ya existe una presentacion con ese nombre.');
        return;
      }
      const now = new Date().toISOString();
      const effectiveTakeaway = numericTakeaway ?? numericPrice;
      onChange([
        ...presentations,
        {
          id: -(Date.now() + presentations.length),
          productId: 0,
          name: trimmed,
          factor: numericFactor.toFixed(3),
          salePrice: numericPrice.toFixed(2),
          takeawayPrice: effectiveTakeaway.toFixed(2),
          volumeDiscountMinQuantity:
            volume.minQuantity === null ? null : volume.minQuantity.toFixed(3),
          volumeDiscountPercent:
            volume.percent === null ? null : volume.percent.toFixed(2),
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      setName('');
      setFactor('1');
      setSalePrice('');
      setTakeawayPrice('');
      setVolumeMin('');
      setVolumePercent('');
      toast.success('Presentacion agregada');
      return;
    }
    setBusy('new');
    try {
      const created = await api<ProductPresentationResponse>(
        `/productos/${productId}/presentaciones`,
        {
          method: 'POST',
          body: {
            name: trimmed,
            factor: numericFactor,
            salePrice: numericPrice,
            ...(numericTakeaway !== undefined ? { takeawayPrice: numericTakeaway } : {}),
            volumeDiscountMinQuantity: volume.minQuantity,
            volumeDiscountPercent: volume.percent,
          },
          idem: newIdempotencyKey(),
        },
      );
      onChange([...presentations, created]);
      setName('');
      setFactor('1');
      setSalePrice('');
      setTakeawayPrice('');
      setVolumeMin('');
      setVolumePercent('');
      toast.success('Presentacion agregada');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (presentation: ProductPresentationResponse): void => {
    setEditingId(presentation.id);
    setEditName(presentation.name);
    setEditFactor(String(Number(presentation.factor)));
    setEditPrice(presentation.salePrice);
    setEditTakeaway(presentation.takeawayPrice);
    setEditVolumeMin(
      presentation.volumeDiscountMinQuantity
        ? formatQty(presentation.volumeDiscountMinQuantity)
        : '',
    );
    setEditVolumePercent(presentation.volumeDiscountPercent ?? '');
  };

  const saveEdit = async (presentation: ProductPresentationResponse): Promise<void> => {
    const trimmed = editName.trim();
    const numericFactor = Number(editFactor);
    const numericPrice = Number(editPrice);
    const numericTakeaway = editTakeaway.trim() === '' ? undefined : Number(editTakeaway);
    if (trimmed.length < 2) {
      toast.error('El nombre de la presentacion es obligatorio.');
      return;
    }
    if (!Number.isFinite(numericFactor) || numericFactor <= 0) {
      toast.error('El factor debe ser mayor a cero.');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      toast.error('Ingresa un precio valido.');
      return;
    }
    if (numericTakeaway !== undefined && (!Number.isFinite(numericTakeaway) || numericTakeaway < 0)) {
      toast.error('Ingresa un precio para llevar valido.');
      return;
    }
    let editVolume: { minQuantity: number | null; percent: number | null };
    try {
      editVolume = parsePresentationVolume(editVolumeMin, editVolumePercent);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Descuento por volumen invalido.');
      return;
    }
    if (productId === null) {
      if (
        presentations.some(
          (item) =>
            item.id !== presentation.id &&
            item.name.trim().toLowerCase() === trimmed.toLowerCase(),
        )
      ) {
        toast.error('Ya existe una presentacion con ese nombre.');
        return;
      }
      const now = new Date().toISOString();
      const effectiveTakeaway = numericTakeaway ?? numericPrice;
      onChange(
        presentations.map((item) =>
          item.id === presentation.id
            ? {
                ...item,
                name: trimmed,
                factor: numericFactor.toFixed(3),
                salePrice: numericPrice.toFixed(2),
                takeawayPrice: effectiveTakeaway.toFixed(2),
                volumeDiscountMinQuantity:
                  editVolume.minQuantity === null ? null : editVolume.minQuantity.toFixed(3),
                volumeDiscountPercent:
                  editVolume.percent === null ? null : editVolume.percent.toFixed(2),
                updatedAt: now,
              }
            : item,
        ),
      );
      setEditingId(null);
      toast.success('Presentacion actualizada');
      return;
    }
    setBusy(`edit-${presentation.id}`);
    try {
      const updated = await api<ProductPresentationResponse>(
        `/productos/${productId}/presentaciones/${presentation.id}`,
        {
          method: 'PATCH',
          body: {
            name: trimmed,
            factor: numericFactor,
            salePrice: numericPrice,
            ...(numericTakeaway !== undefined ? { takeawayPrice: numericTakeaway } : {}),
            volumeDiscountMinQuantity: editVolume.minQuantity,
            volumeDiscountPercent: editVolume.percent,
          },
          idem: newIdempotencyKey(),
        },
      );
      onChange(presentations.map((item) => (item.id === updated.id ? updated : item)));
      setEditingId(null);
      toast.success('Presentacion actualizada');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const toggleActive = async (presentation: ProductPresentationResponse): Promise<void> => {
    if (productId === null) {
      onChange(presentations.filter((item) => item.id !== presentation.id));
      return;
    }
    setBusy(`toggle-${presentation.id}`);
    try {
      const updated = await api<ProductPresentationResponse>(
        `/productos/${productId}/presentaciones/${presentation.id}`,
        {
          method: 'PATCH',
          body: { isActive: !presentation.isActive },
          idem: newIdempotencyKey(),
        },
      );
      onChange(presentations.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(updated.isActive ? 'Presentacion activada' : 'Presentacion desactivada');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-canvas/40 p-3.5 sm:col-span-2">
      <div className="mb-2">
        <h3 className="text-sm font-semibold text-ink">Presentaciones</h3>
        <p className="mt-0.5 text-[11px] text-muted">
          Six Pack, Docena, etc. Factor en unidad base, precio y descuento por volumen propios.
        </p>
      </div>
      {presentations.length > 0 ? (
        <ul className="mb-3 space-y-1.5">
          {presentations.map((presentation) => {
            const editing = editingId === presentation.id;
            return (
              <li
                key={presentation.id}
                className="rounded-lg border border-line bg-surface px-3 py-2"
              >
                {editing ? (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <Input
                      aria-label="Nombre de la presentacion"
                      placeholder="Nombre"
                      value={editName}
                      maxLength={60}
                      onChange={(event) => setEditName(event.target.value)}
                    />
                    <Input
                      aria-label="Factor de unidades"
                      type="number"
                      step="0.001"
                      min="0.001"
                      placeholder="Factor"
                      value={editFactor}
                      onChange={(event) => setEditFactor(event.target.value)}
                    />
                    <Input
                      aria-label="Precio de la presentacion"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="Local S/"
                      value={editPrice}
                      onChange={(event) => setEditPrice(event.target.value)}
                    />
                    <Input
                      aria-label="Precio para llevar de la presentacion"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="Llevar S/"
                      value={editTakeaway}
                      onChange={(event) => setEditTakeaway(event.target.value)}
                    />
                    <Input
                      aria-label="Cantidad minima para descuento por volumen"
                      type="number"
                      step="0.001"
                      min="0"
                      placeholder="Desde unidades"
                      value={editVolumeMin}
                      onChange={(event) => setEditVolumeMin(event.target.value)}
                    />
                    <Input
                      aria-label="Porcentaje de descuento por volumen"
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="% volumen"
                      value={editVolumePercent}
                      onChange={(event) => setEditVolumePercent(event.target.value)}
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        loading={busy === `edit-${presentation.id}`}
                        onClick={() => void saveEdit(presentation)}
                      >
                        Guardar
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingId(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink">
                        {presentation.name}
                        <Badge tone={presentation.isActive ? 'success' : 'neutral'}>
                          {presentation.isActive ? 'Activa' : 'Inactiva'}
                        </Badge>
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        1 {presentation.name} = {presentation.factor} {unit} · Local S/{' '}
                        {presentation.salePrice} · Llevar S/ {presentation.takeawayPrice}
                        {presentation.volumeDiscountMinQuantity &&
                        presentation.volumeDiscountPercent
                          ? ` · Desde ${formatQty(presentation.volumeDiscountMinQuantity)} ${presentation.name}: -${presentation.volumeDiscountPercent}%`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => startEdit(presentation)}
                      >
                        Editar
                      </Button>
                      <Button
                        variant={productId === null || presentation.isActive ? 'ghost' : 'secondary'}
                        size="sm"
                        loading={busy === `toggle-${presentation.id}`}
                        onClick={() => void toggleActive(presentation)}
                      >
                        {productId === null
                          ? 'Quitar'
                          : presentation.isActive
                            ? 'Desactivar'
                            : 'Activar'}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mb-3 text-xs text-muted">
          Solo unidad base.
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Input
          aria-label="Nombre de nueva presentacion"
          placeholder="Ej. Six Pack"
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          aria-label="Factor de nueva presentacion"
          type="number"
          step="0.001"
          min="0.001"
          placeholder="Factor"
          value={factor}
          onChange={(event) => setFactor(event.target.value)}
        />
        <Input
          aria-label="Precio de nueva presentacion"
          type="number"
          step="0.01"
          min="0"
          placeholder="Local S/"
          value={salePrice}
          onChange={(event) => setSalePrice(event.target.value)}
        />
        <Input
          aria-label="Precio para llevar de nueva presentacion"
          type="number"
          step="0.01"
          min="0"
          placeholder="Llevar S/"
          value={takeawayPrice}
          onChange={(event) => setTakeawayPrice(event.target.value)}
        />
        <Input
          aria-label="Cantidad minima para descuento por volumen"
          type="number"
          step="0.001"
          min="0"
          placeholder="Desde unidades"
          value={volumeMin}
          onChange={(event) => setVolumeMin(event.target.value)}
        />
        <Input
          aria-label="Porcentaje de descuento por volumen"
          type="number"
          step="0.01"
          min="0"
          max="100"
          placeholder="% volumen"
          value={volumePercent}
          onChange={(event) => setVolumePercent(event.target.value)}
        />
        <Button
          variant="secondary"
          size="sm"
          loading={busy === 'new'}
          onClick={() => void create()}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Agregar
        </Button>
      </div>
    </div>
  );
}

export function ProductsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const userSettings = useAuthStore((state) => state.user?.settings);
  const defaultTaxRate = userSettings?.taxRate
    ? String(Number(userSettings.taxRate))
    : '18';
  const defaultTaxAffectation: TaxAffectation = userSettings?.defaultTaxAffectation ?? 'EXONERADO';
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [editing, setEditing] = useState<ProductResponse | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [draftPresentations, setDraftPresentations] = useState<ProductPresentationResponse[]>([]);
  const [draftOptionGroups, setDraftOptionGroups] = useState<OptionGroupDraft[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [imageCrop, setImageCrop] = useState<ImageCropRect | null>(null);
  const canEditPhoto = can(PERMISSIONS.inventario.productos.editar);

  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const listParams = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (debouncedSearch) listParams.set('search', debouncedSearch);
  if (categoryFilter) listParams.set('categoryId', categoryFilter);
  if (areaFilter) listParams.set('areaId', areaFilter);
  if (statusFilter) listParams.set('isActive', statusFilter);

  const productsQuery = useQuery({
    queryKey: [
      'products',
      debouncedSearch,
      categoryFilter,
      areaFilter,
      statusFilter,
      page,
      pageSize,
    ],
    queryFn: () => api<ProductListResponse>(`/productos?${listParams.toString()}`),
  });
  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categorias'],
    queryFn: () => api<CategoryResponse[]>('/categorias?isActive=true'),
    enabled: can(PERMISSIONS.inventario.categorias.ver),
  });
  const brandsQuery = useQuery({
    queryKey: ['catalog', 'marcas'],
    queryFn: () => api<BrandResponse[]>('/marcas?isActive=true'),
    enabled: can(PERMISSIONS.inventario.marcas.ver),
  });
  const areasQuery = useQuery({
    queryKey: ['catalog', 'areas'],
    queryFn: () => api<AreaResponse[]>('/areas'),
  });
  const unitsQuery = useQuery({
    queryKey: ['catalog', 'unidades'],
    queryFn: () => api<UnitResponse[]>('/unidades'),
  });

  const update = <K extends keyof ProductForm>(key: K, value: ProductForm[K]): void =>
    setForm((current) => ({ ...current, [key]: value }));

  const updateAffectation = (next: TaxAffectation): void => {
    setForm((current) => ({
      ...current,
      taxAffectation: next,
      taxRate:
        next === 'GRAVADO'
          ? Number(current.taxRate) > 0
            ? current.taxRate
            : defaultTaxRate
          : '0',
      priceIncludesIgv: next === 'GRAVADO' ? current.priceIncludesIgv : false,
      salePrice: next === 'GRATUITO' ? '0' : current.salePrice,
      takeawayPrice: next === 'GRATUITO' ? '0' : current.takeawayPrice,
      ...(next === 'GRATUITO'
        ? { volumeDiscountMinQuantity: '', volumeDiscountPercent: '' }
        : {}),
    }));
  };

  const openCreate = (): void => {
    const firstCategory = categoriesQuery.data?.[0];
    const units = unitsQuery.data ?? [];
    const defaultUnit =
      units.find((unit) => unit.isActive && unit.abbreviation === 'UND') ??
      units.find((unit) => unit.isActive);
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      taxRate: defaultTaxAffectation === 'GRAVADO' ? defaultTaxRate : '0',
      taxAffectation: defaultTaxAffectation,
      categoryId: firstCategory ? String(firstCategory.id) : '',
      areaId: areasQuery.data?.find((area) => area.isActive)
        ? String(areasQuery.data.find((area) => area.isActive)!.id)
        : '',
      unitId: defaultUnit ? String(defaultUnit.id) : '',
    });
    setImagePreview(null);
    setImageDataUrl(null);
    setImageCrop(null);
    setImageRemoved(false);
    setCropFile(null);
    setDraftPresentations([]);
    setDraftOptionGroups([]);
    setShowAdvanced(false);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (product: ProductResponse): void => {
    setEditing(product);
    setForm({
      name: product.name.toUpperCase(),
      categoryId: String(product.categoryId),
      brandId: product.brandId ? String(product.brandId) : '',
      areaId: String(product.area.id),
      taxAffectation: product.taxAffectation,
      salePrice: product.salePrice,
      takeawayPrice: product.takeawayPrice,
      volumeDiscountMinQuantity: product.volumeDiscountMinQuantity
        ? formatQty(product.volumeDiscountMinQuantity)
        : '',
      volumeDiscountPercent: product.volumeDiscountPercent ?? '',
      cost: product.cost,
      taxRate: product.taxRate,
      priceIncludesIgv: product.priceIncludesIgv,
      unitId: String(product.unitId),
      minStock: product.stock.minStock,
      initialStock: '0',
      initialStockReason: '',
      isActive: product.isActive,
      priceChangeReason: '',
    });
    setImagePreview(product.imageUrl);
    setImageDataUrl(null);
    setImageCrop(null);
    setImageRemoved(false);
    setCropFile(null);
    setDraftOptionGroups(
      (product.optionGroups ?? []).map((group) => ({
        name: group.name,
        required: group.required,
        multiple: group.multiple,
        options: group.options.map((option) => ({
          name: option.name,
          priceDelta: option.priceDelta,
        })),
      })),
    );
    setFormError(null);
    setDialogOpen(true);
  };

  const onPickImage = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setFormError('La foto debe ser una imagen PNG, JPG, WebP o GIF.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('La foto supera el tamaño máximo permitido (5 MB).');
      return;
    }
    setFormError(null);
    setCropFile(file);
  };

  const clearImage = (): void => {
    setImagePreview(null);
    setImageDataUrl(null);
    setImageCrop(null);
    setImageRemoved(Boolean(editing?.imageUrl));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const taxAffectation = form.taxAffectation;
      const isGravado = taxAffectation === 'GRAVADO';
      const salePrice = taxAffectation === 'GRATUITO' ? 0 : Number(form.salePrice);
      const takeawayPrice =
        taxAffectation === 'GRATUITO'
          ? 0
          : form.takeawayPrice.trim() === ''
            ? undefined
            : Number(form.takeawayPrice);
      const cost = Number(form.cost);
      const taxRate = isGravado ? Number(form.taxRate) : 0;
      const volumeMinRaw = form.volumeDiscountMinQuantity.trim();
      const volumePercentRaw = form.volumeDiscountPercent.trim();
      let volumeDiscountMinQuantity: number | null = null;
      let volumeDiscountPercent: number | null = null;
      if (taxAffectation !== 'GRATUITO') {
        if ((volumeMinRaw === '') !== (volumePercentRaw === '')) {
          throw new Error(
            'Indica la cantidad minima y el porcentaje del descuento por volumen.',
          );
        }
        if (volumeMinRaw !== '' && volumePercentRaw !== '') {
          volumeDiscountMinQuantity = Number(volumeMinRaw);
          volumeDiscountPercent = Number(volumePercentRaw);
          if (
            !Number.isFinite(volumeDiscountMinQuantity) ||
            volumeDiscountMinQuantity <= 0
          ) {
            throw new Error('La cantidad minima del descuento por volumen debe ser mayor a cero.');
          }
          if (
            !Number.isFinite(volumeDiscountPercent) ||
            volumeDiscountPercent <= 0 ||
            volumeDiscountPercent > 100
          ) {
            throw new Error('El porcentaje del descuento por volumen debe estar entre 0.01 y 100.');
          }
        }
      }
      const minStock = Number(form.minStock);
      const initialStock = Number(form.initialStock);
      const categoryId = Number(form.categoryId);
      const areaId = Number(form.areaId);
      const unitId = Number(form.unitId);
      const priceIncludesIgv = isGravado ? form.priceIncludesIgv : false;
      if (form.name.trim().length < 2) throw new Error('El nombre es obligatorio.');
      if (!Number.isInteger(categoryId) || categoryId <= 0) throw new Error('Selecciona una categoría.');
      if (taxAffectation !== 'GRATUITO' && (!Number.isFinite(salePrice) || salePrice < 0)) {
        throw new Error('Ingresa un precio de venta válido.');
      }
      if (
        taxAffectation !== 'GRATUITO' &&
        takeawayPrice !== undefined &&
        (!Number.isFinite(takeawayPrice) || takeawayPrice < 0)
      ) {
        throw new Error('Ingresa un precio para llevar valido.');
      }
      if (!Number.isFinite(cost) || cost < 0) throw new Error('Ingresa un costo válido.');
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error('IGV inválido.');
      if (!Number.isInteger(areaId) || areaId <= 0) throw new Error('Selecciona un área de preparación.');
      if (!Number.isInteger(unitId) || unitId <= 0) throw new Error('Selecciona una unidad de medida.');
      if (!Number.isFinite(minStock) || minStock < 0) throw new Error('Stock mínimo inválido.');
      if (!editing && (!Number.isFinite(initialStock) || initialStock < 0)) throw new Error('Stock inicial inválido.');

      const optionGroups = draftOptionGroups.map((group) => {
        const name = group.name.trim();
        if (!name) throw new Error('Cada grupo de opciones necesita un nombre.');
        if (group.options.length === 0) {
          throw new Error(`El grupo "${name}" necesita al menos una opción.`);
        }
        const options = group.options.map((option) => {
          const optionName = option.name.trim();
          const priceDelta = Number(option.priceDelta);
          if (!optionName) {
            throw new Error(`Cada opción del grupo "${name}" necesita un nombre.`);
          }
          if (!Number.isFinite(priceDelta) || priceDelta < 0) {
            throw new Error(`El precio adicional de "${optionName}" debe ser válido.`);
          }
          return { name: optionName, priceDelta };
        });
        return { name, required: group.required, multiple: group.multiple, options };
      });

      let product: ProductResponse;
      if (editing) {
        const payload: Record<string, unknown> = {
          name: form.name.trim().toUpperCase(),
          categoryId,
          brandId: form.brandId ? Number(form.brandId) : null,
          areaId,
          taxAffectation,
          salePrice,
          ...(takeawayPrice !== undefined ? { takeawayPrice } : {}),
          volumeDiscountMinQuantity,
          volumeDiscountPercent,
          cost,
          taxRate,
          priceIncludesIgv,
          unitId,
          minStock,
          isActive: form.isActive,
          optionGroups,
        };
        if (form.priceChangeReason.trim()) payload.priceChangeReason = form.priceChangeReason.trim();
        product = await api<ProductResponse>(`/productos/${editing.id}`, {
          method: 'PATCH',
          body: payload,
          idem: newIdempotencyKey(),
        });
      } else {
        product = await api<ProductResponse>('/productos', {
          method: 'POST',
          body: {
            name: form.name.trim().toUpperCase(),
            categoryId,
            brandId: form.brandId ? Number(form.brandId) : null,
            areaId,
            taxAffectation,
            salePrice,
            ...(takeawayPrice !== undefined ? { takeawayPrice } : {}),
            volumeDiscountMinQuantity,
            volumeDiscountPercent,
            cost,
            taxRate,
            priceIncludesIgv,
            unitId,
            minStock,
            initialStock,
            optionGroups,
            ...(initialStock > 0 && form.initialStockReason.trim()
              ? { initialStockReason: form.initialStockReason.trim() }
              : {}),
            ...(canEditPhoto && draftPresentations.length > 0
              ? {
                  presentations: draftPresentations.map((presentation) => ({
                    name: presentation.name,
                    factor: Number(presentation.factor),
                    salePrice: Number(presentation.salePrice),
                    takeawayPrice: Number(presentation.takeawayPrice),
                  })),
                }
              : {}),
          },
          idem: newIdempotencyKey(),
        });
      }
      if (canEditPhoto && imageDataUrl) {
        product = await api<ProductResponse>(`/productos/${product.id}/imagen`, {
          method: 'POST',
          body: { dataUrl: imageDataUrl, ...(imageCrop ? { crop: imageCrop } : {}) },
          idem: newIdempotencyKey(),
        });
      } else if (canEditPhoto && imageRemoved && editing?.imageUrl) {
        product = await api<ProductResponse>(`/productos/${product.id}/imagen`, {
          method: 'DELETE',
          idem: newIdempotencyKey(),
        });
      }
      return product;
    },
    onSuccess: () => {
      toast.success(editing ? 'Producto actualizado' : 'Producto creado');
      setDialogOpen(false);
      setImagePreview(null);
      setImageDataUrl(null);
      setImageCrop(null);
      setImageRemoved(false);
      setDraftPresentations([]);
      setDraftOptionGroups([]);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const removeMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/productos/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Producto desactivado');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const products = productsQuery.data?.items ?? [];
  const total = productsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const hasFilters = Boolean(search.trim() || categoryFilter || areaFilter || statusFilter);
  const canCreate = can(PERMISSIONS.inventario.productos.crear);
  const categories = categoriesQuery.data ?? [];

  const clearFilters = (): void => {
    setSearch('');
    setCategoryFilter('');
    setAreaFilter('');
    setStatusFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Productos"
        subtitle="Carta, precios y stock del local."
        actions={
          canCreate ? (
            <Button onClick={openCreate} disabled={categories.length === 0}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo producto
            </Button>
          ) : null
        }
      />
      {canCreate && categoriesQuery.data && categories.length === 0 ? (
        <p className="mb-3 text-xs text-amber-300">
          Primero crea una categoría en «Catálogo» para poder agregar productos.
        </p>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:gap-3">
          <div className="relative w-full sm:min-w-[12rem] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label="Buscar productos"
              placeholder="Buscar por nombre, SKU o código…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-52">
            <Combobox
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(next) => {
                setCategoryFilter(next);
                setPage(1);
              }}
              placeholder="Todas las categorías"
              searchPlaceholder="Buscar categoría…"
              options={[
                { value: '', label: 'Todas las categorías' },
                ...categories.map((category) => ({
                  value: String(category.id),
                  label: category.name,
                })),
              ]}
            />
          </div>


          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpiar
            </Button>
          ) : null}
        </div>
        <CollapsibleSection title="Más filtros" description="Área y estado" className="mt-3 bg-canvas/30">
          <div className="grid gap-3 sm:grid-cols-2">
                <div className="w-full sm:w-40">
                  <Select
                    aria-label="Filtrar por área"
                    className="h-10"
                    value={areaFilter}
                    onChange={(event) => {
                      setAreaFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">Todas las áreas</option>
                    {(areasQuery.data ?? []).map((area) => (
                      <option key={area.id} value={area.id}>
                        {area.name}
                        {area.isActive ? '' : ' (inactiva)'}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-32">
                  <Select
                    aria-label="Filtrar por estado"
                    className="h-10"
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">Todos</option>
                    <option value="true">Activos</option>
                    <option value="false">Inactivos</option>
                  </Select>
                </div>
          </div>
        </CollapsibleSection>
      </Card>

      {productsQuery.isLoading ? <LoadingBlock /> : null}
      {productsQuery.isError ? (
        <ErrorState
          message={errorMessage(productsQuery.error)}
          onRetry={() => void productsQuery.refetch()}
        />
      ) : null}
      {productsQuery.data && products.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin productos con esos filtros' : 'Sin productos'}
          description={
            hasFilters
              ? 'Prueba con otro término o limpia los filtros.'
              : 'Crea tu primer producto para empezar a vender.'
          }
          action={
            !hasFilters && canCreate ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo producto
              </Button>
            ) : null
          }
        />
      ) : null}

      {products.length > 0 ? (
        <div
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
          data-tour="products-list"
        >
          {products.map((product) => (
            <Card key={product.id} className="flex flex-col p-4">
              <div className="flex items-start gap-3">
                {product.imageUrl ? (
                  <img
                    src={product.imageUrl}
                    alt=""
                    loading="lazy"
                    className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover"
                  />
                ) : (
                  <span
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-panel font-display text-lg font-semibold text-ink"
                    aria-hidden="true"
                  >
                    {(product.name.trim().slice(0, 1) || 'P').toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="truncate font-medium text-ink" title={product.name}>
                      {product.name}
                    </h2>
                    <Badge tone={product.isActive ? 'success' : 'neutral'}>
                      {product.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {product.category.name}
                    {product.brand ? ` · ${product.brand.name}` : ''}
                    {product.sku ? ` · ${product.sku}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone="info">{product.area.name}</Badge>
                    {product.taxAffectation !== 'GRAVADO' ? (
                      <Badge tone="neutral">{TAX_AFFECTATION_SHORT[product.taxAffectation]}</Badge>
                    ) : null}
                    {product.volumeDiscountPercent && product.volumeDiscountMinQuantity ? (
                      <Badge tone="accent">
                        {formatQty(product.volumeDiscountMinQuantity)} {product.unit} o mas: -
                        {product.volumeDiscountPercent}%
                      </Badge>
                    ) : null}
                    {product.stock.lowStock ? (
                      <Badge tone="accent">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        Stock bajo
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-canvas px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Precio</p>
                  <p className="font-mono text-lg font-semibold leading-tight text-ink">
                    S/ {product.salePrice}
                  </p>
                  <p className="text-[10px] text-muted">
                    {product.priceIncludesIgv ? 'IGV incluido' : `+ IGV ${product.taxRate}%`}
                    {product.takeawayPrice !== product.salePrice
                      ? ` · Llevar S/ ${product.takeawayPrice}`
                      : ''}
                  </p>
                </div>
                <div className="rounded-lg bg-canvas px-3 py-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted">Stock</p>
                  <p
                    className={`font-mono text-lg font-semibold leading-tight ${
                      product.stock.lowStock ? 'text-amber-300' : 'text-ink'
                    }`}
                  >
                    {product.stock.quantity}
                    <span className="ml-1 text-[11px] font-normal text-muted">
                      {product.unit}
                    </span>
                  </p>
                  <p className="text-[10px] text-muted">Mín. {product.stock.minStock}</p>
                </div>
              </div>

              <CollapsibleSection title="Ver detalle" className="mt-3 bg-canvas/30">
                {product.presentations.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {product.presentations.map((presentation) => (
                      <Badge
                        key={presentation.id}
                        tone={presentation.isActive ? 'neutral' : 'danger'}
                      >
                        {presentation.name} S/ {presentation.salePrice}{presentation.takeawayPrice !== presentation.salePrice ? ` / Llevar ${presentation.takeawayPrice}` : ''} · {presentation.factor}{' '}
                        {product.unit}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
                  <span>Costo S/ {product.cost}</span>
                  <span className="truncate">{product.description ?? ''}</span>
                </div>


              </CollapsibleSection>

              <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                {can(PERMISSIONS.inventario.productos.editar) ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => openEdit(product)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Editar
                  </Button>
                ) : null}
                {can(PERMISSIONS.inventario.productos.eliminar) && product.isActive ? (
                  <MoreMenu label="Más">
                    <MenuItem
                      danger
                      onClick={() => {
                        if (window.confirm(`¿Desactivar "${product.name}"?`)) {
                          removeMutation.mutate(product.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Desactivar producto
                    </MenuItem>
                  </MoreMenu>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {productsQuery.data && total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Productos por página"
                className="h-8 w-20 py-1 text-xs"
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {[10, 15, 20, 25, 50].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((currentPage) => Math.max(1, currentPage - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((currentPage) => Math.min(totalPages, currentPage + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? `Editar: ${editing.name}` : 'Nuevo producto'}
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Guardar producto
            </Button>
          </>
        }
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas/40 px-3 py-2">
          <p className="text-xs text-muted">
            Completa las opciones simples; el resto queda en opciones avanzadas.
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setShowAdvanced((current) => !current)}
            aria-expanded={showAdvanced}
          >
            {showAdvanced ? 'Ocultar opciones avanzadas' : 'Opciones avanzadas'}
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" htmlFor="prod-name" className="sm:col-span-2">
            <Input
              id="prod-name"
              value={form.name}
              onChange={(e) => update('name', e.target.value.toUpperCase())}
            />
          </Field>
          {canEditPhoto ? (
            <Field label="Foto del producto (opcional)" className="sm:col-span-2">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-panel text-muted">
                  {imagePreview ? (
                    <img
                      src={imagePreview}
                      alt="Vista previa de la foto del producto"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Upload className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-[10rem] flex-1 space-y-1.5">
                  <input
                    ref={fileInputRef}
                    id="prod-image-file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={onPickImage}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      {imagePreview ? 'Cambiar foto' : 'Subir foto'}
                    </Button>
                    {imagePreview ? (
                      <Button type="button" variant="ghost" size="sm" onClick={clearImage}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Quitar
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-muted">PNG, JPG, WebP o GIF. Máximo 5 MB.</p>
                </div>
              </div>
            </Field>
          ) : null}
          <Field label="Categoría" htmlFor="prod-category">
            <CatalogQuickSelect
              id="prod-category"
              value={form.categoryId}
              onChange={(next) => update('categoryId', next)}
              items={categoriesQuery.data ?? []}
              emptyLabel="Selecciona una categoría…"
              searchable
              searchPlaceholder="Buscar categoría…"
              endpoint="categorias"
              queryKey={['catalog', 'categorias']}
              entityLabel="categoría"
              fields={CATEGORY_QUICK_FIELDS}
              editValues={(item) => ({ description: item.description ?? '' })}
              canManage={can(PERMISSIONS.inventario.categorias.gestionar)}
            />
          </Field>
          <Field label="Marca (opcional)" htmlFor="prod-brand">
            <CatalogQuickSelect
              id="prod-brand"
              value={form.brandId}
              onChange={(next) => update('brandId', next)}
              items={brandsQuery.data ?? []}
              emptyLabel="Sin marca"
              searchable
              searchPlaceholder="Buscar marca…"
              endpoint="marcas"
              queryKey={['catalog', 'marcas']}
              entityLabel="marca"
              canManage={can(PERMISSIONS.inventario.marcas.gestionar)}
            />
          </Field>
          <Field label="Área de preparación" htmlFor="prod-area">
            <CatalogQuickSelect
              id="prod-area"
              value={form.areaId}
              onChange={(next) => update('areaId', next)}
              items={areasQuery.data ?? []}
              emptyLabel="Selecciona un área…"
              endpoint="areas"
              queryKey={['catalog', 'areas']}
              entityLabel="área de preparación"
              fields={AREA_QUICK_FIELDS}
              editValues={(item) => ({ color: item.color })}
              canManage={can(PERMISSIONS.inventario.areas.gestionar)}
            />
          </Field>
          <Field label="Unidad de medida" htmlFor="prod-unit">
            <CatalogQuickSelect
              id="prod-unit"
              value={form.unitId}
              onChange={(next) => update('unitId', next)}
              items={unitsQuery.data ?? []}
              emptyLabel="Selecciona una unidad…"
              endpoint="unidades"
              queryKey={['catalog', 'unidades']}
              entityLabel="unidad de medida"
              fields={UNIT_QUICK_FIELDS}
              editValues={(item) => ({ abbreviation: item.abbreviation })}
              optionLabel={(item) => `${item.name} (${item.abbreviation})`}
              canManage={can(PERMISSIONS.inventario.unidades.gestionar)}
            />
          </Field>
          <Field label="Afectación del IGV" htmlFor="prod-tax-affectation">
            <Select
              id="prod-tax-affectation"
              value={form.taxAffectation}
              onChange={(event) => updateAffectation(event.target.value as TaxAffectation)}
            >
              {(Object.keys(TAX_AFFECTATION_LABEL) as TaxAffectation[]).map((value) => (
                <option key={value} value={value}>
                  {TAX_AFFECTATION_LABEL[value]}
                </option>
              ))}
            </Select>
            <p className="text-[11px] text-muted">
              {form.taxAffectation === 'GRAVADO'
                ? 'Se calcula IGV según la tasa y si el precio lo incluye.'
                : form.taxAffectation === 'GRATUITO'
                  ? 'Producto de cortesía: precio S/ 0.00, no suma al total.'
                  : form.taxAffectation === 'EXONERADO'
                    ? 'No se le agrega IGV; el precio de venta es final.'
                    : 'El precio de venta es final; no se agrega IGV (IGV S/ 0.00).'}
            </p>
          </Field>
          <Field label="Precio de venta local (S/)" htmlFor="prod-price">
            <Input
              id="prod-price"
              type="number"
              step="0.01"
              min="0"
              disabled={form.taxAffectation === 'GRATUITO'}
              value={form.taxAffectation === 'GRATUITO' ? '0' : form.salePrice}
              onChange={(e) => update('salePrice', e.target.value)}
            />
          </Field>
          <Field label="Precio de venta para llevar (S/)" htmlFor="prod-takeaway-price">
            <Input
              id="prod-takeaway-price"
              type="number"
              step="0.01"
              min="0"
              placeholder="Igual al local"
              disabled={form.taxAffectation === 'GRATUITO'}
              value={form.taxAffectation === 'GRATUITO' ? '0' : form.takeawayPrice}
              onChange={(e) => update('takeawayPrice', e.target.value)}
            />
          </Field>
          <Field label="Precio costo (S/)" htmlFor="prod-cost">
            <Input
              id="prod-cost"
              type="number"
              step="0.01"
              min="0"
              value={form.cost}
              onChange={(e) => update('cost', e.target.value)}
            />
          </Field>
<div className={cn('contents', !showAdvanced && 'hidden')}>
          <Field
            label="Descuento por volumen: desde (unidad base)"
            htmlFor="prod-volume-min"
          >
            <Input
              id="prod-volume-min"
              type="number"
              step="0.001"
              min="0"
              placeholder="Ej. 6"
              disabled={form.taxAffectation === 'GRATUITO'}
              value={form.volumeDiscountMinQuantity}
              onChange={(e) => update('volumeDiscountMinQuantity', e.target.value)}
            />
            <p className="text-[11px] text-muted">
              Desde esta cantidad de unidades base se aplica el % automaticamente.
            </p>
          </Field>
          <Field label="Descuento por volumen (%)" htmlFor="prod-volume-percent">
            <Input
              id="prod-volume-percent"
              type="number"
              step="0.01"
              min="0"
              max="100"
              placeholder="Ej. 10"
              disabled={form.taxAffectation === 'GRATUITO'}
              value={form.volumeDiscountPercent}
              onChange={(e) => update('volumeDiscountPercent', e.target.value)}
            />
            <p className="text-[11px] text-muted">
              Deja ambos campos vacios para desactivarlo.
            </p>
          </Field>
          {form.taxAffectation === 'GRAVADO' ? (
            <>
              <Field label="Tasa total de impuestos (%)" htmlFor="prod-tax">
                <Input
                  id="prod-tax"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={form.taxRate}
                  onChange={(e) => update('taxRate', e.target.value)}
                />
                <p className="text-[11px] text-muted">
                  Incluye IGV + IPM: 18 general, 10.5 restaurantes MYPE 2026.
                </p>
              </Field>
              <label className="flex items-center gap-2 pt-4 text-sm text-ink">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={form.priceIncludesIgv}
                  onChange={(e) => update('priceIncludesIgv', e.target.checked)}
                />
                El precio incluye IGV
              </label>
            </>
          ) : null}
</div>
          <Field label="Stock mínimo (local)" htmlFor="prod-min">
            <Input
              id="prod-min"
              type="number"
              step="0.001"
              min="0"
              value={form.minStock}
              onChange={(e) => update('minStock', e.target.value)}
            />
          </Field>
          {!editing ? (
            <>
              <Field label="Stock inicial (local)" htmlFor="prod-initial">
                <Input
                  id="prod-initial"
                  type="number"
                  step="0.001"
                  min="0"
                  value={form.initialStock}
                  onChange={(e) => update('initialStock', e.target.value)}
                />
              </Field>
              <Field label="Motivo del stock inicial" htmlFor="prod-initial-reason" className="sm:col-span-2">
                <Input
                  id="prod-initial-reason"
                  placeholder="Conteo inicial"
                  value={form.initialStockReason}
                  onChange={(e) => update('initialStockReason', e.target.value)}
                />
              </Field>
            </>
          ) : null}
          {showAdvanced ? (
            <>
          {editing ? (
            <>
              <Field label="Motivo del cambio de precio (opcional)" htmlFor="prod-price-reason">
                <Input
                  id="prod-price-reason"
                  value={form.priceChangeReason}
                  onChange={(e) => update('priceChangeReason', e.target.value)}
                />
              </Field>
              <label className="flex items-center gap-2 pt-4 text-sm text-ink">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={form.isActive}
                  onChange={(e) => update('isActive', e.target.checked)}
                />
                Producto activo
              </label>
            </>
          ) : null}
          <ProductOptionsEditor
            value={draftOptionGroups}
            onChange={setDraftOptionGroups}
          />
          {editing ? (
            canEditPhoto ? (
              <PresentationManager
                key={editing.id}
                productId={editing.id}
                unit={editing.unit}
                presentations={editing.presentations}
                onChange={(next) => {
                  setEditing((current) =>
                    current ? { ...current, presentations: next } : current,
                  );
                  void queryClient.invalidateQueries({ queryKey: ['products'] });
                }}
              />
            ) : null
          ) : canEditPhoto ? (
            <PresentationManager
              productId={null}
              unit={
                unitsQuery.data?.find((unitItem) => String(unitItem.id) === form.unitId)
                  ?.abbreviation ?? 'UND'
              }
              presentations={draftPresentations}
              onChange={setDraftPresentations}
            />
          ) : null}
            </>
          ) : null}
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>

      <ImageCropDialog
        open={cropFile !== null}
        file={cropFile}
        title="Ajustar foto del producto"
        description="Recorta en cuadrado y centra el producto. La API la guardara en 800 × 800 px."
        aspect={1}
        outputWidth={800}
        outputHeight={800}
        onCancel={() => setCropFile(null)}
        onError={(message) => setFormError(message)}
        onConfirm={(dataUrl, crop) => {
          setImagePreview(dataUrl);
          setImageDataUrl(dataUrl);
          setImageCrop(crop);
          setImageRemoved(false);
          setCropFile(null);
          setFormError(null);
        }}
      />
    </div>
  );
}
