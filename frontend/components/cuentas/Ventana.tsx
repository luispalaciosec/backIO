'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';

/**
 * Ventana con formulario sobre <dialog> nativo: el navegador pone el foco, el Esc y el fondo inerte. Si guardar falla, queda
 * abierta con el motivo y lo escrito.
 */
export function Ventana({
  titulo,
  accion,
  enCurso = 'Guardando…',
  bloqueada = false,
  peligro = false,
  alGuardar,
  alCerrar,
  children,
}: {
  titulo: string;
  /** Texto del botón que guarda. */
  accion: string;
  /** Lo que dice ese botón mientras guarda. */
  enCurso?: string;
  /** No se puede guardar todavía; el motivo va en el contenido. */
  bloqueada?: boolean;
  peligro?: boolean;
  alGuardar: (datos: FormData) => Promise<void>;
  alCerrar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onClose={alCerrar}
      onCancel={(e) => {
        if (ocupado) e.preventDefault();
      }}
      className="ventana m-auto w-[min(32rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] rounded-lg p-0 shadow-xl backdrop:bg-gray-900/40"
    >
      <form
        aria-labelledby={id}
        onSubmit={async (e) => {
          e.preventDefault();
          if (ocupado) return;
          setOcupado(true);
          setError(null);
          try {
            await alGuardar(new FormData(e.currentTarget));
            ref.current?.close();
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.');
            setOcupado(false);
          }
        }}
        className="p-5 space-y-4"
      >
        <h1 id={id} className="text-lg font-semibold text-balance">
          {titulo}
        </h1>
        {children}
        <p role="alert" className={error ? 'rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900' : 'sr-only'}>
          {error}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost" disabled={ocupado} onClick={() => ref.current?.close()}>
            Cancelar
          </button>
          <button type="submit" className={peligro ? 'btn-danger' : 'btn-primary'} disabled={ocupado || bloqueada}>
            {ocupado ? enCurso : accion}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Etiqueta + control + ayuda. */
export function Campo({
  etiqueta,
  ayuda,
  children,
}: {
  etiqueta: string;
  ayuda?: string;
  children: (id: string, ayudaId?: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-800 mb-1">
        {etiqueta}
      </label>
      {children(id, ayuda ? `${id}-a` : undefined)}
      {ayuda && (
        <p id={`${id}-a`} className="mt-1 text-xs text-gray-600">
          {ayuda}
        </p>
      )}
    </div>
  );
}

export function Opciones<T extends string>({
  leyenda,
  nombre,
  opciones,
  valor,
  onCambio,
}: {
  leyenda: string;
  nombre: string;
  opciones: { id: T; texto: string; ayuda?: string }[];
  valor: T;
  onCambio: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-gray-800 mb-1">{leyenda}</legend>
      <div className="space-y-1">
        {opciones.map((o) => (
          <label
            key={o.id}
            className="flex items-start gap-2.5 rounded-md border border-gray-200 px-3 py-2 text-sm cursor-pointer has-[:checked]:border-brand has-[:checked]:bg-brand/5 [@media(pointer:coarse)]:min-h-11"
          >
            <input
              type="radio"
              name={nombre}
              value={o.id}
              checked={valor === o.id}
              onChange={() => onCambio(o.id)}
              className="mt-0.5 accent-brand"
            />
            <span>
              {o.texto}
              {o.ayuda && <span className="block text-xs text-gray-600">{o.ayuda}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Valor de texto de un formulario, sin espacios a los lados. */
export const txt = (f: FormData, k: string): string => String(f.get(k) ?? '').trim();
