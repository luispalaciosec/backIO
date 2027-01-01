'use client';
import { useEffect, useState } from 'react';
import { MAX_FRASE, SECCIONES, SECCION_LABEL, type LineaVista, type NovedadesVista, type PreviaNovedades } from '@backio/shared';
import { api } from '@/lib/api';
import { fecha } from '@/lib/format';
import { Campo, Ventana, txt } from '@/components/cuentas/Ventana';
import { mensaje, type Pedir } from './Novedades';

type B = NonNullable<NovedadesVista['borrador']>;
interface Edicion {
  frase: string;
  incluida: boolean;
  sin_fecha: boolean;
}
const inicial = (b: B): Record<string, Edicion> =>
  Object.fromEntries(b.lineas.map((l) => [l.id, { frase: l.frase, incluida: l.incluida, sin_fecha: false }]));
const VACIA = { entregamos: 'Nada terminado esta semana.', estamos: 'Nada en curso.', necesitamos: 'No hay nada esperando al cliente.' };

/** El borrador de la semana: la ejecutiva marca qué sale, corrige las frases y mira el correo antes de aprobarlo. */
export function Borrador({
  v,
  b,
  pedir,
  recargar,
  avisar,
}: {
  v: NovedadesVista;
  b: B;
  pedir: Pedir;
  recargar: () => Promise<NovedadesVista>;
  avisar: (texto: string | null) => void;
}) {
  const [asunto, setAsunto] = useState(b.asunto);
  const [nota, setNota] = useState(b.nota);
  const [lineas, setLineas] = useState(() => inicial(b));
  const [previa, setPrevia] = useState<PreviaNovedades | null>(null);
  const [ventana, setVentana] = useState<'omitir' | 'rehacer' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<'guardar' | 'ver' | null>(null);
  const de = (l: LineaVista) => lineas[l.id] ?? { frase: l.frase, incluida: l.incluida, sin_fecha: false };
  const cambio =
    asunto !== b.asunto ||
    nota !== b.nota ||
    b.lineas.some((l) => de(l).frase !== l.frase || de(l).incluida !== l.incluida || de(l).sin_fecha);
  useEffect(() => {
    if (!cambio) return;
    const frenar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', frenar);
    return () => window.removeEventListener('beforeunload', frenar);
  }, [cambio]);
  const poner = (l: LineaVista, x: Partial<Edicion>) => {
    avisar(null);
    setLineas((antes) => ({ ...antes, [l.id]: { ...de(l), ...x } }));
  };

  /** Lo guardado manda: así «hay cambios» compara con lo que quedó en la base, y no se pisa lo que cambió otra persona. */
  const tomar = (r: NovedadesVista) => {
    if (!r.borrador) return;
    setAsunto(r.borrador.asunto);
    setNota(r.borrador.nota);
    setLineas(inicial(r.borrador));
  };
  async function guardar(): Promise<void> {
    const r = await pedir('PUT', `/borrador/${b.id}`, {
      asunto: asunto.trim(),
      nota: nota.trim(),
      lineas: b.lineas.map((l) => ({ id: l.id, frase: de(l).frase.trim(), incluida: de(l).incluida, sin_fecha: de(l).sin_fecha })),
    });
    tomar(r);
  }
  const correr = (que: 'guardar' | 'ver', f: () => Promise<void>) => {
    setOcupado(que);
    setError(null);
    void f()
      .catch((e: unknown) => setError(mensaje(e)))
      .finally(() => setOcupado(null));
  };
  const marcadas = b.lineas.filter((l) => de(l).incluida).length;

  if (!v.puede)
    return (
      <p className="px-4 sm:px-6 py-4 text-sm text-gray-700">
        Hay un borrador de la semana del {fecha(b.periodo)}. Lo revisa y lo envía la ejecutiva de la cuenta.
      </p>
    );
  return (
    <div className="px-4 sm:px-6 py-5 space-y-6">
      <div className="max-w-[70ch]">
        <h3 className="text-base font-semibold">Borrador de la semana del {fecha(b.periodo)}</h3>
        <p className="text-sm text-gray-700">
          {b.redactada
            ? 'Sale solo lo marcado, tal como está escrito. Lo demás no llega al cliente.'
            : 'Esta vez BackIO no pudo escribir las frases. Escríbelas tú y marca las que salen.'}
        </p>
      </div>

      {SECCIONES.map((s) => {
        const ls = b.lineas.filter((l) => l.seccion === s);
        return (
          <fieldset key={s} className="min-w-0">
            <legend className="font-semibold text-sm">{SECCION_LABEL[s]}</legend>
            {ls.length === 0 ? (
              <p className="text-sm text-gray-600">{VACIA[s]}</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {ls.map((l) => (
                  <Linea key={l.id} l={l} e={de(l)} poner={(x) => poner(l, x)} />
                ))}
              </ul>
            )}
          </fieldset>
        );
      })}

      <div className="grid gap-4 lg:grid-cols-2">
        <Campo etiqueta="Asunto del correo" ayuda="Vacío, se arma con la primera entrega.">
          {(id, ayuda) => (
            <input
              id={id}
              aria-describedby={ayuda}
              value={asunto}
              maxLength={120}
              onChange={(e) => setAsunto(e.target.value)}
              className="input"
            />
          )}
        </Campo>
        <Campo etiqueta="Mensaje tuyo (opcional)" ayuda="Va arriba del resumen, con tu nombre.">
          {(id, ayuda) => (
            <textarea
              id={id}
              aria-describedby={ayuda}
              rows={3}
              value={nota}
              maxLength={600}
              onChange={(e) => setNota(e.target.value)}
              className="input"
            />
          )}
        </Campo>
      </div>
      {b.problemas.length > 0 && !cambio && <p className="text-sm text-red-700">{b.problemas.join(' · ')}</p>}

      <p role="alert" className={error ? 'rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900' : 'sr-only'}>
        {error}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          className="btn-primary"
          disabled={!!ocupado || marcadas === 0}
          onClick={() =>
            correr('ver', async () => {
              if (cambio) await guardar();
              setPrevia(await api<PreviaNovedades>(`/novedades/${v.cliente_id}/borrador/${b.id}/correo`));
            })
          }
        >
          {ocupado === 'ver' ? 'Abriendo…' : 'Ver el correo y enviar'}
        </button>
        <button type="button" className="btn-ghost" disabled={!!ocupado || !cambio} onClick={() => correr('guardar', guardar)}>
          {ocupado === 'guardar' ? 'Guardando…' : cambio ? 'Guardar borrador' : 'Guardado'}
        </button>
        <span className="flex flex-wrap gap-x-4 sm:ml-auto">
          <button type="button" className="toque link-action" disabled={!!ocupado} onClick={() => setVentana('rehacer')}>
            Escribirlo de nuevo
          </button>
          <button type="button" className="toque link-action" disabled={!!ocupado} onClick={() => setVentana('omitir')}>
            Esta semana no se envía
          </button>
        </span>
      </div>

      {previa && (
        <Correo
          p={previa}
          alCerrar={() => {
            setPrevia(null);
            // Si se envió o cambió mientras estaba abierto, aquí queda al día. Lo propio ya se guardó al abrir el correo.
            void recargar()
              .then(tomar)
              .catch(() => undefined);
          }}
          alEnviar={async () => {
            const r = await api<{ enviados: number; fallidos: number }>(`/novedades/${v.cliente_id}/borrador/${b.id}/enviar`, {
              method: 'POST',
              json: { huella: previa.huella },
            });
            avisar(
              r.fallidos
                ? `${r.enviados === 1 ? 'Salió 1 correo' : `Salieron ${r.enviados} correos`} y ${r.fallidos} no. Búscalo en «Semanas anteriores» para volver a enviarlo.`
                : `Enviado. ${r.enviados === 1 ? 'Salió 1 correo' : `Salieron ${r.enviados} correos`} y su página ya está al día.`,
            );
          }}
        />
      )}
      {ventana === 'omitir' && (
        <Ventana
          titulo="Esta semana no se envía"
          accion="No enviar"
          alCerrar={() => setVentana(null)}
          alGuardar={async (f) => {
            await pedir('POST', `/borrador/${b.id}/omitir`, { motivo: txt(f, 'motivo') });
          }}
        >
          <p className="text-sm text-gray-700">El cliente no recibe nada. Lo de esta semana entra en las próximas novedades.</p>
          <Campo etiqueta="Por qué">
            {(id) => (
              <input
                id={id}
                name="motivo"
                required
                minLength={3}
                maxLength={200}
                className="input"
                placeholder="Lo hablamos en la reunión"
              />
            )}
          </Campo>
        </Ventana>
      )}
      {ventana === 'rehacer' && (
        <Ventana
          titulo="Escribir el borrador de nuevo"
          accion="Escribir de nuevo"
          enCurso="Escribiendo…"
          alCerrar={() => setVentana(null)}
          alGuardar={async () => {
            await pedir('POST', '/borrador', { rehacer: true });
          }}
        >
          <p className="text-sm text-gray-700">Se arma con lo que hay ahora en BackIO. Se pierde lo que corregiste en este borrador.</p>
        </Ventana>
      )}
    </div>
  );
}

function Linea({ l, e, poner }: { l: LineaVista; e: Edicion; poner: (x: Partial<Edicion>) => void }) {
  const igual = e.frase === l.frase;
  // Al corregir la frase, el aviso anterior ya no aplica: el servidor la revisa otra vez al guardar.
  const avisos = igual ? (l.problemas.length ? l.problemas : l.revisar && !e.incluida ? [l.revisar] : []) : [];
  const id = `linea-${l.id}`;
  return (
    <li className="py-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 items-start text-sm">
      <label className="-mx-2 flex h-[2.375rem] w-9 items-center justify-center cursor-pointer [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11">
        <input
          type="checkbox"
          checked={e.incluida}
          disabled={!e.frase.trim()}
          onChange={(x) => poner({ incluida: x.target.checked })}
          className="h-4 w-4 accent-brand"
          aria-label={`Enviar: ${e.frase || l.titulos.join(', ')}`}
        />
      </label>
      <div className="min-w-0 space-y-1">
        {/* Un solo renglón de texto que crece si no cabe (celular); sin soporte de field-sizing se desplaza por dentro. */}
        <textarea
          rows={1}
          value={e.frase}
          maxLength={MAX_FRASE}
          aria-label={`Frase para el cliente, ${l.proyecto}`}
          aria-describedby={`${id}-de${avisos.length ? ` ${id}-aviso` : ''}`}
          placeholder="Escríbelo como se lo dirías al cliente"
          onKeyDown={(x) => {
            if (x.key === 'Enter') x.preventDefault();
          }}
          onChange={(x) => {
            const frase = x.target.value.replace(/\s*\n\s*/g, ' ');
            poner({ frase, ...(frase.trim() ? {} : { incluida: false }) });
          }}
          className={`input block resize-none [field-sizing:content] ${e.incluida ? 'font-medium' : 'text-gray-700'}`}
        />
        {avisos.length > 0 && (
          <p id={`${id}-aviso`} className={l.problemas.length ? 'text-red-700' : 'text-amber-800'}>
            {l.problemas.length ? '' : 'Revisar: '}
            {avisos.join(' · ')}
          </p>
        )}
        <p id={`${id}-de`} className="text-xs text-gray-600 break-words">
          {l.proyecto}
          {l.titulos.length > 0 && ` · en BackIO: ${l.titulos.join(', ')}`}
          {l.fecha &&
            !e.sin_fecha &&
            ` · ${l.seccion === 'estamos' ? 'para el' : l.seccion === 'entregamos' ? 'listo el' : 'desde el'} ${fecha(l.fecha)}`}
          {l.fecha && l.seccion === 'estamos' && (
            <>
              {' '}
              <button type="button" className="toque link-action" onClick={() => poner({ sin_fecha: !e.sin_fecha })}>
                {e.sin_fecha ? 'Volver a poner la fecha' : 'No decir la fecha'}
              </button>
            </>
          )}
        </p>
      </div>
    </li>
  );
}

/** El correo tal como llega. Va en un marco aislado: ni código ni enlaces de adentro tocan BackIO. */
function Correo({ p, alEnviar, alCerrar }: { p: PreviaNovedades; alEnviar: () => Promise<void>; alCerrar: () => void }) {
  const n = p.para.length;
  return (
    <Ventana
      titulo="Así le llega al cliente"
      accion={n > 1 ? `Aprobar y enviar a ${n} personas` : 'Aprobar y enviar'}
      enCurso="Enviando…"
      bloqueada={p.problemas.length > 0}
      alCerrar={alCerrar}
      alGuardar={alEnviar}
    >
      {p.problemas.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          <p className="font-semibold">Antes de enviar, corrige esto:</p>
          <ul className="list-disc pl-5">
            {p.problemas.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-gray-600">Para</dt>
        <dd className="break-words">{p.para.map((x) => `${x.nombre} (${x.correo})`).join(', ') || 'Nadie todavía'}</dd>
        <dt className="text-gray-600">Responden a</dt>
        <dd>{p.responde_a}</dd>
        <dt className="text-gray-600">Asunto</dt>
        <dd className="font-semibold break-words">{p.asunto}</dd>
      </dl>
      {p.html && (
        <iframe
          title="Vista previa del correo"
          sandbox=""
          srcDoc={p.html}
          className="w-full h-[50dvh] rounded-md border border-gray-200 bg-white"
        />
      )}
    </Ventana>
  );
}
