/**
 * Cuántas consultas a Supabase hace cada petición y cuánto tiempo pasa esperando a la base (rendimiento, 29/11/2026).
 * Se cuenta en el fetch del cliente de Supabase, dentro del contexto de la petición (AsyncLocalStorage). Fuera de una
 * petición (tareas programadas) no se cuenta nada.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Medicion {
  consultas: number;
  msBase: number;
}

const als = new AsyncLocalStorage<Medicion>();

/** Corre `fn` midiendo sus consultas. */
export function conMedicion<T>(fn: () => Promise<T>): Promise<{ resultado: T; medicion: Medicion }> {
  const medicion: Medicion = { consultas: 0, msBase: 0 };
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
    }
  };
}
