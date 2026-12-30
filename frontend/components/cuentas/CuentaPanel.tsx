'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { HABILES_POSPONER, sumarHabiles, type AlertaVista, type CuentaDetalle, type Rol } from '@backio/shared';
import { api, ApiError } from '@/lib/api';
import { fecha, hoyLocal } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import { Llamar, Luz, TEXTO_SEMAFORO } from './comun';
import { Facturas } from './Facturas';
import { Mapa, type Guardar } from './Mapa';
import { Proyectos } from './Proyectos';
import { Campo, Opciones, Ventana, txt } from './Ventana';

/** Estado de la cuenta y la forma de guardarlo: cada cambio devuelve la cuenta entera ya recalculada. */
export function useCuenta(inicial: CuentaDetalle) {
  const [d, setD] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const guardar: Guardar = useCallback(async (metodo, ruta, json) => {
    const r = await api<CuentaDetalle>(`/cuentas${ruta}`, { method: metodo, json });
    setD(r);
    setError(null);
    return r;
  }, []);
  /** Para los botones que guardan sin ventana. */
  const conError = (p: Promise<unknown>) =>
    void p.catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'No se pudo guardar. Intenta de nuevo.'));
  return { d, guardar, conError, error };
}

export function CuentaPanel({ inicial, rol }: { inicial: CuentaDetalle; rol: Rol | null }) {
  const { d, guardar, conError, error } = useCuenta(inicial);
  const [posponer, setPosponer] = useState<AlertaVista | null>(null);
  const ref = useRef<HTMLElement>(null);
  const ver = useSearchParams().get('ver');
  // Los avisos traen aquí directamente.
  useEffect(() => {
    if (ver === 'cobro') ref.current?.scrollIntoView({ block: 'start' });
  }, [ver]);
  const rojas = d.alertas.filter((a) => a.color === 'rojo');
  const puedeEscribirle = d.mia || rol === 'gerencia' || rol === 'admin' || rol === 'operaciones';
  return (
    <section ref={ref} id="cobro" aria-labelledby="cobro-t" className="card overflow-hidden scroll-mt-4">
      <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-gray-200">
        <h2 id="cobro-t" className="text-lg font-semibold">
          Cobro de {d.cliente}
        </h2>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <Luz color={d.semaforo_facturas} texto={`Facturas: ${TEXTO_SEMAFORO.facturas[d.semaforo_facturas].toLowerCase()}`} />
          <Luz color={d.pagos} texto={`Pagos: ${TEXTO_SEMAFORO.pagos[d.pagos].toLowerCase()}`} />
        </div>
      </div>

      {d.alertas.length > 0 && (
        <ul
          aria-label="Lo que pone en riesgo el cobro"
          className={
            rojas.length ? 'bg-red-50 text-red-900 divide-y divide-red-200' : 'bg-amber-50 text-amber-900 divide-y divide-amber-200'
          }
        >
          {d.alertas.map((a) => (
            <li key={a.clave} className="px-4 sm:px-6 py-3 text-sm flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
              <div className="min-w-0 max-w-[75ch] space-y-1">
                <p className="font-semibold flex gap-2">
                  <Icono nombre={a.color === 'rojo' ? 'alerta' : 'cobro'} className="w-5 h-5" />
                  <span className="min-w-0 break-words">{a.titulo}</span>
                </p>
                <p>{a.accion}</p>
                {a.llamar && <Llamar c={a.llamar} />}
                {(a.nota || a.pospuesta_hasta) && (
                  <p className="text-gray-700">
                    {a.nota ? `Nota: ${a.nota}` : ''}
                    {a.nota && a.pospuesta_hasta ? ' · ' : ''}
                    {a.pospuesta_hasta ? `en espera hasta el ${fecha(a.pospuesta_hasta)}` : ''}
                  </p>
                )}
              </div>
              <button type="button" className="btn-ghost shrink-0" onClick={() => setPosponer(a)}>
                Anotar qué hice
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="px-4 sm:px-6 py-3 text-sm bg-red-50 text-red-900 border-b border-red-200">
          {error}
        </p>
      )}

      <Mapa d={d} guardar={guardar} conError={conError} />
      <div className="border-t border-gray-200">
        <Facturas d={d} guardar={guardar} conError={conError} puedeEscribirle={puedeEscribirle} />
      </div>
      <Proyectos d={d} guardar={guardar} />

      {posponer && <NotaForm d={d} a={posponer} guardar={guardar} alCerrar={() => setPosponer(null)} />}
    </section>
  );
}

function NotaForm({ d, a, guardar, alCerrar }: { d: CuentaDetalle; a: AlertaVista; guardar: Guardar; alCerrar: () => void }) {
  const hoy = hoyLocal();
  const dias = Array.from({ length: HABILES_POSPONER }, (_, i) => sumarHabiles(hoy, i + 1));
  const [hasta, setHasta] = useState('');
  return (
    <Ventana
      titulo="Qué hiciste"
      accion="Guardar nota"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        await guardar('PUT', `/${d.cliente_id}/alertas`, { clave: a.clave, nota: txt(f, 'nota') || null, pospuesta_hasta: hasta || null });
      }}
    >
      <p className="text-sm text-gray-700">{a.titulo}. Sigue a la vista hasta que se corrija la causa.</p>
      <Campo etiqueta="Nota">
        {(id) => (
          <input
            id={id}
            name="nota"
            required
            maxLength={500}
            defaultValue={a.nota ?? ''}
            className="input"
            placeholder="Llamé, me confirman mañana"
          />
        )}
      </Campo>
      <Opciones
        leyenda="Volver a avisar"
        nombre="hasta"
        valor={hasta}
        onCambio={setHasta}
        opciones={[{ id: '', texto: 'Cuando toque' }, ...dias.map((x) => ({ id: x, texto: `Después del ${fecha(x)}` }))]}
      />
    </Ventana>
  );
}
