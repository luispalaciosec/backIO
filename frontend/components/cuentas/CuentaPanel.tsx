'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  HABILES_POSPONER,
  seFue,
  sumarHabiles,
  type AlertaVista,
  type CuentaDetalle,
  type FacturaVista,
  type ProyectoCobro,
  type Rol,
} from '@backio/shared';
import { api, ApiError } from '@/lib/api';
import { fecha, hoyLocal } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import { Llamar, Luz, TEXTO_SEMAFORO } from './comun';
import { CorreoForm, Facturas, NuevaFactura, PasoForm, type Que } from './Facturas';
import { Mapa, PapelForm, type Guardar, type PapelAbierto } from './Mapa';
import { CobroForm, Proyectos } from './Proyectos';
import { UnirEmpresa } from './UnirEmpresa';
import { Campo, Opciones, Ventana, txt } from './Ventana';

/** Estado de la cuenta y la forma de guardarlo: cada cambio devuelve la cuenta entera ya recalculada. */
export function useCuenta(inicial: CuentaDetalle) {
  const [d, setD] = useState(inicial);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const guardar: Guardar = useCallback(async (metodo, ruta, json) => {
    const r = await api<CuentaDetalle>(`/cuentas${ruta}`, { method: metodo, json });
    setD(r);
    setError(null);
    return r;
  }, []);
  /** Para los botones que guardan sin ventana. Mientras guarda quedan bloqueados: un doble toque no repite el cambio. */
  const conError = (p: Promise<unknown>) => {
    setOcupado(true);
    void p
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'No se pudo guardar. Intenta de nuevo.'))
      .finally(() => setOcupado(false));
  };
  return { d, guardar, conError, error, ocupado };
}

type Solucion =
  | { v: 'factura'; q: Que; f: FacturaVista }
  | { v: 'cobro'; p: ProyectoCobro }
  | { v: 'nueva'; p: ProyectoCobro }
  | ({ v: 'papel' } & PapelAbierto);

/** La acción que corrige la causa de una alerta, para que sea su botón principal. */
function solucionDe(d: CuentaDetalle, a: AlertaVista, puedeEscribirle: boolean): { texto: string; abre: Solucion } | null {
  const f = d.facturas.find((x) => x.id === a.factura_id);
  const p = d.proyectos.find((x) => x.id === a.proyecto_id);
  const papelRoto = (pagadorId?: string) => {
    for (const g of d.mapa.pagadores.filter((x) => !pagadorId || x.pagador_id === pagadorId))
      for (const x of g.papeles)
        if (pagadorId ? x.papel === 'recibe' : x.persona?.id === a.contacto_id) {
          const papeles = pagadorId ? [x.papel] : g.papeles.filter((y) => y.persona?.id === a.contacto_id).map((y) => y.papel);
          return { x, papeles, pagadorId: g.pagador_id };
        }
    return null;
  };
  switch (a.tipo) {
    case 'persona_salio': {
      const r = papelRoto();
      if (!r) return null;
      const re = r.x.reemplazo && !seFue(r.x.reemplazo, hoyLocal()) ? r.x.reemplazo.nombre.split(' ')[0] : null;
      return { texto: re ? `Que lo tome ${re}` : 'Poner a otra persona', abre: { v: 'papel', ...r } };
    }
    case 'correo_fallido': {
      const r = f && papelRoto(f.pagador_id);
      return r ? { texto: 'Cambiar quién recibe', abre: { v: 'papel', ...r } } : null;
    }
    case 'por_facturar':
      return f ? { texto: 'Registrar envío', abre: { v: 'factura', q: 'enviada', f } } : null;
    case 'sin_confirmar':
      if (!f) return null;
      return puedeEscribirle && !f.correo
        ? { texto: 'Pedir confirmación', abre: { v: 'factura', q: 'correo', f } }
        : { texto: 'Ya la confirmaron', abre: { v: 'factura', q: 'recibida', f } };
    case 'vencida':
      return f ? { texto: 'Marcar pagada', abre: { v: 'factura', q: 'pagada', f } } : null;
    case 'sin_factura': {
      if (!p) return null;
      const lista = d.facturas.find((x) => x.proyecto_id === p.id && x.estado === 'por_facturar');
      return lista
        ? { texto: 'Registrar envío', abre: { v: 'factura', q: 'enviada', f: lista } }
        : { texto: 'Agregar factura', abre: { v: 'nueva', p } };
    }
    case 'sin_proforma':
      return p ? { texto: 'Anotar proforma', abre: { v: 'cobro', p } } : null;
    case 'sin_definir_cobro':
      return p ? { texto: 'Definir cobro', abre: { v: 'cobro', p } } : null;
  }
}

export function CuentaPanel({ inicial, rol }: { inicial: CuentaDetalle; rol: Rol | null }) {
  const { d, guardar, conError, error, ocupado } = useCuenta(inicial);
  const [resolver, setResolver] = useState<Solucion | null>(null);
  const [todas, setTodas] = useState(false);
  const [unir, setUnir] = useState(false);
  const [posponer, setPosponer] = useState<AlertaVista | null>(null);
  const ref = useRef<HTMLElement>(null);
  const ver = useSearchParams().get('ver');
  // Los avisos traen aquí directamente.
  useEffect(() => {
    if (ver === 'cobro') ref.current?.scrollIntoView({ block: 'start' });
  }, [ver]);
  const rojas = d.alertas.filter((a) => a.color === 'rojo');
  const puedeEscribirle = d.mia || rol === 'gerencia' || rol === 'admin' || rol === 'operaciones';
  const cerrar = () => setResolver(null);
  /** El reemplazo ya está en el mapa: pasarle el papel es un solo toque. Lo demás abre su ventana. */
  const hacer = (abre: Solucion, a: AlertaVista) => {
    if (a.tipo === 'persona_salio' && abre.v === 'papel' && abre.x.reemplazo && !seFue(abre.x.reemplazo, hoyLocal())) {
      const { x, papeles, pagadorId } = abre;
      conError(
        guardar('PUT', `/${d.cliente_id}/papeles`, {
          papeles,
          pagador_id: pagadorId,
          contacto_id: x.reemplazo!.id,
          reemplazo_id: null,
        }),
      );
    } else setResolver(abre);
  };
  return (
    <section ref={ref} id="cobro" aria-labelledby="cobro-t" className="card overflow-hidden scroll-mt-4">
      <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-gray-200">
        <div className="min-w-0">
          <h2 id="cobro-t" className="text-lg font-semibold">
            Cobro de {d.cliente}
          </h2>
          <p className="text-sm text-gray-600">
            {d.clientes.length ? `Es el mismo para sus ${d.clientes.length} proyectos.` : '¿Esta empresa tiene más proyectos en BackIO?'}{' '}
            <button type="button" className="link-action toque text-sm" onClick={() => setUnir(true)}>
              {d.clientes.length ? 'Cambiar cuáles son' : 'Unirlos'}
            </button>
          </p>
        </div>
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
          {d.alertas.map((a, i) => {
            const sol = solucionDe(d, a, puedeEscribirle);
            return (
              <li
                key={a.clave}
                className={`px-4 sm:px-6 py-3 text-sm flex max-sm:flex-col items-start justify-between gap-x-6 gap-y-2 ${i && !todas ? 'max-sm:hidden' : ''}`}
              >
                <div className="min-w-0 max-w-[75ch] space-y-1">
                  <p className="font-semibold flex gap-2">
                    <Icono nombre={a.color === 'rojo' ? 'alerta' : 'cobro'} className="w-5 h-5 shrink-0" />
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
                <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
                  <button
                    type="button"
                    className="toque font-semibold underline underline-offset-2 hover:no-underline"
                    onClick={() => setPosponer(a)}
                  >
                    Anotar qué hice
                  </button>
                  {sol && (
                    <button type="button" className="btn-ghost" disabled={ocupado} onClick={() => hacer(sol.abre, a)}>
                      {sol.texto}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
          {d.alertas.length > 1 && (
            <li className="sm:hidden px-4">
              <button
                type="button"
                className="toque text-sm font-semibold underline underline-offset-2"
                aria-expanded={todas}
                onClick={() => setTodas(!todas)}
              >
                {todas ? 'Ver solo la primera' : `Ver ${d.alertas.length - 1} más`}
              </button>
            </li>
          )}
        </ul>
      )}
      {error && (
        <p role="alert" className="px-4 sm:px-6 py-3 text-sm bg-red-50 text-red-900 border-b border-red-200">
          {error}
        </p>
      )}

      <Mapa d={d} guardar={guardar} conError={conError} ocupado={ocupado} />
      <div className="border-t border-gray-200">
        <Facturas d={d} guardar={guardar} puedeEscribirle={puedeEscribirle} />
      </div>
      <Proyectos d={d} guardar={guardar} />

      {resolver?.v === 'papel' && <PapelForm d={d} a={resolver} guardar={guardar} alCerrar={cerrar} />}
      {resolver?.v === 'cobro' && <CobroForm d={d} ps={[resolver.p]} guardar={guardar} alCerrar={cerrar} />}
      {resolver?.v === 'nueva' && <NuevaFactura d={d} proyecto={resolver.p} guardar={guardar} alCerrar={cerrar} />}
      {resolver?.v === 'factura' &&
        (resolver.q === 'correo' ? (
          <CorreoForm f={resolver.f} guardar={guardar} alCerrar={cerrar} />
        ) : (
          <PasoForm d={d} f={resolver.f} q={resolver.q} guardar={guardar} alCerrar={cerrar} />
        ))}
      {unir && <UnirEmpresa de={{ id: d.cliente_id, nombre: d.cliente }} alCerrar={() => setUnir(false)} />}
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
