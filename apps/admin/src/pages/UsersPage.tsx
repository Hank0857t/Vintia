import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Pencil,
  Plus,
  RefreshCw,
  Search,
  UserRound,
  Users,
  UserX,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { CatalogQuickSelect } from '../components/CatalogQuickSelect';
import { Combobox } from '../components/Combobox';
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
import { useAuthStore } from '../lib/auth-store';
import { cn } from '../lib/cn';
import { formatDateTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import { useDebouncedValue } from '../lib/use-debounced-value';
import type {
  RoleResponse,
  UserListResponse,
  UserResponse,
  WorkAreaResponse,
} from '../lib/types';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const value = `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  return value || '?';
}

export function UsersPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<UserResponse | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [area, setArea] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (debouncedSearch) params.set('search', debouncedSearch);
  if (roleFilter) params.set('roleId', roleFilter);
  if (statusFilter) params.set('isActive', statusFilter);

  const usersQuery = useQuery({
    queryKey: ['users', debouncedSearch, roleFilter, statusFilter, page, pageSize],
    queryFn: () => api<UserListResponse>(`/usuarios?${params.toString()}`),
  });
  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<RoleResponse[]>('/roles'),
    enabled: can('roles.ver'),
  });
  const areasQuery = useQuery({
    queryKey: ['catalog', 'areas-trabajo'],
    queryFn: () => api<WorkAreaResponse[]>('/areas-trabajo'),
  });

  const canChooseRole = can('roles.ver');
  const canCreate = can('usuarios.crear');
  const canEdit = can('usuarios.editar');
  const canDeactivate = can('usuarios.desactivar');
  const roleOptions = rolesQuery.data ?? [];
  const users = usersQuery.data?.items ?? [];
  const total = usersQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toRow = Math.min(total, page * pageSize);
  const pageActive = users.filter((user) => user.isActive).length;
  const pageInactive = users.length - pageActive;
  const hasFilters = Boolean(debouncedSearch || roleFilter || statusFilter);

  const clearFilters = (): void => {
    setSearch('');
    setRoleFilter('');
    setStatusFilter('');
    setPage(1);
  };

  const openCreate = (): void => {
    setEditing(null);
    setName('');
    setEmail('');
    setPassword('');
    setRoleId(roleOptions[0] ? String(roleOptions[0].id) : '');
    setArea('');
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (user: UserResponse): void => {
    setEditing(user);
    setName(user.name);
    setEmail(user.email);
    setPassword('');
    setRoleId(String(user.roleId));
    setArea(user.workArea ? String(user.workArea.id) : '');
    setFormError(null);
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const numericRole = Number(roleId);
      if (!Number.isInteger(numericRole) || numericRole <= 0) {
        throw new Error('Selecciona un rol.');
      }
      if (editing) {
        const payload: Record<string, unknown> = {
          name: name.trim(),
          email: email.trim(),
          roleId: numericRole,
          workAreaId: area === '' ? null : Number(area),
        };
        if (password.trim().length > 0) payload.password = password;
        return api<UserResponse>(`/usuarios/${editing.id}`, {
          method: 'PATCH',
          body: payload,
          idem: newIdempotencyKey(),
        });
      }
      return api<UserResponse>('/usuarios', {
        method: 'POST',
        body: {
          name: name.trim(),
          email: email.trim(),
          password,
          roleId: numericRole,
          workAreaId: area === '' ? null : Number(area),
        },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Usuario actualizado' : 'Usuario creado');
      setDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      void queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: number) =>
      api<UserResponse>(`/usuarios/${id}/desactivar`, {
        method: 'PATCH',
        idem: newIdempotencyKey(),
      }),
    onSuccess: () => {
      toast.success('Usuario desactivado');
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const onDeactivate = (user: UserResponse): void => {
    if (window.confirm(`¿Desactivar a ${user.name}? Se cerrarán sus sesiones.`)) {
      deactivateMutation.mutate(user.id);
    }
  };

  return (
    <div>
      <PageHeader
        title="Usuarios"
        subtitle="Personal del local, su rol, área de preparación y estado de la cuenta."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={usersQuery.isFetching}
              onClick={() => void usersQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Actualizar
            </Button>
            {canCreate ? (
              <Button onClick={openCreate} disabled={!canChooseRole}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo usuario
              </Button>
            ) : null}
          </>
        }
      />
      {!canChooseRole && canCreate ? (
        <p className="mb-3 text-xs text-amber-300">
          Para crear usuarios necesitas también el permiso «Ver roles».
        </p>
      ) : null}

      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel text-accent sm:h-10 sm:w-10">
            <Users className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Usuarios</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">{total}</p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-success)]/10 text-[var(--color-success)] sm:h-10 sm:w-10">
            <UserRound className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Activos (página)</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {pageActive}
            </p>
          </div>
        </Card>
        <Card className="flex flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-3.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--color-danger)]/10 text-[var(--color-danger)] sm:h-10 sm:w-10">
            <UserX className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase leading-tight tracking-wide text-muted sm:text-[11px]">Inactivos (página)</p>
            <p className="font-mono text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {pageInactive}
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
              aria-label="Buscar usuarios"
              placeholder="Buscar por nombre o correo…"
              value={search}
              className="h-10 rounded-xl pl-9"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="w-full sm:w-48">
            <Combobox
              aria-label="Filtrar por rol"
              value={roleFilter}
              onChange={(next) => {
                setRoleFilter(next);
                setPage(1);
              }}
              placeholder="Todos los roles"
              searchPlaceholder="Buscar rol…"
              options={[
                { value: '', label: 'Todos los roles' },
                ...roleOptions.map((role) => ({
                  value: String(role.id),
                  label: role.name,
                })),
              ]}
            />
          </div>
          <div className="w-full sm:w-36">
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
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </Card>

      {usersQuery.isLoading ? <LoadingBlock /> : null}
      {usersQuery.isError ? (
        <ErrorState
          message={errorMessage(usersQuery.error)}
          onRetry={() => void usersQuery.refetch()}
        />
      ) : null}
      {usersQuery.data && users.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Sin usuarios con esos filtros' : 'Sin usuarios'}
          description={
            hasFilters
              ? 'Prueba con otro nombre, rol o estado.'
              : 'Crea el primer usuario para dar acceso al panel.'
          }
          action={
            !hasFilters && canCreate && canChooseRole ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nuevo usuario
              </Button>
            ) : null
          }
        />
      ) : null}

      {users.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-tour="users-list">
          {users.map((user) => {
            const showActions =
              (canEdit && canChooseRole) ||
              (canDeactivate && user.isActive && user.id !== currentUser?.id);
            return (
              <Card
                key={user.id}
                className={cn('flex flex-col p-4', !user.isActive && 'bg-canvas/40')}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold',
                      user.isActive
                        ? 'border-accent/35 bg-accent/10 text-accent'
                        : 'border-line bg-panel text-muted',
                    )}
                    aria-hidden="true"
                  >
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      initials(user.name)
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="truncate font-medium text-ink" title={user.name}>
                          {user.name}
                          {user.id === currentUser?.id ? (
                            <span className="ml-1.5 text-[10px] font-normal text-muted">(tú)</span>
                          ) : null}
                        </h2>
                        <p className="truncate text-xs text-muted" title={user.email}>
                          {user.email}
                        </p>
                      </div>
                      <Badge tone={user.isActive ? 'success' : 'danger'}>
                        {user.isActive ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone={user.role.isSystem ? 'accent' : 'info'}>
                        {user.role.name}
                      </Badge>
                      <Badge tone="neutral">
                        {user.workArea ? user.workArea.name : 'Sin área'}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-canvas px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Locales
                    </p>
                    <p
                      className="truncate text-xs text-ink"
                      title={user.branches.map((branch) => branch.name).join(', ') || '—'}
                    >
                      {user.branches.map((branch) => branch.name).join(', ') || '—'}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                      Último ingreso
                    </p>
                    <p className="truncate text-xs text-ink">
                      {formatDateTime(user.lastLoginAt)}
                    </p>
                  </div>
                </div>

                {showActions ? (
                  <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
                    {canEdit && canChooseRole ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="flex-1"
                        onClick={() => openEdit(user)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Editar
                      </Button>
                    ) : null}
                    {canDeactivate && user.isActive && user.id !== currentUser?.id ? (
                      <Button
                        variant="danger"
                        size="sm"
                        className="flex-1"
                        loading={deactivateMutation.isPending}
                        onClick={() => onDeactivate(user)}
                      >
                        <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                        Desactivar
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      ) : null}

      {usersQuery.data && total > 0 ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <p className="text-xs text-muted">
              Mostrando {fromRow}–{toRow} de {total} · página {page} de {totalPages}
            </p>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              Mostrar
              <Select
                aria-label="Usuarios por página"
                className="h-10 w-24 py-1 text-xs sm:h-8 sm:w-20"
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
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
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
              onClick={() =>
                setPage((currentPage) => Math.min(totalPages, currentPage + 1))
              }
            >
              Siguiente
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? `Editar usuario: ${editing.name}` : 'Nuevo usuario'}
        description={
          editing
            ? 'Actualiza los datos, el rol o la contraseña del usuario.'
            : 'Crea una cuenta para un miembro del personal.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Guardar usuario
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre" htmlFor="user-name">
              <Input
                id="user-name"
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="Correo" htmlFor="user-email">
              <Input
                id="user-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field
              label={editing ? 'Nueva contraseña (opcional)' : 'Contraseña'}
              htmlFor="user-password"
              hint="Mínimo 8 caracteres. Cambiarla cierra las sesiones del usuario."
            >
              <Input
                id="user-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Field label="Rol" htmlFor="user-role">
              <Combobox
                id="user-role"
                aria-label="Rol"
                value={roleId}
                onChange={setRoleId}
                placeholder="Buscar y seleccionar rol…"
                searchPlaceholder="Buscar rol…"
                options={roleOptions.map((role) => ({
                  value: String(role.id),
                  label: role.name,
                }))}
              />
            </Field>
            <Field label="Área de trabajo" htmlFor="user-area">
              <CatalogQuickSelect
                id="user-area"
                value={area}
                onChange={setArea}
                items={areasQuery.data ?? []}
                emptyLabel="Sin área"
                endpoint="areas-trabajo"
                queryKey={['catalog', 'areas-trabajo']}
                entityLabel="área de trabajo"
                canManage={can('usuarios.areas_trabajo.gestionar')}
              />
            </Field>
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
