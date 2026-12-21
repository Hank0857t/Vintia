import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, UserX } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import { formatDateTime } from '../lib/format';
import { usePermissions } from '../lib/permissions';
import type { RoleResponse, UserListResponse, UserResponse } from '../lib/types';

const AREAS = [
  { value: '', label: 'Sin área' },
  { value: 'BARRA', label: 'Barra' },
  { value: 'COCINA', label: 'Cocina' },
] as const;

export function UsersPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<UserResponse | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [area, setArea] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ['users', search],
    queryFn: () =>
      api<UserListResponse>(
        `/usuarios?page=1&pageSize=100${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
      ),
  });
  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<RoleResponse[]>('/roles'),
    enabled: can('roles.ver'),
  });

  const openCreate = (): void => {
    setEditing(null);
    setName('');
    setEmail('');
    setPassword('');
    setRoleId(rolesQuery.data?.[0] ? String(rolesQuery.data[0].id) : '');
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
    setArea(user.preparationArea ?? '');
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
          preparationArea: area === '' ? null : area,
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
          preparationArea: area === '' ? null : area,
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

  const canChooseRole = can('roles.ver');
  const roleOptions = rolesQuery.data ?? [];

  return (
    <div>
      <PageHeader
        title="Usuarios"
        subtitle="Personal del local, su rol, área de preparación y estado de la cuenta."
        actions={
          can('usuarios.crear') ? (
            <Button onClick={openCreate} disabled={!canChooseRole}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo usuario
            </Button>
          ) : null
        }
      />

      <div className="mb-4 max-w-sm">
        <Input
          aria-label="Buscar usuarios"
          placeholder="Buscar por nombre o correo…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {!canChooseRole && can('usuarios.crear') ? (
        <p className="mb-3 text-xs text-amber-300">
          Para crear usuarios necesitas también el permiso «Ver roles».
        </p>
      ) : null}

      {usersQuery.isLoading ? <LoadingBlock /> : null}
      {usersQuery.isError ? (
        <ErrorState message={errorMessage(usersQuery.error)} onRetry={() => void usersQuery.refetch()} />
      ) : null}
      {usersQuery.data && usersQuery.data.items.length === 0 ? (
        <EmptyState title="Sin usuarios" description="No hay usuarios que coincidan con la búsqueda." />
      ) : null}

      {usersQuery.data && usersQuery.data.items.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="users-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Usuario</th>
                <th className={thClass}>Rol</th>
                <th className={thClass}>Área</th>
                <th className={thClass}>Locales</th>
                <th className={thClass}>Último ingreso</th>
                <th className={thClass}>Estado</th>
                <th className={thClass}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {usersQuery.data.items.map((user) => (
                <tr key={user.id}>
                  <td className={tdClass}>
                    <p className="font-medium">{user.name}</p>
                    <p className="text-xs text-muted">{user.email}</p>
                  </td>
                  <td className={tdClass}>{user.role.name}</td>
                  <td className={tdClass}>{user.preparationArea ?? '—'}</td>
                  <td className={tdClass}>{user.branches.map((b) => b.name).join(', ') || '—'}</td>
                  <td className={tdClass}>{formatDateTime(user.lastLoginAt)}</td>
                  <td className={tdClass}>
                    <Badge tone={user.isActive ? 'success' : 'danger'}>
                      {user.isActive ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1.5">
                      {can('usuarios.editar') && canChooseRole ? (
                        <Button variant="secondary" size="sm" onClick={() => openEdit(user)}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Editar
                        </Button>
                      ) : null}
                      {can('usuarios.desactivar') && user.isActive && user.id !== currentUser?.id ? (
                        <Button variant="danger" size="sm" onClick={() => onDeactivate(user)}>
                          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                          Desactivar
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={editing ? `Editar usuario: ${editing.name}` : 'Nuevo usuario'}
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
            <Field label="Área de preparación" htmlFor="user-area">
              <Select id="user-area" value={area} onChange={(event) => setArea(event.target.value)}>
                {AREAS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {formError ? (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
