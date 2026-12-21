import { driver, type Driver } from 'driver.js';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { guides, guidesForUser, type GuideDefinition } from '../guides.config';
import { useAuthStore } from '../lib/auth-store';
import { useGuidesStore } from '../lib/guides-store';

/**
 * Ejecuta las guías paso a paso y decide cuándo mostrarlas:
 * - la primera visita a una ruta desbloqueada lanza su guía automáticamente
 *   si el local y el usuario tienen las guías automáticas activas;
 * - desde el Centro de ayuda se puede repetir cualquier guía permitida.
 */
export function GuideHost(): React.JSX.Element | null {
  const user = useAuthStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();
  const progress = useGuidesStore((state) => state.progress);
  const loaded = useGuidesStore((state) => state.loaded);
  const pendingGuideId = useGuidesStore((state) => state.pendingGuideId);
  const loadProgress = useGuidesStore((state) => state.loadProgress);
  const markGuide = useGuidesStore((state) => state.markGuide);
  const consumePendingGuide = useGuidesStore((state) => state.consumePendingGuide);
  const activeDriver = useRef<Driver | null>(null);
  const startedInSession = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (user && !loaded) void loadProgress();
  }, [user, loaded, loadProgress]);

  useEffect(() => {
    if (!user) {
      startedInSession.current.clear();
      return undefined;
    }
    const currentGuide = guides.find((item) => item.route === location.pathname) ?? null;
    const allowedGuides = guidesForUser({
      role: user.role,
      permissions: user.permissions,
    });
    const allowedIds = new Set(allowedGuides.map((guide) => guide.id));

    const start = (guide: GuideDefinition, force = false): void => {
      const key = `${guide.id}@${guide.version}`;
      if (activeDriver.current?.isActive()) return;
      if (!force && startedInSession.current.has(key)) return;
      if (force) startedInSession.current.delete(key);
      const steps = guide.steps
        .map((step) => ({ ...step, element: document.querySelector(step.target) }))
        .filter((step): step is GuideStepWithElement => step.element !== null);
      if (steps.length === 0) {
        startedInSession.current.add(key);
        return;
      }
      startedInSession.current.add(key);
      const instance = driver({
        showProgress: true,
        progressText: 'Paso {{current}} de {{total}}',
        nextBtnText: 'Siguiente',
        prevBtnText: 'Anterior',
        doneBtnText: 'Listo',
        skipMissingElement: true,
        popoverClass: 'vintia-tour',
        stagePadding: 6,
        steps: steps.map((step) => ({
          element: step.element,
          popover: {
            title: step.title,
            description: step.body,
            nextBtnText: 'Siguiente',
            prevBtnText: 'Anterior',
            doneBtnText: 'Listo',
            progressText: 'Paso {{current}} de {{total}}',
          },
        })),
        onDestroyed: (_element, _step, opts) => {
          activeDriver.current = null;
          void markGuide(
            guide.id,
            guide.version,
            opts.reason === 'done' ? 'COMPLETED' : 'SKIPPED',
          );
        },
      });
      activeDriver.current = instance;
      instance.drive();
    };

    const runPending = (): boolean => {
      if (!pendingGuideId) return false;
      const pendingGuide = guides.find((guide) => guide.id === pendingGuideId);
      if (!pendingGuide || !allowedIds.has(pendingGuide.id)) {
        consumePendingGuide();
        return false;
      }
      if (pendingGuide.route !== location.pathname) {
        navigate(pendingGuide.route);
        return true;
      }
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        consumePendingGuide();
        start(pendingGuide, true);
      }, 250);
      return true;
    };

    if (runPending()) {
      return () => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      };
    }

    if (!loaded || !currentGuide || !allowedIds.has(currentGuide.id)) return undefined;
    if (!user.settings.autoGuidesEnabled || !user.autoGuidesEnabled) return undefined;
    const recorded = progress[currentGuide.id];
    if (recorded && recorded.version >= currentGuide.version) return undefined;

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!document.querySelector('[data-tour="page-header"]')) return;
      start(currentGuide);
    }, 550);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [
    user,
    loaded,
    progress,
    pendingGuideId,
    location.pathname,
    navigate,
    loadProgress,
    markGuide,
    consumePendingGuide,
  ]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (activeDriver.current?.isActive()) activeDriver.current.destroy();
    },
    [],
  );

  return null;
}

interface GuideStepWithElement {
  target: string;
  title: string;
  body: string;
  element: Element;
}
