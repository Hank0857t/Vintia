import { HelpCircle } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { guidesForUser } from '../guides.config';
import { useAuthStore } from '../lib/auth-store';
import { useGuidesStore } from '../lib/guides-store';

/** Botón de ayuda/guía propia de la ruta actual, con su nombre visible. */
export function RouteHelpButton({
  fallbackTitle,
}: {
  fallbackTitle: string;
}): React.JSX.Element | null {
  const user = useAuthStore((state) => state.user);
  const location = useLocation();
  const requestGuide = useGuidesStore((state) => state.requestGuide);
  const setHelpOpen = useGuidesStore((state) => state.setHelpOpen);
  if (!user) return null;
  const guide =
    guidesForUser({ role: user.role, permissions: user.permissions }).find(
      (item) => item.route === location.pathname,
    ) ?? null;
  const name = guide?.title ?? fallbackTitle;
  const label = guide ? `Guía de ${name}` : `Ayuda de ${name}`;
  return (
    <button
      type="button"
      onClick={() => {
        if (guide) requestGuide(guide.id);
        else setHelpOpen(true);
      }}
      aria-label={label}
      title={guide ? `Ver el recorrido paso a paso de ${name}` : `Abrir ayuda de ${name}`}
      className="flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-0 text-xs font-medium text-muted transition-colors hover:border-accent/40 hover:bg-panel hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 sm:h-8 sm:w-auto sm:px-2.5"
    >
      <HelpCircle className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
      <span className="hidden whitespace-nowrap sm:inline">{label}</span>
    </button>
  );
}
