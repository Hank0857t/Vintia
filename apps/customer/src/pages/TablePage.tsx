import { useParams } from 'react-router-dom';
import { QrCode } from '../components/icons';
import { MenuScreen } from '../components/MenuScreen';
import { Card } from '../components/ui';

export function TablePage(): React.JSX.Element {
  const { qrToken = '' } = useParams<{ qrToken: string }>();

  if (qrToken.length < 8 || qrToken.length > 64) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-10">
        <Card className="notice notice-warning text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--brand)]/15 text-[var(--brand)]">
            <QrCode className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-3 font-display text-xl">Este enlace no es válido</p>
          <p className="mt-1.5 text-sm leading-relaxed opacity-80">
            Vuelve a escanear el QR que está en tu mesa para ver la carta.
          </p>
        </Card>
      </main>
    );
  }

  return <MenuScreen qrToken={qrToken} />;
}
