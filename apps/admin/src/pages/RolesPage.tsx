import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PERMISSION_TREE, type PermissionKey, type PermissionTreeNode } from '@vintia/shared';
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
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { usePermissions } from '../lib/permissions';
import type { RoleResponse } from '../lib/types';

function leafKeys(node: PermissionTreeNode): PermissionKey[] {
  if (!node.children || node.children.length === 0) return [node.key as PermissionKey];
  return node.children.flatMap(leafKeys);
}

function PermissionGroup({
  node,
  selected,
  canGrant,
  onToggle,
}: {
  node: PermissionTreeNode;
  selected: PermissionKey[];
  canGrant: (key: PermissionKey) => boolean;
  onToggle: (keys: PermissionKey[], checked: boolean) => void;
}): React.JSX.Element {
  const leaves = leafKeys(node);
  const grantable = leaves.filter(canGrant);
  const chosen = grantable.filter((key) => selected.includes(key));
  const all = grantable.length > 0 && chosen.length === grantable.length;
  const partial = chosen.length > 0 && !all;
  return (
    <fieldset className="rounded-lg border border-line/70 p-3">
      <legend className="px-1">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink">
          <input
            type="checkbox"
            className="accent-amber-500"
            checked={all}
            disabled={grantable.length === 0}
            ref={(element) => {
              if (element) element.indeterminate = partial;
            }}
            onChange={() => onToggle(grantable, !all)}
          />
          {node.name}
        </label>
      </legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {node.children?.map((child) =>
          child.children && child.children.length > 0 ? (
            <div key={child.key} className="sm:col-span-2">
              <PermissionGroup
                node={child}
                selected={selected}
                canGrant={canGrant}
                onToggle={onToggle}
              />
            </div>
          ) : (
            <label key={child.key} className="inline-flex items-start gap-2 text-sm text-slate-300">
              <input
                type="checkbox"
                className="mt-0.5 accent-amber-500"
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
    </fieldset>
  );
}

export function RolesPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RoleResponse | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissions, setPermissions] = useState<PermissionKey[]>([]);

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<RoleResponse[]>('/roles'),
  });

  const openCreate = (): void => {
    setEditing(null);
    setName('');
    setDescription('');
    setPermissions([]);
    setDialogOpen(true);
  };

  const openEdit = (role: RoleResponse): void => {
    setEditing(role);
    setName(role.name);
    setDescription(role.description ?? '');
    setPermissions([...role.permissions]);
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
    },
    onError: (error) => toast.error(errorMessage(error)),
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

  return (
    <div>
      <PageHeader
        title="Roles y permisos"
        subtitle="Crea roles personalizados y marca las acciones que puede realizar cada uno."
        actions={
          can('roles.crear') ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Nuevo rol
            </Button>
          ) : null
        }
      />

      {rolesQuery.isLoading ? <LoadingBlock /> : null}
      {rolesQuery.isError ? (
        <ErrorState message={errorMessage(rolesQuery.error)} onRetry={() => void rolesQuery.refetch()} />
      ) : null}
      {rolesQuery.data && rolesQuery.data.length === 0 ? (
        <EmptyState title="Aún no hay roles" description="Crea el primer rol para asignarlo a tu personal." />
      ) : null}

      {rolesQuery.data && rolesQuery.data.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="roles-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Rol</th>
                <th className={thClass}>Descripción</th>
                <th className={thClass}>Permisos</th>
                <th className={thClass}>Usuarios</th>
                <th className={thClass}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rolesQuery.data.map((role) => (
                <tr key={role.id}>
                  <td className={tdClass}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{role.name}</span>
                      {role.isSystem ? <Badge tone="accent">Sistema</Badge> : null}
                    </div>
                  </td>
                  <td className={tdClass}>{role.description ?? '—'}</td>
                  <td className={tdClass}>{role.permissionCount}</td>
                  <td className={tdClass}>{role.userCount}</td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap gap-1.5">
                      {can('roles.editar') && !role.isSystem ? (
                        <Button variant="secondary" size="sm" onClick={() => openEdit(role)}>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Editar
                        </Button>
                      ) : null}
                      {can('roles.eliminar') && !role.isSystem ? (
                        <Button variant="danger" size="sm" onClick={() => onDelete(role)}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Eliminar
                        </Button>
                      ) : null}
                      {role.isSystem ? <span className="text-xs text-muted">Solo lectura</span> : null}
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
          <div className="space-y-2">
            {PERMISSION_TREE.map((module) => (
              <PermissionGroup
                key={module.key}
                node={module}
                selected={permissions}
                canGrant={(key) => can(key)}
                onToggle={togglePermissions}
              />
            ))}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
