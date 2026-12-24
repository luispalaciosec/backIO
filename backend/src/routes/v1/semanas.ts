import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '../../lib/validacion';
import { requireScope, ctxOf, type AuthInfo } from '../../lib/auth/middleware';
import type { Mesa } from '@backio/shared';
import {
  ensureSemana,
  getSemana,
  listSenales,
  marcarSenalAtendida,
  insertAcuerdo,
  cerrarAcuerdo,
  cambiarFechaAcuerdo,
  listAcuerdosSemana,
  listAcuerdosAbiertos,
  getActa,
  audit,
} from '../../lib/db';
import {
  recalcularSenales,
  capacidadSemana,
  generarPlanOperativo,
  generarActaCierre,
  marcadorDeMesa,
  senalesDeMesa,
} from '../../lib/rituals/service';
import { sugerirReparto } from '../../lib/rituals/reparto';
import { armarProyectosWeekly } from '../../lib/rituals/proyectos_weekly';
import { listHorasDesde } from '../../lib/db/horas';
import { env } from '../../config/env';
import { idsClientesDePrueba } from '../../lib/db/clientes';
import { getDaily, avisosAntesDePublicar } from '../../lib/rituals/daily';
import { estadoDaily, faltanEnDaily, llevaMesa } from '../../lib/rituals/daily_compartido';
import { guardarPreparacion, listPreparacion, type TipoDaily } from '../../lib/db/daily_preparacion';
import { notificar } from '../../lib/notificaciones';
import { getProyecto, getRequerimiento, listClientes, listMesas, listBacklog, listProyectos } from '../../lib/db';
import type { DbCtx } from '../../lib/db/client';
import { usuarioDelTenant } from '../../lib/db/admin';
import { alcanceEjecutiva, alcanceMesa } from '../../lib/db/mesas';
import { cargaDelDia, cargaDelEquipo } from '../../lib/carga';
import { escenariosDelDia, preguntarSiSiguenVivas } from '../../lib/rituals/escenarios';
import {
  comentarDailyEnBasecamp,
  cuerpoAcumulado,
  cuerpoAgregado,
  cuerpoDaily,
  mensajesDeMesa,
  personasDelProyectoDaily,
  publicarActaEnBasecamp,
  tituloDaily,
} from '../../lib/mcp/publish';
import { getMesa, fechasDeReprogramacion } from '../../lib/db';
import { DailySinResponsable } from '../../lib/ia/daily';
import { narrarWeekly, renderWeeklyIA } from '../../lib/ia/weekly';
import { diaDePublicacion, semanaDe } from '../../lib/evolutivo';
import { acumuladoDeMesa } from '../../lib/rituals/acumulado_datos';
import { mensajeDeEnlace, mensajeSugerido } from '../../lib/rituals/acumulado';
import { BasecampSinConectar } from '../../lib/basecamp/client';
import { acumuladoPublicado } from '../../lib/db/evolutivo';
import { listPublicacionesDaily } from '../../lib/db/evolutivo';
import { leerCredencialesPersona } from '../../lib/db/credenciales';
import { cancelarProgramacion, guardarProgramacion } from '../../lib/db/daily_programacion';
import { leerFeriados } from '../../lib/db/feriados';
import { armarDailyCompartido, publicarDaily, validarDia } from '../../lib/rituals/publicar_daily';
import { anteriorHabil, diaLegible, hoyLocal, inicioDiaLocal, horaLocal, siguienteHabil, sumarDias } from '@backio/shared';
import { reunionesDeSemana } from '../../lib/reuniones';
import { avisarPublicacion } from '../../lib/avisos_push';

export const semanas = new Hono();

semanas.get('/actual', requireScope('read:senales'), async (c) => c.json(await ensureSemana(ctxOf(c), hoyLocal())));

// ---------------------------------------------------------------- weekly acumulado (27/11/2026, docs/05)
/** Lunes a domingo de la semana de `dia` (YYYY-MM-DD; por defecto hoy). */
const semanaPedida = (dia?: string) => semanaDe(dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : hoyLocal());

semanas.get('/acumulado', requireScope('read:senales'), async (c) => {
  const ctx = ctxOf(c);
  const mesa = await getMesa(ctx, c.req.query('mesa') ?? '');
  if (!mesa) return c.json({ error: 'Elige una mesa' }, 400);
  const semana = semanaPedida(c.req.query('dia'));
  const [acumulado, publicado] = await Promise.all([acumuladoDeMesa(ctx, mesa, semana), acumuladoPublicado(ctx, mesa.id, semana.inicio)]);
  return c.json({ ...acumulado, mesa: { id: mesa.id, nombre: mesa.nombre }, publicado });
});

/** Mensajes del proyecto de Basecamp de la mesa para elegir dónde va el comentario, con el sugerido de la semana. */
semanas.get('/acumulado/mensajes', requireScope('write:actas'), async (c) => {
  const ctx = ctxOf(c);
  const mesa = await getMesa(ctx, c.req.query('mesa') ?? '');
  if (!mesa) return c.json({ error: 'Elige una mesa' }, 400);
  if (!mesa.basecamp_project_id) return c.json({ error: `La mesa ${mesa.nombre} no tiene proyecto de Basecamp` }, 422);
  try {
    const mensajes = await mensajesDeMesa(ctx, mesa);
    return c.json({ mensajes, sugerido: mensajeSugerido(mensajes, semanaPedida(c.req.query('dia')).inicio) });
  } catch (err) {
    if (err instanceof BasecampSinConectar) return c.json({ error: err.message }, 422);
    throw err;
  }
});

const CUERPO_ACUMULADO = z.object({
  mesa_id: z.string().uuid(),
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  mensaje_url: z.string().url().max(500),
  otra_vez: z.boolean().optional(),
});

async function prepararAcumulado(ctx: DbCtx, b: z.infer<typeof CUERPO_ACUMULADO>) {
  const mesa = await getMesa(ctx, b.mesa_id);
  if (!mesa) return { error: 'Mesa no encontrada', status: 404 as const };
  const destino = mensajeDeEnlace(b.mensaje_url);
  if (!destino) return { error: 'Pega el enlace de un mensaje de Basecamp (…/buckets/…/messages/…)', status: 422 as const };
  if (!mesa.basecamp_project_id || destino.proyecto !== Number(mesa.basecamp_project_id))
    return { error: `Ese mensaje no es del proyecto de Basecamp de ${mesa.nombre}`, status: 422 as const };
  const semana = semanaPedida(b.dia);
  return { mesa, destino, semana, acumulado: await acumuladoDeMesa(ctx, mesa, semana) };
}

semanas.post('/acumulado/vista-previa', requireScope('write:actas'), zValidator('json', CUERPO_ACUMULADO), async (c) => {
  const ctx = ctxOf(c);
  const r = await prepararAcumulado(ctx, c.req.valid('json'));
  if ('error' in r) return c.json({ error: r.error }, r.status);
  return c.json({ html: cuerpoAcumulado(r.acumulado, r.mesa), publicado: await acumuladoPublicado(ctx, r.mesa.id, r.semana.inicio) });
});

semanas.post('/acumulado/publicar', requireScope('write:actas'), zValidator('json', CUERPO_ACUMULADO), async (c) => {
  const ctx = ctxOf(c);
  const b = c.req.valid('json');
  const r = await prepararAcumulado(ctx, b);
  if ('error' in r) return c.json({ error: r.error }, r.status);
  const previo = await acumuladoPublicado(ctx, r.mesa.id, r.semana.inicio);
  if (previo && !b.otra_vez) return c.json({ error: 'El acumulado de esta semana ya se publicó', publicado: previo }, 409);
  const com = await comentarDailyEnBasecamp(ctx, r.mesa, r.destino.mensaje, (men) => cuerpoAcumulado(r.acumulado, r.mesa, men));
  await audit(ctx, {
    accion: 'acumulado_publicado',
    entidad: 'mesa',
    entidad_id: r.mesa.id,
    detalle: { semana: r.semana.inicio, message_id: r.destino.mensaje, comment_id: com.id, url: com.url },
  });
  void avisarPublicacion(ctx, r.mesa, 'acumulado');
  return c.json({ ok: true, url: com.url });
});

semanas.get('/daily', requireScope('read:backlog'), async (c) => {
  const d = await diaPedido(ctxOf(c), c.req.query('dia'));
  if ('error' in d) return c.json(d, 422);
  return c.json(
    await getDaily(ctxOf(c), {
      mesaId: c.req.query('mesa') || undefined,
      ejecutivaId: c.req.query('ejecutiva') || undefined,
      dia: d.dia,
    }),
  );
});

/** Días que se pueden preparar o cerrar ahora. `anterior` solo si a esa mesa le falta el cierre de ese día. */
semanas.get('/daily/dias', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const hoy = hoyLocal();
  const feriados = await leerFeriados(ctx.tenantId);
  const anterior = anteriorHabil(hoy, feriados);
  const mesaId = c.req.query('mesa');
  const falta =
    !!mesaId &&
    !(await listPublicacionesDaily(ctx, mesaId, inicioDiaLocal(anterior))).some(
      (x) => x.accion === 'publicar_daily_cierre' && diaDePublicacion(x) === anterior,
    );
  return c.json({ anterior: falta ? anterior : null, hoy, siguiente: siguienteHabil(hoy, feriados) });
});

/** Para armar el día: horas por tarea y persona, capacidad de un día y lo elegido en otras mesas (docs/05). */
semanas.get('/daily/carga', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const mesa = c.req.query('mesa');
  const d = await diaPedido(ctx, c.req.query('dia'));
  if ('error' in d) return c.json(d, 422);
  return c.json(await cargaDelDia(ctx, mesa ? await alcanceMesa(ctx, mesa, { sinPrueba: true }) : undefined, d.dia));
});

/** Escenarios para armar el día (docs/05). `solo_mias=1`: solo con las cuentas de quien pregunta. */
semanas.get('/daily/escenarios', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const d = await diaPedido(ctx, c.req.query('dia'));
  if ('error' in d) return c.json(d, 422);
  return c.json(
    await escenariosDelDia(
      ctx,
      c.req.query('mesa') || undefined,
      c.req.query('solo_mias') === '1' ? (ctx.usuarioId ?? undefined) : undefined,
      d.dia,
    ),
  );
});

/** «¿Sigue viva?»: avisa a la campana de los responsables de esas tareas atrasadas y quietas. */
semanas.post(
  '/daily/preguntar-vivas',
  requireScope('write:actas'),
  zValidator('json', z.object({ ids: z.array(z.string().uuid()).min(1).max(100) })),
  async (c) => {
    const ctx = ctxOf(c);
    const r = await preguntarSiSiguenVivas(ctx, c.req.valid('json').ids, c.get('auth').nombre);
    await audit(ctx, { accion: 'preguntar_sigue_viva', entidad: 'mesa', detalle: r });
    return c.json(r);
  },
);

semanas.get('/acuerdos/abiertos', requireScope('read:senales'), async (c) => c.json({ items: await listAcuerdosAbiertos(ctxOf(c)) }));

semanas.get('/:id', requireScope('read:senales'), async (c) => {
  const s = await getSemana(ctxOf(c), c.req.param('id'));
  return s ? c.json(s) : c.json({ error: 'No encontrada' }, 404);
});

// ?mesa= devuelve las señales de esa mesa (calculadas con sus clientes y proyectos), como el plan y el acta.
semanas.get('/:id/senales', requireScope('read:senales'), async (c) => {
  const ctx = ctxOf(c);
  const mesa = c.req.query('mesa');
  let items;
  if (mesa) {
    const s = await getSemana(ctx, c.req.param('id'));
    if (!s) return c.json({ error: 'No encontrada' }, 404);
    items = await senalesDeMesa(ctx, s, mesa);
  } else items = await listSenales(ctx, c.req.param('id'));
  return c.json({ items, total: items.length });
});

semanas.post('/:id/senales/recalcular', requireScope('write:actas'), async (c) => {
  // Una semana cerrada queda congelada: recalcular con el estado de hoy reescribiría su historia.
  const s = await getSemana(ctxOf(c), c.req.param('id'));
  if (s && s.fecha_fin < hoyLocal()) return c.json({ error: 'Esa semana ya cerró: sus señales quedan como estaban.' }, 409);
  const items = await recalcularSenales(ctxOf(c), c.req.param('id'));
  return c.json({ items, total: items.length });
});

// Botón «Atendida» del weekly (migración 35): por clave (tipo + entidad), porque la señal de una mesa puede no tener
// fila guardada; guarda quién y cuándo.
export const atenderSenalSchema = z.object({
  atendida: z.boolean(),
  senal: z.object({
    tipo: z.string().min(1),
    severidad: z.enum(['critica', 'alta', 'media']),
    entidad_tipo: z.enum(['requerimiento', 'usuario', 'cliente', 'proyecto', 'acuerdo']),
    entidad_id: z.string().uuid(),
    titulo: z.string().min(1).max(500),
    detalle: z.record(z.string(), z.unknown()).default({}),
  }),
});
semanas.post('/:id/senales/atender', requireScope('write:actas'), zValidator('json', atenderSenalSchema), async (c) => {
  const ctx = ctxOf(c);
  const { atendida, senal } = c.req.valid('json');
  await marcarSenalAtendida(ctx, c.req.param('id'), senal as never, atendida);
  await audit(ctx, {
    accion: atendida ? 'senal_atendida' : 'senal_reabierta',
    entidad: 'senal',
    entidad_id: senal.entidad_id,
    detalle: { tipo: senal.tipo },
  });
  return c.body(null, 204);
});

/** La agenda por proyecto: estado, motivo y sus tareas. ?mesa= o, para «Mis cuentas», ?ejecutiva=. */
semanas.get('/:id/proyectos', requireScope('read:senales'), async (c) => {
  const ctx = ctxOf(c);
  const semana = await getSemana(ctx, c.req.param('id'));
  if (!semana) return c.json({ error: 'Semana no encontrada' }, 404);
  const mesa = c.req.query('mesa') || null;
  const ejecutiva = c.req.query('ejecutiva') || null;
  const alcance = ejecutiva ? await alcanceEjecutiva(ctx, ejecutiva) : mesa ? await alcanceMesa(ctx, mesa, { sinPrueba: true }) : undefined;
  const [activos, proyectos, clientes, senales, acuerdos, prueba] = await Promise.all([
    listBacklog(ctx, { solo_activos: true, mesa: alcance }),
    listProyectos(ctx),
    listClientes(ctx, { incluirInactivos: true }),
    senalesDeMesa(ctx, semana, mesa),
    listAcuerdosAbiertos(ctx),
    idsClientesDePrueba(ctx),
  ]);
  const reales = activos.filter((r) => !prueba.has(r.cliente_id));
  const clientesDeLaAgenda = [...new Set(reales.map((r) => r.cliente_id))];
  const [horasTotal, horasSemana] = clientesDeLaAgenda.length
    ? await Promise.all([
        listHorasDesde(ctx, '2000-01-01', clientesDeLaAgenda),
        listHorasDesde(ctx, semana.fecha_inicio, clientesDeLaAgenda),
      ])
    : [[], []];
  const armado = armarProyectosWeekly({
    activos: reales,
    horas: { total: horasTotal, semana: horasSemana },
    proyectos,
    clientes,
    senales,
    acuerdos,
    hoy: hoyLocal(),
    finSemana: semana.fecha_fin,
    urlLista: (bucket, lista) => `https://3.basecamp.com/${env().BASECAMP_ACCOUNT_ID}/buckets/${bucket}/todolists/${lista}`,
  });
  // En «Mis cuentas» las señales de personas y de otras cuentas no van.
  return c.json(ejecutiva ? { ...armado, otras_senales: [] } : armado);
});

semanas.get('/:id/capacidad', requireScope('read:capacidad'), async (c) =>
  c.json({ items: await capacidadSemana(ctxOf(c), c.req.param('id'), c.req.query('mesa') || null) }),
);

// Reuniones y visitas de la semana por cliente (docs/23, fase 3); con mesa, solo con sus clientes.
semanas.get('/:id/reuniones', requireScope('read:capacidad'), async (c) => {
  const ctx = ctxOf(c);
  const s = await getSemana(ctx, c.req.param('id'));
  if (!s) return c.json({ error: 'not_found' }, 404);
  const mesa = c.req.query('mesa');
  const alcance = mesa ? await alcanceMesa(ctx, mesa, { sinPrueba: true }) : undefined;
  return c.json(await reunionesDeSemana(ctx, s, alcance?.clienteIds));
});

semanas.get('/:id/acuerdos', requireScope('read:senales'), async (c) =>
  c.json({ items: await listAcuerdosSemana(ctxOf(c), c.req.param('id')) }),
);

export const crearAcuerdoSchema = z.object({
  descripcion: z.string().min(3),
  responsable_id: z.string().uuid(),
  fecha_compromiso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Mesa en cuyo weekly se acordó (migración 35). Sin mesa: weekly de toda la agencia. */
  mesa_id: z.string().uuid().nullable().optional(),
  /** Tarea sobre la que se acordó (migración 43). Opcional. */
  requerimiento_id: z.string().uuid().nullable().optional(),
  /** Proyecto sobre el que se acordó (migración 46). Opcional. */
  proyecto_id: z.string().uuid().nullable().optional(),
});

// Tres campos: acuerdo, responsable, fecha. La fecha es un date picker real: sin "próxima weekly".
semanas.post('/:id/acuerdos', requireScope('write:actas'), zValidator('json', crearAcuerdoSchema), async (c) => {
  const ctx = ctxOf(c);
  const b = c.req.valid('json');
  if (b.requerimiento_id && !(await getRequerimiento(ctx, b.requerimiento_id))) return c.json({ error: 'La tarea no existe' }, 422);
  if (b.proyecto_id && !(await getProyecto(ctx, b.proyecto_id))) return c.json({ error: 'El proyecto no existe' }, 422);
  const a = await insertAcuerdo(ctx, { semana_id: c.req.param('id'), ...b });
  await audit(ctx, { accion: 'crear_acuerdo', entidad: 'acuerdo', entidad_id: a.id });
  return c.json(a, 201);
});

semanas.post(
  '/:id/acuerdos/:acuerdoId/cerrar',
  requireScope('write:actas'),
  zValidator('json', z.object({ estado: z.enum(['cumplido', 'cancelado']) })),
  async (c) => {
    const ctx = ctxOf(c);
    const { estado } = c.req.valid('json');
    await cerrarAcuerdo(ctx, c.req.param('acuerdoId'), estado);
    await audit(ctx, { accion: 'cerrar_acuerdo', entidad: 'acuerdo', entidad_id: c.req.param('acuerdoId'), detalle: { estado } });
    return c.body(null, 204);
  },
);

semanas.patch(
  '/:id/acuerdos/:acuerdoId/fecha',
  requireScope('write:actas'),
  zValidator('json', z.object({ fecha_compromiso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })),
  async (c) => {
    const ctx = ctxOf(c);
    const { fecha_compromiso } = c.req.valid('json');
    if (fecha_compromiso < hoyLocal()) return c.json({ error: 'La nueva fecha no puede estar en el pasado' }, 422);
    await cambiarFechaAcuerdo(ctx, c.req.param('acuerdoId'), fecha_compromiso);
    await audit(ctx, {
      accion: 'reprogramar_acuerdo',
      entidad: 'acuerdo',
      entidad_id: c.req.param('acuerdoId'),
      detalle: { fecha_compromiso },
    });
    return c.body(null, 204);
  },
);

/** Qué hacer con lo que no entra esta semana: a quién reasignarlo o qué fecha renegociar. Solo sugiere. */
semanas.get('/:id/reparto', requireScope('read:capacidad'), async (c) => {
  const ctx = ctxOf(c);
  const semana = await getSemana(ctx, c.req.param('id'));
  if (!semana) return c.json({ error: 'Semana no encontrada' }, 404);
  const mesa = c.req.query('mesa');
  const alcance = mesa ? await alcanceMesa(ctx, mesa, { sinPrueba: true }) : null;
  return c.json({
    items: sugerirReparto(await cargaDelEquipo(ctx, semana), {
      soloClientes: alcance ? new Set(alcance.clienteIds) : undefined,
      fechaRenegociar: sumarDias(semana.fecha_fin, 1),
    }),
  });
});

/** El marcador de la semana para el modo reunión. Solo por mesa, como en el plan y el acta. */
semanas.get('/:id/marcador', requireScope('read:senales'), async (c) => {
  const ctx = ctxOf(c);
  const semana = await getSemana(ctx, c.req.param('id'));
  const mesa = c.req.query('mesa');
  if (!semana || !mesa) return c.json({ error: 'Semana o mesa no encontrada' }, 404);
  const [alcance, prueba] = await Promise.all([alcanceMesa(ctx, mesa, { sinPrueba: true }), idsClientesDePrueba(ctx)]);
  return c.json({ marcador: (await marcadorDeMesa(ctx, semana, alcance, prueba, false)) ?? null });
});

/** ?ia=1 antepone el resumen ejecutivo y la agenda por causa redactados por la IA. */
async function narrativaOpcional(c: Parameters<typeof ctxOf>[0], semanaId: string, mesaId: string | null): Promise<string | undefined> {
  if (c.req.query('ia') !== '1') return undefined;
  return renderWeeklyIA(await narrarWeekly(ctxOf(c), semanaId, mesaId));
}

semanas.post('/:id/plan', requireScope('write:actas'), async (c) => {
  const ctx = ctxOf(c);
  const mesaId = c.req.query('mesa') || null;
  const acta = await generarPlanOperativo(ctx, c.req.param('id'), mesaId, await narrativaOpcional(c, c.req.param('id'), mesaId));
  await audit(ctx, { accion: 'generar_plan_operativo', entidad: 'acta', entidad_id: acta.id });
  return c.json(acta, 201);
});

semanas.post('/:id/acta', requireScope('write:actas'), async (c) => {
  const ctx = ctxOf(c);
  const mesaId = c.req.query('mesa') || null;
  const acta = await generarActaCierre(ctx, c.req.param('id'), mesaId, await narrativaOpcional(c, c.req.param('id'), mesaId));
  await audit(ctx, { accion: 'generar_acta_cierre', entidad: 'acta', entidad_id: acta.id });
  return c.json(acta, 201);
});

semanas.get('/actas/:actaId', requireScope('read:senales'), async (c) => {
  const a = await getActa(ctxOf(c), c.req.param('actaId'));
  return a ? c.json(a) : c.json({ error: 'No encontrada' }, 404);
});

semanas.post('/actas/:actaId/publicar', requireScope('write:actas'), async (c) => {
  const ctx = ctxOf(c);
  const acta = await getActa(ctx, c.req.param('actaId'));
  if (!acta) return c.json({ error: 'No encontrada' }, 404);
  if (acta.publicado_at) return c.json({ error: 'Ya publicada' }, 409);
  try {
    const r = await publicarActaEnBasecamp(ctx, acta);
    await audit(ctx, { accion: 'publicar_acta', entidad: 'acta', entidad_id: acta.id, detalle: r });
    if (acta.mesa_id) {
      const mesaActa = await getMesa(ctx, acta.mesa_id);
      if (mesaActa) void avisarPublicacion(ctx, mesaActa, acta.tipo === 'plan_operativo' ? 'plan_operativo' : 'acta');
    }
    return c.json(r);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 422);
  }
});

const TIPO_DAILY = z.enum(['apertura', 'cierre']);

const DIA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida');

/** El día que se pide (hoy, si no se dice) o el motivo por el que no se puede. Sin tipo, vale cualquiera de los dos. */
async function diaPedido(ctx: DbCtx, dia: string | undefined, tipo?: TipoDaily): Promise<{ dia: string } | { error: string }> {
  const hoy = hoyLocal();
  if (!dia || dia === hoy) return { dia: hoy };
  if (!DIA.safeParse(dia).success) return { error: 'Fecha no válida' };
  const feriados = await leerFeriados(ctx.tenantId);
  const motivos = (tipo ? [tipo] : (['apertura', 'cierre'] as const)).map((t) => validarDia(t, dia, hoy, feriados));
  return motivos.includes(null) ? { dia } : { error: motivos[0]! };
}
const cuandoEs = (dia: string) => (dia === hoyLocal() ? 'hoy' : `el ${diaLegible(dia, true)}`);

/** ¿Es tu mesa?, ¿es hora de apertura?, ¿hay algo elegido para hoy? Se muestran en la vista previa; no impiden publicar. */
async function avisosDelDaily(
  ctx: DbCtx,
  auth: AuthInfo,
  mesa: Mesa,
  tipo: TipoDaily,
  hoySeTrabaja: number,
  dia: string,
): Promise<string[]> {
  const hoy = hoyLocal();
  const [clientes, mesas, activosHoy, lider, publicaciones] = await Promise.all([
    listClientes(ctx, { incluirInactivos: true }),
    listMesas(ctx),
    tipo === 'apertura' ? listBacklog(ctx, { solo_activos: true, dia }) : Promise.resolve([]),
    mesa.lider_id ? usuarioDelTenant(ctx, mesa.lider_id) : Promise.resolve(null),
    listPublicacionesDaily(ctx, mesa.id, inicioDiaLocal(sumarDias(hoy, -30))),
  ]);
  const yo = ctx.usuarioId;
  const mesaDe = new Map(clientes.map((x) => [x.id, x.mesa_id]));
  const suHoyEnOtrasMesas = [
    ...new Set(
      activosHoy
        .filter(
          (r) =>
            r.daily_fecha === dia &&
            !!yo &&
            (r.owner_agencia.includes(yo) || clientes.find((x) => x.id === r.cliente_id)?.ejecutiva_id === yo),
        )
        .map((r) => mesaDe.get(r.cliente_id))
        .filter((id): id is string => !!id && id !== mesa.id),
    ),
  ].map((id) => mesas.find((x) => x.id === id)?.nombre ?? 'otra mesa');
  return avisosAntesDePublicar({
    tipo,
    mesa,
    usuarioId: yo,
    llevaTodas: auth.tipo !== 'usuario' || ['admin', 'gerencia', 'operaciones'].includes(auth.rol ?? ''),
    mesasDeSusCuentas: new Set(clientes.filter((x) => yo && x.ejecutiva_id === yo && x.mesa_id).map((x) => x.mesa_id!)),
    publicoAntes: publicaciones.some((x) => x.usuario_id === yo),
    hora: horaLocal(new Date().toISOString()),
    cuando: cuandoEs(dia),
    hoySeTrabaja,
    suHoyEnOtrasMesas,
    liderNombre: lider?.nombre ?? null,
  }).map((a) => a.mensaje);
}

/** Cómo va el daily de la mesa: quién preparó qué y si ya se publicó. */
semanas.get('/daily/preparacion', requireScope('read:backlog'), async (c) => {
  const ctx = ctxOf(c);
  const tipo = TIPO_DAILY.safeParse(c.req.query('tipo'));
  const mesa = await getMesa(ctx, c.req.query('mesa') ?? '');
  if (!tipo.success || !mesa) return c.json({ error: 'Mesa o tipo no válidos' }, 400);
  const d = await diaPedido(ctx, c.req.query('dia'), tipo.data);
  if ('error' in d) return c.json(d, 422);
  return c.json({ ...(await estadoDaily(ctx, mesa, tipo.data, d.dia)), yo: ctx.usuarioId });
});

/** Mis notas y «Mi parte está lista». Cada persona escribe solo lo suyo. Marcar «lista» avisa por la campana a las demás. */
semanas.put(
  '/daily/preparacion',
  requireScope('write:actas'),
  zValidator(
    'json',
    z.object({
      mesa_id: z.string().uuid(),
      tipo: TIPO_DAILY,
      notas: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
      listo: z.boolean().optional(),
      dia: DIA.optional(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const yo = ctx.usuarioId;
    if (!yo) return c.json({ error: 'Solo una persona puede preparar el daily' }, 403);
    const mesa = await getMesa(ctx, b.mesa_id);
    if (!mesa) return c.json({ error: 'Mesa no encontrada' }, 404);
    const d = await diaPedido(ctx, b.dia, b.tipo);
    if ('error' in d) return c.json(d, 422);
    const mia = (await listPreparacion(ctx, mesa.id, d.dia, b.tipo)).find((p) => p.usuario_id === yo);
    const listoAhora = b.listo === true && !mia?.listo_at;
    await guardarPreparacion(ctx, yo, mesa.id, d.dia, b.tipo, {
      notas: b.notas ?? mia?.notas ?? [],
      listo_at: b.listo === undefined ? (mia?.listo_at ?? null) : b.listo ? (mia?.listo_at ?? new Date().toISOString()) : null,
    });
    const estado = await estadoDaily(ctx, mesa, b.tipo, d.dia);
    if (listoAhora) {
      const quien = c.get('auth').nombre ?? 'Alguien';
      await notificar(
        ctx,
        {
          tipo: 'daily_listo',
          titulo: `${quien} terminó su parte ${b.tipo === 'apertura' ? 'de la apertura' : 'del cierre'}${d.dia === hoyLocal() ? '' : ` del ${diaLegible(d.dia)}`}`,
          cuerpo: `${mesa.nombre}: ya puedes revisar y publicar, o sumar lo tuyo.`,
          ruta: `/daily?mesa=${mesa.id}${d.dia === hoyLocal() ? '' : `&dia=${d.dia}`}`,
        },
        { usuarioIds: estado.personas.map((p) => p.usuario_id).filter((id) => id !== yo) },
        { soloCampana: true },
      );
    }
    return c.json({ ...estado, yo });
  },
);

/** La mesa del pedido, si quien pregunta puede programar su apertura; o la respuesta que corresponde. */
async function mesaParaProgramar(ctx: DbCtx, auth: AuthInfo, mesaId: string) {
  if (!ctx.usuarioId) return { error: 'Solo una persona puede programar el daily: sale a su nombre', status: 403 as const };
  const mesa = await getMesa(ctx, mesaId);
  if (!mesa) return { error: 'Mesa no encontrada', status: 404 as const };
  if (!llevaMesa({ id: ctx.usuarioId, rol: auth.rol }, mesa, await listClientes(ctx)))
    return { error: `Solo quien lleva ${mesa.nombre} puede programar su apertura`, status: 403 as const };
  return { mesa, yo: ctx.usuarioId };
}

/** Deja la apertura de hoy o del siguiente día hábil para que salga sola a una hora, a nombre de quien la programa. */
semanas.put(
  '/daily/programacion',
  requireScope('write:actas'),
  zValidator(
    'json',
    z.object({ mesa_id: z.string().uuid(), dia: DIA, hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora no válida') }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const r = await mesaParaProgramar(ctx, c.get('auth'), b.mesa_id);
    if ('error' in r) return c.json({ error: r.error }, r.status);
    const d = await diaPedido(ctx, b.dia, 'apertura');
    if ('error' in d) return c.json(d, 422);
    if (d.dia === hoyLocal() && b.hora <= horaLocal(new Date().toISOString()))
      return c.json({ error: 'Esa hora ya pasó. Elige una más tarde o publícala ahora.' }, 422);
    if (!(await leerCredencialesPersona(r.yo)))
      return c.json({ error: 'La apertura sale a tu nombre: conecta primero tu cuenta en «Mi Basecamp».' }, 422);
    const publicadas = await listPublicacionesDaily(ctx, r.mesa.id, inicioDiaLocal(d.dia));
    if (publicadas.some((x) => x.accion === 'publicar_daily_apertura' && diaDePublicacion(x) === d.dia))
      return c.json({ error: 'Esa apertura ya se publicó.' }, 409);
    if (!(await guardarProgramacion(ctx, r.yo, r.mesa.id, d.dia, b.hora)))
      return c.json({ error: 'Esa apertura ya está saliendo o ya salió: no se puede cambiar.' }, 409);
    await audit(ctx, { accion: 'programar_daily', entidad: 'mesa', entidad_id: r.mesa.id, detalle: { fecha: d.dia, hora: b.hora } });
    return c.json({ ok: true });
  },
);

semanas.delete(
  '/daily/programacion',
  requireScope('write:actas'),
  zValidator('json', z.object({ mesa_id: z.string().uuid(), dia: DIA })),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const r = await mesaParaProgramar(ctx, c.get('auth'), b.mesa_id);
    if ('error' in r) return c.json({ error: r.error }, r.status);
    if (!(await cancelarProgramacion(ctx, r.yo, r.mesa.id, b.dia)))
      return c.json({ error: 'No hay nada programado que cancelar, o ya está saliendo.' }, 409);
    await audit(ctx, { accion: 'cancelar_daily_programado', entidad: 'mesa', entidad_id: r.mesa.id, detalle: { fecha: b.dia } });
    return c.json({ ok: true });
  },
);

/** El mensaje real antes de publicar, con lo que conviene saber. Un solo clic después. */
semanas.post(
  '/daily/vista-previa',
  requireScope('write:actas'),
  zValidator(
    'json',
    z.object({
      mesa_id: z.string().uuid(),
      tipo: TIPO_DAILY,
      notas: z.array(z.string()).default([]),
      narrativa: z.string().max(4000).optional(),
      dia: DIA.optional(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const auth = c.get('auth');
    const b = c.req.valid('json');
    const mesa = await getMesa(ctx, b.mesa_id);
    if (!mesa) return c.json({ error: 'Mesa no encontrada' }, 404);
    const d = await diaPedido(ctx, b.dia, b.tipo);
    if ('error' in d) return c.json(d, 422);
    const { dia } = d;
    const quien = auth.nombre ?? 'BackIO';
    try {
      const { m, previas, agregado } = await armarDailyCompartido(ctx, mesa, { ...b, dia, quien });
      if (previas.length) {
        return c.json({
          modo: 'agregar',
          asunto: tituloDaily(m, mesa),
          html: agregado.vacio ? '' : cuerpoAgregado(agregado, b.tipo, quien),
          nada_nuevo: agregado.vacio,
          avisos: [],
          avisados: null,
          hora_publicada: horaLocal(previas[previas.length - 1]!.created_at),
        });
      }
      const [avisos, estado, avisados] = await Promise.all([
        avisosDelDaily(ctx, auth, mesa, b.tipo, m.hoy.length, dia),
        estadoDaily(ctx, mesa, b.tipo, dia),
        personasDelProyectoDaily(ctx, mesa),
      ]);
      // Cierre: lo elegido que vencía ese día (o antes) y no se cerró, para darle nueva fecha con motivo sin salir de aquí
      // (pedido del 27/11). Lo que se entrega otro día no aparece: va como «en curso».
      const pendientes = b.tipo === 'cierre' ? m.hoy.filter((i) => i.id && i.fecha && i.fecha <= dia) : [];
      const datos = new Map(
        (
          await fechasDeReprogramacion(
            ctx,
            pendientes.map((i) => i.id!),
          )
        ).map((r) => [r.id, r]),
      );
      return c.json({
        modo: 'publicar',
        asunto: tituloDaily(m, mesa),
        html: cuerpoDaily(m),
        nada_nuevo: false,
        avisos: [...avisos, ...faltanEnDaily(estado.personas, ctx.usuarioId, cuandoEs(dia))],
        avisados,
        pendientes_hoy: pendientes.map((i) => ({
          id: i.id!,
          titulo: i.titulo,
          cliente: i.cliente,
          owner: i.owner,
          fecha_actual: i.fecha,
          fecha_original: datos.get(i.id!)?.fecha_entrega_original ?? i.fecha,
          veces: datos.get(i.id!)?.veces_reprogramado ?? 0,
        })),
      });
    } catch (err) {
      if (err instanceof DailySinResponsable) return c.json({ error: err.message, tareas: err.tareas }, 422);
      throw err;
    }
  },
);

/**
 * Publica apertura o cierre de mesa en el board Daily. Si ya salió hoy, `agregar` suma lo nuevo como comentario en el mismo
 * mensaje; sin `agregar` responde 409, y así dos personas publicando a la vez no duplican el mensaje.
 */
semanas.post(
  '/daily/publicar',
  requireScope('write:actas'),
  zValidator(
    'json',
    z.object({
      mesa_id: z.string().uuid(),
      tipo: TIPO_DAILY,
      notas: z.array(z.string()).default([]),
      responsable: z.string().optional(),
      narrativa: z.string().max(4000).optional(),
      dia: DIA.optional(),
      agregar: z.boolean().default(false),
      // Publicar un mensaje nuevo aunque ya haya uno hoy.
      repetir: z.boolean().default(false),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const mesa = await getMesa(ctx, b.mesa_id);
    if (!mesa) return c.json({ error: 'Mesa no encontrada' }, 404);
    const { mesa_id: _mesa, dia, ...resto } = b;
    const r = await publicarDaily(ctx, mesa, { ...resto, dia: dia ?? hoyLocal(), quien: c.get('auth').nombre ?? 'BackIO' });
    if (r.ok) return c.json({ id: r.id, url: r.url, resumen: r.resumen, ...(r.agregado ? { agregado: true } : {}) });
    if (r.motivo === 'ya_publicado') return c.json({ error: r.error, ya_publicado: true, hora: r.hora }, 409);
    return c.json({ error: r.error, motivo: r.motivo, ...(r.tareas ? { tareas: r.tareas } : {}) }, 422);
  },
);
