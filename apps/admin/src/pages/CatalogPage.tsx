import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { PermissionKey } from '@vintia/shared';
import { PERMISSIONS } from '@vintia/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { usePermissions } from '../lib/permissions';

interface CatalogItem {
  id: number;
  name: string;
  description?: string | null;
  taxId?: string | null;
  isActive: boolean;
}

function CatalogPanel({
  title,
  endpoint,
  queryKey,
  viewPermission,
  managePermission,
  extraLabel,
  extraField,
}: {
  title: string;
  endpoint: string;
  queryKey: string;
  viewPermission: PermissionKey;
  managePermission: PermissionKey;
  extraLabel?: string;
  extraField?: 'description' | 'taxId';
}): React.JSX.Element | null {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');

  const query = useQuery({
    queryKey: ['catalog', queryKey],
    queryFn: () => api<CatalogItem[]>(`/${endpoint}`),
    enabled: can(viewPermission),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { name: name.trim() };
      if (extraField && extra.trim() !== '') body[extraField] = extra.trim();
      return api<CatalogItem>(`/${endpoint}`, {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success('Registro creado');
      setName('');
      setExtra('');
      void queryClient.invalidateQueries({ queryKey: ['catalog', queryKey] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/${endpoint}/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Registro desactivado');
      void queryClient.invalidateQueries({ queryKey: ['catalog', queryKey] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (!can(viewPermission)) return null;
  const items = query.data ?? [];

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <Badge>{items.length}</Badge>
      </div>
      {can(managePermission) ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim().length >= 2) createMutation.mutate();
          }}
        >
          <Field label="Nombre" htmlFor={`catalog-${endpoint}-name`} className="min-w-40 flex-1">
            <Input
              id={`catalog-${endpoint}-name`}
              value={name}
              maxLength={80}
              placeholder={`Nuevo ${title.toLowerCase().replace(/s$/, '')}`}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          {extraField && extraLabel ? (
            <Field label={extraLabel} htmlFor={`catalog-${endpoint}-extra`} className="min-w-36 flex-1">
              <Input
                id={`catalog-${endpoint}-extra`}
                value={extra}
                maxLength={extraField === 'taxId' ? 20 : 250}
                onChange={(event) => setExtra(event.target.value)}
              />
            </Field>
          ) : null}
          <Button type="submit" size="sm" loading={createMutation.isPending} disabled={name.trim().length < 2}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Agregar
          </Button>
        </form>
      ) : null}
      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState title={`Sin ${title.toLowerCase()}`} description="Agrega el primero con el formulario de arriba." />
      ) : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Nombre</th>
                {extraField === 'taxId' ? <th className={thClass}>RUC</th> : null}
                <th className={thClass}>Estado</th>
                {can(managePermission) ? <th className={thClass} /> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className={tdClass}>{item.name}</td>
                  {extraField === 'taxId' ? <td className={tdClass}>{item.taxId ?? '—'}</td> : null}
                  <td className={tdClass}>
                    <Badge tone={item.isActive ? 'success' : 'neutral'}>
                      {item.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                  {can(managePermission) ? (
                    <td className={tdClass}>
                      {item.isActive ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            if (window.confirm(`¿Desactivar "${item.name}"?`)) deactivateMutation.mutate(item.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Desactivar
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

export function CatalogPage(): React.JSX.Element {
  return (
    <div>
      <PageHeader
        title="Catálogo"
        subtitle="Categorías, marcas y proveedores del catálogo global."
      />
      <div className="grid gap-4 xl:grid-cols-3" data-tour="catalog-content">
        <CatalogPanel
          title="Categorías"
          endpoint="categorias"
          queryKey="categorias"
          viewPermission={PERMISSIONS.inventario.categorias.ver}
          managePermission={PERMISSIONS.inventario.categorias.gestionar}
          extraLabel="Descripción (opcional)"
          extraField="description"
        />
        <CatalogPanel
          title="Marcas"
          endpoint="marcas"
          queryKey="marcas"
          viewPermission={PERMISSIONS.inventario.marcas.ver}
          managePermission={PERMISSIONS.inventario.marcas.gestionar}
        />
        <CatalogPanel
          title="Proveedores"
          endpoint="proveedores"
          queryKey="proveedores"
          viewPermission={PERMISSIONS.inventario.proveedores.ver}
          managePermission={PERMISSIONS.inventario.proveedores.gestionar}
          extraLabel="RUC (opcional)"
          extraField="taxId"
        />
      </div>
    </div>
  );
}
