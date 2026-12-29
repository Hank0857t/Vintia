import { Moon, Sun } from 'lucide-react';
import { useThemeStore } from '../lib/theme';

export function ThemeToggle({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  if (compact) {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    return (
      <button
        type="button"
        aria-label={nextTheme === 'dark' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
        title={nextTheme === 'dark' ? 'Tema oscuro' : 'Tema claro'}
        onClick={() => setTheme(nextTheme)}
        className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors hover:border-accent/40 hover:bg-panel hover:text-accent sm:h-8 sm:w-8"
      >
        {theme === 'light' ? (
          <Moon className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Sun className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label="Tema de la interfaz"
      className="flex h-10 shrink-0 items-center rounded-full border border-line bg-surface p-0.5 sm:h-9"
    >
      <button
        type="button"
        aria-label="Tema claro"
        aria-pressed={theme === 'light'}
        title="Tema claro"
        onClick={() => setTheme('light')}
        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-200 sm:h-8 sm:w-8 ${
          theme === 'light' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
        }`}
      >
        <Sun className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Tema oscuro"
        aria-pressed={theme === 'dark'}
        title="Tema oscuro"
        onClick={() => setTheme('dark')}
        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-200 sm:h-8 sm:w-8 ${
          theme === 'dark' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'
        }`}
      >
        <Moon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
