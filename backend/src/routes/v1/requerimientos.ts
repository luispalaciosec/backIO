import { BasecampClient } from '../../lib/basecamp/client';
import { alcanceMesa, alcanceEjecutiva } from '../../lib/db/mesas';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { zValidator } from '../../lib/validacion';
import { requireScope, ctxOf } from '../../lib/auth/middleware';
import { esColaborador, esColaboradorHumano } from '../../lib/auth/roles';
import { unaLinea } from '../../lib/validacion';
import {
  listBacklog,
  getRequerimiento,
  insertRequerimientos,
  softDeleteRequerimiento,
  audit,
  listClientes,
  listUsuarios,
  getCliente,
  getClienteBySlug,
  listProyectos,
  getUsuarioByEmail,
  setPrimeraRespuesta,
  DbError,
} from '../../lib/db';
import { parseCSV, validarFilas, esVisible } from '../../lib/builder/import';
import { pushRequerimiento } from '../../lib/basecamp/write';
import { getProyecto } from '../../lib/db';
import { generarPortalToken } from '../../lib/portal/token';
import type { EstadoOperativo, Prioridad, MotivoReprogramacion, MotivoReproceso, OrigenReproceso } from '@backio/shared';
import { MOTIVOS_REPROCESO, MOTIVOS_REPROGRAMACION, finDiaLocal, hoyLocal, inicioDiaLocal } from '@backio/shared';
import {
  listReprogramaciones,
  listReprocesos,
  setMotivoReprogramacion,
  listSinMotivo,
  updateReproceso,
  requerimientoDeHistorial,
} from '../../lib/db/historial';
import { listBitacora, insertBitacora, deleteBitacora, ultimaBitacoraPorRequerimiento, getNotaBitacora } from '../../lib/db/bitacora';
import { registrarReproceso, cerrarReproceso } from '../../lib/cumplimiento';
import { causasVigentes } from '../../lib/causas';
import { listTiposPieza } from '../../lib/db/tipos_pieza';
import { BasecampSinConectar } from '../../lib/basecamp/client';
import { tareasParaCausas } from '../../lib/db/requerimientos';
import { env } from '../../config/env';
import { log } from '../../lib/logger';
import { actualizarRequerimiento, ReglaError } from '../../lib/requerimientos/actualizar';
import { pendientesDeEntrega, responderEntrega } from '../../lib/entregas';
import { crearLote, type ProyectoDelLote, type RequerimientoDelLote } from '../../lib/db/lote';
import { ensureSemana, semanaTienePlan } from '../../lib/db/semanas';

/** La nota como HTML de Basecamp: escapada y con sus saltos de línea. */
export function comentarioDeNota(nota: string): string {
  const esc = nota.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<div>${esc.replace(/\n/g, '<br>')}</div>`;
}

export const requerimientos = new Hono();

const ESTADOS = ['backlog', 'priorizado', 'en_ejecucion', 'en_revision', 'reprogramado', 'bloqueado', 'completado', 'cancelado'] as const;
const APROB = ['no_aplica', 'pendiente_interno', 'pendiente_cliente', 'aprobado', 'rechazado'] as const;
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

requerimientos.get('/', requireScope('read:backlog'), async (c) => {
  const q = c.req.query();
  const items = await listBacklog(ctxOf(c), {
    cliente_id: q.cliente || undefined,
    proyecto_id: q.proyecto || undefined,
    owner: q.owner || undefined,
    estado: (q.estado as EstadoOperativo) || undefined,
    solo_activos: q.activos === '1',
    min_dias_atraso: q.min_dias_atraso ? Number(q.min_dias_atraso) : undefined,
    desde: q.desde || undefined,
    hasta: q.hasta || undefined,
    query: q.q || undefined,
    dia: /^\d{4}-\d{2}-\d{2}$/.test(q.dia ?? '') ? q.dia : undefined,
    mesa: q.ejecutiva ? await alcanceEjecutiva(ctxOf(c), q.ejecutiva) : q.mesa ? await alcanceMesa(ctxOf(c), q.mesa) : undefined,
  });
  return c.json({ items, total: items.length });
});

// Antes de '/:id': si no, Hono intenta tratar 'causas-pendientes' como uuid.
requerimientos.get('/causas-pendientes', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const mesa = c.req.query('mesa');
  const [{ reprogramaciones, reprocesos }, alcance] = await Promise.all([
    listSinMotivo(ctx, 45),
    mesa ? alcanceMesa(ctx, mesa, { sinPrueba: true }) : Promise.resolve(undefined),
  ]);
  const ids = [...new Set([...reprogramaciones, ...reprocesos].map((x) => x.requerimiento_id))];
  const tareas = await tareasParaCausas(ctx, ids);
  const hoy = hoyLocal();
  return c.json({
    reprogramaciones: causasVigentes(reprogramaciones, tareas, hoy, alcance),
    reprocesos: causasVigentes(reprocesos, tareas, hoy, alcance),
  });
});

// ---------------- Bitácora (observaciones fechadas por tarea): lecturas antes de '/:id'
/** Última nota por requerimiento (columna Observación del backlog). */
requerimientos.get('/bitacora/ultimas', requireScope('read:backlog'), async (c) =>
  c.json({ items: await ultimaBitacoraPorRequerimiento(ctxOf(c), { dias: Number(c.req.query('dias') ?? 120) || 120 }) }),
);
/**
 * Estatus por cliente para la reunión semanal: tareas activas (o completadas dentro del rango) con su última
 * observación hasta `hasta`. Reemplaza la hoja "Control de tareas".
 */
requerimientos.get('/estatus', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const q = c.req.query();
  if (!q.cliente) return c.json({ error: 'cliente requerido' }, 400);
  const hastaIso = q.hasta ? finDiaLocal(q.hasta) : new Date().toISOString();
  const desdeIso = q.desde ? inicioDiaLocal(q.desde) : null;
  const todas = await listBacklog(ctx, { cliente_id: q.cliente });
  const items = todas.filter(
    (r) =>
      !['completado', 'cancelado'].includes(r.estado_operativo) ||
      (r.estado_operativo === 'completado' && r.completado_at && (!desdeIso || r.completado_at >= desdeIso) && r.completado_at <= hastaIso),
  );
  const notas = await ultimaBitacoraPorRequerimiento(ctx, { ids: items.map((r) => r.id), hasta: hastaIso });
  // Enlace a la lista de Basecamp de cada proyecto: se arma con el proyecto del cliente.
  const [cliente, proyectos] = await Promise.all([getCliente(ctx, q.cliente), listProyectos(ctx, { cliente_id: q.cliente })]);
  const proyectos_url = Object.fromEntries(
    proyectos.flatMap((p) =>
      cliente?.basecamp_project_id && p.basecamp_todolist_id
        ? [
            [
              p.id,
              `https://3.basecamp.com/${env().BASECAMP_ACCOUNT_ID}/buckets/${cliente.basecamp_project_id}/todolists/${p.basecamp_todolist_id}`,
            ],
          ]
        : [],
    ),
  );
  return c.json({ items: items.map((r) => ({ ...r, ultima_nota: notas[r.id] ?? null })), proyectos_url });
});

// ---------------- «¿Ya se entregó?» (docs/22): antes de '/:id'.
/** Tareas por las que se le pregunta a la persona si ya se entregaron. Gestión puede pedir las de otra (?usuario=). */
requerimientos.get('/entregas/pendientes', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const usuario = esColaborador(c.get('auth')) ? ctx.usuarioId : c.req.query('usuario') || ctx.usuarioId;
  if (!usuario) return c.json({ items: [] });
  const items = await pendientesDeEntrega(ctx, usuario);
  return c.json({ items, total: items.length });
});

requerimientos.get('/:id', requireScope('read:backlog'), async (c) => {
  const r = await getRequerimiento(ctxOf(c), c.req.param('id'));
  return r ? c.json(r) : c.json({ error: 'No encontrado' }, 404);
});

export const crearRequerimientoSchema = z.object({
  cliente_id: z.string().uuid(),
  proyecto_id: z.string().uuid().nullable().optional(),
  titulo_interno: unaLinea(2, 300),
  etiqueta_cliente: z.string().nullable().optional(),
  visible_cliente: z.boolean().default(false),
  bloque_nombre: z.string().nullable().optional(),
  tipo_trabajo: z.enum(['fee', 'proyecto']).default('fee'),
  prioridad: z.enum(['alta', 'media', 'baja']).default('media'),
  peso: z.number().min(0).default(1),
  fecha_pedido: fecha.nullable().optional(),
  fecha_entrega: fecha.nullable().optional(),
  owner_agencia: z.array(z.string().uuid()).default([]),
  piezas: z.number().int().min(0).default(0),
  planificacion: z.enum(['planificado', 'no_planificado', 'urgente']).optional(),
  // Migración 22: sin default para no romper el alta antes de aplicarla (solo viajan si se envían).
  clase: z.enum(['tarea', 'propuesta', 'incidencia']).optional(),
  proactiva: z.boolean().optional(),
});

/** Marca 'no_planificado' si la semana ya tiene plan y la tarea vence dentro de esa semana. */
async function planificacionAutomatica(
  ctx: ReturnType<typeof ctxOf>,
  fechaEntrega: string | null | undefined,
): Promise<'planificado' | 'no_planificado'> {
  if (!fechaEntrega) return 'planificado';
  const semana = await ensureSemana(ctx, hoyLocal());
  const hayPlan = !!semana.plan_publicado_at || (await semanaTienePlan(ctx, semana.id));
  return hayPlan && fechaEntrega <= semana.fecha_fin ? 'no_planificado' : 'planificado';
}

requerimientos.post('/', requireScope('write:requerimientos'), zValidator('json', crearRequerimientoSchema), async (c) => {
  const ctx = ctxOf(c);
  const body = c.req.valid('json');
  // Si pertenece a un proyecto ya sincronizado y tiene fecha, baja a Basecamp (regla: cliente → BackIO → Basecamp),
  // con la cuenta de quien la crea. Se pide antes de crearla: sin Basecamp conectado no queda una tarea sin to-do.
  const p = body.proyecto_id && body.fecha_entrega ? await getProyecto(ctx, body.proyecto_id) : null;
  const bc = p?.basecamp_todolist_id ? await BasecampClient.forActor(ctx) : null;
  const planificacion = body.planificacion ?? (await planificacionAutomatica(ctx, body.fecha_entrega));
  const [r] = await insertRequerimientos(ctx, [{ ...body, planificacion }]);
  if (!r) throw new DbError('No se pudo crear', 500);
  await audit(ctx, { accion: 'crear', entidad: 'requerimiento', entidad_id: r.id });
  let basecamp: unknown = null;
  if (p && bc) {
    try {
      basecamp = await pushRequerimiento(ctx, p, r, bc);
    } catch (err) {
      basecamp = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return c.json({ ...r, basecamp }, 201);
});

export const actualizarRequerimientoSchema = z.object({
  titulo_interno: unaLinea(2, 300).optional(),
  etiqueta_cliente: z.string().nullable().optional(),
  visible_cliente: z.literal(false).optional(), // solo restringir; abrir lo bloquea el trigger igualmente
  estado_operativo: z.enum(ESTADOS).optional(),
  estado_aprobacion: z.enum(APROB).optional(),
  prioridad: z.enum(['alta', 'media', 'baja']).optional(),
  peso: z.number().min(0).optional(),
  fecha_entrega: fecha.nullable().optional(),
  fecha_pedido: fecha.nullable().optional(),
  owner_agencia: z.array(z.string().uuid()).optional(),
  owner_cliente: z.array(z.string()).nullable().optional(),
  piezas: z.number().int().min(0).optional(),
  tipo_pieza_id: z.string().uuid().nullable().optional(),
  brief_url: z.string().url().nullable().optional(),
  entregable_urls: z.array(z.string().url()).nullable().optional(),
  motivo_reprogramacion: z
    .enum(MOTIVOS_REPROGRAMACION.map((m) => m.valor) as [MotivoReprogramacion, ...MotivoReprogramacion[]])
    .nullable()
    .optional(),
  observacion_reprogramacion: z.string().max(1000).nullable().optional(),
  planificacion: z.enum(['planificado', 'no_planificado', 'urgente']).optional(),
  daily_fecha: fecha.nullable().optional(),
  clase: z.enum(['tarea', 'propuesta', 'incidencia']).optional(),
  proactiva: z.boolean().optional(),
});

const escrituraOPropia: MiddlewareHandler = async (c, next) => {
  const a = c.get('auth');
  if (esColaboradorHumano(a)) return next(); // se valida en el handler
  return requireScope('write:requerimientos')(c, next);
};

/** Respuesta a «¿ya se entregó?»: «entregado» con su fecha o «espera_cliente». «Todavía no» es la reprogramación de siempre. */
requerimientos.post(
  '/:id/entrega',
  escrituraOPropia,
  zValidator(
    'json',
    z.discriminatedUnion('respuesta', [
      z.object({ respuesta: z.literal('entregado'), fecha: fecha }),
      z.object({ respuesta: z.literal('espera_cliente') }),
    ]),
  ),
  async (c) => {
    try {
      const r = await responderEntrega(ctxOf(c), c.req.param('id'), c.req.valid('json'), { esGestion: !esColaborador(c.get('auth')) });
      return c.json(r);
    } catch (e) {
      if (e instanceof ReglaError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  },
);

/**
 * Marca o quita varias tareas del daily de un día, de una vez (armar el día, docs/05). Pasa por las mismas reglas que una
 * por una: una tarea sin responsable no entra. Las que fallan se devuelven con su motivo y las demás quedan guardadas.
 */
requerimientos.post(
  '/daily-seleccion',
  requireScope('write:requerimientos'),
  zValidator(
    'json',
    z.object({ ids: z.array(z.string().uuid()).min(1).max(200), fecha: fecha.nullable(), quitar: z.boolean().optional() }),
  ),
  async (c) => {
    if (esColaborador(c.get('auth'))) return c.json({ error: 'Elegir las tareas del día es de gestión' }, 403);
    const ctx = ctxOf(c);
    const { ids, fecha: dia, quitar } = c.req.valid('json');
    const guardadas: string[] = [];
    const errores: { id: string; error: string }[] = [];
    for (const id of ids) {
      try {
        await actualizarRequerimiento(
          ctx,
          id,
          { daily_fecha: quitar ? null : dia },
          { colaborador: false, exigirMotivo: false, ...(quitar && dia ? { quitarDia: dia } : {}) },
        );
        guardadas.push(id);
      } catch (e) {
        if (!(e instanceof ReglaError)) throw e;
        errores.push({ id, error: e.message });
      }
    }
    return c.json({ guardadas, errores });
  },
);

requerimientos.patch('/:id', escrituraOPropia, zValidator('json', actualizarRequerimientoSchema), async (c) => {
  const ctx = ctxOf(c);
  const tipo = c.req.valid('json').tipo_pieza_id;
  if (tipo && !(await listTiposPieza(ctx, true)).some((t) => t.id === tipo)) return c.json({ error: 'Ese tipo de pieza no existe' }, 422);
  try {
    const { requerimiento, basecamp_due_on } = await actualizarRequerimiento(ctx, c.req.param('id'), c.req.valid('json'), {
      colaborador: esColaborador(c.get('auth')),
      // Motivo obligatorio desde la UI (decidido 04/09). La API puede omitirlo: queda «sin causa» y sale como señal.
      exigirMotivo: ctx.origen === 'ui',
    });
    return c.json({ ...requerimiento, basecamp_due_on });
  } catch (e) {
    if (e instanceof ReglaError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

// ---------------- Cumplimiento: historial, reprocesos y causas pendientes

/**
 * Un colaborador solo toca lo suyo: devuelve una respuesta 403 si el requerimiento no es de la persona,
 * o null si puede seguir (roles de gestión, API keys y OAuth ya pasaron por requireScope).
 */
async function soloSiEsSuya(c: Context, requerimientoId: string | null): Promise<Response | null> {
  const a = c.get('auth');
  if (!esColaboradorHumano(a)) return null;
  const ctx = ctxOf(c);
  const r = requerimientoId ? await getRequerimiento(ctx, requerimientoId) : null;
  if (!r || !ctx.usuarioId || !r.owner_agencia.includes(ctx.usuarioId))
    return c.json({ error: 'Solo puedes actualizar las tareas asignadas a ti.' }, 403);
  return null;
}

requerimientos.patch(
  '/reprogramaciones/:rid',
  escrituraOPropia,
  zValidator(
    'json',
    z.object({
      motivo: z.enum(MOTIVOS_REPROGRAMACION.map((m) => m.valor) as [string, ...string[]]),
      observacion: z.string().max(1000).nullable().optional(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const bloqueo = await soloSiEsSuya(c, await requerimientoDeHistorial(ctx, 'reprogramaciones', c.req.param('rid')));
    if (bloqueo) return bloqueo;
    await setMotivoReprogramacion(
      ctx,
      c.req.param('rid'),
      c.req.valid('json').motivo as MotivoReprogramacion,
      c.req.valid('json').observacion ?? null,
    );
    return c.body(null, 204);
  },
);

requerimientos.get('/:id/bitacora', requireScope('read:backlog'), async (c) =>
  c.json({ items: await listBitacora(ctxOf(c), c.req.param('id')) }),
);
requerimientos.post(
  '/:id/bitacora',
  escrituraOPropia,
  zValidator(
    'json',
    z.object({
      nota: z.string().trim().min(1).max(2000),
      visible_cliente: z.boolean().default(false),
      /** También como comentario del to-do, a nombre de quien anota. Es opcional: un comentario avisa a quienes lo siguen. */
      comentar_basecamp: z.boolean().default(false),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const id = c.req.param('id');
    const b = c.req.valid('json');
    const r = await getRequerimiento(ctx, id);
    if (!r) return c.json({ error: 'No encontrado' }, 404);
    const bloqueo = await soloSiEsSuya(c, id);
    if (bloqueo) return bloqueo;
    const a = c.get('auth');
    // Antes de guardar: si no se puede comentar (sin to-do o sin Basecamp conectado), no queda a medias.
    let comentario: { bc: BasecampClient; proyecto: number; todo: number } | null = null;
    if (b.comentar_basecamp) {
      const cliente = await getCliente(ctx, r.cliente_id);
      if (!r.basecamp_todo_id || !cliente?.basecamp_project_id) return c.json({ error: 'Esta tarea no tiene to-do en Basecamp.' }, 422);
      try {
        comentario = { bc: await BasecampClient.forActor(ctx), proyecto: cliente.basecamp_project_id, todo: r.basecamp_todo_id };
      } catch (err) {
        if (err instanceof BasecampSinConectar) return c.json({ error: err.message }, 422);
        throw err;
      }
    }
    // Lo que ve el cliente lo decide gestión: un colaborador anota, pero no publica al cliente.
    const visible = b.visible_cliente && r.visible_cliente && !esColaborador(a);
    const nota = await insertBitacora(ctx, {
      requerimiento_id: id,
      nota: b.nota,
      visible_cliente: visible,
      estado_operativo: r.estado_operativo,
      estado_aprobacion: r.estado_aprobacion,
    });
    await audit(ctx, {
      accion: 'bitacora',
      entidad: 'requerimiento',
      entidad_id: id,
      detalle: { nota: b.nota.slice(0, 200), visible_cliente: b.visible_cliente },
    });
    if (comentario) {
      try {
        const k = await comentario.bc.createComment(comentario.proyecto, comentario.todo, comentarioDeNota(b.nota));
        await audit(ctx, {
          accion: 'bitacora_a_basecamp',
          entidad: 'requerimiento',
          entidad_id: id,
          detalle: { comment_id: k.id, url: k.app_url },
        });
        return c.json({ ...nota, comentario_url: k.app_url }, 201);
      } catch (err) {
        log.error('[bitacora] comentario en Basecamp', err instanceof Error ? err.message : err);
        return c.json({ ...nota, comentario_error: 'La nota quedó guardada, pero no se pudo comentar en Basecamp.' }, 201);
      }
    }
    return c.json(nota, 201);
  },
);
requerimientos.delete('/:id/bitacora/:bid', escrituraOPropia, async (c) => {
  const ctx = ctxOf(c);
  const a = c.get('auth');
  if (esColaborador(a)) {
    // Un colaborador solo borra sus propias notas.
    const n = await getNotaBitacora(ctx, c.req.param('bid'));
    if (!n || n.requerimiento_id !== c.req.param('id') || n.usuario_id !== ctx.usuarioId)
      return c.json({ error: 'Solo puedes borrar tus propias notas.' }, 403);
  }
  await deleteBitacora(ctx, c.req.param('bid'));
  await audit(ctx, {
    accion: 'bitacora_eliminar',
    entidad: 'requerimiento',
    entidad_id: c.req.param('id'),
    detalle: { bitacora_id: c.req.param('bid') },
  });
  return c.body(null, 204);
});

requerimientos.get('/:id/historial', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const id = c.req.param('id');
  const [reprogramaciones, reprocesos] = await Promise.all([listReprogramaciones(ctx, id), listReprocesos(ctx, id)]);
  return c.json({ reprogramaciones, reprocesos });
});

requerimientos.post(
  '/:id/reprocesos',
  escrituraOPropia,
  zValidator(
    'json',
    z.object({
      origen: z.enum(['cliente', 'interno']),
      motivo: z.enum(MOTIVOS_REPROCESO.map((m) => m.valor) as [string, ...string[]]),
      paso_retorno: z.string().max(60).nullable().optional(),
      observacion: z.string().max(1000).nullable().optional(),
      reabrir_basecamp: z.boolean().default(true),
      area_responsable: z.enum(['cuentas', 'produccion', 'diseno', 'creatividad', 'content']).nullable().optional(),
      atribuible: z.enum(['equipo', 'cliente', 'externo']).nullable().optional(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const previo = await getRequerimiento(ctx, c.req.param('id'));
    if (!previo) return c.json({ error: 'No encontrado' }, 404);
    const a = c.get('auth');
    if (esColaborador(a) && !(ctx.usuarioId && previo.owner_agencia.includes(ctx.usuarioId)))
      return c.json({ error: 'Solo puedes registrar reprocesos en tus tareas' }, 403);
    // Reabrir el to-do va con la cuenta de quien registra; se pide antes de registrar (migración 33).
    const bc =
      b.reabrir_basecamp && previo.basecamp_todo_id && previo.estado_operativo === 'completado'
        ? await BasecampClient.forActor(ctx)
        : undefined;
    const rp = await registrarReproceso(ctx, previo.id, {
      bc,
      origen: b.origen as OrigenReproceso,
      motivo: b.motivo as MotivoReproceso,
      paso_retorno: b.paso_retorno ?? null,
      observacion: b.observacion ?? null,
      reabrir_basecamp: b.reabrir_basecamp,
      area_responsable: b.area_responsable ?? null,
      atribuible: b.atribuible ?? null,
    });
    return c.json(rp, 201);
  },
);

requerimientos.patch(
  '/:id/reprocesos/:rid',
  escrituraOPropia,
  zValidator(
    'json',
    z.object({
      motivo: z.enum(MOTIVOS_REPROCESO.map((m) => m.valor) as [string, ...string[]]).optional(),
      paso_retorno: z.string().max(60).nullable().optional(),
      observacion: z.string().max(1000).nullable().optional(),
      area_responsable: z.enum(['cuentas', 'produccion', 'diseno', 'creatividad', 'content']).nullable().optional(),
      atribuible: z.enum(['equipo', 'cliente', 'externo']).nullable().optional(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const bloqueo = await soloSiEsSuya(c, c.req.param('id'));
    if (bloqueo) return bloqueo;
    if ((await requerimientoDeHistorial(ctx, 'reprocesos', c.req.param('rid'))) !== c.req.param('id'))
      return c.json({ error: 'Reproceso no encontrado' }, 404);
    await updateReproceso(ctx, c.req.param('rid'), c.req.valid('json') as Parameters<typeof updateReproceso>[2]);
    return c.body(null, 204);
  },
);

requerimientos.post('/:id/reprocesos/:rid/cerrar', escrituraOPropia, async (c) => {
  const ctx = ctxOf(c);
  const bloqueo = await soloSiEsSuya(c, c.req.param('id'));
  if (bloqueo) return bloqueo;
  const rp = await cerrarReproceso(ctx, c.req.param('id'), c.req.param('rid'));
  return rp ? c.json(rp) : c.json({ error: 'Reproceso no encontrado' }, 404);
});

/**
 * «Respondido»: primera respuesta efectiva al cliente (KPI-CUE-03). Se fija una sola vez; nunca se lee de
 * comentarios de Basecamp (regla 1). `deshacer` la borra por si se marcó por error.
 */
requerimientos.post(
  '/:id/respondido',
  requireScope('write:requerimientos'),
  zValidator('json', z.object({ deshacer: z.boolean().default(false) })),
  async (c) => {
    const ctx = ctxOf(c);
    const id = c.req.param('id');
    const r = await getRequerimiento(ctx, id);
    if (!r) return c.json({ error: 'No encontrado' }, 404);
    const deshacer = c.req.valid('json').deshacer;
    if (!deshacer && r.primera_respuesta_at) return c.json({ primera_respuesta_at: r.primera_respuesta_at, ya_estaba: true });
    const valor = deshacer ? null : new Date().toISOString();
    const error = await setPrimeraRespuesta(ctx, id, valor);
    if (error)
      return c.json({ error: /primera_respuesta_at/.test(error.message) ? 'Falta aplicar la migración 22 (KPIs).' : error.message }, 422);
    await audit(ctx, {
      accion: deshacer ? 'respondido_deshacer' : 'respondido',
      entidad: 'requerimiento',
      entidad_id: id,
      detalle: { primera_respuesta_at: valor },
    });
    return c.json({ primera_respuesta_at: valor });
  },
);

requerimientos.delete('/:id', requireScope('write:requerimientos'), async (c) => {
  const ctx = ctxOf(c);
  await softDeleteRequerimiento(ctx, c.req.param('id'));
  await audit(ctx, { accion: 'eliminar', entidad: 'requerimiento', entidad_id: c.req.param('id') });
  return c.body(null, 204);
});

/** Bulk import · preview (no escribe). */
requerimientos.post('/bulk/preview', requireScope('write:requerimientos'), async (c) => {
  const ctx = ctxOf(c);
  const csv = await c.req.text();
  const [clientes, usuarios] = await Promise.all([listClientes(ctx), listUsuarios(ctx)]);
  const preview = validarFilas(parseCSV(csv), {
    clientesSlug: new Set(clientes.map((x) => x.slug)),
    usuariosEmail: new Set(usuarios.map((u) => u.email.toLowerCase())),
  });
  return c.json(preview);
});

/** Bulk import · confirmar. Transaccional: si alguna fila es inválida, no entra ninguna. */
requerimientos.post('/bulk', requireScope('write:requerimientos'), async (c) => {
  const ctx = ctxOf(c);
  const csv = await c.req.text();
  const [clientes, usuarios] = await Promise.all([listClientes(ctx), listUsuarios(ctx)]);
  const preview = validarFilas(parseCSV(csv), {
    clientesSlug: new Set(clientes.map((x) => x.slug)),
    usuariosEmail: new Set(usuarios.map((u) => u.email.toLowerCase())),
  });
  if (preview.rechazadas.length > 0) {
    return c.json({ error: 'Hay filas con errores; no se cargó ninguna. Corrígelas y vuelve a intentar.', preview }, 422);
  }

  // Proyectos nuevos y tareas van en un solo lote transaccional (B7): o entra todo o nada.
  const proyectosExistentes = await listProyectos(ctx);
  const nuevos = new Map<string, ProyectoDelLote>();
  const rows: RequerimientoDelLote[] = [];
  const hoy = hoyLocal();
  for (const f of preview.validas) {
    const cliente = (await getClienteBySlug(ctx, f.cliente_slug))!;
    let proyectoId: string | null = null;
    let proyectoClave: string | undefined;
    if (f.proyecto) {
      const clave = `${cliente.id}:${f.proyecto}`;
      proyectoId = proyectosExistentes.find((p) => p.cliente_id === cliente.id && p.nombre === f.proyecto)?.id ?? null;
      if (!proyectoId) {
        proyectoClave = clave;
        if (!nuevos.has(clave))
          nuevos.set(clave, {
            clave,
            cliente_id: cliente.id,
            plantilla_id: null,
            nombre: f.proyecto,
            brief: {},
            fecha_inicio: hoy,
            fecha_entrega: f.fecha_entrega || hoy,
            portal_token: generarPortalToken(),
          });
      }
    }
    const owner = f.owner_email ? await getUsuarioByEmail(ctx, f.owner_email) : null;
    rows.push({
      cliente_id: cliente.id,
      proyecto_id: proyectoId,
      ...(proyectoClave ? { proyecto_clave: proyectoClave } : {}),
      titulo_interno: f.titulo_interno,
      etiqueta_cliente: f.etiqueta_cliente || null,
      visible_cliente: esVisible(f.visible),
      bloque_nombre: f.bloque || null,
      tipo_trabajo: (f.tipo as 'fee' | 'proyecto') || 'fee',
      prioridad: (f.prioridad as Prioridad) || 'media',
      peso: f.peso ? Number(f.peso) : 1,
      fecha_pedido: f.fecha_pedido || null,
      fecha_entrega: f.fecha_entrega || null,
      owner_agencia: owner ? [owner.id] : [],
      piezas: f.piezas ? Number(f.piezas) : 0,
    });
  }
  const { requerimientos: creados, proyectos: proyectosCreados } = await crearLote(ctx, [...nuevos.values()], rows);
  await audit(ctx, {
    accion: 'bulk_import',
    entidad: 'requerimiento',
    detalle: { filas: creados.length, proyectos_creados: Object.keys(proyectosCreados).length },
  });
  return c.json({ creados: creados.length, items: creados }, 201);
});
