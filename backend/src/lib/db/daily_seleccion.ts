/**
 * Qué tareas se eligieron para el daily de cada día (migración 58): una fila por tarea y día. Las pantallas y las reglas
 * miran cada tarea «desde un día»: `daily_fecha` es ese día si está elegida para él o, si no, el último anterior.
 */
import { hoyLocal, sumarDias } from '@backio/shared';
import { enCache } from './cache';
import { throwIf, type DbCtx } from './client';
import { paginar } from './paginar';

export interface Seleccion {
  requerimiento_id: string;
  fecha: string;
}

/** Hasta dónde se mira hacia atrás para saber cuándo se eligió por última vez una tarea. */
const DIAS_ATRAS = 90;

/** Lo elegido entre dos días, inclusive. En caché: la lectura solo depende del tenant (ver lib/db/cache.ts). */
export async function listSeleccion(ctx: DbCtx, desde: string, hasta: string): Promise<(Seleccion & { created_at: string })[]> {
  // También depende de `requerimientos`: cancelar o borrar una tarea quita su selección por trigger.
  return enCache(ctx.tenantId, `daily_seleccion:${desde}:${hasta}`, ['daily_seleccion', 'requerimientos'], () =>
    paginar<Seleccion & { created_at: string }>((a, b) =>
      ctx.db
        .from('daily_seleccion')
        .select('requerimiento_id, fecha, created_at')
        .eq('tenant_id', ctx.tenantId)
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha')
        .order('id')
        .range(a, b),
    ),
  );
}

/** Cada tarea vista desde `dia`. */
export function vistaDesde<R extends { id: string }>(filas: R[], sel: Seleccion[], dia: string): (R & { daily_fecha: string | null })[] {
  const ultimo = new Map<string, string>();
  for (const s of sel) if (s.fecha <= dia && s.fecha > (ultimo.get(s.requerimiento_id) ?? '')) ultimo.set(s.requerimiento_id, s.fecha);
  return filas.map((r) => ({ ...r, daily_fecha: ultimo.get(r.id) ?? null }));
}

/** `vistaDesde` con lo que hay en la base. */
export async function conSeleccion<R extends { id: string }>(
  ctx: DbCtx,
  filas: R[],
  dia: string = hoyLocal(),
): Promise<(R & { daily_fecha: string | null })[]> {
  if (!filas.length) return [];
  return vistaDesde(filas, await listSeleccion(ctx, sumarDias(dia, -DIAS_ATRAS), dia), dia);
}

export async function agregarSeleccion(ctx: DbCtx, ids: string[], dia: string): Promise<void> {
  if (!ids.length) return;
  const { error } = await ctx.db.from('daily_seleccion').upsert(
    ids.map((id) => ({ tenant_id: ctx.tenantId, requerimiento_id: id, fecha: dia, elegida_por: ctx.usuarioId })),
    { onConflict: 'tenant_id,requerimiento_id,fecha', ignoreDuplicates: true },
  );
  throwIf(error);
}

export async function quitarSeleccion(ctx: DbCtx, ids: string[], dia: string): Promise<void> {
  if (!ids.length) return;
  const { error } = await ctx.db
    .from('daily_seleccion')
    .delete()
    .eq('tenant_id', ctx.tenantId)
    .eq('fecha', dia)
    .in('requerimiento_id', ids);
  throwIf(error);
}
