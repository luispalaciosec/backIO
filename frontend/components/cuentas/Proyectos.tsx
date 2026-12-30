'use client';
import { useState } from 'react';
import Link from 'next/link';
import { MODO_LABEL, type CuentaDetalle, type ModoCobro, type ProyectoCobro } from '@backio/shared';
import { hoyLocal } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import type { Guardar } from './Mapa';
import { NuevaFactura } from './Facturas';
import { Campo, Opciones, Ventana, txt } from './Ventana';

/** En qué va un proyecto que se factura aparte, en palabras. */
export function avanceDeCobroTexto(p: ProyectoCobro, d: CuentaDetalle): string {
  const suyas = d.facturas.filter((f) => f.proyecto_id === p.id && f.estado !== 'anulada');
  const proforma = p.proforma_aprobada
    ? `Proforma ${p.proforma_numero ?? ''} aprobada`.replace('  ', ' ')
    : p.proforma_numero
      ? `Proforma ${p.proforma_numero} sin aprobar`
      : 'Sin proforma';
  if (!suyas.length) return `${proforma} · sin factura`;
  const pagadas = suyas.filter((f) => f.estado === 'pagada').length;
  return `${proforma} · ${suyas.length} ${suyas.length === 1 ? 'factura' : 'facturas'}${pagadas ? `, ${pagadas} ${pagadas === 1 ? 'pagada' : 'pagadas'}` : ''}`;
}

export function CobroForm({ d, ps, guardar, alCerrar }: { d: CuentaDetalle; ps: ProyectoCobro[]; guardar: Guardar; alCerrar: () => void }) {
  const uno = ps.length === 1 ? ps[0]! : null;
  const [modo, setModo] = useState<ModoCobro>(uno?.modo ?? 'fee');
  const [aprobada, setAprobada] = useState(uno?.proforma_aprobada ?? false);
  return (
    <Ventana
      titulo={uno ? `Cómo se cobra · ${uno.nombre}` : `Cómo se cobran ${ps.length} proyectos`}
      accion="Guardar"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        await guardar('PUT', `/${d.cliente_id}/cobro`, {
          proyecto_ids: ps.map((p) => p.id),
          modo,
          motivo: txt(f, 'motivo') || null,
          proforma_numero: txt(f, 'proforma') || null,
          proforma_aprobada_el: aprobada ? hoyLocal() : null,
        });
      }}
    >
      <Opciones
        leyenda="Este trabajo"
        nombre="modo"
        valor={modo}
        onCambio={setModo}
        opciones={[
          { id: 'fee', texto: 'Va dentro del fee' },
          { id: 'aparte', texto: 'Se factura aparte', ayuda: 'Necesita proforma aprobada y su propia factura.' },
          { id: 'sin_cobro', texto: 'No se cobra', ayuda: 'Cortesía, garantía o inversión de Geeks.' },
        ]}
      />
      {modo === 'sin_cobro' && (
        <Campo etiqueta="Por qué no se cobra">
          {(id) => <input id={id} name="motivo" required maxLength={300} defaultValue={uno?.motivo ?? ''} className="input" />}
        </Campo>
      )}
      {modo === 'aparte' && (
        <>
          <Campo etiqueta="Número de proforma (opcional)" ayuda="La proforma se hace en PrometIO. Aquí se anota para vigilarla.">
            {(id, a) => (
              <input
                id={id}
                aria-describedby={a}
                name="proforma"
                maxLength={60}
                defaultValue={uno?.proforma_numero ?? ''}
                className="input"
              />
            )}
          </Campo>
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" checked={aprobada} onChange={(e) => setAprobada(e.target.checked)} className="accent-brand" />
            El cliente ya la aprobó
          </label>
        </>
      )}
    </Ventana>
  );
}

export function Proyectos({ d, guardar }: { d: CuentaDetalle; guardar: Guardar }) {
  const [editar, setEditar] = useState<ProyectoCobro[] | null>(null);
  const [facturar, setFacturar] = useState<ProyectoCobro | null>(null);
  const vivos = d.proyectos.filter((p) => p.estado !== 'cancelado');
  const sinDefinir = vivos.filter((p) => p.modo === null);
  const aparte = vivos.filter((p) => p.modo === 'aparte');
  const otros = vivos.filter((p) => p.modo === 'fee' || p.modo === 'sin_cobro');
  if (!vivos.length) return null;
  const nombre = (p: ProyectoCobro) => (
    <span className="min-w-0 break-words">
      <Link className="font-medium hover:underline" href={`/proyectos/${p.id}`}>
        {p.nombre}
      </Link>
      {p.cliente && <span className="opacity-80"> · {p.cliente}</span>}
    </span>
  );
  const cambiar = (p: ProyectoCobro, texto = 'Cambiar') => (
    <button type="button" className="link-action toque text-sm" onClick={() => setEditar([p])}>
      {texto}
    </button>
  );
  return (
    <div className="border-t border-gray-200 text-sm">
      <h3 className="px-4 sm:px-6 pt-4 pb-2 font-semibold text-base">Proyectos: cómo se cobran</h3>
      {sinDefinir.length > 0 && (
        <div className="mx-4 sm:mx-6 mb-4 rounded-md border border-amber-300 bg-amber-50 text-amber-900">
          <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {sinDefinir.length === 1 ? '1 proyecto no dice cómo se cobra' : `${sinDefinir.length} proyectos no dicen cómo se cobran`}
            </span>
            {sinDefinir.length > 1 && (
              <button type="button" className="btn-ghost" onClick={() => setEditar(sinDefinir)}>
                Definir todos juntos
              </button>
            )}
          </div>
          <ul className="border-t border-amber-200 divide-y divide-amber-200">
            {sinDefinir.map((p) => (
              <li key={p.id} className="px-3 py-2 flex flex-wrap justify-between gap-x-4 gap-y-1">
                {nombre(p)}
                {cambiar(p, 'Definir')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {aparte.length > 0 && (
        <ul className="px-4 sm:px-6 divide-y divide-gray-100">
          {aparte.map((p) => (
            <li key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
              <div className="min-w-0">
                {nombre(p)}
                <div className="text-gray-600">Se factura aparte · {avanceDeCobroTexto(p, d)}</div>
              </div>
              <div className="flex items-center gap-4">
                <button type="button" className="link-action toque text-sm" onClick={() => setFacturar(p)}>
                  Agregar factura
                </button>
                {cambiar(p)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {otros.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer list-none px-4 sm:px-6 py-3 font-medium flex items-center gap-2">
            <Icono
              nombre="flecha"
              className="w-4 h-4 text-gray-500 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            />
            Dentro del fee o sin cobro ({otros.length})
          </summary>
          <ul className="px-4 sm:px-6 pb-4 divide-y divide-gray-100">
            {otros.map((p) => (
              <li key={p.id} className="py-2 flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span className="min-w-0">
                  {nombre(p)}
                  <span className="text-gray-600">
                    {' '}
                    · {MODO_LABEL[p.modo!].toLowerCase()}
                    {p.motivo ? `: ${p.motivo}` : ''}
                  </span>
                </span>
                {cambiar(p)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {editar && <CobroForm d={d} ps={editar} guardar={guardar} alCerrar={() => setEditar(null)} />}
      {facturar && <NuevaFactura d={d} proyecto={facturar} guardar={guardar} alCerrar={() => setFacturar(null)} />}
    </div>
  );
}
