'use client';
import { useEffect, useState } from 'react';
import {
  MEDIO_LABEL,
  esPapelDeCobro,
  seFue,
  type CuentaDetalle,
  type FacturaVista,
  type MedioRecibida,
  type ProyectoCobro,
} from '@backio/shared';
import { api, ApiError } from '@/lib/api';
import { diaLocal, fecha, fechaCorta, hoyLocal } from '@/lib/format';
import { Icono } from '@/components/ui/Icono';
import { montoExacto } from './comun';
import { sinReglas, type Guardar } from './Mapa';
import { Campo, Opciones, Ventana, txt } from './Ventana';

export type Que = 'enviada' | 'recibida' | 'pagada' | 'anulada' | 'editar' | 'deshacer' | 'correo';
const PASOS = ['por_facturar', 'enviada', 'recibida', 'pagada'] as const;
const NOMBRE_PASO = { por_facturar: 'Por facturar', enviada: 'Enviada', recibida: 'Recibida', pagada: 'Pagada' } as const;

const POR: Record<MedioRecibida, string> = {
  correo_backio: 'por correo',
  llamada: 'por llamada',
  whatsapp: 'por WhatsApp',
  correo: 'por correo',
  retencion: 'con la retención',
  otro: 'por otro medio',
};

export const nombreDe = (f: FacturaVista) => (f.numero ? `Factura ${f.numero}` : f.concepto);

/** Recorrido de una factura: dónde va, cuándo pasó cada paso y qué sigue. */
function Recorrido({ f }: { f: FacturaVista }) {
  const hoy = hoyLocal();
  const actual = PASOS.indexOf(f.estado as (typeof PASOS)[number]);
  const fallo = f.estado === 'enviada' && !!(f.no_corresponde_at || f.rebotado_at);
  const nota = (i: number): { texto: string; mal?: boolean } | null => {
    // La fecha tope va en el paso que falta para cumplirla: primero emitirla, después que la reciban.
    const tope = f.tope ? { texto: `tope ${fechaCorta(f.tope)}`, mal: hoy > f.tope } : null;
    if (i === 0) return actual === 0 ? tope : null;
    if (i === 1) return f.enviada_el ? { texto: fechaCorta(f.enviada_el) } : null;
    if (i === 2) {
      if (f.no_corresponde_at && actual === 1) return { texto: 'ya no le corresponde', mal: true };
      if (f.rebotado_at && actual === 1) return { texto: 'el correo rebotó', mal: true };
      if (f.recibida_el) return { texto: `${fechaCorta(f.recibida_el)}${f.recibida_medio ? ` ${POR[f.recibida_medio]}` : ''}` };
      if (actual >= 2) return { texto: 'sin registrar' };
      return actual === 1 ? tope : null;
    }
    if (f.pagada_el) return { texto: fechaCorta(f.pagada_el) };
    return f.vence ? { texto: `vence ${fechaCorta(f.vence)}`, mal: hoy > f.vence } : null;
  };
  return (
    <ol
      className="grid grid-cols-4 text-center"
      aria-label={`Recorrido: va en ${NOMBRE_PASO[PASOS[actual] ?? 'por_facturar'].toLowerCase()}`}
    >
      {PASOS.map((p, i) => {
        // «Por facturar» es lo que falta hacer: se marca como paso actual, no como cumplido.
        const porHacer = i === 0 && actual === 0;
        const hecho = i <= actual;
        const n = nota(i);
        const cortado = fallo && i === 2;
        return (
          <li key={p} className="relative min-w-0 px-0.5" aria-current={i === actual ? 'step' : undefined}>
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute top-3 right-1/2 mr-3.5 w-[calc(100%-1.75rem)] border-t-2 ${cortado ? 'border-dashed border-red-500' : hecho ? 'border-brand' : 'border-gray-300'}`}
              />
            )}
            <span
              aria-hidden
              className={`relative mx-auto flex w-6 h-6 items-center justify-center rounded-full border-2 ${
                cortado
                  ? 'border-red-600 bg-white text-red-700'
                  : porHacer
                    ? 'border-brand bg-white'
                    : hecho
                      ? 'border-brand bg-brand text-white'
                      : 'border-gray-300 bg-white text-gray-400'
              }`}
            >
              {cortado ? (
                <Icono nombre="mas" className="w-3.5 h-3.5 rotate-45" />
              ) : porHacer ? (
                <span className="w-2.5 h-2.5 rounded-full bg-brand" />
              ) : (
                hecho && <Icono nombre="check" className="w-3.5 h-3.5" />
              )}
            </span>
            <span className={`mt-1 block text-xs sm:text-sm ${i === actual ? 'font-semibold' : 'text-gray-700'}`}>{NOMBRE_PASO[p]}</span>
            {n && <span className={`block text-xs break-words ${n.mal ? 'text-red-700 font-medium' : 'text-gray-600'}`}>{n.texto}</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function Facturas({ d, guardar, puedeEscribirle }: { d: CuentaDetalle; guardar: Guardar; puedeEscribirle: boolean }) {
  const [que, setQue] = useState<{ q: Que; f: FacturaVista } | null>(null);
  const [nueva, setNueva] = useState(false);
  const abiertas = d.facturas.filter((f) => !['pagada', 'anulada'].includes(f.estado));
  const cerradas = d.facturas.filter((f) => ['pagada', 'anulada'].includes(f.estado));
  const varios = d.pagadores.filter((p) => p.activo).length > 1;
  const detalle = (f: FacturaVista) =>
    [
      f.numero ? f.concepto : null,
      f.proyecto_id ? d.proyectos.find((p) => p.id === f.proyecto_id)?.nombre : null,
      varios ? d.pagadores.find((p) => p.id === f.pagador_id)?.nombre : null,
      f.estado === 'enviada' && f.correo ? `se le escribió el ${fechaCorta(diaLocal(f.correo.enviado_at))}` : null,
      f.recibida_confirmo
        ? f.recibida_medio === 'correo_backio'
          ? `confirmada desde el correo enviado a ${f.recibida_confirmo}`
          : `confirmó ${f.recibida_confirmo}`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const abrir = (q: Que, f: FacturaVista) => () => setQue({ q, f });
  return (
    <div id="facturas" className="scroll-mt-4">
      <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Facturas en camino</h3>
        <button type="button" className="btn-ghost" onClick={() => setNueva(true)}>
          Nueva factura
        </button>
      </div>
      {abiertas.length === 0 && (
        <p className="px-4 sm:px-6 pb-5 text-sm text-gray-600">
          {d.pagadores.some((p) => p.activo && p.factura_mensual)
            ? 'Nada en camino. La del próximo mes se abre sola.'
            : `Nada en camino. Si a este cliente se le factura todos los meses, márcalo en «${d.pagadores.some((p) => p.activo && !sinReglas(p)) ? 'Cambiar' : 'Definir'} reglas» y BackIO la abre sola.`}
        </p>
      )}
      <ul className="divide-y divide-gray-100">
        {abiertas.map((f) => (
          <li key={f.id} className="px-4 sm:px-6 py-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] lg:items-start">
            <div className="min-w-0">
              <div className="font-semibold break-words">{nombreDe(f)}</div>
              {detalle(f) && <div className="text-sm text-gray-600 break-words">{detalle(f)}</div>}
              {f.monto !== null && <div className="text-sm tabular-nums">{montoExacto(f.monto)}</div>}
            </div>
            <Recorrido f={f} />
            <div className="flex flex-wrap lg:flex-col lg:items-stretch gap-2 lg:w-44">
              {f.estado === 'por_facturar' && (
                <button type="button" className="btn-primary px-3" onClick={abrir('enviada', f)}>
                  Registrar envío
                </button>
              )}
              {f.estado === 'enviada' && (
                <>
                  {puedeEscribirle && (
                    <button
                      type="button"
                      className={`${f.correo && !f.no_corresponde_at && !f.rebotado_at ? 'btn-ghost' : 'btn-primary'} px-3`}
                      onClick={abrir('correo', f)}
                    >
                      {f.correo ? 'Volver a escribirle' : 'Pedir confirmación'}
                    </button>
                  )}
                  <button type="button" className="btn-secondary px-3" onClick={abrir('recibida', f)}>
                    Ya la confirmaron
                  </button>
                </>
              )}
              {f.estado === 'recibida' && (
                <button type="button" className="btn-primary px-3" onClick={abrir('pagada', f)}>
                  Marcar pagada
                </button>
              )}
              <div className="flex flex-wrap gap-x-3 gap-y-1 lg:justify-center items-center">
                <button type="button" className="link-action toque" onClick={abrir('editar', f)}>
                  Editar
                </button>
                {f.estado !== 'por_facturar' && (
                  <button type="button" className="link-action toque" onClick={abrir('deshacer', f)}>
                    Deshacer paso
                  </button>
                )}
                {f.estado === 'enviada' && (
                  <button type="button" className="link-action toque" onClick={abrir('pagada', f)}>
                    Ya la pagaron
                  </button>
                )}
                <button type="button" className="link-danger toque" onClick={abrir('anulada', f)}>
                  Anular
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {cerradas.length > 0 && (
        <details className="border-t border-gray-100 group">
          <summary className="cursor-pointer list-none px-4 sm:px-6 py-3 text-sm font-medium flex items-center gap-2">
            <Icono
              nombre="flecha"
              className="w-4 h-4 text-gray-500 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            />
            Pagadas y anuladas ({cerradas.length})
          </summary>
          <ul className="px-4 sm:px-6 pb-4 text-sm divide-y divide-gray-100">
            {cerradas.map((f) => (
              <li key={f.id} className="py-2 flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 break-words">
                  {nombreDe(f)}
                  {detalle(f) && <span className="text-gray-600"> · {detalle(f)}</span>}
                </span>
                <span className="text-gray-700 tabular-nums">
                  {f.monto !== null && `${montoExacto(f.monto)} · `}
                  {f.estado === 'pagada' ? `pagada el ${fecha(f.pagada_el)}` : 'anulada'}{' '}
                  <button type="button" className="link-action toque ml-2" onClick={abrir('deshacer', f)}>
                    Deshacer
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {nueva && <NuevaFactura d={d} guardar={guardar} alCerrar={() => setNueva(false)} />}
      {que?.q === 'correo' && <CorreoForm f={que.f} guardar={guardar} alCerrar={() => setQue(null)} />}
      {que && que.q !== 'correo' && <PasoForm d={d} f={que.f} q={que.q} guardar={guardar} alCerrar={() => setQue(null)} />}
    </div>
  );
}

function CampoMonto({ valor }: { valor?: number | null }) {
  return (
    <Campo etiqueta="Monto con IVA (opcional)" ayuda="Lo ven solo la ejecutiva de la cuenta y gerencia.">
      {(id, a) => (
        <input
          id={id}
          aria-describedby={a}
          name="monto"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          defaultValue={valor ?? ''}
          className="input"
        />
      )}
    </Campo>
  );
}
const montoDe = (f: FormData) => (txt(f, 'monto') ? Number(txt(f, 'monto')) : null);
/** De hace seis meses a dentro de tres. */
const MESES = () => {
  const [a, m] = hoyLocal().split('-').map(Number) as [number, number];
  return Array.from({ length: 10 }, (_, i) => new Date(Date.UTC(a, m - 7 + i, 1)).toISOString().slice(0, 7));
};
const mesLargo = new Intl.DateTimeFormat('es-EC', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function NuevaFactura({
  d,
  proyecto,
  guardar,
  alCerrar,
}: {
  d: CuentaDetalle;
  proyecto?: ProyectoCobro;
  guardar: Guardar;
  alCerrar: () => void;
}) {
  const aparte = d.proyectos.filter((p) => p.modo === 'aparte' && p.estado !== 'cancelado');
  const activos = d.pagadores.filter((p) => p.activo);
  const [de, setDe] = useState(proyecto?.id ?? '');
  const [mes, setMes] = useState(hoyLocal().slice(0, 7));
  return (
    <Ventana
      titulo="Nueva factura por hacer"
      accion="Agregar factura"
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        const p = d.proyectos.find((x) => x.id === de);
        const parte = txt(f, 'parte');
        await guardar('POST', `/${d.cliente_id}/facturas`, {
          pagador_id: txt(f, 'pagador') || activos[0]?.id,
          proyecto_id: de || null,
          periodo: de ? null : mes,
          concepto: p
            ? [p.nombre, parte].filter(Boolean).join(' · ').slice(0, 200)
            : `Fee ${mesLargo.format(new Date(`${mes}-15T12:00:00Z`))}`,
          ...(d.ve_montos && montoDe(f) !== null ? { monto: montoDe(f) } : {}),
        });
      }}
    >
      <Campo etiqueta="Qué se cobra">
        {(id) => (
          <select id={id} className="input" value={de} onChange={(e) => setDe(e.target.value)}>
            <option value="">El fee de un mes</option>
            {aparte.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        )}
      </Campo>
      {de ? (
        <Campo etiqueta="Parte (opcional)" ayuda="Si se cobra en partes: anticipo, saldo…">
          {(id, a) => <input id={id} aria-describedby={a} name="parte" maxLength={60} className="input" />}
        </Campo>
      ) : (
        <Campo etiqueta="Mes">
          {(id) => (
            <select id={id} className="input" value={mes} onChange={(e) => setMes(e.target.value)}>
              {MESES().map((x) => (
                <option key={x} value={x}>
                  {mesLargo.format(new Date(`${x}-15T12:00:00Z`))}
                </option>
              ))}
            </select>
          )}
        </Campo>
      )}
      {activos.length > 1 && (
        <Campo etiqueta="A nombre de">
          {(id) => (
            <select id={id} name="pagador" className="input">
              {activos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          )}
        </Campo>
      )}
      {d.ve_montos && <CampoMonto />}
    </Ventana>
  );
}

/** Qué se pierde al deshacer, antes de hacerlo. */
const BORRA: Record<FacturaVista['estado'], string> = {
  por_facturar: '',
  enviada: 'Vuelve a «Por facturar». Se borran la fecha de envío, a quién se envió y lo que haya respondido por correo.',
  recibida: 'Vuelve a «Enviada». Se borran la fecha en que la recibieron y quién la confirmó.',
  pagada: 'Vuelve a estar pendiente de pago. Se borra la fecha del pago.',
  anulada: 'Vuelve al paso en que estaba. Se borra el motivo de la anulación.',
};

export function PasoForm({
  d,
  f,
  q,
  guardar,
  alCerrar,
}: {
  d: CuentaDetalle;
  f: FacturaVista;
  q: Exclude<Que, 'correo'>;
  guardar: Guardar;
  alCerrar: () => void;
}) {
  const hoy = hoyLocal();
  const pagador = d.pagadores.find((p) => p.id === f.pagador_id);
  const vigentes = d.contactos.filter((c) => !seFue(c, hoy));
  const recibe = d.papeles.find((p) => p.papel === 'recibe' && esPapelDeCobro(p.papel) && p.pagador_id === f.pagador_id);
  const quien = vigentes.find((c) => c.id === recibe?.contacto_id) ?? vigentes.find((c) => c.id === recibe?.reemplazo_id);
  const [medio, setMedio] = useState<Exclude<MedioRecibida, 'correo_backio'>>('llamada');
  const titulo = {
    enviada: `Registrar envío · ${f.concepto}`,
    recibida: `${nombreDe(f)}: ¿cómo la confirmaron?`,
    pagada: `${nombreDe(f)}: registrar el pago`,
    anulada: `Anular ${nombreDe(f)}`,
    editar: `Editar ${nombreDe(f)}`,
    deshacer: `${nombreDe(f)}: deshacer «${f.estado === 'anulada' ? 'Anulada' : NOMBRE_PASO[f.estado]}»`,
  }[q];
  const accion = {
    enviada: 'Registrar envío',
    recibida: 'Marcar recibida',
    pagada: 'Marcar pagada',
    anulada: 'Anular factura',
    editar: 'Guardar cambios',
    deshacer: 'Deshacer paso',
  }[q];
  const dia = (name: string, etiqueta: string, valor = hoy) => (
    <Campo etiqueta={etiqueta}>
      {(id) => <input id={id} name={name} type="date" required max={hoy} defaultValue={valor} className="input" />}
    </Campo>
  );
  return (
    <Ventana
      titulo={titulo}
      accion={accion}
      peligro={q === 'anulada' || q === 'deshacer'}
      alCerrar={alCerrar}
      alGuardar={async (x) => {
        if (q === 'deshacer') {
          await guardar('POST', `/facturas/${f.id}/deshacer`, { desde: f.estado });
          return;
        }
        if (q === 'editar') {
          const monto = montoDe(x);
          await guardar('PATCH', `/facturas/${f.id}`, {
            concepto: txt(x, 'concepto'),
            ...(f.numero ? { numero: txt(x, 'numero') } : {}),
            ...(f.emitida_el ? { emitida_el: txt(x, 'emitida_el') } : {}),
            ...(d.ve_montos && monto !== f.monto ? { monto } : {}),
          });
          return;
        }
        const datos = {
          enviada: () => ({
            numero: txt(x, 'numero'),
            emitida_el: txt(x, 'emitida_el'),
            enviada_el: txt(x, 'enviada_el'),
            enviada_a: txt(x, 'enviada_a') || null,
          }),
          recibida: () => ({ recibida_el: txt(x, 'recibida_el'), medio, confirmo: txt(x, 'confirmo') || null }),
          pagada: () => ({ pagada_el: txt(x, 'pagada_el') }),
          anulada: () => ({ motivo: txt(x, 'motivo') }),
        }[q]();
        await guardar('POST', `/facturas/${f.id}/paso`, { paso: q, ...datos });
      }}
    >
      {q === 'enviada' && (
        <>
          <Campo etiqueta="Número de factura">
            {(id) => (
              <input id={id} name="numero" required maxLength={60} className="input" autoComplete="off" placeholder="001-001-000000123" />
            )}
          </Campo>
          <div className="grid grid-cols-2 gap-3">
            {dia('emitida_el', 'Emitida el')}
            {dia('enviada_el', 'Enviada el')}
          </div>
          <Campo etiqueta="Se envió a">
            {(id) => (
              <select id={id} name="enviada_a" className="input" defaultValue={quien?.id ?? ''}>
                <option value="">Sin definir</option>
                {vigentes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <p className="text-sm text-gray-700">
            Esto no le escribe al cliente. Después puedes pedirle la confirmación con un correo que revisas antes.
          </p>
        </>
      )}
      {q === 'recibida' && (
        <>
          <Opciones
            leyenda="Medio"
            nombre="medio"
            valor={medio}
            onCambio={setMedio}
            opciones={[
              { id: 'llamada', texto: MEDIO_LABEL.llamada },
              { id: 'whatsapp', texto: MEDIO_LABEL.whatsapp },
              { id: 'correo', texto: MEDIO_LABEL.correo },
              ...(pagador?.entrega_retencion ? [{ id: 'retencion' as const, texto: MEDIO_LABEL.retencion }] : []),
              { id: 'otro', texto: MEDIO_LABEL.otro },
            ]}
          />
          {medio !== 'retencion' && (
            <Campo etiqueta="Quién la confirmó">
              {(id) => (
                <input id={id} name="confirmo" required maxLength={160} className="input" defaultValue={quien?.nombre} autoComplete="off" />
              )}
            </Campo>
          )}
          {dia('recibida_el', 'Fecha')}
        </>
      )}
      {q === 'deshacer' && <p className="text-sm text-gray-700">{BORRA[f.estado]}</p>}
      {q === 'pagada' && dia('pagada_el', 'Fecha del pago')}
      {q === 'anulada' && (
        <Campo etiqueta="Por qué se anula" ayuda="Queda en la historia. Si fue un error, se puede deshacer.">
          {(id, a) => <input id={id} aria-describedby={a} name="motivo" required maxLength={300} className="input" />}
        </Campo>
      )}
      {q === 'editar' && (
        <>
          <Campo etiqueta="Concepto">
            {(id) => <input id={id} name="concepto" required maxLength={200} defaultValue={f.concepto} className="input" />}
          </Campo>
          {f.numero && (
            <Campo etiqueta="Número de factura">
              {(id) => <input id={id} name="numero" required maxLength={60} defaultValue={f.numero!} className="input" />}
            </Campo>
          )}
          {f.emitida_el && dia('emitida_el', 'Emitida el', f.emitida_el)}
          {d.ve_montos && <CampoMonto valor={f.monto} />}
        </>
      )}
    </Ventana>
  );
}

interface Previa {
  para: { nombre: string; correo: string };
  responde_a: string;
  asunto: string;
  parrafos: string[];
  firma: string;
  pie: string;
}

/** El correo tal como le llegará al cliente. No sale hasta pulsar «Enviar correo». */
export function CorreoForm({ f, guardar, alCerrar }: { f: FacturaVista; guardar: Guardar; alCerrar: () => void }) {
  const [p, setP] = useState<Previa | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Previa>(`/cuentas/facturas/${f.id}/correo`)
      .then(setP)
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'No se pudo preparar el correo.'));
  }, [f.id]);
  return (
    <Ventana
      titulo="Pedir confirmación al cliente"
      accion={error ? 'Entendido' : 'Enviar correo'}
      alCerrar={alCerrar}
      alGuardar={async () => {
        if (error) return;
        if (!p) throw new ApiError(0, 'El correo todavía se está preparando.');
        await guardar('POST', `/facturas/${f.id}/correo`, { correo: p.para.correo });
      }}
    >
      {error && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>}
      {!p && !error && <p className="text-sm text-gray-600">Preparando el correo…</p>}
      {p && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-gray-600">Para</dt>
            <dd className="break-all">
              {p.para.nombre} · {p.para.correo}
            </dd>
            <dt className="text-gray-600">Asunto</dt>
            <dd className="font-medium">{p.asunto}</dd>
            <dt className="text-gray-600">Responde a</dt>
            <dd>{p.responde_a}</dd>
          </dl>
          <div className="rounded-md border border-gray-200 bg-gray-50 p-4 text-sm space-y-3">
            {p.parrafos.slice(0, 2).map((x) => (
              <p key={x}>{x}</p>
            ))}
            <p className="flex flex-wrap gap-2" aria-label="Botones del correo">
              <span className="rounded-md bg-brand text-white px-3 py-1.5 font-semibold">La recibí</span>
              <span className="rounded-md border border-gray-400 bg-white px-3 py-1.5">Ya no me corresponde</span>
            </p>
            {p.parrafos.slice(2).map((x) => (
              <p key={x}>{x}</p>
            ))}
            <p>
              Saludos,
              <br />
              {p.firma}
              <br />
              Geeks Ecuador
            </p>
            <p className="text-xs text-gray-600">{p.pie}</p>
          </div>
        </>
      )}
    </Ventana>
  );
}
