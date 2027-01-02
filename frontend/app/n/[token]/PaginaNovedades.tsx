'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ZONA, type PaginaCliente } from '@backio/shared';
import { ApiError, BACKEND, pedir } from '@/lib/api';

const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-EC', { timeZone: ZONA, day: 'numeric', month: 'long', ...o });
const corta = f({});
const conDia = f({ weekday: 'long' });
const dia = (d: string, x = corta) => x.format(new Date(`${d}T12:00:00-05:00`)).replace(', ', ' ');
const ENLACE = 'text-[#0061C6] underline underline-offset-[3px] hover:no-underline';
const FOCO = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#0061C6]';
const BOTON = `inline-flex min-h-11 items-center justify-center rounded-lg bg-[#0061C6] px-[1.125rem] font-semibold text-white hover:bg-[#004FA3] disabled:opacity-60 ${FOCO}`;

/** Lo que ve el cliente: qué necesitamos de él, en qué estamos y qué se hizo antes. Todo ya viene aprobado del servidor. */
export function PaginaNovedades({ token, baja }: { token: string; baja: boolean }) {
  const [p, setP] = useState<PaginaCliente | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'pin' | 'no_sirve' | 'fallo'>('cargando');
  const [pin, setPin] = useState('');
  const [errorPin, setErrorPin] = useState<string | null>(null);
  const url = `${BACKEND}/api/novedades/${encodeURIComponent(token)}`;
  const cargar = useCallback(
    async (conPin?: string) => {
      try {
        setP(await pedir<PaginaCliente>(url, { pin: conPin }));
        setEstado('ok');
        void pedir(`${url}/visto`, { method: 'POST', pin: conPin }).catch(() => undefined);
      } catch (e) {
        const s = e instanceof ApiError ? e.status : 0;
        if (s === 401 || (s === 429 && conPin)) {
          setEstado('pin');
          setErrorPin(
            s === 429 ? 'Demasiados intentos. Espera 15 minutos.' : conPin ? 'Ese PIN no es. Revísalo e intenta de nuevo.' : null,
          );
        } else setEstado(s === 404 ? 'no_sirve' : 'fallo');
      }
    },
    [url],
  );
  useEffect(() => void cargar(), [cargar]);

  if (estado === 'cargando')
    return (
      <p role="status" className="text-[#52607A]">
        Abriendo tus novedades…
      </p>
    );
  if (estado === 'pin')
    return (
      <form
        className="mx-auto mt-10 max-w-sm space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void cargar(pin.trim());
        }}
      >
        <h1 className="text-2xl font-bold text-balance">Escribe tu PIN para entrar</h1>
        <div>
          <label htmlFor="pin" className="block font-semibold">
            PIN
          </label>
          <input
            id="pin"
            inputMode="numeric"
            autoComplete="off"
            required
            maxLength={20}
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            aria-describedby="pin-error"
            className={`mt-1 min-h-11 w-full rounded-lg border border-[#8A96AB] bg-white px-3 text-lg ${FOCO}`}
          />
          <p id="pin-error" role="alert" className="mt-1 text-red-700">
            {errorPin}
          </p>
        </div>
        <button type="submit" className={`${BOTON} w-full`}>
          Entrar
        </button>
        <p className="text-[#52607A]">Si no lo tienes, pídeselo a tu contacto en Geeks.</p>
      </form>
    );
  if (estado !== 'ok' || !p)
    return (
      <div className="mx-auto mt-10 max-w-md">
        <h1 className="text-2xl font-bold text-balance">
          {estado === 'no_sirve' ? 'Este enlace ya no sirve' : 'No pudimos abrir la página'}
        </h1>
        <p className="mt-3 leading-relaxed">
          {estado === 'no_sirve'
            ? 'Puede que haya caducado. Entra desde el último correo que te enviamos, o respóndelo y te mandamos uno nuevo.'
            : 'Revisa tu conexión y vuelve a cargar la página.'}
        </p>
      </div>
    );
  return <Vista p={p} url={url} pin={pin.trim() || undefined} baja={baja} />;
}

function Vista({ p, url, pin, baja }: { p: PaginaCliente; url: string; pin?: string; baja: boolean }) {
  const e = p.ejecutiva;
  const [logoRoto, setLogoRoto] = useState(false);
  const logo = logoRoto ? null : p.empresa.logo_url;
  const nombre = e?.nombre.split(' ')[0];
  const escribir = (asunto: string) => `mailto:${e!.correo}?subject=${encodeURIComponent(asunto)}`;
  return (
    <>
      <header className="mb-7 flex flex-wrap items-center justify-between gap-x-[1.125rem] gap-y-3.5">
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo}
            onError={() => setLogoRoto(true)}
            alt={`Logo de ${p.empresa.nombre}`}
            className="h-[3.75rem] w-auto max-w-[9rem] object-contain sm:h-[4.25rem]"
          />
        )}
        <div className={`min-w-0 ${logo ? 'max-sm:order-3 max-sm:basis-full sm:flex-1' : 'flex-1'}`}>
          <h1 className="break-words text-[1.6875rem] font-bold leading-[1.15] tracking-[-0.02em] text-balance sm:text-[2.125rem]">
            {p.empresa.nombre}
          </h1>
          <p className="mt-1.5 text-[#52607A]">
            Tu trabajo con Geeks{p.actualizado_el ? `, actualizado el ${dia(p.actualizado_el, conDia)}` : ''}
          </p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/geeks-logo.png" alt="Geeks Ecuador" width={47} height={56} className="h-11 w-auto rounded-lg sm:h-14" />
      </header>

      {baja && <Baja url={url} pin={pin} />}

      {p.necesitamos.length > 0 && (
        <section aria-labelledby="pide" className="mb-9 rounded-xl bg-[#FFF1D6] px-[1.375rem] py-5 text-[#6B4200]">
          <h2 id="pide" className="mb-1 text-xl font-bold leading-snug">
            Necesitamos de ti
          </h2>
          <ul className="divide-y divide-[#EFD6A3]">
            {p.necesitamos.map((x, i) => (
              <li key={i} className="flex gap-x-4 gap-y-2.5 py-3 max-sm:flex-col sm:items-center sm:justify-between">
                <span className="min-w-0 break-words">
                  {x.frase}
                  {x.desde && <span className="block text-sm">Pendiente desde el {dia(x.desde, conDia)}</span>}
                </span>
                {e && (
                  <a href={escribir(x.frase)} className={`${BOTON} shrink-0`}>
                    Responder a {nombre}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_18rem] md:gap-11">
        <div className="min-w-0">
          <h2 className="mb-[1.125rem] text-xl font-bold leading-snug">En qué estamos</h2>
          {p.proyectos.length === 0 && (
            <p className="text-[#52607A]">
              {p.actualizado_el
                ? 'No hay entregas en curso en este momento.'
                : 'Aquí verás tus entregas en cuanto te enviemos las primeras novedades.'}
            </p>
          )}
          {p.proyectos.map((g, i) => (
            <section key={i} className="mb-[1.875rem]">
              <h3 className="mb-1 break-words text-[1.0625rem] font-bold">{g.nombre}</h3>
              <ul>
                {g.lineas.map((l, j) => {
                  const listo = l.estado === 'terminado';
                  return (
                    <li
                      key={j}
                      className="grid grid-cols-[1.375rem_minmax(0,1fr)] items-baseline gap-x-2.5 border-b border-[#DCE3EE] py-[0.6875rem] sm:grid-cols-[1.375rem_minmax(0,1fr)_auto]"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={listo ? '#0B7A3B' : '#0061C6'}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-[1.125rem] w-[1.125rem] translate-y-[0.1875rem]"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d={listo ? 'm8 12.5 2.7 2.7L16 9.5' : 'M12 7v5l3.2 2'} />
                      </svg>
                      <span className="break-words">{l.frase}</span>
                      <span className={`text-sm max-sm:col-start-2 sm:text-right ${listo ? 'text-[#0B7A3B]' : 'text-[#52607A]'}`}>
                        {listo
                          ? `Terminado${l.fecha ? ` el ${dia(l.fecha)}` : ''}`
                          : l.fecha
                            ? `Previsto para el ${dia(l.fecha)}`
                            : 'En proceso'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {p.anteriores.length > 0 && (
            <section className="mt-11">
              <h2 className="mb-2.5 text-xl font-bold leading-snug">Semanas anteriores</h2>
              {p.anteriores.map((n, i) => {
                const hechas = n.lineas.filter((l) => l.seccion === 'entregamos').length;
                return (
                  <details key={i} className="border-t border-[#DCE3EE] last:border-b">
                    <summary className={`min-h-11 cursor-pointer py-3.5 font-semibold ${FOCO}`}>
                      {dia(n.enviada_el)}{' '}
                      <span className="font-normal text-[#52607A]">
                        · {hechas === 0 ? 'en proceso' : hechas === 1 ? '1 entrega' : `${hechas} entregas`}
                      </span>
                    </summary>
                    <ul className="list-disc space-y-1 pb-4 pl-[1.125rem]">
                      {n.lineas.map((l, j) => (
                        <li key={j} className="break-words">
                          {l.frase}
                          <span className="text-sm text-[#52607A]">
                            {' · '}
                            {l.proyecto}
                            {l.seccion === 'estamos' ? ' · en proceso esa semana' : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              })}
            </section>
          )}
        </div>
        {(e || p.nota) && (
          <aside className="max-md:order-first md:sticky md:top-6">
            {p.nota && <p className="mb-[1.125rem] whitespace-pre-line break-words">{p.nota}</p>}
            {e && (
              <>
                <p className="font-semibold">{e.nombre}</p>
                <p className="mb-2 text-sm text-[#52607A]">Tu contacto en Geeks</p>
                <a href={escribir('Consulta sobre mi trabajo con Geeks')} className={`inline-flex min-h-11 items-center ${ENLACE} ${FOCO}`}>
                  Escribirle un correo
                </a>
              </>
            )}
          </aside>
        )}
      </div>
      <footer className="mt-11 text-sm text-[#52607A]">
        Este enlace es solo para ti. Si te llegó por error, responde el correo en el que venía.
      </footer>
    </>
  );
}

/** Dejar de recibir el correo pide un clic aquí: los antivirus abren los enlaces de los correos. */
function Baja({ url, pin }: { url: string; pin?: string }) {
  const [x, setX] = useState<'pregunta' | 'enviando' | 'listo' | 'fallo'>('pregunta');
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (x === 'listo') ref.current?.focus();
  }, [x]);
  return (
    <section aria-label="Dejar de recibir el correo" className="mb-9 rounded-xl border border-[#DCE3EE] bg-white px-[1.375rem] py-5">
      {x === 'listo' ? (
        <p ref={ref} tabIndex={-1} className="focus:outline-none">
          <strong>Listo, ya no te llegará este correo.</strong> Puedes entrar a esta página cuando quieras. Si cambias de idea, díselo a tu
          contacto en Geeks.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="max-w-[60ch]">
            <strong>¿Prefieres no recibir este correo?</strong> Solo dejarás de recibirlo tú. Podrás seguir entrando a esta página.
          </p>
          <button
            type="button"
            disabled={x === 'enviando'}
            className={`inline-flex min-h-11 items-center rounded-lg border border-[#8A96AB] bg-white px-[1.125rem] font-semibold hover:border-[#0061C6] hover:text-[#0061C6] disabled:opacity-60 ${FOCO}`}
            onClick={() => {
              setX('enviando');
              pedir(`${url}/baja`, { method: 'POST', pin })
                .then(() => setX('listo'))
                .catch(() => setX('fallo'));
            }}
          >
            {x === 'enviando' ? 'Un momento…' : 'Ya no quiero recibirlo'}
          </button>
          <p role="alert" className={x === 'fallo' ? 'basis-full text-red-700' : 'sr-only'}>
            {x === 'fallo' && 'No se guardó. Intenta de nuevo o responde al correo y lo hacemos por ti.'}
          </p>
        </div>
      )}
    </section>
  );
}
