/**
 * Alta de una tarea: una sola función para la pantalla (POST /requerimientos) y los agentes (confirm_plan), para que un
 * agente no tenga reglas distintas a las de una persona. Si va a Basecamp, la cuenta de la persona se pide antes de
 * crear nada: sin Basecamp conectado no queda una tarea sin to-do.
 */
import type { Proyecto, Requerimiento } from '@backio/shared';
import { hoyLocal } from '@backio/shared';
import { audit, getProyecto, insertRequerimientos } from '../db';
import { DbError, type DbCtx } from '../db/client';
import type { InsertRequerimiento } from '../db/requerimientos';
import { ensureSemana, semanaTienePlan } from '../db/semanas';
import { BasecampClient } from '../basecamp/client';
import { pushRequerimiento } from '../basecamp/write';

/** Una tarea baja a Basecamp si tiene fecha y su proyecto ya está sincronizado con una lista. */
export function vaABasecamp(proyecto: Pick<Proyecto, 'basecamp_todolist_id'> | null, fechaEntrega: string | null | undefined): boolean {
  return !!proyecto?.basecamp_todolist_id && !!fechaEntrega;
}

/** Marca 'no_planificado' si la semana ya tiene plan y la tarea vence dentro de esa semana. */
async function planificacionAutomatica(ctx: DbCtx, fechaEntrega: string | null | undefined): Promise<'planificado' | 'no_planificado'> {
  if (!fechaEntrega) return 'planificado';
  const semana = await ensureSemana(ctx, hoyLocal());
  const hayPlan = !!semana.plan_publicado_at || (await semanaTienePlan(ctx, semana.id));
  return hayPlan && fechaEntrega <= semana.fecha_fin ? 'no_planificado' : 'planificado';
}

export type ResultadoBasecampAlta = { todo_id: number } | { error: string } | null;

export async function crearTarea(
  ctx: DbCtx,
  pedido: InsertRequerimiento,
  o: { auditoriaExtra?: Record<string, unknown> } = {},
): Promise<{ requerimiento: Requerimiento; basecamp: ResultadoBasecampAlta }> {
  const p = pedido.proyecto_id && pedido.fecha_entrega ? await getProyecto(ctx, pedido.proyecto_id) : null;
  const bc = vaABasecamp(p, pedido.fecha_entrega) ? await BasecampClient.forActor(ctx) : null;
  const planificacion = pedido.planificacion ?? (await planificacionAutomatica(ctx, pedido.fecha_entrega));
  const [r] = await insertRequerimientos(ctx, [{ ...pedido, planificacion }]);
  if (!r) throw new DbError('No se pudo crear', 500);
  await audit(ctx, {
    accion: 'crear',
    entidad: 'requerimiento',
    entidad_id: r.id,
    ...(o.auditoriaExtra ? { detalle: o.auditoriaExtra } : {}),
  });
  let basecamp: ResultadoBasecampAlta = null;
  if (p && bc) {
    try {
      basecamp = await pushRequerimiento(ctx, p, r, bc);
    } catch (err) {
      basecamp = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { requerimiento: r, basecamp };
}
