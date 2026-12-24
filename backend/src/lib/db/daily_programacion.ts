/** Aperturas del daily que salen solas a una hora (migración 59, docs/05). Una por mesa y día. */
import type { DbCtx, FilaUpdate } from './client';
import { serviceClient, throwIf } from './client';

export type EstadoProgramacion = 'programada' | 'publicando' | 'publicada' | 'cancelada' | 'vencida' | 'revisar';
export interface Programacion {
  id: string;
  mesa_id: string;
  fecha: string;
  /** HH:MM:SS de Guayaquil. */
  hora: string;
  programada_por: string;
  estado: EstadoProgramacion;
  avisada_at: string | null;
  detalle: string | null;
  updated_at: string;
}
const COLUMNAS = 'id, mesa_id, fecha, hora, programada_por, estado, avisada_at, detalle, updated_at';
/** Lo que una persona todavía puede cambiar o cancelar (lo mismo que permite la RLS). */
const EDITABLES = ['programada', 'cancelada', 'vencida'];

export async function getProgramacion(ctx: DbCtx, mesaId: string, dia: string): Promise<Programacion | null> {
  const { data, error } = await ctx.db
    .from('daily_programacion')
    .select(COLUMNAS)
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .eq('fecha', dia)
    .maybeSingle();
  throwIf(error);
  return data as Programacion | null;
}

/** Programa o cambia la hora, a nombre de `usuarioId`. false: ya está saliendo, ya salió o quedó por revisar. */
export async function guardarProgramacion(ctx: DbCtx, usuarioId: string, mesaId: string, dia: string, hora: string): Promise<boolean> {
  const cambios = { hora, programada_por: usuarioId, estado: 'programada', avisada_at: null, detalle: null };
  const { data, error } = await ctx.db
    .from('daily_programacion')
    .update(cambios)
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .eq('fecha', dia)
    .in('estado', EDITABLES)
    .select('id');
  throwIf(error);
  if (data?.length) return true;
  if (await getProgramacion(ctx, mesaId, dia)) return false;
  const { error: alta } = await ctx.db
    .from('daily_programacion')
    .insert({ tenant_id: ctx.tenantId, mesa_id: mesaId, fecha: dia, ...cambios });
  // Otra persona la creó en ese mismo instante: su fila manda.
  if (alta?.code === '23505') return false;
  throwIf(alta);
  return true;
}

/** false: no había nada programado que cancelar, o ya está saliendo. */
export async function cancelarProgramacion(ctx: DbCtx, usuarioId: string, mesaId: string, dia: string): Promise<boolean> {
  const { data, error } = await ctx.db
    .from('daily_programacion')
    .update({ estado: 'cancelada', programada_por: usuarioId })
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .eq('fecha', dia)
    .eq('estado', 'programada')
    .select('id');
  throwIf(error);
  return !!data?.length;
}

// ---------------------------------------------------------------- lo que hace la tarea programada (service role)

/** Lo que falta resolver hasta `hoy`, incluido lo de días anteriores que quedó a medias. */
export async function listPorSalir(ctx: DbCtx, hoy: string): Promise<Programacion[]> {
  const { data, error } = await serviceClient()
    .from('daily_programacion')
    .select(COLUMNAS)
    .eq('tenant_id', ctx.tenantId)
    .in('estado', ['programada', 'publicando'])
    .lte('fecha', hoy)
    .order('hora');
  throwIf(error);
  return (data ?? []) as Programacion[];
}

/** Aparta la fila para publicarla. false si alguien la cambió o canceló desde que se leyó: esa versión ya no vale. */
export async function reservar(ctx: DbCtx, p: Programacion): Promise<boolean> {
  const { data, error } = await serviceClient()
    .from('daily_programacion')
    .update({ estado: 'publicando' })
    .eq('id', p.id)
    .eq('tenant_id', ctx.tenantId)
    .eq('estado', 'programada')
    .eq('hora', p.hora)
    .eq('programada_por', p.programada_por)
    .select('id');
  throwIf(error);
  return !!data?.length;
}

/** Cambia el estado solo si sigue en `desde`: no pisa lo que una persona haya cambiado mientras tanto. */
export async function marcar(
  ctx: DbCtx,
  p: Pick<Programacion, 'id'> & { desde: EstadoProgramacion },
  cambios: FilaUpdate<'daily_programacion'>,
): Promise<void> {
  const { error } = await serviceClient()
    .from('daily_programacion')
    .update(cambios)
    .eq('id', p.id)
    .eq('tenant_id', ctx.tenantId)
    .eq('estado', p.desde);
  throwIf(error);
}
