/**
 * Caché en memoria para tablas chicas que casi no cambian y se leen en casi cada petición: usuarios, clientes, mesas y
 * el alcance de cada mesa (rendimiento, 29/11/2026). Una pantalla las pedía varias veces y cada lectura iba a Supabase.
 *
 * Seguridad: solo se guardan lecturas cuya RLS de lectura es únicamente `tenant_id = auth_tenant_id()` (usuarios,
 * clientes, mesas, proyectos: migraciones 2 y 7). La clave siempre lleva el tenant, así que nadie recibe datos de otro
 * tenant, y dentro del tenant cualquier usuario autenticado ya podía leer lo mismo.
 *
 * Frescura: dura 60 s, y cualquier escritura de este proceso a una de esas tablas (insert, update, upsert, delete o una
 * función RPC) borra al instante lo que depende de ella: se detecta en el fetch del cliente de Supabase. Lo que se cambie
 * por fuera (SQL a mano) se ve como máximo un minuto después.
 */

const TTL_MS = 60_000;

interface Entrada {
  vence: number;
  tablas: readonly string[];
  valor: Promise<unknown>;
}

const entradas = new Map<string, Entrada>();

/**
 * Devuelve lo guardado para (tenant, clave) o lo calcula con `fn`. Dos pedidos simultáneos comparten la misma consulta.
 * Cada llamada recibe su propia copia, así nadie modifica lo guardado. Un error no se guarda.
 */
export async function enCache<T>(tenantId: string, clave: string, tablas: readonly string[], fn: () => Promise<T>): Promise<T> {
  const k = `${tenantId}|${clave}`;
  const ahora = Date.now();
  let e = entradas.get(k);
  if (!e || e.vence <= ahora) {
    const valor = fn();
    e = { vence: ahora + TTL_MS, tablas, valor };
    entradas.set(k, e);
    valor.catch(() => {
      if (entradas.get(k)?.valor === valor) entradas.delete(k);
    });
  }
  return structuredClone((await e.valor) as T);
}

/** Borra lo que depende de una tabla (o todo, sin tabla). */
export function olvidarCache(tabla?: string): void {
  for (const [k, e] of entradas) if (!tabla || e.tablas.includes(tabla)) entradas.delete(k);
}

/** Envuelve el fetch de Supabase: una escritura a una tabla, o una función RPC, invalida lo que depende de ella. */
export function fetchQueInvalida(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    const metodo = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const respuesta = await base(input, init);
    if (metodo !== 'GET' && metodo !== 'HEAD') {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const ruta = url.match(/\/rest\/v1\/([^/?]+)(\/([^/?]+))?/);
      if (ruta?.[1] === 'rpc') olvidarCache();
      else if (ruta?.[1]) olvidarCache(ruta[1]);
    }
    return respuesta;
  };
}

/** Solo para pruebas. */
export function tamanoCache(): number {
  return entradas.size;
}
