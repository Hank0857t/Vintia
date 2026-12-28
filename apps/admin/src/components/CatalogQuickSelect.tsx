import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage, newIdempotencyKey } from '../lib/api';
import { cn } from '../lib/cn';
import { Combobox } from './Combobox';
import { Button, Dialog, Field, Input, Select, Textarea } from './ui';

export interface QuickCatalogItem {
  id: number;
  name: string;
  isActive: boolean;
}

export interface QuickCatalogField {
  key: string;
  label: string;
  placeholder?: string;
  maxLength?: number;
  wide?: boolean;
  type?: 'text' | 'textarea' | 'color';
}

interface QuickCatalogDialog<T extends QuickCatalogItem> {
  mode: 'create' | 'edit';
  item: T | null;
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

/**
 * Selector de catálogo con botones + (crear) y lápiz (editar el seleccionado).
 * Tras crear o editar actualiza la caché de la consulta y selecciona el registro.
 */
export function CatalogQuickSelect<T extends QuickCatalogItem>({
  id,
  value,
  onChange,
  items,
  emptyLabel,
  searchable = false,
  searchPlaceholder,
  endpoint,
  queryKey,
  entityLabel,
  fields = [],
  editValues,
  optionLabel,
  canManage,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  items: readonly T[];
  emptyLabel: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  endpoint: string;
  queryKey: readonly unknown[];
  entityLabel: string;
  optionLabel?: (item: T) => string;
  fields?: readonly QuickCatalogField[];
  editValues?: (item: T) => Record<string, string>;
  canManage: boolean;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<QuickCatalogDialog<T> | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const selected = items.find((item) => String(item.id) === value) ?? null;
  const entityTitle = capitalize(entityLabel);
  const fieldId = (key: string): string => `quick-${endpoint}-${key}`;
  const uppercaseName = endpoint !== 'areas-trabajo';

  const openCreate = (): void => {
    const defaults: Record<string, string> = { name: '' };
    for (const field of fields) {
      defaults[field.key] = field.type === 'color' ? '#0ea5e9' : '';
    }
    setValues(defaults);
    setFormError(null);
    setDialog({ mode: 'create', item: null });
  };

  const openEdit = (): void => {
    if (!selected) return;
    setValues({ name: selected.name, ...(editValues?.(selected) ?? {}) });
    setFormError(null);
    setDialog({ mode: 'edit', item: selected });
  };

  const updateValue = (key: string, next: string): void =>
    setValues((current) => ({ ...current, [key]: next }));

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!dialog) throw new Error('No hay cambios para guardar.');
      setFormError(null);
      const rawName = (values.name ?? '').trim();
      const name = uppercaseName ? rawName.toUpperCase() : rawName;
      if (name.length < 2) {
        throw new Error('El nombre es obligatorio (mínimo 2 caracteres).');
      }
      const body: Record<string, unknown> = { name };
      for (const field of fields) {
        const value = (values[field.key] ?? '').trim();
        if (field.key === 'color') {
          if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
            throw new Error('El color debe ser hexadecimal (#RRGGBB).');
          }
          body[field.key] = value;
        } else if (value.length > 0) {
          body[field.key] = value;
        } else if (field.type === 'textarea') {
          body[field.key] = '';
        }
      }
      if (dialog.mode === 'edit' && dialog.item) {
        return api<T>(`/${endpoint}/${dialog.item.id}`, {
          method: 'PATCH',
          body,
          idem: newIdempotencyKey(),
        });
      }
      return api<T>(`/${endpoint}`, {
        method: 'POST',
        body,
        idem: newIdempotencyKey(),
      });
    },
    onSuccess: (result) => {
      const mode = dialog?.mode ?? 'create';
      queryClient.setQueryData<T[]>(queryKey, (current) => {
        const next =
          mode === 'edit'
            ? (current ?? []).map((item) => (item.id === result.id ? result : item))
            : [...(current ?? []).filter((item) => item.id !== result.id), result];
        return [...next].sort((a, b) => a.name.localeCompare(b.name, 'es'));
      });
      void queryClient.invalidateQueries({ queryKey });
      toast.success(
        `${entityTitle} ${mode === 'edit' ? 'actualizada' : 'creada'}`,
      );
      if (mode === 'create') onChange(String(result.id));
      setDialog(null);
      setValues({});
      setFormError(null);
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const labelFor = (item: T): string =>
    `${optionLabel ? optionLabel(item) : item.name}${item.isActive ? '' : ' (inactivo)'}`;
  const options = items.map((item) => ({
    value: String(item.id),
    label: labelFor(item),
  }));

  const control = searchable ? (
    <Combobox
      id={id}
      aria-label={entityLabel}
      value={value}
      onChange={onChange}
      placeholder={emptyLabel}
      searchPlaceholder={searchPlaceholder ?? `Buscar ${entityLabel}…`}
      className="h-10"
      options={[{ value: '', label: emptyLabel }, ...options]}
    />
  ) : (
    <Select
      id={id}
      aria-label={entityLabel}
      className="h-10"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{emptyLabel}</option>
      {items.map((item) => (
        <option key={item.id} value={item.id}>
          {labelFor(item)}
        </option>
      ))}
    </Select>
  );

  return (
    <>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">{control}</div>
        {canManage ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-10 w-9 px-0"
              title={`Crear ${entityLabel}`}
              aria-label={`Crear ${entityLabel}`}
              onClick={openCreate}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-10 w-9 px-0"
              title={`Editar ${entityLabel}`}
              aria-label={`Editar ${entityLabel}`}
              disabled={!selected}
              onClick={openEdit}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(null);
            setFormError(null);
          }
        }}
        title={dialog?.mode === 'edit' ? `Editar ${entityLabel}` : `Nueva ${entityLabel}`}
        description={
          dialog?.mode === 'edit'
            ? `Actualiza los datos de ${entityLabel}.`
            : `Se guardará en el catálogo y quedará seleccionado.`
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              Cancelar
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {dialog?.mode === 'edit' ? 'Guardar cambios' : 'Guardar'}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Nombre"
            htmlFor={fieldId('name')}
            className={
              fields.length === 0 || fields.some((field) => field.wide)
                ? 'sm:col-span-2'
                : undefined
            }
          >
            <Input
              id={fieldId('name')}
              value={uppercaseName ? (values.name ?? '').toUpperCase() : (values.name ?? '')}
              maxLength={80}
              autoFocus
              onChange={(event) =>
                updateValue(
                  'name',
                  uppercaseName ? event.target.value.toUpperCase() : event.target.value,
                )
              }
            />
          </Field>
          {fields.map((field) => (
            <Field
              key={field.key}
              label={field.label}
              htmlFor={fieldId(field.key)}
              className={field.wide ? 'sm:col-span-2' : undefined}
            >
              {field.type === 'textarea' ? (
                <Textarea
                  id={fieldId(field.key)}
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
                    id={fieldId(field.key)}
                    value={values[field.key] ?? ''}
                    maxLength={7}
                    placeholder="#0ea5e9"
                    onChange={(event) => updateValue(field.key, event.target.value)}
                  />
                </div>
              ) : (
                <Input
                  id={fieldId(field.key)}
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
              className={cn(
                'rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200',
                'sm:col-span-2',
              )}
            >
              {formError}
            </p>
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
