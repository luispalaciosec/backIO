'use client';
import { useId, useState } from 'react';
import { horaLocal } from '@backio/shared';
import { api, ApiError } from '@/lib/api';

export interface Programacion {
  hora: string;
  por: string;
  estado: 'programada' | 'publicando' | 'publicada' | 'cancelada' | 'vencida' | 'revisar';
  detalle: string | null;
}

/** 09:00, o la siguiente media hora si hoy ya pasó. */
function horaSugerida(esHoy: boolean): string {
  const ahora = horaLocal(new Date().toISOString());
  if (!esHoy || ahora < '08:55') return '09:00';
  const m = Math.min((Math.floor((Number(ahora.slice(0, 2)) * 60 + Number(ahora.slice(3, 5)) + 5) / 30) + 1) * 30, 23 * 60 + 30);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Dejar la apertura para que salga sola (docs/05). El día siguiente muestra la elección abierta; hoy es una opción más, cerrada,
 * para no sumar pasos a quien publica con el botón.
 */
export function ProgramarApertura({
  mesa,
  dia,
  esHoy,
  programacion,
  antesDeGuardar,
  onCambio,
}: {
  mesa: string;
  dia: string;
  esHoy: boolean;
  programacion: Programacion | null;
  /** Guarda las notas que la persona esté escribiendo: el mensaje programado las lee de la base. */
  antesDeGuardar: () => Promise<void>;
  onCambio: () => Promise<void>;
}) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [sola, setSola] = useState(false);
  const [hora, setHora] = useState(() => horaSugerida(esHoy));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function hacer(accion: () => Promise<unknown>, siFalla: string) {
    setBusy(true);
    setError(null);
    try {
      await accion();
      setAbierto(false);
      setSola(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : siFalla);
    }
    // También si falla: quizá ya salió o alguien la cambió.
    await onCambio();
    setBusy(false);
  }
  const guardar = () =>
    hacer(async () => {
      await antesDeGuardar();
      await api('/semanas/daily/programacion', { method: 'PUT', json: { mesa_id: mesa, dia, hora } });
    }, 'No se pudo programar la apertura');
  const cancelar = () =>
    hacer(
      () => api('/semanas/daily/programacion', { method: 'DELETE', json: { mesa_id: mesa, dia } }),
      'No se pudo cancelar la programación',
    );
  const abrir = () => {
    setHora(programacion?.estado === 'programada' ? programacion.hora : horaSugerida(esHoy));
    setSola(true);
    setAbierto(true);
    setError(null);
  };

  const p = programacion;
  const eligiendo = abierto || (!p && !esHoy);
  return (
    <div className="text-sm space-y-2">
      {p?.estado === 'programada' && !abierto && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>
            <b className="font-semibold">Sale sola a las {p.hora}</b>
            <span className="text-gray-600"> · la programó {p.por}</span>
          </span>
          <span className="flex gap-2">
            <button type="button" className="btn-ghost text-xs py-1" disabled={busy} onClick={abrir}>
              Cambiar
            </button>
            <button type="button" className="btn-danger text-xs py-1" disabled={busy} onClick={cancelar}>
              Cancelar
            </button>
          </span>
          {p.detalle && (
            <span className="basis-full text-amber-800">Estaba esperando: {p.detalle} Si ya lo corregiste, sale sola en unos minutos.</span>
          )}
        </div>
      )}
      {p?.estado === 'publicando' && <p className="text-gray-700">La apertura programada está saliendo en este momento.</p>}
      {p?.estado === 'revisar' && (
        <p className="text-amber-800">
          {p.detalle ?? 'No se sabe si la apertura llegó a Basecamp. Revisa el tablero antes de publicarla.'}
        </p>
      )}
      {p?.estado === 'vencida' && !abierto && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-amber-800">
            No salió a las {p.hora}. {p.detalle}
          </span>
          <button type="button" className="btn-ghost text-xs py-1" onClick={abrir}>
            Darle otra hora
          </button>
        </div>
      )}
      {!p && esHoy && !abierto && (
        <button type="button" className="link-action [@media(pointer:coarse)]:min-h-11" onClick={abrir}>
          Que salga sola a una hora
        </button>
      )}
      {eligiendo && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void guardar();
          }}
        >
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2" disabled={busy}>
            <legend className="sr-only">Cómo sale la apertura</legend>
            <label className="flex items-center gap-1.5 cursor-pointer [@media(pointer:coarse)]:min-h-11">
              <input
                type="radio"
                name={`${id}-como`}
                className="accent-brand"
                checked={!sola}
                onChange={() => {
                  setSola(false);
                  setAbierto(false);
                  setError(null);
                }}
              />
              {p?.estado === 'programada' ? 'Dejarla como está' : esHoy ? 'La publico yo' : 'La publico yo ese día'}
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer [@media(pointer:coarse)]:min-h-11">
              <input type="radio" name={`${id}-como`} className="accent-brand" checked={sola} onChange={() => setSola(true)} />
              Que salga sola
            </label>
            {sola && (
              <>
                <label className="flex items-center gap-1.5">
                  a las
                  <input
                    type="time"
                    name="hora"
                    required
                    className="input w-auto py-1.5 text-base md:text-sm tabular-nums"
                    value={hora}
                    onChange={(e) => {
                      setHora(e.target.value);
                      setError(null);
                    }}
                    aria-describedby={`${id}-nota`}
                  />
                </label>
                <button type="submit" className="btn-primary py-1.5">
                  {busy ? 'Guardando…' : 'Dejar programada'}
                </button>
              </>
            )}
          </fieldset>
          {sola && (
            <p id={`${id}-nota`} className="mt-1 text-xs text-gray-600 max-w-prose">
              Sale a tu nombre, con las tareas y notas que haya a esa hora y sin el texto de la IA. Si falta algo, te avisa en la campana.
            </p>
          )}
        </form>
      )}
      {error && (
        <p className="text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
