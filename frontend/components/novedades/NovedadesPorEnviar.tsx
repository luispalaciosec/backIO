'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { NovedadPendiente } from '@backio/shared';
import { api } from '@/lib/api';
import { Icono } from '@/components/ui/Icono';

/** Novedades listas que nadie ha aprobado (docs/26), en Mi día y Cuentas al día. Sin pendientes o si falla, no aparece. */
export function NovedadesPorEnviar({ soloMias = false }: { soloMias?: boolean }) {
  const [items, setItems] = useState<NovedadPendiente[]>([]);
  useEffect(() => {
    api<{ items: NovedadPendiente[] }>('/novedades/pendientes')
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, []);
  const xs = items.filter((x) => !soloMias || x.mia);
  if (!xs.length) return null;
  return (
    <section aria-labelledby="novedades-por-enviar" className="card px-4 py-3 text-sm">
      <h2 id="novedades-por-enviar" className="text-base font-semibold flex items-center gap-2">
        <Icono nombre="correo" />
        {xs.length === 1 ? '1 cliente espera sus novedades' : `${xs.length} clientes esperan sus novedades`}
      </h2>
      <p className="mt-1 text-gray-700">Ya están escritas. Revísalas y apruébalas para que salgan.</p>
      <ul className="mt-1 flex flex-wrap gap-x-5">
        {xs.map((x) => (
          <li key={x.cliente_id}>
            <Link
              href={`/clientes/${x.cliente_id}?ver=novedades`}
              className="toque font-semibold text-brand underline underline-offset-2 hover:no-underline"
            >
              {x.cliente}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
