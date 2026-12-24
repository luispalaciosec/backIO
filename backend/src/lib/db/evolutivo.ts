/**
 * Consultas del evolutivo de rituales (lib/evolutivo.ts): tareas de la mesa, historia desde la auditoría y las
 * fotos diarias y semanales. Service role: cada consulta filtra por tenant_id.
 */
import type { TareaEvo } from '../evolutivo';
import { type DbCtx, type FilaInsert, serviceClient, throwIf } from './client';
import { paginar } from './paginar';

/** Tareas vivas del alcance de la mesa. `partes` son los filtros `cliente_id.in.(…)` / `proyecto_id.in.(…)`. */
export async function listTareasEvolutivo(ctx: DbCtx, partes: string[]): Promise<TareaEvo[]> {
  const db = serviceClient();
  return paginar<TareaEvo>((a, b) =>
    db
      .from('requerimientos')
      .select(
        'id, owner_agencia, estado_operativo, completado_at, created_at, planificacion, fecha_entrega, fecha_entrega_original, fecha_pedido, responsables_cierre, heredada, entregado_el, piezas, cliente_id, titulo_interno, basecamp_url, estado_aprobacion',
      )
      .eq('tenant_id', ctx.tenantId)
      .is('deleted_at', null)
      .or(partes.join(','))
      .order('id')
      .range(a, b),
  );
}

export async function listReprocesosDesde(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{ requerimiento_id: string; abierto_at: string }>((a, b) =>
    db
      .from('reprocesos')
      .select('requerimiento_id, abierto_at')
      .eq('tenant_id', ctx.tenantId)
      .gte('abierto_at', desdeIso)
      .order('abierto_at')
      .range(a, b),
  );
}

/** Tareas con un reproceso abierto (ajustes pedidos que aún no se cierran), sin importar cuándo se abrió. */
export async function listReprocesosAbiertos(ctx: DbCtx): Promise<Set<string>> {
  const db = serviceClient();
  const filas = await paginar<{ requerimiento_id: string }>((a, b) =>
    db.from('reprocesos').select('requerimiento_id').eq('tenant_id', ctx.tenantId).is('cerrado_at', null).order('id').range(a, b),
  );
  return new Set(filas.map((f) => f.requerimiento_id));
}

export async function listReprogramacionesDesde(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{
    requerimiento_id: string;
    created_at: string;
    motivo: string | null;
    fecha_anterior: string | null;
    fecha_nueva: string | null;
  }>((a, b) =>
    db
      .from('reprogramaciones')
      .select('requerimiento_id, created_at, motivo, fecha_anterior, fecha_nueva')
      .eq('tenant_id', ctx.tenantId)
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

/** Cambios de `daily_fecha` registrados en la auditoría (para reconstruir la selección de cada día). */
export async function listEventosDailyFecha(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{ entidad_id: string; created_at: string; detalle: { daily_fecha: string | null } }>((a, b) =>
    db
      .from('audit_log')
      .select('entidad_id, created_at, detalle')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad', 'requerimiento')
      .in('accion', ['actualizar', 'reprogramar'])
      .not('detalle->daily_fecha', 'is', null)
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

/** Pasos a «bloqueado» registrados en la auditoría. */
export async function listEventosBloqueo(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{ entidad_id: string; created_at: string }>((a, b) =>
    db
      .from('audit_log')
      .select('entidad_id, created_at')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad', 'requerimiento')
      .eq('detalle->>estado_operativo', 'bloqueado')
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

/**
 * Señales de que se trabajó en una tarea un día (pedido de Carolina, 27/11): cambios de estado en la auditoría. Junto con
 * las horas del timesheet marcan «en curso, con avance» a las tareas elegidas que se entregan otro día.
 */
export async function listEventosEstado(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{ entidad_id: string; created_at: string }>((a, b) =>
    db
      .from('audit_log')
      .select('entidad_id, created_at')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad', 'requerimiento')
      .not('detalle->>estado_operativo', 'is', null)
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

/**
 * Cierres registrados en la auditoría (desde Basecamp o desde BackIO). Una tarea que se cerró un día y se reabrió después
 * (ajustes) cambia su `completado_at`; este registro conserva el cierre original para las métricas de aquel día.
 */
export async function listEventosCierre(ctx: DbCtx, desdeIso: string) {
  const db = serviceClient();
  return paginar<{ entidad_id: string; created_at: string; detalle: { completed_at?: string | null } | null }>((a, b) =>
    db
      .from('audit_log')
      .select('entidad_id, created_at, detalle')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad', 'requerimiento')
      .in('accion', ['basecamp_completado', 'basecamp_completar_todo'])
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

/** Horas del timesheet con tarea desde un día (YYYY-MM-DD): qué tarea tuvo horas qué día. */
export async function listHorasPorTareaDesde(ctx: DbCtx, desde: string) {
  const db = serviceClient();
  return paginar<{ requerimiento_id: string; fecha: string }>((a, b) =>
    db
      .from('horas')
      .select('requerimiento_id, fecha')
      .eq('tenant_id', ctx.tenantId)
      .not('requerimiento_id', 'is', null)
      .gt('horas', 0)
      .gte('fecha', desde)
      .order('id')
      .range(a, b),
  );
}

/** Fotos de una mesa con su selección guardada: para recalcular las métricas con una regla nueva. */
export async function listDailySnapshotsParaRecalcular(ctx: DbCtx, mesaId: string, desde: string) {
  return paginar<{ id: string; fecha: string; seleccion: string[] }>((a, b) =>
    serviceClient()
      .from('daily_snapshots')
      .select('id, fecha, seleccion')
      .eq('tenant_id', ctx.tenantId)
      .eq('mesa_id', mesaId)
      .gte('fecha', desde)
      .order('fecha')
      .range(a, b),
  );
}

/** Reemplaza solo las métricas de una foto (no toca su origen, su selección ni si se publicó). */
export async function actualizarMetricasSnapshot(ctx: DbCtx, id: string, metricas: unknown, porPersona: unknown): Promise<void> {
  const { error } = await serviceClient()
    .from('daily_snapshots')
    .update({ metricas: metricas as never, por_persona: porPersona as never })
    .eq('id', id)
    .eq('tenant_id', ctx.tenantId);
  throwIf(error);
}

/** Aperturas y cierres del daily publicados para la mesa. */
/** Lo que se sumó como comentario a los dailys publicados desde una fecha («Agregar a la apertura»). */
export async function listAgregadosDaily(ctx: DbCtx, mesaId: string, desdeIso: string) {
  const db = serviceClient();
  return paginar<{
    accion: string;
    created_at: string;
    usuario_id: string | null;
    detalle: { ids?: string[]; notas?: string[]; fecha?: string };
  }>((a, b) =>
    db
      .from('audit_log')
      .select('accion, created_at, usuario_id, detalle')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad_id', mesaId)
      .in('accion', ['agregar_daily_apertura', 'agregar_daily_cierre'])
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

export async function listPublicacionesDaily(ctx: DbCtx, mesaId: string, desdeIso: string) {
  const db = serviceClient();
  return paginar<{
    accion: string;
    created_at: string;
    usuario_id: string | null;
    detalle: { message_id?: number; url?: string; ids?: string[]; notas?: string[]; fecha?: string };
  }>((a, b) =>
    db
      .from('audit_log')
      .select('accion, created_at, usuario_id, detalle')
      .eq('tenant_id', ctx.tenantId)
      .eq('entidad_id', mesaId)
      .in('accion', ['publicar_daily_apertura', 'publicar_daily_cierre'])
      .gte('created_at', desdeIso)
      .order('created_at')
      .range(a, b),
  );
}

// ---------------------------------------------------------------- fotos diarias

export interface FotoGuardada {
  id: string;
  origen: string;
  publicado: boolean;
  seleccion: string[];
  metricas: unknown;
  por_persona: unknown;
}

/** Foto diaria existente de la mesa en `fecha` (el error se ignora: sin foto se inserta una nueva). */
export async function getDailySnapshot(ctx: DbCtx, mesaId: string, fecha: string): Promise<FotoGuardada | null> {
  const { data } = await serviceClient()
    .from('daily_snapshots')
    .select('id, origen, publicado, seleccion, metricas, por_persona')
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .eq('fecha', fecha)
    .maybeSingle();
  return data as FotoGuardada | null;
}

/** Actualiza la foto `existenteId` o inserta una nueva si es null. */
export async function guardarDailySnapshot(existenteId: string | null, fila: FilaInsert<'daily_snapshots'>): Promise<void> {
  const db = serviceClient();
  const { error } = existenteId
    ? await db.from('daily_snapshots').update(fila).eq('id', existenteId).eq('tenant_id', fila.tenant_id)
    : await db.from('daily_snapshots').insert(fila);
  throwIf(error);
}

export async function listDailySnapshots(ctx: DbCtx, mesaId: string, desde: string, hasta: string) {
  const { data, error } = await serviceClient()
    .from('daily_snapshots')
    .select('fecha, metricas, por_persona, origen, publicado, apertura_publicada')
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .order('fecha');
  throwIf(error);
  return data ?? [];
}

// ---------------------------------------------------------------- fotos semanales

/** Foto semanal existente de la mesa (el error se ignora: sin foto se inserta una nueva). */
export async function getWeeklySnapshot(
  ctx: DbCtx,
  mesaId: string,
  semanaId: string,
): Promise<{ id: string; origen: string; metricas: unknown } | null> {
  const { data } = await serviceClient()
    .from('weekly_snapshots')
    .select('id, origen, metricas')
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .eq('semana_id', semanaId)
    .maybeSingle();
  return data as { id: string; origen: string; metricas: unknown } | null;
}

/** Actualiza la foto `existenteId` o inserta una nueva si es null. */
export async function guardarWeeklySnapshot(existenteId: string | null, fila: FilaInsert<'weekly_snapshots'>): Promise<void> {
  const db = serviceClient();
  const { error } = existenteId
    ? await db.from('weekly_snapshots').update(fila).eq('id', existenteId).eq('tenant_id', fila.tenant_id)
    : await db.from('weekly_snapshots').insert(fila);
  throwIf(error);
}

/** Fotos semanales que se cruzan con el rango [desde, hasta]. */
export async function listWeeklySnapshots(ctx: DbCtx, mesaId: string, desde: string, hasta: string) {
  const { data, error } = await serviceClient()
    .from('weekly_snapshots')
    .select('fecha_inicio, fecha_fin, metricas, origen')
    .eq('tenant_id', ctx.tenantId)
    .eq('mesa_id', mesaId)
    .lte('fecha_inicio', hasta)
    .gte('fecha_fin', desde)
    .order('fecha_inicio');
  throwIf(error);
  return data ?? [];
}

// ---------------------------------------------------------------- semana (señales, acuerdos, plan)

/** Señales y acuerdos de la semana y el último plan operativo de la mesa. Los errores se ignoran (cuentan como vacío). */
export async function datosSemanaMesa(ctx: DbCtx, semanaId: string, mesaId: string) {
  const db = serviceClient();
  const [{ data: sen }, { data: acu }, { data: acta }] = await Promise.all([
    db.from('senales').select('severidad, atendida, entidad_tipo, entidad_id').eq('tenant_id', ctx.tenantId).eq('semana_id', semanaId),
    // Solo los acuerdos de esta mesa (migración 35): antes cada mesa sumaba los de toda la agencia.
    db
      .from('acuerdos')
      .select('estado, fecha_compromiso, cerrado_at')
      .eq('tenant_id', ctx.tenantId)
      .eq('semana_id', semanaId)
      .eq('mesa_id', mesaId),
    db
      .from('actas')
      .select('contenido')
      .eq('tenant_id', ctx.tenantId)
      .eq('semana_id', semanaId)
      .eq('mesa_id', mesaId)
      .eq('tipo', 'plan_operativo')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  return { senales: sen, acuerdos: acu, acta };
}

/** ¿Ya se publicó el acumulado de esta mesa y semana? Devuelve el mensaje donde se comentó. */
export async function acumuladoPublicado(
  ctx: DbCtx,
  mesaId: string,
  inicioSemana: string,
): Promise<{ url: string | null; at: string } | null> {
  const { data, error } = await serviceClient()
    .from('audit_log')
    .select('created_at, detalle')
    .eq('tenant_id', ctx.tenantId)
    .eq('accion', 'acumulado_publicado')
    .eq('entidad_id', mesaId)
    .eq('detalle->>semana', inicioSemana)
    .order('created_at', { ascending: false })
    .limit(1);
  throwIf(error);
  const f = data?.[0];
  return f ? { url: ((f.detalle as { url?: string } | null)?.url ?? null) as string | null, at: f.created_at } : null;
}
