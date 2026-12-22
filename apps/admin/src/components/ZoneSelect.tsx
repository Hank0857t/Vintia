import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { errorMessage } from '../lib/api';
import { Button, Dialog, Field, Input, Select } from './ui';

/**
 * Selector de zona de mesas construido con las zonas existentes. Permite crear
 * una zona nueva para la mesa actual o renombrar la zona seleccionada en todas
 * las mesas que la usan.
 */
export function ZoneSelect({
  id,
  value,
  onChange,
  zones,
  usageCount,
  canManage,
  onRenameZone,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  zones: readonly string[];
  usageCount: number;
  canManage: boolean;
  onRenameZone: (from: string, to: string) => Promise<number>;
}): React.JSX.Element {
  const [mode, setMode] = useState<'create' | 'edit' | null>(null);
  const [from, setFrom] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options =
    value && !zones.includes(value) ? [...zones, value] : [...zones];
  const speakableCount = `${usageCount} mesa${usageCount === 1 ? '' : 's'}`;

  const openCreate = (): void => {
    setFrom('');
    setName('');
    setError(null);
    setMode('create');
  };

  const openEdit = (): void => {
    if (!value) return;
    setFrom(value);
    setName(value);
    setError(null);
    setMode('edit');
  };

  const close = (): void => {
    if (saving) return;
    setMode(null);
    setError(null);
  };

  const save = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('El nombre es obligatorio (mínimo 2 caracteres).');
      return;
    }
    if (trimmed.length > 60) {
      setError('El nombre no puede superar los 60 caracteres.');
      return;
    }
    if (mode === 'create') {
      const existing = zones.find(
        (zone) => zone.toLocaleLowerCase('es') === trimmed.toLocaleLowerCase('es'),
      );
      onChange(existing ?? trimmed);
      setMode(null);
      setError(null);
      return;
    }
    if (mode === 'edit' && from) {
      if (trimmed === from) {
        setMode(null);
        return;
      }
      setSaving(true);
      setError(null);
      try {
        const updated = await onRenameZone(from, trimmed);
        onChange(trimmed);
        toast.success(
          updated > 0
            ? `Zona actualizada en ${updated} mesa${updated === 1 ? '' : 's'}`
            : 'Zona actualizada',
        );
        setMode(null);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSaving(false);
      }
    }
  };

  return (
    <>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Select
            id={id}
            aria-label="Zona"
            className="h-10"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          >
            <option value="">Sin zona</option>
            {options.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
        </div>
        {canManage ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-10 w-9 px-0"
              title="Crear zona"
              aria-label="Crear zona"
              onClick={openCreate}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-10 w-9 px-0"
              title="Editar zona"
              aria-label="Editar zona"
              disabled={!value}
              onClick={openEdit}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={mode === 'edit' ? 'Editar zona' : 'Nueva zona'}
        description={
          mode === 'edit'
            ? usageCount > 0
              ? `Se actualizará en ${speakableCount} con esta zona.`
              : 'Se cambiará el nombre de la zona seleccionada.'
            : 'Se usará en esta mesa y quedará disponible al guardar.'
        }
        footer={
          <>
            <Button variant="secondary" disabled={saving} onClick={close}>
              Cancelar
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              {mode === 'edit' ? 'Guardar cambios' : 'Guardar'}
            </Button>
          </>
        }
      >
        <Field label="Nombre" htmlFor="table-zone-name">
          <Input
            id="table-zone-name"
            value={name}
            maxLength={60}
            autoFocus
            placeholder="Ej. Terraza, Barra, Salón…"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void save();
              }
            }}
          />
        </Field>
        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
          >
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
