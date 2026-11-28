'use client';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ancla } from '@/components/ui/ancla';
import { useRouter } from 'next/navigation';
import type { Acta, WeeklyIA } from '@backio/shared';
import { api } from '@/lib/api';
import { useIA } from '@/lib/useIA';
import { hrefExterno } from '@/lib/url';
import { coincideBusqueda, hoyLocal, sumarDias } from '@backio/shared';

/** Documentos y agenda del weekly. La mesa es la de las pestañas de arriba (antes había un segundo selector aquí). */
export function WeeklyActions({ semanaId, mesa }: { semanaId: string; mesa: string }) {
  const router = useRouter();
  const ia = useIA();
  const [conIA, setConIA] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [acta, setActa] = useState<Acta | null>(null);
  const [agenda, setAgenda] = useState<WeeklyIA | null>(null);
  const [pub, setPub] = useState<{ url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const menuId = useId();
  const a = ancla(menuId);
  const menu = useRef<HTMLDivElement>(null);
  // Sin Popover API (navegadores viejos) el menú se muestra abierto, como antes.
  const [nativo, setNativo] = useState(true);
  useEffect(() => setNativo(Object.hasOwn(HTMLElement.prototype, 'popover')), []);
  const q = `?${mesa ? `mesa=${mesa}&` : ''}${ia && conIA ? 'ia=1' : ''}`;

  /** Cierra el menú y corre la acción: el resultado (plan, acta, agenda) se abre encima. */
  function elegir(nombre: string, fn: () => Promise<void>) {
    if (nativo) menu.current?.hidePopover();
    void run(nombre, fn);
  }
  async function run(nombre: string, fn: () => Promise<void>) {
    setBusy(nombre);
    setErr(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error');
    }
    setBusy(null);
  }
  return (
    <div className="flex flex-wrap gap-3 items-center justify-end">
      {busy && (
        <span className="text-xs text-blue-800 flex items-center gap-2">
          <span className="inline-block h-3 w-3 rounded-full border-2 border-blue-600 border-t-transparent animate-spin motion-reduce:animate-none" />
          {busy === 'agenda' || (conIA && ia && (busy === 'plan' || busy === 'acta')) ? 'La IA está redactando…' : 'Trabajando…'}
        </span>
      )}
      {err && <span className="text-xs text-red-700 w-full">{err}</span>}
      {nativo && (
        <button type="button" className="btn-secondary" popoverTarget={menuId} style={a.boton} disabled={!!busy}>
          Documentos ▾
        </button>
      )}
      <div
        id={menuId}
        ref={menu}
        popover={nativo ? 'auto' : undefined}
        style={a.panel}
        className="anclado w-80 rounded-lg border border-gray-200 bg-white p-2 shadow-lg"
      >
        <div role="menu" aria-label="Documentos del weekly" className="flex flex-col">
          <ItemMenu
            titulo="Plan Operativo"
            detalle="Al empezar: lo que se acordó hacer en la semana"
            onClick={() =>
              elegir('plan', async () => {
                setPub(null);
                setActa(await api<Acta>(`/semanas/${semanaId}/plan${q}`, { method: 'POST' }));
              })
            }
          />
          <ItemMenu
            titulo="Acta de cierre"
            detalle="Al terminar la reunión: acuerdos y decisiones"
            onClick={() =>
              elegir('acta', async () => {
                setPub(null);
                setActa(await api<Acta>(`/semanas/${semanaId}/acta${q}`, { method: 'POST' }));
              })
            }
          />
          {ia && (
            <ItemMenu
              titulo="Agenda con IA"
              detalle="Status narrado y agenda agrupada por causa, con una pregunta de decisión por grupo"
              onClick={() =>
                elegir('agenda', async () =>
                  setAgenda(await api<WeeklyIA>('/ia/weekly', { method: 'POST', json: { semana_id: semanaId, mesa_id: mesa || null } })),
                )
              }
            />
          )}
          <ItemMenu
            titulo="Recalcular señales"
            detalle="Vuelve a correr el motor de señales con los datos de ahora"
            onClick={() =>
              elegir('senales', async () => {
                await api(`/semanas/${semanaId}/senales/recalcular`, { method: 'POST' });
              })
            }
          />
          {ia && (
            <label className="mt-1 border-t border-gray-100 px-3 pt-2 pb-1 text-xs text-gray-600 flex items-center gap-2">
              <input type="checkbox" checked={conIA} onChange={(e) => setConIA(e.target.checked)} /> Incluir el resumen de la IA en el plan
              y el acta
            </label>
          )}
        </div>
      </div>
      {agenda && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-6 z-50" onClick={() => setAgenda(null)}>
          <div className="card max-w-3xl w-full max-h-[85vh] overflow-auto p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center gap-2">
              <div className="font-semibold">Status semanal · redactado por BackIO</div>
              <button
                className="btn-ghost"
                onClick={() =>
                  navigator.clipboard.writeText(
                    `${agenda.narrativa}\n\n${agenda.agenda.map((a) => `${a.causa}\n${a.items.map((i) => `- ${i}`).join('\n')}\nDecisión: ${a.pregunta}`).join('\n\n')}`,
                  )
                }
              >
                Copiar
              </button>
            </div>
            <div className="text-sm whitespace-pre-wrap leading-relaxed">{agenda.narrativa}</div>
            {agenda.agenda.length > 0 && <div className="font-semibold text-sm pt-2 border-t border-gray-200">Agenda por causa</div>}
            {agenda.agenda.map((a) => (
              <div key={a.causa} className="rounded-md border border-gray-200 p-3 text-sm">
                <div className="font-semibold">
                  {a.causa} <span className="text-gray-400 font-normal">· {a.items.length}</span>
                </div>
                <ul className="mt-1 text-xs text-gray-600 list-disc pl-4">
                  {a.items.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
                <div className="mt-2 rounded bg-amber-50 border border-amber-200 px-3 py-2 text-amber-900">
                  <b>Decisión:</b> {a.pregunta}
                </div>
              </div>
            ))}
            <p className="text-xs text-gray-400">
              La IA solo ve datos estructurados de BackIO (títulos, estados, fechas, números). Nunca texto de Basecamp.
            </p>
          </div>
        </div>
      )}
      {acta && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-6 z-50" onClick={() => setActa(null)}>
          <div className="card max-w-3xl w-full max-h-[85vh] overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3 gap-2">
              <div className="font-semibold">
                {acta.tipo === 'plan_operativo' ? 'Plan Operativo' : 'Acta de Cierre'} · listo para Basecamp
              </div>
              <div className="flex gap-2">
                <button className="btn-ghost" onClick={() => navigator.clipboard.writeText(acta.markdown)}>
                  Copiar
                </button>
                {acta.mesa_id && !pub && (
                  <button
                    className="btn-primary"
                    disabled={!!busy}
                    onClick={() =>
                      run('pub', async () => setPub(await api<{ url: string }>(`/semanas/actas/${acta.id}/publicar`, { method: 'POST' })))
                    }
                  >
                    {busy === 'pub' ? '⏳ Publicando…' : 'Publicar en Basecamp'}
                  </button>
                )}
                {pub && (
                  <a className="btn-secondary" href={hrefExterno(pub.url)} target="_blank" rel="noreferrer">
                    Ver en Basecamp ↗
                  </a>
                )}
              </div>
            </div>
            {!acta.mesa_id && (
              <p className="text-xs text-amber-700 mb-2">
                Documento de toda la agencia: para publicarlo en Basecamp genera el de una mesa.
              </p>
            )}
            <pre className="whitespace-pre-wrap text-xs font-mono bg-gray-50 p-4 rounded">{acta.markdown}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

export function AcuerdoForm({
  semanaId,
  mesaId,
  mesaNombre,
  usuarios,
  tareas = [],
}: {
  semanaId: string;
  mesaId: string | null;
  mesaNombre: string;
  usuarios: { id: string; nombre: string }[];
  /** Para vincular el acuerdo a una tarea: sale como sugerencia al armar el daily. */
  tareas?: { id: string; titulo: string }[];
}) {
  const router = useRouter();
  const [f, setF] = useState({ descripcion: '', responsable_id: '', fecha_compromiso: '', requerimiento_id: '' });
  const [buscar, setBuscar] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const manana = sumarDias(hoyLocal(), 1);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api(`/semanas/${semanaId}/acuerdos`, {
        method: 'POST',
        json: { ...f, mesa_id: mesaId, requerimiento_id: f.requerimiento_id || null },
      });
      setF({ descripcion: '', responsable_id: '', fecha_compromiso: '', requerimiento_id: '' });
      setBuscar('');
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Error');
    }
  }
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <input
        className="input"
        placeholder="Acuerdo"
        required
        value={f.descripcion}
        onChange={(e) => setF({ ...f, descripcion: e.target.value })}
      />
      <select className="input" required value={f.responsable_id} onChange={(e) => setF({ ...f, responsable_id: e.target.value })}>
        <option value="">Responsable…</option>
        {usuarios.map((u) => (
          <option key={u.id} value={u.id}>
            {u.nombre}
          </option>
        ))}
      </select>
      <input
        className="input"
        type="date"
        required
        min={manana}
        value={f.fecha_compromiso}
        onChange={(e) => setF({ ...f, fecha_compromiso: e.target.value })}
      />
      {tareas.length > 0 && (
        <div className="space-y-1">
          <input
            className="input text-xs"
            placeholder="Tarea del acuerdo (opcional): buscar…"
            aria-label="Buscar la tarea del acuerdo"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
          {(buscar || f.requerimiento_id) && (
            <select
              className="input text-xs"
              aria-label="Tarea del acuerdo"
              value={f.requerimiento_id}
              onChange={(e) => setF({ ...f, requerimiento_id: e.target.value })}
            >
              <option value="">Sin tarea</option>
              {tareas
                .filter((t) => t.id === f.requerimiento_id || coincideBusqueda(buscar, t.titulo))
                .slice(0, 30)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.titulo}
                  </option>
                ))}
            </select>
          )}
        </div>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      <button className="btn-primary w-full">Guardar acuerdo de {mesaNombre}</button>
    </form>
  );
}

function ItemMenu({ titulo, detalle, onClick }: { titulo: string; detalle: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="rounded-md px-3 py-2 text-left hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none"
    >
      <span className="block text-sm font-medium">{titulo}</span>
      <span className="block text-xs text-gray-500">{detalle}</span>
    </button>
  );
}
