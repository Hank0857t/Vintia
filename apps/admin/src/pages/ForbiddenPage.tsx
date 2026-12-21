import { Link } from 'react-router-dom';
import { Card, PageHeader } from '../components/ui';
import { useAuthStore } from '../lib/auth-store';
import { firstAccessibleRoute } from '../routes.config';

export function ForbiddenPage(): React.JSX.Element {
  const user = useAuthStore((state) => state.user);
  const home = user ? firstAccessibleRoute(user) : null;
  return (
    <div className="mx-auto max-w-lg py-10">
      <PageHeader title="Acceso denegado" subtitle="No tienes permisos para ver esta pantalla." />
      <Card>
        <p className="text-sm text-muted">
          Tu rol actual no incluye los permisos necesarios. Si crees que es un error, pide a un
          administrador que revise tu rol en el árbol de permisos.
        </p>
        <div className="mt-4">
          {home ? (
            <Link
              to={home}
              className="inline-flex h-10 items-center rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-ink hover:bg-accent-hover"
            >
              Ir a mi pantalla inicial
            </Link>
          ) : (
            <Link to="/login" className="text-sm text-accent hover:underline">
              Volver al inicio de sesión
            </Link>
          )}
        </div>
      </Card>
    </div>
  );
}
