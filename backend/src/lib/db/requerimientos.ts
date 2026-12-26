import type {
  Requerimiento,
  RequerimientoMetricas,
  EstadoOperativo,
  CrearRequerimientoInput,
  ActualizarRequerimientoInput,
} from '@backio/shared';
import { type DbCtx, throwIf, DbError, serviceClient } from './client';
import { enCache } from './cache';
import { conSeleccion } from './daily_seleccion';
import { paginar } from './paginar';

export interface FiltroBacklog {
  cliente_id?: string;
  proyecto_id?: string;
  owner?: string;
  estado?: EstadoOperativo | EstadoOperativo[];
  min_dias_atraso?: number;
  desde?: string; // fecha_entrega >=
  hasta?: string; // fecha_entrega <=
  original_desde?: string; // fecha_entrega_original >=
  original_hasta?: string; // fecha_entrega_original <=
  solo_activos?: boolean;
  query?: string;
  /** Alcance de mesa: requerimientos de estos clientes O de estos proyectos */
  mesa?: { clienteIds: string[]; proyectoIds: string[] };
  /** Desde qué día se mira la selección del daily (`daily_fecha`). Por defecto, hoy. */
  dia?: string;
}

/**
 * Requerimientos con sus métricas, con todas las páginas. Antes era una sola consulta y PostgREST corta en 1000 filas:
 * con 2.586 requerimientos el backlog completo y los completados de una mesa (cierre del daily) quedaban incompletos
 * sin aviso, y como se ordena por fecha ascendente se perdían justo los más recientes (revisión del 28/10/2026).
 */
export async function listBacklog(ctx: DbCtx, f: FiltroBacklog = {}): Promise<RequerimientoMetricas[]> {
  if (f.mesa && f.mesa.clienteIds.length === 0 && f.mesa.proyectoIds.length === 0) return [];
  // Las activas del tenant (unas pocas centenas) se piden en casi cada pantalla con filtros distintos: se leen una vez,
  // quedan en caché (lib/db/cache.ts; se borra con cualquier escritura a requerimientos) y se filtran aquí con las
  // mismas reglas que la consulta. La búsqueda por texto sigue yendo a la base.
  if (f.solo_activos && !f.query) {
    const activas = await enCache(ctx.tenantId, 'backlog:activas', ['requerimientos'], () => leerBacklog(ctx, { solo_activos: true }));
    return conSeleccion(
      ctx,
      activas.filter((r) => cumpleFiltro(r, f)),
      f.dia,
    );
  }
  return conSeleccion(ctx, await leerBacklog(ctx, f), f.dia);
}

/** El mismo filtro de `consultaBacklog`, en memoria (sin la búsqueda por texto). */
export function cumpleFiltro(r: RequerimientoMetricas, f: FiltroBacklog): boolean {
  if (f.cliente_id && r.cliente_id !== f.cliente_id) return false;
  if (f.proyecto_id && r.proyecto_id !== f.proyecto_id) return false;
  if (f.owner && !(r.owner_agencia ?? []).includes(f.owner)) return false;
  if (f.estado && !(Array.isArray(f.estado) ? f.estado.includes(r.estado_operativo) : r.estado_operativo === f.estado)) return false;
  if (f.solo_activos && (r.estado_operativo === 'completado' || r.estado_operativo === 'cancelado')) return false;
  // Como en SQL: una comparación con un valor nulo no pasa.
  if (f.min_dias_atraso !== undefined && !(r.dias_atraso !== null && r.dias_atraso >= f.min_dias_atraso)) return false;
  if (f.desde && !(r.fecha_entrega && r.fecha_entrega >= f.desde)) return false;
  if (f.hasta && !(r.fecha_entrega && r.fecha_entrega <= f.hasta)) return false;
  if (f.original_desde && !(r.fecha_entrega_original && r.fecha_entrega_original >= f.original_desde)) return false;
  if (f.original_hasta && !(r.fecha_entrega_original && r.fecha_entrega_original <= f.original_hasta)) return false;
  if (f.mesa && !(f.mesa.clienteIds.includes(r.cliente_id) || (!!r.proyecto_id && f.mesa.proyectoIds.includes(r.proyecto_id))))
    return false;
  return true;
}

async function leerBacklog(ctx: DbCtx, f: FiltroBacklog): Promise<RequerimientoMetricas[]> {
  const filas = await paginar<RequerimientoMetricas>((desde, hasta) =>
    consultaBacklog(ctx, f)
      .order('fecha_entrega', { ascending: true, nullsFirst: false })
      .order('prioridad')
      .order('id')
      .range(desde, hasta),
  );
  return filas.map((r) => ({ ...r, peso: Number(r.peso) }));
}

function consultaBacklog(ctx: DbCtx, f: FiltroBacklog) {
  let q = ctx.db.from('v_requerimientos_metricas').select('*').eq('tenant_id', ctx.tenantId);
  if (f.cliente_id) q = q.eq('cliente_id', f.cliente_id);
  if (f.proyecto_id) q = q.eq('proyecto_id', f.proyecto_id);
  if (f.owner) q = q.contains('owner_agencia', [f.owner]);
  if (f.estado) q = Array.isArray(f.estado) ? q.in('estado_operativo', f.estado) : q.eq('estado_operativo', f.estado);
  if (f.solo_activos) q = q.not('estado_operativo', 'in', '("completado","cancelado")');
  if (f.min_dias_atraso !== undefined) q = q.gte('dias_atraso', f.min_dias_atraso);
  if (f.desde) q = q.gte('fecha_entrega', f.desde);
  if (f.hasta) q = q.lte('fecha_entrega', f.hasta);
  if (f.original_desde) q = q.gte('fecha_entrega_original', f.original_desde);
  if (f.original_hasta) q = q.lte('fecha_entrega_original', f.original_hasta);
  if (f.query) q = q.ilike('titulo_interno', `%${f.query}%`);
  if (f.mesa) {
    const partes: string[] = [];
    if (f.mesa.clienteIds.length) partes.push(`cliente_id.in.(${f.mesa.clienteIds.join(',')})`);
    if (f.mesa.proyectoIds.length) partes.push(`proyecto_id.in.(${f.mesa.proyectoIds.join(',')})`);
    q = q.or(partes.join(','));
  }
  return q;
}

export async function getRequerimiento(ctx: DbCtx, id: string): Promise<Requerimiento | null> {
  const { data, error } = await ctx.db
    .from('requerimientos')
    .select('*')
    .eq('tenant_id', ctx.tenantId)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  throwIf(error);
  if (!data) return null;
  const [r] = await conSeleccion(ctx, [data as Requerimiento]);
  return { ...r!, peso: Number(r!.peso) };
}

/** Una tarea con sus métricas (atraso, días sin movimiento), como sale en el backlog. */
export async function getRequerimientoMetricas(ctx: DbCtx, id: string): Promise<RequerimientoMetricas | null> {
  const { data, error } = await ctx.db
    .from('v_requerimientos_metricas')
    .select('*')
    .eq('tenant_id', ctx.tenantId)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  throwIf(error);
  return data ? { ...(data as RequerimientoMetricas), peso: Number((data as RequerimientoMetricas).peso) } : null;
}

export async function findByBasecampTodo(ctx: DbCtx, todoId: number): Promise<Requerimiento | null> {
  const { data, error } = await ctx.db
    .from('requerimientos')
    .select('*')
    .eq('basecamp_todo_id', todoId)
    .is('deleted_at', null)
    .maybeSingle();
  throwIf(error);
  return (data as Requerimiento) ?? null;
}

export type InsertRequerimiento = CrearRequerimientoInput & {
  visible_cliente: boolean;
  plantilla_tarea_id?: string | null;
  tipo_pieza_id?: string | null;
  fecha_entrega_original?: string | null;
  estado_operativo?: EstadoOperativo;
};

export async function insertRequerimientos(ctx: DbCtx, rows: InsertRequerimiento[]): Promise<Requerimiento[]> {
  if (rows.length === 0) return [];
  for (const r of rows) {
    if (r.visible_cliente && !r.etiqueta_cliente) {
      throw new DbError(`"${r.titulo_interno}": visible al cliente requiere etiqueta_cliente`, 422);
    }
  }
  const { data, error } = await ctx.db
    .from('requerimientos')
    .insert(rows.map((r) => ({ ...r, tenant_id: ctx.tenantId, created_by: ctx.usuarioId, updated_by: ctx.usuarioId })))
    .select();
  throwIf(error);
  return (data ?? []) as Requerimiento[];
}

export async function updateRequerimiento(
  ctx: DbCtx,
  id: string,
  // Sin los campos de motivo: no son columnas (van a la tabla reprogramaciones vía actualizarRequerimiento).
  // Sin `daily_fecha`: la selección del daily vive en su tabla (lib/db/daily_seleccion.ts).
  patch: Omit<ActualizarRequerimientoInput, 'motivo_reprogramacion' | 'observacion_reprogramacion' | 'daily_fecha'> &
    Partial<
      Pick<
        Requerimiento,
        | 'basecamp_todo_id'
        | 'basecamp_todolist_id'
        | 'basecamp_url'
        | 'completado_at'
        | 'ultima_actualizacion'
        | 'deleted_at'
        | 'entregado_el'
        | 'entregado_por'
        | 'entregado_registrado_at'
      >
    >,
): Promise<Requerimiento> {
  const { data, error } = await ctx.db
    .from('requerimientos')
    .update({ ...patch, updated_by: ctx.usuarioId })
    .eq('tenant_id', ctx.tenantId)
    .eq('id', id)
    .is('deleted_at', null)
    .select()
    .single();
  throwIf(error);
  if (!data) throw new DbError('Requerimiento no encontrado', 404);
  return data as Requerimiento;
}

export async function softDeleteRequerimiento(ctx: DbCtx, id: string): Promise<void> {
  await updateRequerimiento(ctx, id, { deleted_at: new Date().toISOString() });
}

/** Marca (o desmarca) la primera respuesta al cliente. Devuelve el error de la base sin lanzar, para el mensaje de la ruta. */
export async function setPrimeraRespuesta(ctx: DbCtx, id: string, valor: string | null): Promise<{ message: string } | null> {
  const { error } = await ctx.db.from('requerimientos').update({ primera_respuesta_at: valor }).eq('tenant_id', ctx.tenantId).eq('id', id);
  return error;
}

/** Filas de la vista de métricas para un conjunto de ids (bandeja de entradas desde Basecamp). */
/** Lo mínimo de varias tareas, también cerradas, de a 200 para no pasarse del largo de la consulta. */
export async function tareasParaCausas(ctx: DbCtx, ids: string[]) {
  const out: {
    id: string;
    titulo_interno: string;
    cliente_id: string;
    proyecto_id: string | null;
    estado_operativo: string;
    completado_at: string | null;
  }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await ctx.db
      .from('requerimientos')
      .select('id, titulo_interno, cliente_id, proyecto_id, estado_operativo, completado_at')
      .eq('tenant_id', ctx.tenantId)
      .is('deleted_at', null)
      .in('id', ids.slice(i, i + 200));
    throwIf(error);
    out.push(...(data ?? []));
  }
  return out;
}

/** Fecha comprometida y veces reprogramada: para pedir nueva fecha desde el cierre del daily. */
export async function fechasDeReprogramacion(ctx: DbCtx, ids: string[]) {
  if (!ids.length) return [];
  const { data, error } = await ctx.db
    .from('requerimientos')
    .select('id, fecha_entrega_original, veces_reprogramado')
    .eq('tenant_id', ctx.tenantId)
    .in('id', ids);
  throwIf(error);
  return data ?? [];
}

export async function metricasPorIds(ctx: DbCtx, ids: string[]) {
  if (!ids.length) return [];
  const { data, error } = await ctx.db
    .from('v_requerimientos_metricas')
    .select(
      'id, titulo_interno, cliente_id, proyecto_id, bloque_nombre, owner_agencia, fecha_entrega, estado_operativo, prioridad, tipo_trabajo, piezas, estado_aprobacion, basecamp_url, planificacion',
    )
    .eq('tenant_id', ctx.tenantId)
    .in('id', ids);
  throwIf(error);
  return data ?? [];
}

export async function tenantDeRequerimiento(ctx: DbCtx, id: string): Promise<string | null> {
  const { data, error } = await ctx.db.from('requerimientos').select('tenant_id').eq('id', id).maybeSingle();
  throwIf(error);
  return data?.tenant_id ?? null;
}

/**
 * Guarda la última fecha que BackIO vio (o escribió) en el to-do de Basecamp (migración 35). Con service role: la escribe
 * el backend aunque el cambio lo haya hecho un colaborador, y no mueve «días sin movimiento».
 */
export async function marcarDueOnVisto(tenantId: string, requerimientoId: string, fecha: string | null): Promise<void> {
  const { error } = await serviceClient()
    .from('requerimientos')
    .update({ basecamp_due_on_visto: fecha })
    .eq('tenant_id', tenantId)
    .eq('id', requerimientoId);
  throwIf(error);
}
