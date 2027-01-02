'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { lunesDe, type EstadoEnvio, type NovedadesVista } from '@backio/shared';
import { api, ApiError } from '@/lib/api';
import { diaLocal, fecha, hoyLocal } from '@/lib/format';
import { Activar } from './Activar';
import { Borrador } from './Borrador';

export type Pedir = (metodo: 'PUT' | 'POST', ruta: string, json: unknown) => Promise<NovedadesVista>;
export const mensaje = (e: unknown) => (e instanceof ApiError ? e.message : 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.');

const ENVIO: Record<EstadoEnvio, string> = {
  enviando: 'en camino',
  enviado: 'enviado',
  fallo: 'no salió',
  rebotado: 'rebotó, revisa su correo',
};

/** Novedades para el cliente (docs/26): quién las recibe, el borrador de la semana y lo que ya se envió. */
export function Novedades({ clienteId }: { clienteId: string }) {
  const [v, setV] = useState<NovedadesVista | null>(null);
  const [activar, setActivar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [logoRoto, setLogoRoto] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  const llego = useRef(false);
  const ver = useSearchParams().get('ver');
  const cargar = useCallback(async () => {
    const r = await api<NovedadesVista>(`/novedades/${clienteId}`);
    setV(r);
    return r;
  }, [clienteId]);
  useEffect(() => {
    // Si falla o falta la migración 62, el bloque no sale: no tumba la ficha.
    cargar().catch(() => setV(null));
  }, [cargar]);
  // Los avisos traen aquí; una sola vez, cuando ya hay algo que mirar.
  useEffect(() => {
    if (v && ver === 'novedades' && !llego.current) {
      llego.current = true;
      ref.current?.scrollIntoView({ block: 'start' });
    }
  }, [v, ver]);
  const pedir: Pedir = useCallback(
    async (metodo, ruta, json) => {
      const r = await api<NovedadesVista>(`/novedades/${clienteId}${ruta}`, { method: metodo, json });
      setV(r);
      return r;
    },
    [clienteId],
  );
  if (!v) return null;
  /** Para los botones sin ventana: bloquea mientras guarda y dice cómo quedó. */
  const hacer = (p: () => Promise<unknown>, listo: string) => {
    setOcupado(true);
    setError(null);
    setAviso(null);
    void p()
      .then(() => setAviso(listo))
      .catch((e: unknown) => setError(mensaje(e)))
      .finally(() => setOcupado(false));
  };
  const cerrada = v.anteriores.find((n) => n.periodo === lunesDe(hoyLocal()));
  const reciben = v.personas.filter((p) => p.recibe);
  const copiar = (id: string, nombre: string) =>
    hacer(async () => {
      const { url } = await api<{ url: string }>(`/novedades/${clienteId}/enlace`, { method: 'POST', json: { contacto_id: id } });
      await navigator.clipboard.writeText(url);
    }, `Enlace de ${nombre} copiado. Es personal: mándaselo solo a esa persona.`);
  return (
    <section ref={ref} id="novedades" aria-labelledby="novedades-t" className="card overflow-hidden scroll-mt-4">
      <div className="px-4 sm:px-6 py-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[70ch]">
          <h2 id="novedades-t" className="text-lg font-semibold">
            Novedades para {v.cliente}
          </h2>
          <p className="text-sm text-gray-700">
            {v.activa
              ? `BackIO las escribe el último día hábil de cada ${v.frecuencia === 'semanal' ? 'semana' : 'dos semanas'} y salen cuando las apruebas.`
              : 'Apagadas. Al activarlas, BackIO escribe un resumen de lo hecho y tú lo apruebas antes de que el cliente lo vea.'}
          </p>
        </div>
        {v.puede && (
          <button type="button" className={v.activa ? 'btn-ghost' : 'btn-secondary'} onClick={() => setActivar(true)}>
            {v.activa ? 'Cambiar quién las recibe' : 'Activar novedades'}
          </button>
        )}
      </div>
      {v.activa && (
        <>
          {reciben.length > 0 ? (
            <ul aria-label="Quién las recibe" className="px-4 sm:px-6 pb-4 text-sm grid gap-x-8 gap-y-2 sm:grid-cols-2">
              {reciben.map((p) => (
                <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{p.nombre}</span>
                    <span className="block text-gray-600">
                      {p.visto_at ? `Abrió la página el ${fecha(diaLocal(p.visto_at))}` : 'Todavía no abre la página'}
                    </span>
                  </span>
                  {v.puede && (
                    <button type="button" className="toque link-action" disabled={ocupado} onClick={() => copiar(p.id, p.nombre)}>
                      Copiar su enlace
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 sm:px-6 pb-4 text-sm text-amber-800">
              Nadie las recibe ahora. Elige al menos a una persona para poder enviar.
            </p>
          )}
          <p role="alert" className={error ? 'px-4 sm:px-6 py-3 text-sm bg-red-50 text-red-900 border-t border-red-200' : 'sr-only'}>
            {error}
          </p>
          <p role="status" className={aviso ? 'px-4 sm:px-6 py-3 text-sm bg-green-50 text-green-900 border-t border-green-200' : 'sr-only'}>
            {aviso}
          </p>
          {/* Un enlace de otro sitio puede caducar: se prueba aquí, antes de que el correo salga con el logo roto. */}
          {v.puede && v.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={v.logo_url} src={v.logo_url} alt="" hidden onError={() => setLogoRoto(v.logo_url)} />
          )}
          {v.puede && (!v.logo_url || logoRoto === v.logo_url) && <Logo clienteId={clienteId} roto={!!v.logo_url} alSubir={cargar} />}
          <div className="border-t border-gray-200">
            {v.borrador ? (
              // Otro borrador es otro formulario: no hereda lo que se estaba escribiendo.
              <Borrador key={v.borrador.id} v={v} b={v.borrador} pedir={pedir} recargar={cargar} avisar={setAviso} />
            ) : (
              <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <p className="text-gray-700">
                  {cerrada
                    ? `Las de esta semana ${cerrada.estado === 'enviada' ? 'ya se enviaron' : 'no se envían'}. Las próximas se preparan solas.`
                    : 'No hay un borrador por revisar.'}
                </p>
                {v.puede && !cerrada && (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={ocupado}
                    onClick={() => hacer(() => pedir('POST', '/borrador', {}), 'Borrador listo. Revísalo aquí abajo.')}
                  >
                    {ocupado ? 'Un momento…' : 'Preparar las de esta semana'}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {v.anteriores.length > 0 && (
        <details className="border-t border-gray-200 text-sm">
          <summary className="cursor-pointer px-4 sm:px-6 py-3 font-medium">Semanas anteriores ({v.anteriores.length})</summary>
          <ul className="px-4 sm:px-6 pb-4 space-y-3">
            {v.anteriores.map((n) => (
              <li key={n.id}>
                <p className="font-medium break-words">
                  Semana del {fecha(n.periodo)}: {n.estado === 'enviada' ? n.asunto : 'no se envió'}
                </p>
                {n.estado === 'omitida' && <p className="text-gray-700">{n.motivo_omision}</p>}
                {n.envios.map((e) => (
                  <p key={e.contacto_id} className={e.estado === 'fallo' || e.estado === 'rebotado' ? 'text-red-700' : 'text-gray-700'}>
                    {e.nombre}: {ENVIO[e.estado]}{' '}
                    {v.puede && (e.estado === 'fallo' || e.estado === 'enviando') && (
                      <button
                        type="button"
                        className="toque link-action"
                        disabled={ocupado}
                        onClick={() =>
                          hacer(
                            () => pedir('POST', `/enviadas/${n.id}/reintentar`, { contacto_id: e.contacto_id }),
                            `Enviado a ${e.nombre}.`,
                          )
                        }
                      >
                        Volver a enviar
                      </button>
                    )}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {activar && <Activar v={v} pedir={pedir} alCerrar={() => setActivar(false)} />}
    </section>
  );
}

function Logo({ clienteId, roto, alSubir }: { clienteId: string; roto: boolean; alSubir: () => Promise<unknown> }) {
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  async function subir(archivo: File | undefined) {
    if (!archivo) return;
    setSubiendo(true);
    setError(null);
    try {
      if (archivo.size > 1024 * 1024) throw new ApiError(413, 'La imagen es demasiado grande. Usa una de menos de 1 MB.');
      await api(`/novedades/${clienteId}/logo`, { method: 'PUT', body: archivo, headers: { 'Content-Type': archivo.type } });
      await alSubir();
    } catch (e) {
      setError(mensaje(e));
    } finally {
      setSubiendo(false);
    }
  }
  return (
    <div className="border-t border-amber-200 bg-amber-50 text-amber-900 px-4 sm:px-6 py-3 text-sm flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="max-w-[65ch]">
        <label htmlFor="logo-cliente" className="font-semibold">
          {roto ? 'El logo del cliente ya no carga' : 'Falta el logo del cliente'}
        </label>
        <p id="logo-ayuda">
          {roto
            ? 'El enlace guardado dejó de funcionar. Sube la imagen antes de enviar: va en el correo y en su página. PNG, JPG o WebP de hasta 1 MB.'
            : 'Va en el correo y en su página, junto al de Geeks. Mientras tanto sale su nombre. PNG, JPG o WebP de hasta 1 MB.'}
        </p>
        <p role="alert" className={error ? 'font-semibold text-red-800' : 'sr-only'}>
          {error}
        </p>
      </div>
      <input
        id="logo-cliente"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-describedby="logo-ayuda"
        disabled={subiendo}
        onChange={(e) => void subir(e.currentTarget.files?.[0])}
        className="max-w-full text-sm file:mr-3 file:rounded-md file:border file:border-solid file:border-amber-400 file:bg-white file:px-3 file:py-2 file:font-semibold file:text-amber-900"
      />
    </div>
  );
}
