import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  Briefcase,
  Package,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  Tags,
  Trash2,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PERMISSIONS, type PermissionKey } from '@vintia/shared';
import { SectionTabs } from '../components/SectionTabs';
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
  Textarea,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { usePermissions } from '../lib/permissions';
import { normalizeSearch } from '../lib/search';
import type {
  AreaResponse,
  BrandResponse,
  CategoryResponse,
  SupplierResponse,
  UnitResponse,
  WorkAreaResponse,
} from '../lib/types';

interface CatalogBase {
  id: number;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface CreateField {
  key: string;
  label: string;
  placeholder?: string;
  maxLength?: number;
  wide?: boolean;
  textarea?: boolean;
  required?: boolean;
  type?: 'text' | 'email' | 'color';
}

function CatalogShell({
  actions,
  children,
  title = 'Catálogo',
  subtitle = 'Categorías, marcas, proveedores, unidades de medida y áreas de preparación del catálogo global.',
  sectionPath = '/inventario/catalogo',
  tourId = 'catalog-content',
}: {
  actions?: ReactNode;
  children: ReactNode;
  title?: string;
  subtitle?: string;
  sectionPath?: string;
  tourId?: string;
}): React.JSX.Element {
  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      <SectionTabs section={sectionPath} />
      <div data-tour={tourId}>{children}</div>
    </div>
  );
}

function CatalogSection<T extends CatalogBase>({
  sectionKey,
  endpoint,
  addLabel,
  dialogTitle,
  dialogDescription,
  viewPermission,
  managePermission,
  createFields,
  messages,
  allowEdit = false,
  editValues,
  itemIcon: ItemIcon,
  searchText,
  renderInfo,
  emptyDescription,
  pageTitle,
  pageSubtitle,
  sectionPath,
  tourId,
  searchLabel,
}: {
  sectionKey: 'categorias' | 'marcas' | 'proveedores' | 'areas' | 'unidades' | 'areas-trabajo';
  endpoint: string;
  addLabel: string;
  dialogTitle: string;
  dialogDescription: string;
  viewPermission: PermissionKey;
  managePermission: PermissionKey;
  createFields: CreateField[];
  messages: { created: string; updated?: string; deactivated: string; reactivated: string };
  allowEdit?: boolean;
  editValues?: (item: T) => Record<string, string>;
  itemIcon: LucideIcon;
  searchText: (item: T) => string;
  renderInfo: (item: T) => ReactNode;
  emptyDescription: string;
  pageTitle?: string;
  pageSubtitle?: string;
  sectionPath?: string;
  tourId?: string;
  searchLabel?: string;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const canView = can(viewPermission);
  const canManage = can(managePermission);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<T | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['catalog', sectionKey],
    queryFn: () => api<T[]>(`/${endpoint}`),
    enabled: canView,
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };

  const uppercaseName = sectionKey !== 'areas-trabajo';

  const saveMutation = useMutation({
    mutationFn: () => {
      setFormError(null);
      const rawName = (values.name ?? '').trim();
      const name = uppercaseName ? rawName.toUpperCase() : rawName;
      if (name.length < 2) throw new Error('El nombre es obligatorio (mínimo 2 caracteres).');
    if (editing) {
      const body: Record<string, unknown> = {};
      for (const field of createFields) {
        const value = (values[field.key] ?? '').trim();
        if (field.required && value.length === 0) {
          throw new Error(`Completa el campo "${field.label}".`);
        }
        if (field.type === 'color') {
          if (value) body[field.key] = value;
        } else if (value) {
          body[field.key] = value;
        } else {
          body[field.key] = null;
        }
      }
      return api<T>(`/${endpoint}/${editing.id}`, {
        method: 'PATCH',
        body: { name, ...body },
        idem: newIdempotencyKey(),
      });
    }
    const body: Record<string, unknown> = { name };
    for (const field of createFields) {
      const value = (values[field.key] ?? '').trim();
      if (field.required && value.length === 0) {
        throw new Error(`Completa el campo "${field.label}".`);
      }
      if (value) body[field.key] = value;
    }
    return api<T>(`/${endpoint}`, {
      method: 'POST',
      body,
      idem: newIdempotencyKey(),
    });
    },
    onSuccess: () => {
      toast.success(editing ? (messages.updated ?? 'Registro actualizado') : messages.created);
      setDialogOpen(false);
      setEditing(null);
      setValues({});
      invalidate();
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/${endpoint}/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success(messages.deactivated);
      invalidate();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const reactivateMutation = useMutation({
    mutationFn: (id: number) =>
      api<T>(`/${endpoint}/${id}`, {
        method: 'PATCH',
        body: { isActive: true },
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success(messages.reactivated);
      invalidate();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (!canView) return <CatalogShell>{null}</CatalogShell>;

  const items = query.data ?? [];
  const activeCount = items.filter((item) => item.isActive).length;
  const inactiveCount = items.length - activeCount;
  const term = normalizeSearch(search.trim());
  const filtered = items.filter((item) => {
    if (statusFilter === 'ACTIVE' && !item.isActive) return false;
    if (statusFilter === 'INACTIVE' && item.isActive) return false;
    if (!term) return true;
    return normalizeSearch(searchText(item)).includes(term);
  });
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const fromRow = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const toRow = Math.min(total, currentPage * pageSize);
  const pageItems = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = Boolean(term || statusFilter);

  const openCreate = (): void => {
    setEditing(null);
    const defaults: Record<string, string> = { name: '' };
    for (const field of createFields) {
      defaults[field.key] = field.type === 'color' ? '#0ea5e9' : '';
    }
    setValues(defaults);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (item: T): void => {
    setEditing(item);
    setValues({ name: item.name, ...(editValues?.(item) ?? {}) });
    setFormError(null);
    setDialogOpen(true);
  };

  const updateValue = (key: string, value: string): void =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <CatalogShell
      title={pageTitle}
      subtitle={pageSubtitle}
      sectionPath={sectionPath}
      tourId={tourId}
      actions={
        <>
          <Button
            variant="secondary"
            size="sm"
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Actualizar
          </Button>
          {canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {addLabel}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-accent sm:h-10 sm:w-10">
            <ItemIcon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Total</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {items.length}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-success)]/10 text-[var(--color-success)] sm:h-10 sm:w-10">
            <ItemIcon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Activos</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {activeCount}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-muted sm:h-10 sm:w-10">
            <ItemIcon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Inactivos</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {inactiveCount}
            </p>
          </div>
        </Card>
      </div>

      <Card className="mb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:gap-3">
          <div className="relative w-full sm:min-w-[12rem] sm:flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label={`Buscar ${searchLabel ?? sectionKey}`}
              placeholder="Buscar por nombre…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-40">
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
              <option value="ACTIVE">Activos</option>
              <option value="INACTIVE">Inactivos</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setStatusFilter('');
                setPage(1);
              }}
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </Card>

      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState
          title="Sin registros"
          description={emptyDescription}
          action={
            canManage ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {addLabel}
              </Button>
            ) : null
          }
        />
      ) : null}
      {query.data && items.length > 0 && filtered.length === 0 ? (
        <EmptyState
          title="Sin resultados"
          description="No hay registros que coincidan con la búsqueda o el filtro."
        />
      ) : null}

      {pageItems.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {pageItems.map((item) => (
            <Card
              key={item.id}
              className={cn('flex flex-col p-4', !item.isActive && 'bg-canvas/40')}
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-base font-semibold',
                    item.isActive
                      ? 'border-line bg-panel text-accent'
                      : 'border-line bg-panel text-muted',
                  )}
                  aria-hidden="true"
                >
                  {(item.name.trim().slice(0, 1) || '?').toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="truncate font-medium text-ink" title={item.name}>
                      {item.name}
                    </h2>
                    <Badge tone={item.isActive ? 'success' : 'neutral'}>
                      {item.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted">{renderInfo(item)}</div>
                </div>
              </div>

              {canManage ? (
                <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                  {allowEdit ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={() => openEdit(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Editar
                    </Button>
                  ) : null}
                  {item.isActive ? (
                    <Button
                      variant="danger"
                      size="sm"
                      className="flex-1"
                      loading={deactivateMutation.isPending}
                      onClick={() => {
                        if (window.confirm(`¿Desactivar "${item.name}"?`)) {
                          deactivateMutation.mutate(item.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Desactivar
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      loading={reactivateMutation.isPending}
                      onClick={() => reactivateMutation.mutate(item.id)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reactivar
                    </Button>
                  )}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      ) : null}

      {total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {currentPage} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label={`${sectionKey} por página`}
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
              disabled={currentPage <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? `Editar: ${editing.name}` : dialogTitle}
        description={dialogDescription}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {editing ? 'Guardar cambios' : 'Guardar'}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" htmlFor={`catalog-${sectionKey}-name`} className="sm:col-span-2">
            <Input
              id={`catalog-${sectionKey}-name`}
              value={uppercaseName ? (values.name ?? '').toUpperCase() : (values.name ?? '')}
              maxLength={120}
              autoFocus
              onChange={(event) =>
                updateValue(
                  'name',
                  uppercaseName ? event.target.value.toUpperCase() : event.target.value,
                )
              }
            />
          </Field>
          {createFields.map((field) => (
            <Field
              key={field.key}
              label={field.label}
              htmlFor={`catalog-${sectionKey}-${field.key}`}
              className={field.wide ? 'sm:col-span-2' : undefined}
            >
              {field.textarea ? (
                <Textarea
                  id={`catalog-${sectionKey}-${field.key}`}
                  value={values[field.key] ?? ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  onChange={(event) => updateValue(field.key, event.target.value)}
                />
              ) : field.type === 'color' ? (
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`Selector de ${field.label.toLowerCase()}`}
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(values[field.key] ?? '')
                        ? (values[field.key] ?? '#0ea5e9')
                        : '#0ea5e9'
                    }
                    onChange={(event) => updateValue(field.key, event.target.value)}
                    className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-canvas p-1"
                  />
                  <Input
                    id={`catalog-${sectionKey}-${field.key}`}
                    value={values[field.key] ?? ''}
                    maxLength={7}
                    placeholder="#0ea5e9"
                    onChange={(event) => updateValue(field.key, event.target.value)}
                  />
                </div>
              ) : (
                <Input
                  id={`catalog-${sectionKey}-${field.key}`}
                  type={field.type ?? 'text'}
                  value={values[field.key] ?? ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  onChange={(event) => updateValue(field.key, event.target.value)}
                />
              )}
            </Field>
          ))}
          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200 sm:col-span-2"
            >
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </CatalogShell>
  );
}

const CATEGORY_FIELDS: CreateField[] = [
  {
    key: 'description',
    label: 'Descripción (opcional)',
    placeholder: 'Ej. cervezas, pisco, bebidas',
    maxLength: 250,
    wide: true,
    textarea: true,
  },
];

const UNIT_FIELDS: CreateField[] = [
  {
    key: 'abbreviation',
    label: 'Abreviatura',
    placeholder: 'Ej. UND, BOT, CJA',
    maxLength: 10,
    required: true,
  },
];

const AREA_FIELDS: CreateField[] = [
  { key: 'color', label: 'Color', type: 'color' },
];

const SUPPLIER_FIELDS: CreateField[] = [
  { key: 'taxId', label: 'RUC (opcional)', placeholder: '20XXXXXXXXX', maxLength: 20 },
  { key: 'contactName', label: 'Contacto (opcional)', maxLength: 120 },
  { key: 'phone', label: 'Teléfono (opcional)', maxLength: 30 },
  { key: 'email', label: 'Correo (opcional)', type: 'email', maxLength: 150 },
  {
    key: 'address',
    label: 'Dirección (opcional)',
    maxLength: 250,
    wide: true,
  },
];

export function CatalogRedirect(): React.JSX.Element {
  const { can } = usePermissions();
  if (can(PERMISSIONS.inventario.categorias.ver)) {
    return <Navigate to="/inventario/catalogo/categorias" replace />;
  }
  if (can(PERMISSIONS.inventario.marcas.ver)) {
    return <Navigate to="/inventario/catalogo/marcas" replace />;
  }
  if (can(PERMISSIONS.inventario.proveedores.ver)) {
    return <Navigate to="/inventario/catalogo/proveedores" replace />;
  }
  if (can(PERMISSIONS.inventario.areas.ver)) {
    return <Navigate to="/inventario/catalogo/areas" replace />;
  }
  if (can(PERMISSIONS.inventario.unidades.ver)) {
    return <Navigate to="/inventario/catalogo/unidades" replace />;
  }
  return <Navigate to="/403" replace />;
}

export function CategoriesPage(): React.JSX.Element {
  return (
    <CatalogSection<CategoryResponse>
      sectionKey="categorias"
      endpoint="categorias"
      addLabel="Nueva categoría"
      dialogTitle="Nueva categoría"
      dialogDescription="Las categorías agrupan los productos de la carta."
      viewPermission={PERMISSIONS.inventario.categorias.ver}
      managePermission={PERMISSIONS.inventario.categorias.gestionar}
      allowEdit
      editValues={(item) => ({ description: item.description ?? '' })}
      createFields={CATEGORY_FIELDS}
      messages={{
        created: 'Categoría creada',
        updated: 'Categoría actualizada',
        deactivated: 'Categoría desactivada',
        reactivated: 'Categoría reactivada',
      }}
      itemIcon={Tags}
      searchText={(item) => `${item.name} ${item.description ?? ''}`}
      renderInfo={(item) => (
        <>
          {item.description ? <p className="line-clamp-2">{item.description}</p> : null}
          <p className="mt-1.5 flex items-center gap-1.5 text-[11px]">
            <Package className="h-3 w-3" aria-hidden="true" />
            {item.productCount} producto{item.productCount === 1 ? '' : 's'}
          </p>
        </>
      )}
      emptyDescription="Crea la primera categoría para organizar tus productos."
    />
  );
}

export function BrandsPage(): React.JSX.Element {
  return (
    <CatalogSection<BrandResponse>
      sectionKey="marcas"
      endpoint="marcas"
      addLabel="Nueva marca"
      dialogTitle="Nueva marca"
      dialogDescription="Las marcas identifican tus productos en la carta."
      viewPermission={PERMISSIONS.inventario.marcas.ver}
      managePermission={PERMISSIONS.inventario.marcas.gestionar}
      allowEdit
      createFields={[]}
      messages={{
        created: 'Marca creada',
        updated: 'Marca actualizada',
        deactivated: 'Marca desactivada',
        reactivated: 'Marca reactivada',
      }}
      itemIcon={Bookmark}
      searchText={(item) => item.name}
      renderInfo={(item) => (
        <p className="flex items-center gap-1.5 text-[11px]">
          <Package className="h-3 w-3" aria-hidden="true" />
          {item.productCount} producto{item.productCount === 1 ? '' : 's'}
        </p>
      )}
      emptyDescription="Crea la primera marca para tus productos."
    />
  );
}

export function AreasPage(): React.JSX.Element {
  return (
    <CatalogSection<AreaResponse>
      sectionKey="areas"
      endpoint="areas"
      addLabel="Nueva área de preparación"
      dialogTitle="Nueva área de preparación"
      dialogDescription="Las áreas de preparación agrupan productos y pedidos (Barra, Cocina, Parrilla, Postres…)."
      viewPermission={PERMISSIONS.inventario.areas.ver}
      managePermission={PERMISSIONS.inventario.areas.gestionar}
      allowEdit
      editValues={(item) => ({ color: item.color })}
      createFields={AREA_FIELDS}
      messages={{
        created: 'Área de preparación creada',
        updated: 'Área de preparación actualizada',
        deactivated: 'Área de preparación desactivada',
        reactivated: 'Área de preparación reactivada',
      }}
      itemIcon={Palette}
      searchLabel="áreas de preparación"
      searchText={(item) => `${item.name} ${item.color}`}
      renderInfo={(item) => (
        <>
          <p className="flex items-center gap-1.5">
            <span
              className="inline-block h-3 w-3 rounded-full border border-line"
              style={{ backgroundColor: item.color }}
              aria-hidden="true"
            />
            <span className="font-mono text-[11px]">{item.color}</span>
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[11px]">
            <Package className="h-3 w-3" aria-hidden="true" />
            {item.productCount} producto{item.productCount === 1 ? '' : 's'}
          </p>
        </>
      )}
      emptyDescription="Crea la primera área de preparación (por ejemplo Barra o Parrilla)."
    />
  );
}

export function UnitsPage(): React.JSX.Element {
  return (
    <CatalogSection<UnitResponse>
      sectionKey="unidades"
      endpoint="unidades"
      addLabel="Nueva unidad de medida"
      dialogTitle="Nueva unidad de medida"
      dialogDescription="Las unidades de medida se asignan a los productos y definen cómo se muestra su stock (Unidad, Botella, Caja…)."
      viewPermission={PERMISSIONS.inventario.unidades.ver}
      managePermission={PERMISSIONS.inventario.unidades.gestionar}
      allowEdit
      editValues={(item) => ({ abbreviation: item.abbreviation })}
      createFields={UNIT_FIELDS}
      messages={{
        created: 'Unidad de medida creada',
        updated: 'Unidad de medida actualizada',
        deactivated: 'Unidad de medida desactivada',
        reactivated: 'Unidad de medida reactivada',
      }}
      itemIcon={Ruler}
      searchLabel="unidades de medida"
      searchText={(item) => `${item.name} ${item.abbreviation}`}
      renderInfo={(item) => (
        <p className="mt-1 flex items-center gap-1.5 text-[11px]">
          <Ruler className="h-3 w-3" aria-hidden="true" />
          <span className="font-mono font-semibold">{item.abbreviation}</span> · {item.productCount}{' '}
          producto{item.productCount === 1 ? '' : 's'}
        </p>
      )}
      emptyDescription="Crea la primera unidad de medida (por ejemplo Unidad o Botella)."
    />
  );
}

export function WorkAreasPage(): React.JSX.Element {
  return (
    <CatalogSection<WorkAreaResponse>
      sectionKey="areas-trabajo"
      endpoint="areas-trabajo"
      addLabel="Nueva área de trabajo"
      dialogTitle="Nueva área de trabajo"
      dialogDescription="Las áreas de trabajo organizan al personal y los turnos (Salón, Barra, Cocina, Caja…)."
      pageTitle="Áreas de trabajo"
      pageSubtitle="Catálogo de áreas para usuarios y turnos del personal."
      sectionPath="/personal"
      tourId="work-areas-content"
      searchLabel="áreas de trabajo"
      viewPermission={PERMISSIONS.usuarios.areasTrabajo.ver}
      managePermission={PERMISSIONS.usuarios.areasTrabajo.gestionar}
      allowEdit
      createFields={[]}
      messages={{
        created: 'Área de trabajo creada',
        updated: 'Área de trabajo actualizada',
        deactivated: 'Área de trabajo desactivada',
        reactivated: 'Área de trabajo reactivada',
      }}
      itemIcon={Briefcase}
      searchText={(item) => item.name}
      renderInfo={(item) => (
        <p className="mt-1 flex items-center gap-1.5 text-[11px]">
          <Package className="h-3 w-3" aria-hidden="true" />
          {item.userCount} usuario{item.userCount === 1 ? '' : 's'} · {item.shiftCount} turno
          {item.shiftCount === 1 ? '' : 's'}
        </p>
      )}
      emptyDescription="Crea la primera área de trabajo (por ejemplo Salón o Caja)."
    />
  );
}

export function SuppliersPage(): React.JSX.Element {
  return (
    <CatalogSection<SupplierResponse>
      sectionKey="proveedores"
      endpoint="proveedores"
      addLabel="Nuevo proveedor"
      dialogTitle="Nuevo proveedor"
      dialogDescription="Datos del proveedor para registrar compras."
      viewPermission={PERMISSIONS.inventario.proveedores.ver}
      managePermission={PERMISSIONS.inventario.proveedores.gestionar}
      allowEdit
      editValues={(item) => ({
        taxId: item.taxId ?? '',
        contactName: item.contactName ?? '',
        phone: item.phone ?? '',
        email: item.email ?? '',
        address: item.address ?? '',
      })}
      createFields={SUPPLIER_FIELDS}
      messages={{
        created: 'Proveedor creado',
        updated: 'Proveedor actualizado',
        deactivated: 'Proveedor desactivado',
        reactivated: 'Proveedor reactivado',
      }}
      itemIcon={Truck}
      searchText={(item) =>
        [
          item.name,
          item.taxId ?? '',
          item.contactName ?? '',
          item.phone ?? '',
          item.email ?? '',
          item.address ?? '',
        ].join(' ')
      }
      renderInfo={(item) => (
        <>
          {item.taxId ? <p className="font-mono text-[11px]">RUC {item.taxId}</p> : null}
          {item.contactName || item.phone || item.email ? (
            <p className="mt-0.5 line-clamp-2">
              {[item.contactName, item.phone, item.email].filter(Boolean).join(' · ')}
            </p>
          ) : null}
          {item.address ? <p className="mt-0.5 line-clamp-2">{item.address}</p> : null}
          <p className="mt-1.5 flex items-center gap-1.5 text-[11px]">
            <Package className="h-3 w-3" aria-hidden="true" />
            {item.purchaseCount} compra{item.purchaseCount === 1 ? '' : 's'}
          </p>
        </>
      )}
      emptyDescription="Agrega tu primer proveedor para registrar compras."
    />
  );
}
