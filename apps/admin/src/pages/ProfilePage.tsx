import { useMutation } from '@tanstack/react-query';
import { Briefcase, Building2, Camera, Mail, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ImageCropDialog, type ImageCropRect } from '../components/ImageCropDialog';
import { PageHeader, Badge, Button, Card, Field, Input } from '../components/ui';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { useAuthStore } from '../lib/auth-store';
import type { MeResponse } from '../lib/types';

const ALLOWED_AVATAR_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
];
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const value = `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  return value || '?';
}

export function ProfilePage(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setEmail(user.email);
  }, [user?.id]);

  const dirty = Boolean(user && (name.trim() !== user.name || email.trim() !== user.email));

  const saveProfileMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      if (name.trim().length < 2) throw new Error('El nombre es obligatorio.');
      if (!email.trim()) throw new Error('El correo electrónico es obligatorio.');
      return api<MeResponse>('/auth/me', {
        method: 'PATCH',
        body: { name: name.trim(), email: email.trim() },
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (me) => {
      setUser(me);
      setName(me.name);
      setEmail(me.email);
      toast.success('Perfil actualizado');
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const uploadAvatarMutation = useMutation({
    mutationFn: async (input: { dataUrl: string; crop: ImageCropRect | null }) =>
      api<MeResponse>('/auth/me/avatar', {
        method: 'POST',
        body: { dataUrl: input.dataUrl, ...(input.crop ? { crop: input.crop } : {}) },
        idem: newIdempotencyKey(),
      }),
    onSuccess: (me) => {
      setUser(me);
      toast.success('Foto de perfil actualizada');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const removeAvatarMutation = useMutation({
    mutationFn: () =>
      api<MeResponse>('/auth/me/avatar', {
        method: 'DELETE',
        idem: newIdempotencyKey(),
      }),
    onSuccess: (me) => {
      setUser(me);
      toast.success('Foto de perfil eliminada');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (!user) return <div />;

  return (
    <div>
      <PageHeader
        title="Mi perfil"
        subtitle="Edita tus datos personales y tu foto de perfil."
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)]">
        <div className="space-y-4">
          <Card data-tour="profile-avatar">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="relative shrink-0">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={`Foto de perfil de ${user.name}`}
                    className="h-24 w-24 rounded-full border border-line object-cover"
                  />
                ) : (
                  <span className="flex h-24 w-24 items-center justify-center rounded-full border border-accent/35 bg-accent/10 font-display text-2xl font-semibold text-accent">
                    {initials(user.name)}
                  </span>
                )}
                {user.avatarUrl ? (
                  <span className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-accent shadow-sm">
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-display text-lg font-semibold tracking-tight text-ink">
                  {user.name}
                </p>
                <p className="truncate text-sm text-muted">{user.email}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge tone="accent">{user.role.name}</Badge>
                  <Badge tone="neutral">{user.workArea ? user.workArea.name : 'Sin área'}</Badge>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
                        toast.error('Usa una imagen PNG, JPG, WebP o GIF.');
                        return;
                      }
                      if (file.size > MAX_AVATAR_BYTES) {
                        toast.error('La foto no puede superar 2 MB.');
                        return;
                      }
                      setCropFile(file);
                    }}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={uploadAvatarMutation.isPending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    {user.avatarUrl ? 'Cambiar foto' : 'Agregar foto'}
                  </Button>
                  {user.avatarUrl ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={removeAvatarMutation.isPending}
                      onClick={() => removeAvatarMutation.mutate()}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Quitar foto
                    </Button>
                  ) : null}
                </div>
                <p className="mt-2 text-[11px] text-muted">
                  Opcional. PNG, JPG, WebP o GIF de hasta 2 MB.
                </p>
              </div>
            </div>
          </Card>

          <Card data-tour="profile-form">
            <div className="mb-4 flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                <UserRound className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-ink">Datos personales</h2>
                <p className="text-xs text-muted">Estos datos se muestran en el panel y en el historial.</p>
              </div>
            </div>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                saveProfileMutation.mutate();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Nombre completo" htmlFor="profile-name">
                  <Input
                    id="profile-name"
                    value={name}
                    maxLength={80}
                    autoComplete="name"
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
                <Field label="Correo electrónico" htmlFor="profile-email">
                  <Input
                    id="profile-email"
                    type="email"
                    value={email}
                    maxLength={150}
                    autoComplete="email"
                    onChange={(event) => setEmail(event.target.value)}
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
              <div className="flex justify-end">
                <Button type="submit" loading={saveProfileMutation.isPending} disabled={!dirty}>
                  Guardar cambios
                </Button>
              </div>
            </form>
          </Card>
        </div>

        <div className="space-y-4">
          <Card data-tour="profile-access">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-accent" aria-hidden="true" />
              Acceso y local
            </h2>
            <dl className="space-y-3 text-sm">
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <dt className="flex items-center gap-2 text-muted">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Rol
                </dt>
                <dd className="text-right font-medium text-ink">{user.role.name}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <dt className="flex items-center gap-2 text-muted">
                  <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
                  Área de trabajo
                </dt>
                <dd className="text-right font-medium text-ink">
                  {user.workArea ? user.workArea.name : 'Sin área'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                <dt className="flex items-center gap-2 text-muted">
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  Correo de acceso
                </dt>
                <dd className="break-all text-right font-medium text-ink">{user.email}</dd>
              </div>
              <div>
                <dt className="mb-1.5 flex items-center gap-2 text-muted">
                  <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Locales asignados
                </dt>
                <dd className="space-y-1.5">
                  {user.branches.map((branch) => (
                    <div
                      key={branch.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas/50 px-3 py-2 text-xs"
                    >
                      <span className="truncate text-ink">{branch.name}</span>
                      {branch.id === user.branchId ? (
                        <Badge tone="success">Actual</Badge>
                      ) : branch.isDefault ? (
                        <Badge tone="neutral">Principal</Badge>
                      ) : null}
                    </div>
                  ))}
                </dd>
              </div>
            </dl>
            <p className="mt-4 text-[11px] leading-relaxed text-muted">
              El rol, el área de trabajo y los locales asignados los gestiona un administrador
              desde Usuarios.
            </p>
          </Card>
        </div>
      </div>

      <ImageCropDialog
        open={cropFile !== null}
        file={cropFile}
        title="Ajustar foto de perfil"
        description="Recorta en cuadrado y centra tu rostro. Se guardara en 512 × 512 px."
        aspect={1}
        outputWidth={512}
        outputHeight={512}
        onCancel={() => setCropFile(null)}
        onError={(message) => toast.error(message)}
        onConfirm={(dataUrl, crop) => {
          setCropFile(null);
          uploadAvatarMutation.mutate({ dataUrl, crop });
        }}
      />
    </div>
  );
}
