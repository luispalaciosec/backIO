/**
 * Los cuatro avisos que van al celular y al navegador (docs/24-avisos-push; pedido de Luis el 29/11/2026):
 *  1. El daily o el weekly de la mesa está publicado: para que el equipo lo revise.
 *  2. Los KPIs del mes están listos.
 *  3. El cliente aprobó o pidió ajustes en una tarea tuya.
 *  4. No pusiste horas hoy en tus tareas en curso (17:30, lunes a viernes).
 * Todos quedan también en la campana. El horario y qué tipos están prendidos los decide lib/push.ts.
 */
import type { Mesa, Requerimiento } from '@backio/shared';
import { hoyLocal } from '@backio/shared';
import type { DbCtx } from './db/client';
import { alcanceMesa } from './db/mesas';
import { listBacklog } from './db/requerimientos';
import { listClientes } from './db/clientes';
import { listUsuarios } from './db/usuarios';
import { listHorasEntre } from './db/horas';
import { sincronizarHoras } from './horas';
import { notificar } from './notificaciones';
import { log } from './logger';

/** Quienes trabajan en la mesa: responsables de sus tareas activas, ejecutivas de sus clientes y su líder. */
export async function equipoDeMesa(ctx: DbCtx, mesa: Pick<Mesa, 'id'> & { lider_id?: string | null }): Promise<string[]> {
  const alcance = await alcanceMesa(ctx, mesa.id, { sinPrueba: true });
  const [activas, clientes] = await Promise.all([listBacklog(ctx, { solo_activos: true, mesa: alcance }), listClientes(ctx)]);
  const ids = new Set<string>();
  for (const r of activas) for (const u of r.owner_agencia) ids.add(u);
  for (const c of clientes) if (c.ejecutiva_id && alcance.clienteIds.includes(c.id)) ids.add(c.ejecutiva_id);
  if (mesa.lider_id) ids.add(mesa.lider_id);
  return [...ids];
}

/** 1. Daily o weekly publicado: avisa al equipo de la mesa, menos a quien lo publicó. */
export async function avisarPublicacion(
  ctx: DbCtx,
  mesa: Pick<Mesa, 'id' | 'nombre'> & { lider_id?: string | null },
  que: 'apertura' | 'cierre' | 'plan_operativo' | 'acta' | 'acumulado',
  /** Solo si no es el de hoy: «martes 22». */
  dia?: string,
): Promise<void> {
  try {
    const equipo = (await equipoDeMesa(ctx, mesa)).filter((u) => u !== ctx.usuarioId);
    if (!equipo.length) return;
    const esDaily = que === 'apertura' || que === 'cierre';
    const nombre = {
      apertura: 'La apertura',
      cierre: 'El cierre',
      plan_operativo: 'El plan operativo',
      acta: 'El acta',
      acumulado: 'El acumulado',
    }[que];
    await notificar(
      ctx,
      {
        tipo: esDaily ? 'daily_publicado' : 'weekly_publicado',
        titulo: `${nombre} ${esDaily ? 'del daily' : 'del weekly'}${dia ? ` del ${dia}` : ''} de ${mesa.nombre} está publicad${que === 'apertura' || que === 'acta' ? 'a' : 'o'}`,
        cuerpo: 'Revísalo en Basecamp.',
        ruta: esDaily ? `/daily?mesa=${mesa.id}` : `/weekly?mesa=${mesa.id}`,
      },
      { usuarioIds: equipo },
      { soloCampana: true, push: esDaily ? 'daily_publicado' : 'weekly_publicado' },
    );
  } catch (err) {
    log.warn('[avisos] publicación sin aviso', err instanceof Error ? err.message : String(err));
  }
}

/** 2. KPIs del mes listos (lo llama la tarea `kpis_congelar` el día 1). */
export async function avisarKpisListos(ctx: DbCtx, mesLegible: string): Promise<void> {
  await notificar(
    ctx,
    { tipo: 'kpis_listos', titulo: `Tus KPIs de ${mesLegible} están listos`, cuerpo: 'Mira cómo te fue en el mes.', ruta: '/kpis' },
    { roles: ['colaborador', 'lider', 'ejecutiva', 'operaciones'] },
    { soloCampana: true, push: 'kpis_listos' },
  );
}

/** 3. El cliente aprobó o pidió ajustes: avisa a los responsables de la tarea, menos a quien hizo el cambio. */
export async function avisarAprobacion(
  ctx: DbCtx,
  r: Pick<Requerimiento, 'id' | 'titulo_interno' | 'owner_agencia'>,
  decision: 'aprobado' | 'rechazado',
): Promise<void> {
  const ids = r.owner_agencia.filter((u) => u !== ctx.usuarioId);
  if (!ids.length) return;
  await notificar(
    ctx,
    {
      tipo: 'aprobacion_cliente',
      titulo: decision === 'aprobado' ? `El cliente aprobó: ${r.titulo_interno}` : `El cliente pidió ajustes: ${r.titulo_interno}`,
      cuerpo: decision === 'aprobado' ? 'Ya puedes cerrarla.' : 'Revisa los ajustes en Basecamp.',
      ruta: '/mi-dia',
      entidad_tipo: 'requerimiento',
      entidad_id: r.id,
    },
    { usuarioIds: ids },
    { soloCampana: true, push: 'aprobacion_cliente' },
  ).catch((err: unknown) => log.warn('[avisos] aprobación sin aviso', err instanceof Error ? err.message : String(err)));
}

/** Quién tiene tareas en curso hoy (elegidas para el daily o en ejecución) y ninguna hora en el timesheet hoy. Pura. */
export function personasSinHoras(
  activas: { owner_agencia: string[]; estado_operativo: string; daily_fecha: string | null }[],
  horasHoy: { usuario_id: string | null; horas: number }[],
  conBasecamp: Set<string>,
  hoy: string,
): Map<string, number> {
  const conHoras = new Set(horasHoy.filter((h) => h.usuario_id && Number(h.horas) > 0).map((h) => h.usuario_id!));
  const tareas = new Map<string, number>();
  for (const r of activas) {
    if (r.daily_fecha !== hoy && r.estado_operativo !== 'en_ejecucion') continue;
    for (const u of r.owner_agencia) if (conBasecamp.has(u) && !conHoras.has(u)) tareas.set(u, (tareas.get(u) ?? 0) + 1);
  }
  return tareas;
}

/** 4. Tarea programada de las 17:30: primero trae las horas de hoy de Basecamp, luego avisa a quien no puso ninguna. */
export async function avisarSinHoras(ctx: DbCtx): Promise<{ avisados: number }> {
  const hoy = hoyLocal();
  await sincronizarHoras(ctx, { dias: 1 }).catch((e: unknown) =>
    log.warn('[avisos] horas de hoy sin actualizar', e instanceof Error ? e.message : String(e)),
  );
  const [activas, horasHoy, usuarios] = await Promise.all([
    listBacklog(ctx, { solo_activos: true }),
    listHorasEntre(ctx, hoy, hoy),
    listUsuarios(ctx),
  ]);
  const conBasecamp = new Set(usuarios.filter((u) => u.basecamp_user_id && u.rol !== 'admin' && u.rol !== 'gerencia').map((u) => u.id));
  const faltan = personasSinHoras(
    activas,
    horasHoy.map((h) => ({ usuario_id: h.usuario_id, horas: h.horas })),
    conBasecamp,
    hoy,
  );
  for (const [u, n] of faltan)
    await notificar(
      ctx,
      {
        tipo: 'sin_horas',
        titulo: 'No has puesto horas hoy',
        cuerpo: `Tienes ${n} ${n === 1 ? 'tarea en curso' : 'tareas en curso'} y ningún registro en el timesheet de Basecamp hoy.`,
        ruta: '/mi-dia',
      },
      { usuarioIds: [u] },
      { soloCampana: true, push: 'sin_horas' },
    );
  return { avisados: faltan.size };
}
