import { NavLink } from 'react-router-dom';
import { cn } from '../lib/cn';
import { NAV_SECTIONS } from '../lib/nav-sections';
import { usePermissions } from '../lib/permissions';

export function SectionTabs({ section }: { section: string }): React.JSX.Element | null {
  const { canAny } = usePermissions();
  const definition = NAV_SECTIONS.find((item) => item.path === section);
  if (!definition) return null;
  const tabs = definition.tabs.filter((tab) => canAny(tab.permissions));
  if (tabs.length === 0) return null;
  return (
    <div
      className="mb-4 flex flex-wrap gap-2"
      role="navigation"
      aria-label={`Secciones de ${definition.label}`}
      data-tour="section-tabs"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.path}
            to={tab.path}
            end
            className={({ isActive }) =>
              cn(
                'inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm transition-colors',
                isActive
                  ? 'border-transparent bg-accent font-medium text-accent-ink'
                  : 'border-line bg-surface text-muted hover:bg-panel hover:text-ink',
              )
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {tab.label}
          </NavLink>
        );
      })}
    </div>
  );
}
