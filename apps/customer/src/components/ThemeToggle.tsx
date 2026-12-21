import { Moon, Sun } from './icons';
import { useThemeStore } from '../lib/theme';

export function ThemeToggle(): React.JSX.Element {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  return (
    <div
      role="group"
      aria-label="Tema de la interfaz"
      className="flex h-9 shrink-0 items-center rounded-full border border-line bg-surface p-0.5"
    >
      <button
        type="button"
        aria-label="Tema claro"
        aria-pressed={theme === 'light'}
        title="Tema claro"
        onClick={() => setTheme('light')}
        className={`press flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200 ${
          theme === 'light'
            ? 'brand-chip-active'
            : 'text-muted hover:text-ink'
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
        className={`press flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200 ${
          theme === 'dark'
            ? 'brand-chip-active'
            : 'text-muted hover:text-ink'
        }`}
      >
        <Moon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
