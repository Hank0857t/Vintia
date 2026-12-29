import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSION_TREE, type PermissionKey, type PermissionTreeNode } from '@vintia/shared';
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
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { usePermissions } from '../lib/permissions';
import { normalizeSearch } from '../lib/search';
import type { RoleResponse } from '../lib/types';

function leafKeys(node: PermissionTreeNode): PermissionKey[] {
  if (!node.children || node.children.length === 0) return [node.key as PermissionKey];
  return node.children.flatMap(leafKeys);
}

function filterPermissionTree(
  nodes: readonly PermissionTreeNode[],
  term: string,
): PermissionTreeNode[] {
  if (!term) return [...nodes];
  const result: PermissionTreeNode[] = [];
  for (const node of nodes) {
    if (normalizeSearch(node.name).includes(term) || node.key.toLowerCase().includes(term)) {
      result.push(node);
      continue;
    }
    if (!node.children || node.children.length === 0) continue;
    const children = filterPermissionTree(node.children, term);
    if (children.length > 0) result.push({ ...node, children });
  }
  return result;
}

function PermissionGroup({
  node,
  selected,
  canGrant,
  onToggle,
  forceOpen = false,
}: {
  node: PermissionTreeNode;
  selected: PermissionKey[];
  canGrant: (key: PermissionKey) => boolean;
  onToggle: (keys: PermissionKey[], checked: boolean) => void;
  forceOpen?: boolean;
}): React.JSX.Element {
  const leaves = leafKeys(node);
  const grantable = leaves.filter(canGrant);
  const chosen = grantable.filter((key) => selected.includes(key));
  const all = grantable.length > 0 && chosen.length === grantable.length;
  const partial = chosen.length > 0 && !all;
  const [open, setOpen] = useState(() => chosen.length > 0);
  const isOpen = forceOpen || open;
  return (
    <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <label className="inline-flex cursor-pointer items-start gap-2 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
            checked={all}
            disabled={grantable.length === 0}
            ref={(element) => {
              if (element) element.indeterminate = partial;
            }}
            onChange={() => onToggle(grantable, !all)}
          />
          <span>
            {node.name}{' '}
            <span className="text-[11px] font-normal text-muted">
              ({chosen.length}/{grantable.length})
            </span>
          </span>
        </label>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={isOpen}
          className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-panel"
        >
          {isOpen ? 'Ocultar' : 'Ver permisos'}
        </button>
      </div>
      {isOpen ? (
        <div className="mt-3 grid gap-1 sm:grid-cols-2">
          {node.children?.map((child) =>
            child.children && child.children.length > 0 ? (
              <div key={child.key} className="sm:col-span-2">
                <PermissionGroup
                  node={child}
                  selected={selected}
                  canGrant={canGrant}
                  onToggle={onToggle}
                  forceOpen={forceOpen}
                />
              </div>
            ) : (
              <label
                key={child.key}
                className={cn(
                  'flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-panel',
                  selected.includes(child.key as PermissionKey) ? 'text-ink' : 'text-muted',
                  !canGrant(child.key as PermissionKey) && 'cursor-not-allowed opacity-45',
                )}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                  checked={selected.includes(child.key as PermissionKey)}
                  disabled={!canGrant(child.key as PermissionKey)}
                  onChange={(event) =>
                    onToggle([child.key as PermissionKey], event.target.checked)
                  }
                />
                <span>{child.name}</span>
              </label>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

export function RolesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RoleResponse | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissions, setPermissions] = useState<PermissionKey[]>([]);
  const [permSearch, setPermSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<RoleResponse[]>('/roles'),
  });

  const openCreate = (): void => {
    setEditing(null);
    setName('');
    setDescription('');
    setPermissions([]);
    setPermSearch('');
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (role: RoleResponse): void => {
    setEditing(role);
    setName(role.name);
    setDescription(role.description ?? '');
    setPermissions([...role.permissions]);
    setPermSearch('');
    setFormError(null);
    setDialogOpen(true);
  };

  const togglePermissions = (keys: PermissionKey[], checked: boolean): void => {
    setPermissions((current) => {
      const set = new Set(current);
      for (const key of keys) {
        if (checked) set.add(key);
        else set.delete(key);
      }
      return Array.from(set);
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const body = {
        name: name.trim(),
        description: description.trim() === '' ? null : description.trim(),
        permissions,
      };
      if (editing) {
        return api<RoleResponse>(`/roles/${editing.id}`, {
          method: 'PATCH',
          body,
          idem: newIdempotencyKey(),
        });
      }
      return api<RoleResponse>('/roles', {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Rol actualizado' : 'Rol creado');
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      api<{ success: true }>(`/roles/${id}`, {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Rol eliminado');
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const onDelete = (role: RoleResponse): void => {
    if (window.confirm(`¿Eliminar el rol "${role.name}"?`)) deleteMutation.mutate(role.id);
  };

  const roles = rolesQuery.data ?? [];
  const customCount = roles.filter((role) => !role.isSystem).length;
  const assignedUsers = roles.reduce((sum, role) => sum + role.userCount, 0);
  const term = normalizeSearch(search.trim());
  const filtered = roles.filter((role) => {
    if (typeFilter === 'SYSTEM' && !role.isSystem) return false;
    if (typeFilter === 'CUSTOM' && role.isSystem) return false;
    if (!term) return true;
    return normalizeSearch(`${role.name} ${role.description ?? ''}`).includes(term);
  });
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const fromRow = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const toRow = Math.min(total, currentPage * pageSize);
  const pageRoles = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = Boolean(term || typeFilter);

  return (
    <div>
      <PageHeader
        title="Roles y permisos"
        subtitle="Crea roles personalizados y marca las acciones que puede realizar cada uno."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={rolesQuery.isFetching}
              onClick={() => void rolesQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
            {can('roles.crear') ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo rol
              </Button>
            ) : null}
          </>
        }
      />
      <SectionTabs section="/sistema" />

      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-accent sm:h-10 sm:w-10">
            <ShieldCheck className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Roles</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {roles.length}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-info)]/10 text-[var(--color-info)] sm:h-10 sm:w-10">
            <ShieldCheck className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Personalizados</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {customCount}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-muted sm:h-10 sm:w-10">
            <Users className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Usuarios asignados</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {assignedUsers}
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
              aria-label="Buscar roles"
              placeholder="Buscar por nombre o descripción…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-44">
            <Select
              aria-label="Filtrar por tipo de rol"
              className="h-10"
              value={typeFilter}
              onChange={(event) => {
                setTypeFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todos</option>
              <option value="SYSTEM">Sistema</option>
              <option value="CUSTOM">Personalizados</option>
            </Select>
          </div>
          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setTypeFilter('');
                setPage(1);
              }}
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </Card>

      {rolesQuery.isLoading ? <LoadingBlock /> : null}
      {rolesQuery.isError ? (
        <ErrorState
          message={errorMessage(rolesQuery.error)}
          onRetry={() => void rolesQuery.refetch()}
        />
      ) : null}
      {rolesQuery.data && roles.length === 0 ? (
        <EmptyState
          title="Aún no hay roles"
          description="Crea el primer rol para asignarlo a tu personal."
          action={
            can('roles.crear') ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo rol
              </Button>
            ) : null
          }
        />
      ) : null}
      {rolesQuery.data && roles.length > 0 && filtered.length === 0 ? (
        <EmptyState
          title="Sin resultados"
          description="No hay roles que coincidan con la búsqueda o el filtro."
        />
      ) : null}

      {pageRoles.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-tour="roles-list">
          {pageRoles.map((role) => {
            const canEdit = can('roles.editar') && !role.isSystem;
            const canDelete = can('roles.eliminar') && !role.isSystem;
            return (
              <Card
                key={role.id}
                className={cn('flex flex-col p-4', role.isSystem && 'border-accent/35')}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border',
                      role.isSystem
                        ? 'border-accent/35 bg-accent/10 text-accent'
                        : 'border-[var(--color-info)]/35 bg-[var(--color-info)]/10 text-[var(--color-info)]',
                    )}
                    aria-hidden="true"
                  >
                    <ShieldCheck className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="truncate font-medium text-ink" title={role.name}>
                        {role.name}
                      </h2>
                      <Badge tone={role.isSystem ? 'accent' : 'info'}>
                        {role.isSystem ? 'Sistema' : 'Personalizado'}
                      </Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted">
                      {role.description ?? 'Sin descripción.'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-canvas px-3 py-2.5">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Permisos
                    </p>
                    <p className="font-mono text-lg font-semibold leading-tight text-ink">
                      {role.permissionCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Usuarios
                    </p>
                    <p className="font-mono text-lg font-semibold leading-tight text-ink">
                      {role.userCount}
                    </p>
                  </div>
                </div>

                {role.isSystem ? (
                  <div className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-xs text-muted">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Solo lectura: siempre tiene todos los permisos.
                  </div>
                ) : canEdit || canDelete ? (
                  <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                    {canEdit ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="flex-1"
                        onClick={() => openEdit(role)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Editar
                      </Button>
                    ) : null}
                    {canDelete ? (
                      <Button
                        variant="danger"
                        size="sm"
                        className="flex-1"
                        loading={deleteMutation.isPending}
                        onClick={() => onDelete(role)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Eliminar
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            );
          })}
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
                aria-label="Roles por página"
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
        title={editing ? `Editar rol: ${editing.name}` : 'Nuevo rol'}
        description="Marca las acciones permitidas. Los nodos padre seleccionan a sus hijos."
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button
              loading={saveMutation.isPending}
              disabled={name.trim().length < 2}
              onClick={() => saveMutation.mutate()}
            >
              Guardar rol
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre" htmlFor="role-name">
              <Input
                id="role-name"
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="Descripción (opcional)" htmlFor="role-description">
              <Input
                id="role-description"
                value={description}
                maxLength={250}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Permisos</h3>
              <p className="text-xs text-muted">
                Solo puedes otorgar permisos que tu propio rol posee.
              </p>
            </div>
            <Badge tone={permissions.length > 0 ? 'info' : 'neutral'}>
              {permissions.length} seleccionado{permissions.length === 1 ? '' : 's'}
            </Badge>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label="Buscar permisos"
              placeholder="Buscar permiso o módulo..."
              value={permSearch}
              className="h-9 pl-8"
              onChange={(event) => setPermSearch(event.target.value)}
            />
          </div>

          <div className="scrollbar-thin max-h-[52vh] space-y-3 overflow-y-auto pr-1">
            {(() => {
              const term = normalizeSearch(permSearch);
              const visibleTree = filterPermissionTree(PERMISSION_TREE, term);
              if (visibleTree.length === 0) {
                return (
                  <p className="rounded-xl border border-line bg-canvas/40 px-3 py-6 text-center text-xs text-muted">
                    Sin permisos que coincidan con la búsqueda.
                  </p>
                );
              }
              return visibleTree.map((module) => (
                <PermissionGroup
                  key={module.key}
                  node={module}
                  selected={permissions}
                  canGrant={(key) => can(key)}
                  onToggle={togglePermissions}
                  forceOpen={term.length > 0}
                />
              ));
            })()}
          </div>

          {formError ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
            >
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
