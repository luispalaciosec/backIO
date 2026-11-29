/**
 * Cuántas consultas a Supabase hace cada petición y cuánto tiempo pasa esperando a la base (rendimiento, 29/11/2026).
 * Se cuenta en el fetch del cliente de Supabase, dentro del contexto de la petición (AsyncLocalStorage). Fuera de una
 * petición (tareas programadas) no se cuenta nada.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Medicion {
  consultas: number;
  msBase: number;
  /** Consultas por tabla (o función RPC), para ver qué se repite. */
  porTabla: Map<string, number>;
}

const als = new AsyncLocalStorage<Medicion>();

/** Corre `fn` midiendo sus consultas. */
export function conMedicion<T>(fn: () => Promise<T>): Promise<{ resultado: T; medicion: Medicion }> {
  const medicion: Medicion = { consultas: 0, msBase: 0, porTabla: new Map() };
  return als.run(medicion, async () => ({ resultado: await fn(), medicion }));
}

/** Envuelve el fetch de Supabase para contar cada consulta y su tiempo. */
export function fetchMedido(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const m = als.getStore();
    if (!m) return base(input, init);
    const inicio = performance.now();
    try {
      return await base(input, init);
    } finally {
      m.consultas += 1;
      m.msBase += performance.now() - inicio;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const tabla = url.match(/\/(?:rest|auth)\/v1\/((?:rpc\/)?[^/?]+)/)?.[1] ?? 'otra';
      m.porTabla.set(tabla, (m.porTabla.get(tabla) ?? 0) + 1);
    }
  };
}

/** «requerimientos×6, horas×4» con las tablas más consultadas (solo las que se repiten). */
export function resumenTablas(m: Medicion): string {
  return [...m.porTabla.entries()]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${t}×${n}`)
    .join(', ');
}
