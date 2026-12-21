import { HelpCircle } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { guidesForUser, type GuideDefinition } from '../guides.config';
import { useAuthStore } from '../lib/auth-store';
import { useGuidesStore } from '../lib/guides-store';
import { Badge, Button, Dialog } from './ui';

export function GuideHelp(): React.JSX.Element | null {
  const user = useAuthStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const progress = useGuidesStore((state) => state.progress);
  const requestGuide = useGuidesStore((state) => state.requestGuide);
  if (!user) return null;

  const available = guidesForUser({ role: user.role, permissions: user.permissions });
  const currentGuide = available.find((guide) => guide.route === location.pathname) ?? null;

  const launch = (guide: GuideDefinition): void => {
    setOpen(false);
    if (guide.route !== location.pathname) navigate(guide.route);
    requestGuide(guide.id);
  };

  const isCompleted = (guide: GuideDefinition): boolean => {
    const item = progress[guide.id];
    return Boolean(item && item.version >= guide.version && item.status === 'COMPLETED');
  };

  return (
    <>
      <button
        type="button"
        aria-label="Ayuda y centro de guías"
        title="Ayuda y guías"
        onClick={() => setOpen(true)}
        className="no-print fixed bottom-4 right-4 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-accent shadow-sm transition-colors hover:bg-panel"
      >
        <HelpCircle className="h-5 w-5" aria-hidden="true" />
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Centro de ayuda"
        description="Recorridos paso a paso de las pantallas disponibles para tu rol."
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cerrar
          </Button>
        }
      >
        <div className="space-y-4">
          {currentGuide ? (
            <Button className="w-full" onClick={() => launch(currentGuide)}>
              Ver guía de esta pantalla
            </Button>
          ) : null}
          <ul className="space-y-2">
            {available.map((guide) => (
              <li
                key={guide.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-line bg-canvas/50 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{guide.title}</p>
                  <p className="text-xs text-muted">{guide.description}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Badge tone={isCompleted(guide) ? 'success' : 'neutral'}>
                    {isCompleted(guide) ? 'Completada' : 'Pendiente'}
                  </Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => launch(guide)}
                  >
                    {guide.route === location.pathname ? 'Ver' : 'Ir y ver'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </>
  );
}
