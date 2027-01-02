import type { Metadata } from 'next';
import { PaginaNovedades } from './PaginaNovedades';

export const metadata: Metadata = {
  title: 'Tu trabajo con Geeks',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};
export const dynamic = 'force-dynamic';

/** Pública, sin login: la página del cliente (docs/26). El enlace personal es la credencial. */
export default async function NovedadesPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ baja?: string }>;
}) {
  const [{ token }, { baja }] = await Promise.all([params, searchParams]);
  return (
    <main className="min-h-dvh bg-[#F3F6FB] text-[#14213A] tabular-nums selection:bg-[#CFE3FB]">
      <div className="mx-auto max-w-[62.5rem] px-[1.125rem] py-6 sm:px-6 sm:py-10">
        <PaginaNovedades token={token} baja={baja === '1'} />
      </div>
    </main>
  );
}
