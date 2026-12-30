'use client';
import { useState } from 'react';
import { PAPEL_LABEL, estadoFactura, seFue, type Contacto, type CuentaDetalle, type Pagador, type PapelMapa } from '@backio/shared';
import { fecha, hoyLocal, iniciales } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import { Llamar, TONO } from './comun';
import { Campo, Opciones, Ventana, txt } from './Ventana';

export type Guardar = (metodo: 'POST' | 'PUT' | 'PATCH', ruta: string, json?: unknown) => Promise<CuentaDetalle>;
type Abierta =
  | { v: 'papel'; x: PapelMapa; pagadorId: string | null; titulo: string }
  | { v: 'persona'; c: Contacto | null }
  | { v: 'salida'; c: Contacto }
  | { v: 'reglas'; p: Pagador | null };

const PREGUNTA = { decide: 'Decide', aprueba: 'Aprueba', recibe: 'Recibe la factura', paga: 'Paga' } as const;
const DESDE = { emision: 'desde que se emite', recepcion: 'desde que la recibe', tope: 'desde la fecha tope' } as const;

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

/** Una estación del recorrido. El tramo que llega a ella se ve cortado si ahí no hay nadie. */
function Estacion({ x, primera, abrir, tomar }: { x: PapelMapa; primera: boolean; abrir: () => void; tomar: (c: Contacto) => void }) {
  const hoy = hoyLocal();
  const ido = !!x.persona && seFue(x.persona, hoy);
  const cortado = x.color === 'rojo';
  const tono = TONO[x.color];
  const reemplazo = x.reemplazo && !seFue(x.reemplazo, hoy) ? x.reemplazo : null;
  return (
    <li className="relative flex sm:flex-col sm:items-center gap-3 sm:gap-2 sm:text-center min-w-0 pb-5 sm:pb-0">
      {!primera && (
        <span
          aria-hidden
          className={`absolute max-sm:left-7 max-sm:-top-5 max-sm:h-5 max-sm:border-l-[3px] sm:top-7 sm:right-1/2 sm:mr-8 sm:w-[calc(100%-4rem)] sm:border-t-[3px] ${cortado ? 'border-dashed border-red-500' : 'border-gray-300'}`}
        />
      )}
      <button
        type="button"
        onClick={abrir}
        aria-label={`${PREGUNTA[x.papel]}: ${x.persona?.nombre ?? 'nadie'}. Cambiar`}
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
        <div className="text-sm text-gray-600">{PREGUNTA[x.papel]}</div>
        <div className={`font-semibold break-words ${ido ? 'line-through text-gray-500' : ''}`}>{x.persona?.nombre ?? 'Nadie'}</div>
        {x.persona?.cargo && <div className="text-sm text-gray-600 break-words">{x.persona.cargo}</div>}
        {reemplazo && <div className="text-sm text-gray-600 break-words">Reemplazo: {reemplazo.nombre}</div>}
        {x.falta && <div className={`text-sm font-medium ${tono.texto}`}>{x.falta}</div>}
        {ido && reemplazo && (
          <button type="button" className="btn-secondary mt-2 px-3 py-1.5" onClick={() => tomar(reemplazo)}>
            Que lo tome {reemplazo.nombre.split(' ')[0]}
          </button>
        )}
      </div>
    </li>
  );
}

export function Mapa({ d, guardar, conError }: { d: CuentaDetalle; guardar: Guardar; conError: (p: Promise<unknown>) => void }) {
  const [abierta, setAbierta] = useState<Abierta | null>(null);
  const hoy = hoyLocal();
  const base = `/${d.cliente_id}`;
  const varios = d.mapa.pagadores.length > 1;
  const pagador = (id: string) => d.pagadores.find((p) => p.id === id);
  const estacion = (x: PapelMapa, pagadorId: string | null, primera: boolean) => (
    <Estacion
      key={`${pagadorId}-${x.papel}`}
      x={x}
      primera={primera}
      abrir={() => setAbierta({ v: 'papel', x, pagadorId, titulo: varios && pagadorId ? ` · ${pagador(pagadorId)?.nombre ?? ''}` : '' })}
      tomar={(c) =>
        conError(guardar('PUT', `${base}/papeles`, { papel: x.papel, pagador_id: pagadorId, contacto_id: c.id, reemplazo_id: null }))
      }
    />
  );
  const editarReglas = (p: Pagador) => (
    <button type="button" className="link-action text-sm" onClick={() => setAbierta({ v: 'reglas', p })}>
      Cambiar reglas
    </button>
  );
  const vigentes = d.contactos.filter((c) => !seFue(c, hoy));
  const idos = d.contactos.filter((c) => seFue(c, hoy));
  const papelesDe = (id: string) => [...new Set(d.papeles.filter((p) => p.contacto_id === id).map((p) => PAPEL_LABEL[p.papel]))];

  return (
    <div>
      <div className="px-4 sm:px-6 pt-5 pb-6">
        {varios ? (
          <div className="space-y-6">
            <ol className="grid sm:grid-cols-2 sm:max-w-md">{d.mapa.cliente.map((x, i) => estacion(x, null, i === 0))}</ol>
            <div className="grid gap-6 lg:grid-cols-2">
              {d.mapa.pagadores.map((g) => {
                const p = pagador(g.pagador_id)!;
                return (
                  <section key={g.pagador_id} className="border-t border-gray-200 pt-4 space-y-4" aria-label={p.nombre}>
                    <div className="text-sm">
                      <div className="font-semibold text-base">{p.nombre}</div>
                      <p className="text-gray-600">
                        {reglasEnPalabras(p)} · {editarReglas(p)}
                      </p>
                    </div>
                    <ol className="grid sm:grid-cols-2">{g.papeles.map((x, i) => estacion(x, g.pagador_id, i === 0))}</ol>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <ol className="grid sm:grid-cols-4">
              {d.mapa.cliente.map((x, i) => estacion(x, null, i === 0))}
              {d.mapa.pagadores.flatMap((g) => g.papeles.map((x) => estacion(x, g.pagador_id, false)))}
            </ol>
            {d.pagadores
              .filter((p) => p.activo)
              .map((p) => (
                <p key={p.id} className="mt-5 text-sm text-gray-700 sm:text-center">
                  {reglasEnPalabras(p)} · {editarReglas(p)}
                </p>
              ))}
          </>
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
            className={d.mapa.por_confirmar ? 'btn-secondary' : 'link-action text-sm'}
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
                  <button type="button" className="link-action text-sm" onClick={() => setAbierta({ v: 'persona', c })}>
                    Editar
                  </button>
                  <button type="button" className="link-danger text-sm" onClick={() => setAbierta({ v: 'salida', c })}>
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
                    className="link-action text-sm"
                    onClick={() => conError(guardar('PUT', `${base}/contactos/${c.id}/salida`, { salio_el: null }))}
                  >
                    Fue un error, sigue ahí
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost" onClick={() => setAbierta({ v: 'persona', c: null })}>
              Agregar persona
            </button>
            <button type="button" className="btn-ghost" onClick={() => setAbierta({ v: 'reglas', p: null })}>
              Agregar otra razón social
            </button>
          </div>
          {d.pagadores.some((p) => !p.activo) && (
            <p className="text-gray-600">
              Ya no se usan:{' '}
              {d.pagadores
                .filter((p) => !p.activo)
                .map((p) => (
                  <button key={p.id} type="button" className="link-action text-sm mr-3" onClick={() => setAbierta({ v: 'reglas', p })}>
                    {p.nombre}
                  </button>
                ))}
            </p>
          )}
        </div>
      </details>

      {abierta?.v === 'papel' && <PapelForm d={d} a={abierta} guardar={guardar} alCerrar={() => setAbierta(null)} />}
      {abierta?.v === 'persona' && (
        <Ventana
          titulo={abierta.c ? `Datos de ${abierta.c.nombre}` : 'Nueva persona del cliente'}
          accion="Guardar persona"
          alCerrar={() => setAbierta(null)}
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
          alCerrar={() => setAbierta(null)}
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
      {abierta?.v === 'reglas' && <ReglasForm base={base} p={abierta.p} d={d} guardar={guardar} alCerrar={() => setAbierta(null)} />}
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
        {[...new Set(suyos.map((p) => PREGUNTA[p.papel]))].map((x) => (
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
function PapelForm({
  d,
  a,
  guardar,
  alCerrar,
}: {
  d: CuentaDetalle;
  a: Extract<Abierta, { v: 'papel' }>;
  guardar: Guardar;
  alCerrar: () => void;
}) {
  const hoy = hoyLocal();
  const vigentes = d.contactos.filter((c) => !seFue(c, hoy));
  const vivo = (c: Contacto | null) => (c && !seFue(c, hoy) ? c.id : '');
  const [quien, setQuien] = useState(vivo(a.x.persona) || (vigentes.length ? '' : NUEVA));
  // Si la persona se creó y falló asignarla, al reintentar no se crea otra vez.
  const [creada, setCreada] = useState<string | null>(null);
  return (
    <Ventana
      titulo={`${PREGUNTA[a.x.papel]}${a.titulo}`}
      accion="Guardar"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        let contacto_id: string | null = quien || null;
        if (quien === NUEVA) {
          contacto_id = creada;
          if (!contacto_id) {
            const antes = new Set(d.contactos.map((c) => c.id));
            const r = await guardar('POST', `/${d.cliente_id}/contactos`, datosPersona(f));
            contacto_id = r.contactos.find((c) => !antes.has(c.id))?.id ?? null;
            setCreada(contacto_id);
          }
        }
        await guardar('PUT', `/${d.cliente_id}/papeles`, {
          papel: a.x.papel,
          pagador_id: a.pagadorId,
          contacto_id,
          reemplazo_id: contacto_id ? txt(f, 'reemplazo') || null : null,
        });
      }}
    >
      <Campo etiqueta="Persona">
        {(id) => (
          <select id={id} className="input" value={quien} onChange={(e) => setQuien(e.target.value)}>
            <option value="">Nadie todavía</option>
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
      {quien === NUEVA && !creada && <CamposPersona c={null} />}
      {quien && vigentes.some((c) => c.id !== quien) && (
        <Campo etiqueta="Reemplazo" ayuda="A quién acudir si esta persona falta o se va.">
          {(id, ay) => (
            <select id={id} aria-describedby={ay} name="reemplazo" className="input" defaultValue={vivo(a.x.reemplazo)}>
              <option value="">Sin reemplazo</option>
              {vigentes
                .filter((c) => c.id !== quien)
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
