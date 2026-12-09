'use client';
/**
 * Barra única de mesa y período (08/12/2026). Todas las pantallas de análisis la usan igual: arriba, la mesa en botones y
 * el período con ← → y «Hoy». Todo vive en la dirección (se comparte y sobrevive al recargar) y la mesa elegida queda en
 * el perfil de la persona, así la siguiente pantalla abre en la misma mesa.
 */
import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Mesa } from '@backio/shared';
import { hoyLocal, lunesDe, sumarDias } from '@backio/shared';
import { api } from '@/lib/api';
import { guardarMesaPreferida, leerMesaPreferida } from '@/lib/mesaPreferida';

/** Valor de `?mesa=` para «toda la agencia» (deja la elección explícita aunque haya mesa preferida). */
export const TODAS = 'todas';

export type MesaOpcion = Pick<Mesa, 'id' | 'nombre'>;
let mesasPedido: Promise<MesaOpcion[]> | null = null;
/** Mesas activas, una sola consulta por carga de página. */
export function useMesas(iniciales?: MesaOpcion[]): MesaOpcion[] | null {
  const [mesas, setMesas] = useState<MesaOpcion[] | null>(null);
  const conIniciales = !!iniciales;
  useEffect(() => {
    if (conIniciales) return;
    mesasPedido ??= api<{ items: Mesa[] }>('/mesas')
      .then((r) => r.items.filter((m) => m.activa))
      .catch(() => {
        mesasPedido = null;
        return [];
      });
    let vivo = true;
    void mesasPedido.then((m) => vivo && setMesas(m));
    return () => {
      vivo = false;
    };
  }, [conIniciales]);
  return iniciales ?? mesas;
}

/** Cambia parámetros de la dirección sin perder los demás. `null` borra el parámetro. */
export function useIrA() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return useCallback(
    (cambios: Record<string, string | null>) => {
      const q = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(cambios)) {
        if (v === null || v === '') q.delete(k);
        else q.set(k, v);
      }
      const qs = q.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, sp],
  );
}

/**
 * Mesa de la pantalla: la de la dirección; si no hay, la preferida de la persona. Devuelve `null` mientras se lee la
 * preferida (para no pedir datos dos veces), '' para toda la agencia, o el id. Con `obligatoria`, '' pasa a la primera
 * mesa activa (pantallas que siempre son de una mesa).
 */
export function useMesaElegida(opts: { obligatoria?: boolean; mesas?: MesaOpcion[] | null } = {}): string | null {
  const sp = useSearchParams();
  const enUrl = sp.get('mesa');
  const [preferida, setPreferida] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (enUrl) return;
    let vivo = true;
    void leerMesaPreferida().then((m) => vivo && setPreferida(m));
    return () => {
      vivo = false;
    };
  }, [enUrl]);
  let valor: string | null;
  if (enUrl) valor = enUrl === TODAS ? '' : enUrl;
  else if (preferida === undefined) return null;
  else valor = preferida ?? '';
  if (opts.obligatoria) {
    if (!opts.mesas) return null;
    if (!valor || !opts.mesas.some((m) => m.id === valor)) valor = opts.mesas[0]?.id ?? '';
  }
  return valor;
}

const chip = (activo: boolean) =>
  `shrink-0 rounded-full px-3 py-1.5 text-sm border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
    activo ? 'bg-brand text-white border-brand' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
  }`;

/**
 * Mesas en botones. `valor`: '' = toda la agencia. Por defecto cambia `?mesa=` y guarda la preferida; `onElegir`
 * reemplaza ese comportamiento (por ejemplo, el backlog, que guarda la mesa en sus filtros). `extras` suma opciones
 * propias de la pantalla (como «Mis cuentas»), que no se guardan como preferida.
 */
export function MesaChips({
  valor,
  mesas: mesasProp,
  todas = 'Toda la agencia',
  extras = [],
  limpiar = [],
  onElegir,
}: {
  valor: string;
  mesas?: MesaOpcion[];
  todas?: string | false;
  extras?: { id: string; nombre: string }[];
  /** Parámetros que dejan de tener sentido al cambiar de mesa (p. ej. un cliente de otra mesa). */
  limpiar?: string[];
  onElegir?: (id: string) => void;
}) {
  const mesas = useMesas(mesasProp);
  const ir = useIrA();
  const elegir = (id: string) => {
    if (!extras.some((e) => e.id === id)) guardarMesaPreferida(id || null);
    if (onElegir) return onElegir(id);
    ir({ mesa: id || TODAS, ...Object.fromEntries(limpiar.map((k) => [k, null])) });
  };
  const opciones = [
    ...(todas === false ? [] : [{ id: '', nombre: todas }]),
    ...(mesas ?? []).map((m) => ({ id: m.id, nombre: m.nombre })),
    ...extras,
  ];
  return (
    <div role="group" aria-label="Mesa" className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 py-0.5">
      {mesas === null && <span className="text-sm text-gray-400 py-1.5">Cargando mesas…</span>}
      {mesas !== null &&
        opciones.map((o) => (
          <button
            key={o.id || 'todas'}
            type="button"
            aria-pressed={valor === o.id}
            className={chip(valor === o.id)}
            onClick={() => elegir(o.id)}
          >
            {o.nombre}
          </button>
        ))}
    </div>
  );
}

const flecha =
  'rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-white';

/** ← etiqueta → y «Hoy», con el mismo aspecto en todas las pantallas. */
function Paso({
  etiqueta,
  anterior,
  siguiente,
  hoy,
  unidad,
}: {
  etiqueta: string;
  anterior: () => void;
  siguiente: (() => void) | null;
  hoy: (() => void) | null;
  unidad: string;
}) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Período">
      <button type="button" className={flecha} onClick={anterior} aria-label={`${unidad} anterior`}>
        ←
      </button>
      <span className="min-w-[9.5rem] text-center text-sm font-medium tabular-nums" aria-live="polite">
        {etiqueta}
      </span>
      <button type="button" className={flecha} onClick={() => siguiente?.()} disabled={!siguiente} aria-label={`${unidad} siguiente`}>
        →
      </button>
      <button type="button" className={`${flecha} ${hoy ? '' : 'invisible'}`} onClick={() => hoy?.()} tabIndex={hoy ? 0 : -1}>
        Hoy
      </button>
    </div>
  );
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const diaMes = (d: string) => `${Number(d.slice(8, 10))} ${MESES[Number(d.slice(5, 7)) - 1]}`;
export const mesDeHoy = () => hoyLocal().slice(0, 7);
export function moverMes(mes: string, n: number): string {
  const d = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
const nombreMes = (mes: string) => {
  const t = new Intl.DateTimeFormat('es-EC', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Mes (YYYY-MM) en `?<param>=`; sin parámetro, el mes actual. No pasa del mes actual. */
export function PasoMes({ mes, param = 'mes' }: { mes: string; param?: string }) {
  const ir = useIrA();
  const actual = mesDeHoy();
  const a = (m: string) => ir({ [param]: m === actual ? null : m });
  return (
    <Paso
      unidad="Mes"
      etiqueta={nombreMes(mes)}
      anterior={() => a(moverMes(mes, -1))}
      siguiente={mes < actual ? () => a(moverMes(mes, 1)) : null}
      hoy={mes !== actual ? () => a(actual) : null}
    />
  );
}

/** Semana (lunes a domingo) que contiene `dia`, en `?<param>=`; sin parámetro, la actual. No pasa de la semana actual. */
export function PasoSemana({ dia, param = 'dia' }: { dia: string; param?: string }) {
  const ir = useIrA();
  const lunes = lunesDe(dia);
  const lunesHoy = lunesDe(hoyLocal());
  const a = (l: string) => ir({ [param]: l === lunesHoy ? null : l });
  return (
    <Paso
      unidad="Semana"
      etiqueta={`${diaMes(lunes)} – ${diaMes(sumarDias(lunes, 6))}`}
      anterior={() => a(sumarDias(lunes, -7))}
      siguiente={lunes < lunesHoy ? () => a(sumarDias(lunes, 7)) : null}
      hoy={lunes !== lunesHoy ? () => a(lunesHoy) : null}
    />
  );
}

/** Ventanas fijas en botones (7 · 30 · 90 días; Hoy · Semana · Mes). */
export function OpcionesPeriodo<T extends string>({
  valor,
  opciones,
  onElegir,
}: {
  valor: T;
  opciones: { id: T; nombre: string }[];
  onElegir: (id: T) => void;
}) {
  return (
    <div role="group" aria-label="Período" className="inline-flex rounded-md border border-gray-300 bg-white p-0.5 text-sm">
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={valor === o.id}
          onClick={() => onElegir(o.id)}
          className={`rounded px-3 py-1 ${valor === o.id ? 'bg-brand text-white' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          {o.nombre}
        </button>
      ))}
    </div>
  );
}

/**
 * La barra: mesa a la izquierda, período a la derecha y `children` (acciones de la pantalla) al final. En el celular
 * queda fija arriba al hacer scroll; en escritorio también, para no perder de vista qué se está mirando.
 */
export function BarraContexto({
  mesa,
  periodo,
  children,
}: {
  mesa?: React.ReactNode;
  periodo?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="sticky top-0 z-30 -mx-4 px-4 md:-mx-6 md:px-6 py-2 bg-gray-50/95 backdrop-blur border-b border-gray-200 flex flex-wrap items-center gap-x-4 gap-y-2 pr-14 md:pr-16">
      {mesa && <div className="min-w-0 max-w-full">{mesa}</div>}
      {periodo && <div className="md:ml-auto">{periodo}</div>}
      {children && <div className={`flex items-center gap-2 ${periodo ? '' : 'md:ml-auto'}`}>{children}</div>}
    </div>
  );
}
