import type { Metadata } from 'next';
import { Confirmar } from './Confirmar';

export const metadata: Metadata = {
  title: 'Confirmar factura · Geeks Ecuador',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';

/** Pública, sin login: el cliente dice si recibió una factura (docs/25). No muestra monto ni datos de la cuenta. */
export default async function FacturaPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ no?: string }>;
}) {
  const [{ token }, { no }] = await Promise.all([params, searchParams]);
  return (
    <main className="min-h-dvh bg-white px-5 py-10 sm:py-20">
      <div className="mx-auto max-w-md">
        <p className="text-base font-bold tracking-tight text-gray-900">Geeks Ecuador</p>
        <div className="mt-10">
          <Confirmar token={token} noCorresponde={no === '1'} />
        </div>
      </div>
    </main>
  );
}
