'use client';
import { useState } from 'react';
import Link from 'next/link';
import { MODO_LABEL, type CuentaDetalle } from '@backio/shared';
import { useCuenta } from './CuentaPanel';
import { CobroForm, avanceDeCobroTexto } from './Proyectos';

/** En la página del proyecto: cómo se cobra y en qué va. */
export function CobroDeProyecto({ inicial, proyectoId }: { inicial: CuentaDetalle; proyectoId: string }) {
  const { d, guardar } = useCuenta(inicial);
  const [abierto, setAbierto] = useState(false);
  const p = d.proyectos.find((x) => x.id === proyectoId);
  if (!p) return null;
  const alerta = d.alertas.find((a) => a.proyecto_id === proyectoId);
  const tono = !alerta
    ? 'border-gray-200 bg-white'
    : alerta.color === 'rojo'
      ? 'border-red-200 bg-red-50 text-red-900'
      : 'border-amber-300 bg-amber-50 text-amber-900';
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-x-6 gap-y-2 ${tono}`}>
      <div className="min-w-0">
        <span className="font-semibold">Cobro: {p.modo ? MODO_LABEL[p.modo].toLowerCase() : 'sin definir'}</span>
        {p.modo === 'aparte' && ` · ${avanceDeCobroTexto(p, d)}`}
        {p.motivo && ` · ${p.motivo}`}
        {alerta && <p>{alerta.accion}</p>}
      </div>
      <div className="flex items-center gap-4">
        <Link className="link-action text-sm" href={`/clientes/${d.cliente_id}?ver=cobro`}>
          Ver facturas del cliente
        </Link>
        <button type="button" className="btn-ghost" onClick={() => setAbierto(true)}>
          {p.modo ? 'Cambiar' : 'Definir cobro'}
        </button>
      </div>
      {abierto && <CobroForm d={d} ps={[p]} guardar={guardar} alCerrar={() => setAbierto(false)} />}
    </div>
  );
}
