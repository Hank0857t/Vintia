import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import type { AdjustmentListResponse } from '../lib/types';

export function AdjustmentsPage(): React.JSX.Element {
  const query = useQuery({
    queryKey: ['adjustments'],
    queryFn: () => api<AdjustmentListResponse>('/ajustes-stock?page=1&pageSize=100'),
  });
  const items = query.data?.items ?? [];
  return (
    <div>
      <PageHeader
        title="Ajustes de stock"
        subtitle="Historial inmutable de ajustes y mermas. Se registran desde la pantalla de Stock."
      />
      {query.isLoading ? <LoadingBlock /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && items.length === 0 ? (
        <EmptyState title="Sin ajustes registrados" description="Las mermas y correcciones de stock aparecerán aquí." />
      ) : null}
      {items.length > 0 ? (
        <Card className="overflow-x-auto p-0" data-tour="adjustments-list">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Fecha</th>
                <th className={thClass}>Producto</th>
                <th className={thClass}>Tipo</th>
                <th className={thClass}>Cantidad</th>
                <th className={thClass}>Motivo</th>
                <th className={thClass}>Usuario</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className={tdClass}>{formatDateTime(item.createdAt)}</td>
                  <td className={tdClass}>{item.product.name}</td>
                  <td className={tdClass}>
                    <Badge tone={item.type === 'MERMA' ? 'danger' : 'info'}>{item.type}</Badge>
                  </td>
                  <td className={tdClass}>{item.quantity}</td>
                  <td className={tdClass}>{item.reason ?? '—'}</td>
                  <td className={tdClass}>{item.createdBy?.name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
