'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { CuentaResumen } from '@backio/shared';
import { api } from '@/lib/api';
import { Icono } from '@/components/ui/Icono';
import { Llamar } from './comun';

const MAX = 5;

/**
 * Lo rojo de los cobros, en el dashboard, el weekly y Mi día. Si no hay nada en riesgo, si la persona no es de gestión o si el
 * servidor falla, no aparece: nunca estorba a la página donde vive.
 */
export function CobrosEnRiesgo({ soloMias = false, clientes }: { soloMias?: boolean; clientes?: string[] }) {
  const [items, setItems] = useState<CuentaResumen[]>([]);
  useEffect(() => {
    api<{ items: CuentaResumen[] }>('/cuentas')
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, []);
  const rojas = items
    .filter((c) => (!soloMias || c.mia) && (!clientes || clientes.includes(c.cliente_id)))
    .map((c) => ({ c, alertas: c.alertas.filter((a) => a.color === 'rojo') }))
    .filter((x) => x.alertas.length);
  if (!rojas.length) return null;
  return (
    <section aria-labelledby="cobros-riesgo" className="rounded-lg border border-red-200 bg-red-50 text-red-900 text-sm">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="cobros-riesgo" className="text-base font-semibold flex items-center gap-2">
          <Icono nombre="alerta" />
          {rojas.length === 1 ? 'Cobro en riesgo: 1 cuenta' : `Cobros en riesgo: ${rojas.length} cuentas`}
        </h2>
        <Link href={soloMias ? '/cuentas?ver=mias' : '/cuentas?ver=todas'} className="font-semibold underline underline-offset-2">
          Ver todas las cuentas
        </Link>
      </div>
      <ul className="border-t border-red-200 divide-y divide-red-200">
        {rojas.slice(0, MAX).map(({ c, alertas }) => (
          <li key={c.cliente_id} className="px-4 py-2.5 grid gap-x-6 gap-y-1 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <div>
              <Link href={`/clientes/${c.cliente_id}?ver=cobro`} className="font-semibold underline-offset-2 hover:underline">
                {c.cliente}
              </Link>
              {!soloMias && <div>{c.ejecutivas.map((e) => e.nombre).join(', ') || 'Sin ejecutiva'}</div>}
            </div>
            <div className="space-y-0.5 min-w-0">
              <p className="break-words">
                {alertas[0]!.titulo}
                {alertas.length > 1 && ` · y ${alertas.length - 1} más`}
              </p>
              {alertas[0]!.llamar && <Llamar c={alertas[0]!.llamar} />}
            </div>
          </li>
        ))}
      </ul>
      {rojas.length > MAX && <p className="border-t border-red-200 px-4 py-2">y {rojas.length - MAX} cuentas más.</p>}
    </section>
  );
}
