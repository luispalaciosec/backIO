'use client';
import { useRef, useState } from 'react';
import {
  PAGADOR_PRINCIPAL,
  PAPEL_LABEL,
  UNA_SOLA_PERSONA,
  PAPELES,
  esPapelDeCobro,
  estaciones,
  estadoFactura,
  papelesEnPalabras,
  seFue,
  type Contacto,
  type CuentaDetalle,
  type EstacionMapa,
  type Pagador,
  type Papel,
  type PapelMapa,
} from '@backio/shared';
import { fecha, hoyLocal, iniciales } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import { Llamar, TONO } from './comun';
import { Campo, Opciones, Ventana, txt } from './Ventana';

export type Guardar = (metodo: 'POST' | 'PUT' | 'PATCH', ruta: string, json?: unknown) => Promise<CuentaDetalle>;
/** Lo que se abre en la ventana: quién está ahí hoy y todo lo que hace en ese punto. */
export type PapelAbierto = { x: PapelMapa; papeles: Papel[]; pagadorId: string | null };
type Abierta =
  | ({ v: 'papel' } & PapelAbierto)
  | { v: 'persona'; c: Contacto | null }
  | { v: 'salida'; c: Contacto }
  | { v: 'reglas'; p: Pagador | null };

const quien = (ps: readonly Papel[]) => (ps.length ? `Quién ${papelesEnPalabras(ps).toLowerCase()}` : 'Otra persona del recorrido');
const vacia = (papel: Papel): PapelMapa => ({ papel, color: 'gris', persona: null, reemplazo: null, falta: null });
const DESDE = { emision: 'desde que se emite', recepcion: 'desde que la recibe', tope: 'desde la fecha tope' } as const;

/** Nadie guardó reglas todavía: lo que hay son los valores de arranque y no se muestran como si fueran del cliente. */
export const sinReglas = (p: Pagador): boolean =>
  p.id === PAGADOR_PRINCIPAL || (p.dia_tope === null && p.plazo_dias === null && p.entrega_retencion && !p.factura_mensual);

export function reglasEnPalabras(p: Pagador): string {
  return [
    p.dia_tope ? `Recibe facturas hasta el ${p.dia_tope}` : 'Sin fecha tope',
    p.plazo_dias === null ? 'plazo de pago sin definir' : `paga a ${p.plazo_dias} días ${DESDE[p.plazo_desde]}`,
    p.entrega_retencion ? 'entrega retención' : 'no entrega retención',
    p.factura_mensual ? 'se factura todos los meses' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Facturas que hoy esperan en una estación: enviadas, a que las reciban; recibidas, a que las paguen. */
const ESPERA: Partial<Record<Papel, string>> = { recibe: 'enviada', paga: 'recibida' };

/** Una estación del recorrido. El tramo se ve cortado antes y después de donde no hay nadie. */
function Estacion({
  x,
  llega,
  sale,
  esperan,
  ocupado,
  abrir,
  tomar,
}: {
  x: EstacionMapa;
  /** Cómo está el tramo que llega (en fila) y el que sale (en columna). Null: no hay. */
  llega: Tramo | null;
  sale: Tramo | null;
  esperan: number;
  ocupado: boolean;
  abrir: () => void;
  tomar: (c: Contacto) => void;
}) {
  const hoy = hoyLocal();
  const ido = !!x.persona && seFue(x.persona, hoy);
  const tono = TONO[x.color];
  const reemplazo = x.reemplazo && !seFue(x.reemplazo, hoy) ? x.reemplazo : null;
  return (
    <li className="relative flex sm:flex-col sm:items-center gap-3 sm:gap-2 sm:text-center min-w-0 pb-6 sm:pb-0">
      {llega && (
        <span
          aria-hidden
          className={`hidden sm:block absolute top-7 right-1/2 mr-8 w-[calc(100%-4rem)] -translate-y-1/2 border-t-[3px] ${LINEA[llega]}`}
        >
          <Icono nombre="flecha" className={`absolute -right-2 -top-[13.5px] w-6 h-6 ${PUNTA[llega]}`} />
        </span>
      )}
      {sale && (
        <span aria-hidden className={`sm:hidden absolute left-7 -translate-x-1/2 top-[3.75rem] bottom-0 border-l-[3px] ${LINEA[sale]}`} />
      )}
      <button
        type="button"
        onClick={abrir}
        aria-label={`${papelesEnPalabras(x.papeles)}: ${x.persona?.nombre ?? 'nadie'}. Ver y cambiar`}
        className={`relative shrink-0 w-14 h-14 rounded-full border-[3px] text-base font-bold inline-flex items-center justify-center transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-brand ${tono.aro} ${x.persona && !ido ? '' : 'border-dashed'}`}
      >
        {x.persona ? <span className={ido ? 'opacity-50 line-through' : ''}>{iniciales(x.persona.nombre)}</span> : <Icono nombre="mas" />}
        {reemplazo && (
          <span
            className="absolute -right-2.5 -bottom-1 w-7 h-7 rounded-full border-2 border-white bg-gray-600 text-white text-[11px] font-semibold inline-flex items-center justify-center"
            aria-hidden
          >
            {iniciales(reemplazo.nombre)}
          </span>
        )}
      </button>
      <div className="min-w-0 max-w-full sm:px-1">
        <div className="text-sm text-gray-600 text-balance">{papelesEnPalabras(x.papeles)}</div>
        <div className={`font-semibold break-words ${ido ? 'line-through text-gray-500' : ''}`}>{x.persona?.nombre ?? 'Nadie'}</div>
        {x.persona?.cargo && <div className="text-sm text-gray-600 break-words">{x.persona.cargo}</div>}
        {reemplazo && <div className="text-sm text-gray-600 break-words">Reemplazo: {reemplazo.nombre}</div>}
        {x.falta && <div className={`text-sm font-medium ${tono.texto}`}>{x.falta}</div>}
        {esperan > 0 && (
          <a
            href="#facturas"
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2 py-1 text-sm font-medium text-gray-800 hover:border-brand hover:text-brand [@media(pointer:coarse)]:min-h-11"
          >
            <Icono nombre="cobro" className="w-4 h-4" />
            {esperan === 1 ? '1 factura espera aquí' : `${esperan} facturas esperan aquí`}
          </a>
        )}
        {ido && reemplazo && (
          <div>
            <button type="button" className="btn-secondary mt-2 px-3 py-1.5" disabled={ocupado} onClick={() => tomar(reemplazo)}>
              Que lo tome {reemplazo.nombre.split(' ')[0]}
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

/** Con pocas personas el recorrido se junta al centro en vez de estirarse. */
const ANCHO: Record<number, string> = { 1: 'sm:max-w-xs', 2: 'sm:max-w-xl', 3: 'sm:max-w-3xl' };

type Tramo = 'sano' | 'roto';
const LINEA: Record<Tramo, string> = { sano: 'border-gray-300', roto: 'border-dashed border-red-500' };
const PUNTA: Record<Tramo, string> = { sano: 'text-gray-400', roto: 'text-red-500' };
const tramo = (...xs: (PapelMapa | undefined)[]): Tramo => (xs.some((x) => x?.color === 'rojo') ? 'roto' : 'sano');

export function Mapa({
  d,
  guardar,
  conError,
  ocupado,
}: {
  d: CuentaDetalle;
  guardar: Guardar;
  conError: (p: Promise<unknown>) => void;
  ocupado: boolean;
}) {
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  // Una ventana puede dar paso a otra (persona → «Ya no trabaja ahí»): al cerrar la última, el foco vuelve a donde empezó.
  const origen = useRef<Element | null>(null);
  const abrir = (a: Abierta) => {
    origen.current = document.activeElement;
    setAbierta(a);
  };
  const cerrar = () => {
    setAbierta(null);
    if (origen.current instanceof HTMLElement) origen.current.focus();
  };
  const hoy = hoyLocal();
  const base = `/${d.cliente_id}`;
  const varios = d.mapa.pagadores.length > 1;
  const pagador = (id: string) => d.pagadores.find((p) => p.id === id);
  const vacio = d.mapa.color === 'gris';
  const fila = (xs: { x: EstacionMapa; pagadorId: string | null }[], sigue?: Tramo) =>
    xs.map(({ x, pagadorId }, i) => (
      <Estacion
        key={`${pagadorId}-${x.papel}`}
        x={x}
        llega={i ? tramo(xs[i - 1]!.x, x) : null}
        sale={xs[i + 1] ? tramo(x, xs[i + 1]!.x) : (sigue ?? null)}
        esperan={d.facturas.filter((f) => f.pagador_id === pagadorId && x.papeles.some((p) => f.estado === ESPERA[p])).length}
        ocupado={ocupado}
        abrir={() => abrir({ v: 'papel', x, papeles: x.papeles, pagadorId })}
        tomar={(c) =>
          conError(guardar('PUT', `${base}/papeles`, { papeles: x.papeles, pagador_id: pagadorId, contacto_id: c.id, reemplazo_id: null }))
        }
      />
    ));
  const primero = d.mapa.pagadores[0];
  // Con una sola razón social es un único recorrido; con varias, lo del cliente es el tronco y cada una, un ramal.
  const delCliente = estaciones(d.mapa.cliente).map((x) => ({ x, pagadorId: null as string | null }));
  const recorrido = estaciones([...d.mapa.cliente, ...(primero?.papeles ?? [])]).map((x) => ({
    x,
    pagadorId: x.papeles.some(esPapelDeCobro) ? primero!.pagador_id : null,
  }));
  const sinPaso = (['decide', 'aprueba'] as const).filter((p) => !d.mapa.cliente.some((x) => x.papel === p));
  const ramales = d.mapa.pagadores.map((g) => tramo(...g.papeles));
  // Hasta tres razones sociales caben en fila; con más, el árbol va en vertical también en escritorio.
  const enFila = ramales.length <= 3;
  const editarReglas = (p: Pagador) => (
    <button type="button" className="link-action text-sm" onClick={() => abrir({ v: 'reglas', p })}>
      {sinReglas(p) ? 'Definir reglas' : 'Cambiar reglas'}
    </button>
  );
  const reglas = (p: Pagador) => (
    <>
      {sinReglas(p) ? 'Reglas de cobro sin definir' : reglasEnPalabras(p)} · {editarReglas(p)}
    </>
  );
  const vigentes = d.contactos.filter((c) => !seFue(c, hoy));
  const idos = d.contactos.filter((c) => seFue(c, hoy));
  const papelesDe = (id: string) => [...new Set(d.papeles.filter((p) => p.contacto_id === id).map((p) => PAPEL_LABEL[p.papel]))];

  return (
    <div>
      <div className="px-4 sm:px-6 pt-5 pb-6">
        {vacio && primero && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border border-gray-200 bg-gray-50 px-4 py-3">
            <p className="text-sm text-gray-700 max-w-[60ch]">
              Todavía no se sabe quién recibe ni quién paga las facturas de este cliente. Empieza por quien las recibe: si la misma persona
              también paga o aprueba, lo marcas ahí mismo.
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => abrir({ v: 'papel', x: primero.papeles[0]!, papeles: ['recibe'], pagadorId: primero.pagador_id })}
            >
              Poner quién recibe la factura
            </button>
          </div>
        )}
        {varios ? (
          <>
            {/* Con dos personas, tres columnas y la última vacía: la segunda queda al centro y de ahí salen los ramales. */}
            {delCliente.length > 0 && (
              <ol
                className={`grid ${delCliente.length === 1 ? (enFila ? 'max-w-xs lg:mx-auto' : 'max-w-xs sm:justify-items-start') : enFila ? 'sm:grid-cols-2 lg:grid-cols-3 lg:max-w-3xl lg:mx-auto' : 'sm:grid-cols-2 sm:max-w-md'}`}
              >
                {fila(delCliente, tramo(delCliente.at(-1)?.x))}
              </ol>
            )}
            {enFila && delCliente.length > 0 && (
              <div aria-hidden className={`hidden lg:block mx-auto mt-3 h-6 w-0 border-l-[3px] ${LINEA[tramo(delCliente.at(-1)?.x)]}`} />
            )}
            <div className={enFila ? 'lg:grid lg:auto-cols-fr lg:grid-flow-col sm:max-lg:mt-6' : 'sm:mt-6'}>
              {d.mapa.pagadores.map((g, i) => {
                const p = pagador(g.pagador_id)!;
                const ultimo = i === ramales.length - 1;
                const linea = LINEA[ramales[i]!];
                return (
                  <section
                    key={g.pagador_id}
                    aria-label={p.nombre}
                    className={`relative ${delCliente.length ? 'pl-12' : ''} pb-6 last:pb-0 ${enFila ? 'lg:pl-4 lg:pr-4 lg:pt-7 lg:pb-0' : ''}`}
                  >
                    {/* En columna: tronco a la izquierda y una rama hacia cada razón social. */}
                    <span aria-hidden className={`${enFila ? 'lg:hidden' : ''} ${delCliente.length ? '' : 'hidden'}`}>
                      <span className={`absolute left-7 -translate-x-1/2 top-0 h-3 border-l-[3px] border-gray-300`} />
                      {!ultimo && <span className="absolute left-7 -translate-x-1/2 top-3 bottom-0 border-l-[3px] border-gray-300" />}
                      <span className={`absolute left-7 top-3 w-4 border-t-[3px] ${linea}`} />
                    </span>
                    {enFila && delCliente.length > 0 && (
                      <span aria-hidden className="hidden lg:block">
                        <span
                          className="absolute top-0 border-t-[3px] border-gray-300"
                          style={{ left: i ? 0 : 'calc(50% - 1.5px)', right: ultimo ? 'calc(50% - 1.5px)' : 0 }}
                        />
                        <span className={`absolute left-1/2 -translate-x-1/2 top-0 h-6 border-l-[3px] ${linea}`} />
                      </span>
                    )}
                    <div className={`text-sm mb-4 ${enFila ? 'lg:text-center' : ''}`}>
                      <h3 className="font-semibold text-base">{p.nombre}</h3>
                      <p className="text-gray-700">{reglas(p)}</p>
                    </div>
                    <ol className={`grid sm:grid-flow-col sm:auto-cols-fr ${enFila ? 'max-lg:max-w-md' : 'max-w-md'}`}>
                      {fila(estaciones(g.papeles).map((x) => ({ x, pagadorId: g.pagador_id })))}
                    </ol>
                  </section>
                );
              })}
            </div>
          </>
        ) : (
          <>
            <ol className={`grid sm:grid-flow-col sm:auto-cols-fr sm:mx-auto ${ANCHO[recorrido.length] ?? ''}`}>{fila(recorrido)}</ol>
            {d.pagadores
              .filter((p) => p.activo)
              .map((p) => (
                <p key={p.id} className="mt-5 text-sm text-gray-700 sm:text-center">
                  {reglas(p)}
                </p>
              ))}
          </>
        )}
        {sinPaso.length > 0 && !vacio && (
          <p className="mt-3 text-sm text-gray-600 sm:text-center">
            ¿Alguien más {sinPaso.map((p) => PAPEL_LABEL[p].toLowerCase()).join(' o ')} en este cliente?{' '}
            <button
              type="button"
              className="link-action toque text-sm"
              onClick={() => abrir({ v: 'papel', x: vacia(sinPaso[0]!), papeles: [...sinPaso], pagadorId: null })}
            >
              Agregar persona al recorrido
            </button>
          </p>
        )}
        {d.mapa.motivos.includes(UNA_SOLA_PERSONA) && (
          <p className="mt-5 flex items-center gap-2 text-sm font-medium text-amber-800 sm:justify-center">
            <Icono nombre="alerta" className="w-4 h-4" />
            {UNA_SOLA_PERSONA}. Si se va, nadie más conoce el cobro.
          </p>
        )}
      </div>

      <div className="border-t border-gray-100 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <span className={d.mapa.por_confirmar ? 'text-amber-800 font-medium' : 'text-gray-600'}>
          {d.confirmado_el ? `Mapa confirmado el ${fecha(d.confirmado_el)}` : 'Mapa sin confirmar'}
          {d.mapa.por_confirmar && d.confirmado_el ? ': ¿sigue igual?' : ''}
        </span>
        {d.papeles.some((p) => p.contacto_id) && (
          <button
            type="button"
            disabled={ocupado}
            className={d.mapa.por_confirmar ? 'btn-secondary' : 'link-action toque text-sm'}
            onClick={() => conError(guardar('POST', `${base}/confirmar-mapa`))}
          >
            Confirmar que sigue igual
          </button>
        )}
      </div>

      <details className="border-t border-gray-100 group">
        <summary className="cursor-pointer list-none px-4 sm:px-6 py-3 text-sm font-medium flex items-center gap-2">
          <Icono
            nombre="flecha"
            className="w-4 h-4 text-gray-500 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          Personas del cliente ({vigentes.length}) y razones sociales
        </summary>
        <div className="px-4 sm:px-6 pb-5 space-y-4 text-sm">
          <ul className="divide-y divide-gray-100">
            {vigentes.map((c) => (
              <li key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                  <Llamar c={c} />
                  {papelesDe(c.id).length > 0 && <div className="text-gray-600">{papelesDe(c.id).join(' · ')}</div>}
                </div>
                <div className="flex gap-4">
                  <button type="button" className="link-action toque text-sm" onClick={() => abrir({ v: 'persona', c })}>
                    Editar
                  </button>
                  <button type="button" className="link-danger toque text-sm" onClick={() => abrir({ v: 'salida', c })}>
                    Ya no trabaja ahí
                  </button>
                </div>
              </li>
            ))}
            {vigentes.length === 0 && <li className="py-2 text-gray-600">Todavía no hay personas. Agrega a quien recibe las facturas.</li>}
          </ul>
          {idos.length > 0 && (
            <ul className="space-y-1 text-gray-600">
              {idos.map((c) => (
                <li key={c.id}>
                  {c.nombre} salió el {fecha(c.salio_el)}.{' '}
                  <button
                    type="button"
                    className="link-action toque text-sm"
                    disabled={ocupado}
                    onClick={() => conError(guardar('PUT', `${base}/contactos/${c.id}/salida`, { salio_el: null }))}
                  >
                    Fue un error, sigue ahí
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost" onClick={() => abrir({ v: 'persona', c: null })}>
              Agregar persona
            </button>
            <button type="button" className="btn-ghost" onClick={() => abrir({ v: 'reglas', p: null })}>
              Agregar otra razón social
            </button>
          </div>
          {d.pagadores.some((p) => !p.activo) && (
            <p className="text-gray-600">
              Ya no se usan:{' '}
              {d.pagadores
                .filter((p) => !p.activo)
                .map((p) => (
                  <button key={p.id} type="button" className="link-action text-sm mr-3" onClick={() => abrir({ v: 'reglas', p })}>
                    {p.nombre}
                  </button>
                ))}
            </p>
          )}
        </div>
      </details>

      {abierta?.v === 'papel' && (
        <PapelForm d={d} a={abierta} guardar={guardar} alCerrar={cerrar} alSalir={(c) => setAbierta({ v: 'salida', c })} />
      )}
      {abierta?.v === 'persona' && (
        <Ventana
          titulo={abierta.c ? `Datos de ${abierta.c.nombre}` : 'Nueva persona del cliente'}
          accion="Guardar persona"
          alCerrar={cerrar}
          alGuardar={async (f) => {
            await guardar(abierta.c ? 'PUT' : 'POST', `${base}/contactos${abierta.c ? `/${abierta.c.id}` : ''}`, datosPersona(f));
          }}
        >
          <CamposPersona c={abierta.c} />
        </Ventana>
      )}
      {abierta?.v === 'salida' && (
        <Ventana
          titulo={`${abierta.c.nombre} ya no trabaja ahí`}
          accion="Registrar salida"
          peligro
          alCerrar={cerrar}
          alGuardar={async (f) => {
            await guardar('PUT', `${base}/contactos/${abierta.c.id}/salida`, { salio_el: txt(f, 'salio_el') });
          }}
        >
          <Impacto d={d} c={abierta.c} />
          <Campo etiqueta="¿Desde cuándo?">
            {(id) => <input id={id} name="salio_el" type="date" required max={hoy} defaultValue={hoy} className="input" />}
          </Campo>
        </Ventana>
      )}
      {abierta?.v === 'reglas' && <ReglasForm base={base} p={abierta.p} d={d} guardar={guardar} alCerrar={cerrar} />}
    </div>
  );
}

const datosPersona = (f: FormData) => ({
  nombre: txt(f, 'nombre'),
  cargo: txt(f, 'cargo'),
  correo: txt(f, 'correo'),
  telefono: txt(f, 'telefono'),
});

function CamposPersona({ c }: { c: Contacto | null }) {
  return (
    <>
      <Campo etiqueta="Nombre">
        {(id) => <input id={id} name="nombre" required maxLength={120} defaultValue={c?.nombre} className="input" autoComplete="off" />}
      </Campo>
      <Campo etiqueta="Cargo (opcional)">
        {(id) => <input id={id} name="cargo" maxLength={120} defaultValue={c?.cargo ?? ''} className="input" autoComplete="off" />}
      </Campo>
      <Campo etiqueta="Correo" ayuda="Ahí se le pide confirmar que recibió la factura.">
        {(id, a) => (
          <input
            id={id}
            aria-describedby={a}
            name="correo"
            type="email"
            maxLength={200}
            defaultValue={c?.correo ?? ''}
            className="input"
            autoComplete="off"
          />
        )}
      </Campo>
      <Campo etiqueta="Teléfono">
        {(id) => (
          <input id={id} name="telefono" type="tel" maxLength={40} defaultValue={c?.telefono ?? ''} className="input" autoComplete="off" />
        )}
      </Campo>
    </>
  );
}

/** Lo que queda sin responsable si la persona se va, antes de guardarlo. */
function Impacto({ d, c }: { d: CuentaDetalle; c: Contacto }) {
  const suyos = d.papeles.filter((p) => p.contacto_id === c.id);
  const cobro = new Set(suyos.filter((p) => p.pagador_id).map((p) => p.pagador_id));
  const abiertas = d.facturas.filter((f) => cobro.has(f.pagador_id) && !['pagada', 'anulada'].includes(estadoFactura(f)));
  if (!suyos.length) return <p className="text-sm text-gray-700">No tiene ningún papel en el mapa. Queda en la historia, no se borra.</p>;
  return (
    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-900 space-y-1">
      <p className="font-semibold">Queda sin responsable:</p>
      <ul className="list-disc pl-5">
        {[...new Set(suyos.map((p) => PAPEL_LABEL[p.papel]))].map((x) => (
          <li key={x}>{x}</li>
        ))}
        {abiertas.map((f) => (
          <li key={f.id}>{f.numero ? `Factura ${f.numero}` : f.concepto}</li>
        ))}
      </ul>
      {cobro.size > 0 && <p>Se avisa al instante a la ejecutiva, operaciones y gerencia.</p>}
    </div>
  );
}

const NUEVA = 'nueva';
export function PapelForm({
  d,
  a,
  guardar,
  alCerrar,
  alSalir,
}: {
  d: CuentaDetalle;
  a: PapelAbierto;
  guardar: Guardar;
  alCerrar: () => void;
  /** «Ya no trabaja ahí» desde la misma persona. */
  alSalir?: (c: Contacto) => void;
}) {
  const hoy = hoyLocal();
  const vigentes = d.contactos.filter((c) => !seFue(c, hoy));
  const vivo = (c: Contacto | null) => (c && !seFue(c, hoy) ? c.id : '');
  // Si quien estaba se fue, se propone a su reemplazo y no se deja el papel vacío.
  const relevar = !!a.x.persona && seFue(a.x.persona, hoy) && a.papeles.some(esPapelDeCobro);
  const [marcados, setMarcados] = useState<Papel[]>(a.papeles);
  const [quienEs, setQuien] = useState(vivo(a.x.persona) || (relevar && vivo(a.x.reemplazo)) || (vigentes.length ? '' : NUEVA));
  // Si la persona se creó y falló asignarla, al reintentar no se crea otra vez.
  const [creada, setCreada] = useState<string | null>(null);
  const actual = a.x.persona;
  // Con varias razones sociales, lo del cliente y lo de cada una se llenan por separado.
  const varias = d.mapa.pagadores.length > 1;
  const pagadorId = a.pagadorId ?? (varias ? null : (d.mapa.pagadores[0]?.pagador_id ?? null));
  const posibles = varias ? PAPELES.filter((p) => esPapelDeCobro(p) === !!a.pagadorId) : PAPELES;
  const ocupa = (p: Papel) => {
    const o = d.papeles.find((y) => y.papel === p && (!esPapelDeCobro(p) || y.pagador_id === pagadorId))?.contacto_id;
    return o && o !== actual?.id && o !== quienEs ? d.contactos.find((c) => c.id === o)?.nombre : null;
  };
  const razon = d.mapa.pagadores.length > 1 ? d.pagadores.find((p) => p.id === a.pagadorId)?.nombre : null;
  return (
    <Ventana
      titulo={[quien(a.papeles), razon, actual?.nombre].filter(Boolean).join(' · ')}
      accion="Guardar"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        let contacto_id: string | null = quienEs || null;
        if (quienEs === NUEVA) {
          contacto_id = creada;
          if (!contacto_id) {
            const antes = new Set(d.contactos.map((c) => c.id));
            const r = await guardar('POST', `/${d.cliente_id}/contactos`, datosPersona(f));
            contacto_id = r.contactos.find((c) => !antes.has(c.id))?.id ?? null;
            setCreada(contacto_id);
          }
        }
        // Sin persona, queda vacío lo que se abrió. Si es la misma de antes, lo que se desmarca queda sin nadie; si es otra,
        // lo que no se marca lo sigue haciendo quien estaba.
        const papeles = contacto_id ? marcados : a.papeles;
        const soltar = contacto_id && contacto_id === actual?.id ? a.papeles.filter((p) => !marcados.includes(p)) : [];
        if (papeles.length + soltar.length === 0) return;
        await guardar('PUT', `/${d.cliente_id}/papeles`, {
          papeles,
          soltar,
          pagador_id: pagadorId,
          contacto_id,
          reemplazo_id: contacto_id ? txt(f, 'reemplazo') || null : null,
        });
      }}
    >
      {actual && (
        <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm space-y-1.5">
          <Llamar c={actual} />
          {seFue(actual, hoy) ? (
            <p className="font-medium text-red-700">Ya no trabaja ahí desde el {fecha(actual.salio_el)}.</p>
          ) : (
            alSalir && (
              <div>
                <button type="button" className="link-danger toque text-sm" onClick={() => alSalir(actual)}>
                  Ya no trabaja ahí
                </button>
              </div>
            )
          )}
        </div>
      )}
      <Campo etiqueta={actual ? 'Quién lo hace' : 'Persona'}>
        {(id) => (
          <select id={id} className="input" required={relevar} value={quienEs} onChange={(e) => setQuien(e.target.value)}>
            <option value="">{relevar ? 'Elige quién toma su lugar' : 'Nadie todavía'}</option>
            {vigentes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
                {c.cargo ? ` · ${c.cargo}` : ''}
              </option>
            ))}
            <option value={NUEVA}>Agregar persona nueva…</option>
          </select>
        )}
      </Campo>
      {quienEs === NUEVA && !creada && <CamposPersona c={null} />}
      {quienEs && (
        <fieldset>
          <legend className="text-sm font-medium text-gray-800 mb-1">¿Qué hace? Marca todo lo que le toca</legend>
          <div className="grid grid-cols-2 gap-1.5">
            {posibles.map((p) => (
              <label
                key={p}
                className="flex items-start gap-2.5 rounded-md border border-gray-200 px-3 py-2 text-sm cursor-pointer has-[:checked]:border-brand has-[:checked]:bg-brand/5 [@media(pointer:coarse)]:min-h-11"
              >
                <input
                  type="checkbox"
                  checked={marcados.includes(p)}
                  onChange={(e) => setMarcados(posibles.filter((y) => (y === p ? e.target.checked : marcados.includes(y))))}
                  className="mt-0.5 accent-brand"
                />
                <span className="min-w-0">
                  {PAPEL_LABEL[p]}
                  {ocupa(p) && <span className="block text-xs text-gray-600 break-words">Hoy: {ocupa(p)}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {quienEs && vigentes.some((c) => c.id !== quienEs) && (
        <Campo etiqueta="Reemplazo" ayuda="A quién acudir si esta persona falta o se va.">
          {(id, ay) => (
            <select id={id} aria-describedby={ay} name="reemplazo" className="input" defaultValue={vivo(a.x.reemplazo)}>
              <option value="">Sin reemplazo</option>
              {vigentes
                .filter((c) => c.id !== quienEs)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
            </select>
          )}
        </Campo>
      )}
    </Ventana>
  );
}

function ReglasForm({
  base,
  p,
  d,
  guardar,
  alCerrar,
}: {
  base: string;
  p: Pagador | null;
  d: CuentaDetalle;
  guardar: Guardar;
  alCerrar: () => void;
}) {
  const [desde, setDesde] = useState<Pagador['plazo_desde']>(p?.plazo_desde ?? 'emision');
  const entero = (f: FormData, k: string) => (txt(f, k) ? Number(txt(f, k)) : null);
  const otras = d.pagadores.filter((x) => x.activo && x.id !== p?.id).length;
  return (
    <Ventana
      titulo={p ? `Reglas de cobro · ${p.nombre}` : 'Otra razón social que paga'}
      accion="Guardar reglas"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        const datos = {
          nombre: txt(f, 'nombre'),
          ruc: txt(f, 'ruc'),
          dia_tope: entero(f, 'dia_tope'),
          plazo_dias: entero(f, 'plazo_dias'),
          plazo_desde: desde,
          entrega_retencion: f.has('entrega_retencion'),
          factura_mensual: f.has('factura_mensual'),
          activo: p && otras > 0 ? !f.has('inactiva') : (p?.activo ?? true),
        };
        await guardar(p ? 'PUT' : 'POST', `${base}/pagadores${p ? `/${p.id}` : ''}`, datos);
      }}
    >
      <Campo etiqueta="Razón social">
        {(id) => <input id={id} name="nombre" required maxLength={160} defaultValue={p?.nombre} className="input" autoComplete="off" />}
      </Campo>
      <Campo etiqueta="RUC (opcional)">
        {(id) => (
          <input id={id} name="ruc" inputMode="numeric" maxLength={20} defaultValue={p?.ruc ?? ''} className="input" autoComplete="off" />
        )}
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Recibe hasta el día" ayuda="Del mes. Vacío: sin tope.">
          {(id, a) => (
            <input
              id={id}
              aria-describedby={a}
              name="dia_tope"
              type="number"
              inputMode="numeric"
              min={1}
              max={31}
              defaultValue={p?.dia_tope ?? ''}
              className="input"
            />
          )}
        </Campo>
        <Campo etiqueta="Plazo de pago" ayuda="En días. 0: contado.">
          {(id, a) => (
            <input
              id={id}
              aria-describedby={a}
              name="plazo_dias"
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              defaultValue={p?.plazo_dias ?? ''}
              className="input"
            />
          )}
        </Campo>
      </div>
      <Opciones
        leyenda="El plazo se cuenta"
        nombre="plazo_desde"
        valor={desde}
        onCambio={setDesde}
        opciones={[
          { id: 'emision', texto: 'Desde que se emite la factura' },
          { id: 'recepcion', texto: 'Desde que el cliente la recibe' },
          { id: 'tope', texto: 'Desde la fecha tope de ese mes' },
        ]}
      />
      <div className="space-y-2 text-sm">
        <label className="flex items-center gap-2.5">
          <input type="checkbox" name="factura_mensual" defaultChecked={p?.factura_mensual ?? false} className="accent-brand" />
          Se le factura todos los meses
        </label>
        <label className="flex items-center gap-2.5">
          <input type="checkbox" name="entrega_retencion" defaultChecked={p?.entrega_retencion ?? true} className="accent-brand" />
          Entrega retención (un fideicomiso, por lo general, no)
        </label>
        {p && otras > 0 && (
          <label className="flex items-center gap-2.5">
            <input type="checkbox" name="inactiva" defaultChecked={!p.activo} className="accent-brand" />
            Ya no se le factura a esta razón social
          </label>
        )}
      </div>
    </Ventana>
  );
}
