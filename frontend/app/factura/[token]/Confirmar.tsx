'use client';
import { useEffect, useRef, useState } from 'react';
import { ApiError, BACKEND, pedir } from '@/lib/api';
import { fechaLarga } from '@/lib/format';

interface Vista {
  numero: string;
  enviada_el: string;
  estado: 'pendiente' | 'recibida' | 'no_corresponde' | 'cerrada';
}
type Respuesta = 'recibida' | 'no_corresponde';

const LISTO: Record<Exclude<Vista['estado'], 'pendiente'>, { titulo: string; texto: string }> = {
  recibida: { titulo: 'Gracias, quedó confirmada', texto: 'Ya sabemos que la factura le llegó. No tiene que hacer nada más.' },
  no_corresponde: {
    titulo: 'Gracias por avisarnos',
    texto: 'Si sabe quién recibe ahora las facturas, responda al correo que le enviamos y nos ayuda mucho.',
  },
  cerrada: {
    titulo: 'Esta factura ya no está vigente',
    texto: 'No tiene que hacer nada. Si tiene dudas, responda al correo que le enviamos.',
  },
};

export function Confirmar({ token, noCorresponde }: { token: string; noCorresponde: boolean }) {
  const [v, setV] = useState<Vista | null>(null);
  const [carga, setCarga] = useState<'cargando' | 'no_sirve' | 'fallo' | 'ok'>('cargando');
  const [enviando, setEnviando] = useState<Respuesta | null>(null);
  const [error, setError] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const respondio = useRef(false);
  const url = `${BACKEND}/api/confirmar/${encodeURIComponent(token)}`;
  useEffect(() => {
    pedir<Vista>(url)
      .then((x) => {
        setV(x);
        setCarga('ok');
      })
      .catch((e: unknown) => setCarga(e instanceof ApiError && e.status === 404 ? 'no_sirve' : 'fallo'));
  }, [url]);
  // El título cambia recién al pintar la respuesta: el foco va después, para que el lector de pantalla la anuncie.
  useEffect(() => {
    if (respondio.current) titulo.current?.focus();
  }, [v]);

  async function responder(respuesta: Respuesta) {
    if (enviando) return;
    setEnviando(respuesta);
    setError(false);
    try {
      setV(await pedir<Vista>(url, { method: 'POST', json: { respuesta } }));
      respondio.current = true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setCarga('no_sirve');
      else setError(true);
    } finally {
      setEnviando(null);
    }
  }

  const h1 = 'text-2xl sm:text-3xl font-bold text-balance text-gray-900 focus:outline-none';
  const p = 'mt-3 text-base text-gray-700 leading-relaxed';
  if (carga === 'cargando')
    return (
      <p role="status" className="text-gray-600">
        Buscando la factura…
      </p>
    );
  if (carga !== 'ok' || !v)
    return (
      <>
        <h1 className={h1}>{carga === 'no_sirve' ? 'Este enlace ya no sirve' : 'No pudimos abrir la página'}</h1>
        <p className={p}>
          {carga === 'no_sirve'
            ? 'Puede que haya caducado. Responda al correo que le enviamos y lo resolvemos por ahí.'
            : 'Revise su conexión y vuelva a cargar la página. También puede responder al correo que le enviamos.'}
        </p>
      </>
    );
  const factura = (
    <>
      Factura <span className="font-semibold text-gray-900 break-words">{v.numero}</span>, enviada el {fechaLarga(v.enviada_el)}.
    </>
  );
  if (v.estado !== 'pendiente')
    return (
      <div role="status">
        <h1 ref={titulo} tabIndex={-1} className={h1}>
          {LISTO[v.estado].titulo}
        </h1>
        <p className={p}>{factura}</p>
        <p className={p}>{LISTO[v.estado].texto}</p>
      </div>
    );
  const boton = (r: Respuesta, texto: string, principal: boolean) => (
    <button
      type="button"
      onClick={() => void responder(r)}
      disabled={!!enviando}
      className={`${principal ? 'btn-primary' : 'btn-ghost'} w-full min-h-12 text-base`}
    >
      {enviando === r ? 'Guardando…' : texto}
    </button>
  );
  return (
    <>
      <h1 ref={titulo} tabIndex={-1} className={h1}>
        {noCorresponde ? '¿Ya no recibe usted estas facturas?' : '¿Recibió esta factura?'}
      </h1>
      <p className={p}>{factura}</p>
      <div className="mt-8 grid gap-3">
        {noCorresponde ? (
          <>
            {boton('no_corresponde', 'Confirmar que ya no me corresponde', true)}
            {boton('recibida', 'Sí me corresponde y la recibí', false)}
          </>
        ) : (
          <>
            {boton('recibida', 'Sí, la recibí', true)}
            {boton('no_corresponde', 'Ya no me corresponde', false)}
          </>
        )}
      </div>
      <p role="alert" className={error ? 'mt-4 text-sm text-red-700' : 'sr-only'}>
        {error && 'No se guardó su respuesta. Intente de nuevo o responda al correo que le enviamos.'}
      </p>
      <p className="mt-8 text-sm text-gray-600">Si no le llegó, responda al correo y se la volvemos a enviar.</p>
    </>
  );
}
