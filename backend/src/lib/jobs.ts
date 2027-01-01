/**
 * Jobs programados en una sola tabla declarativa (auditoría 10/10, B10). La recorren el scheduler interno
 * (lib/scheduler.ts) y los disparadores externos (/api/cron).
 *
 * Antes cada job de calendario corría solo si el tick caía en su minuto exacto: un despliegue o reinicio a esa hora
 * lo perdía, y con dos réplicas corría dos veces. Ahora un job corre si «ahora ≥ objetivo» dentro de una tolerancia
 * y su ventana (día, semana, mes o tramo de intervalo) no figura en cron_runs; la fila única hace de candado.
 */
import { revisarCuentas } from './cuentas/avisos';
import { prepararSemana, recordarSemana } from './novedades/service';
import { ZONA, hoyLocal, mesLegible, sumarDias } from '@backio/shared';
import type { DbCtx } from './db/client';
import { serviceClient } from './db';
import { clientesConBasecamp, cerrarVentana, limpiarCronRuns, reclamarVentana, tenantsActivos } from './db/cron_runs';
import { reconcileTenant } from './basecamp/reconcile';
import { recalcularSenales } from './rituals/service';
import { ensureSemana } from './db/semanas';
import { notificar, procesarPendientes } from './notificaciones';
import { correoAgenda, temaAgenda } from './rituals/signals';
import { iaDisponible } from './ia';
import { generarInformeMensual } from './ia/informe';
import { listMesas } from './db/mesas';
import { procesarRecurrencias } from './recurrencias';
import { importarBasecampCliente } from './basecamp/importar';
import { sincronizarHoras } from './horas';
import { sincronizarReuniones } from './reuniones';
import { congelarPeriodo, trimestreDe } from './kpis';
import { fotoDaily, fotoWeekly } from './evolutivo';
import { vigilar } from './vigia';
import { fotoSaludClientes } from './salud_clientes';
import { recordarDaily } from './rituals/daily_compartido';
import { publicarProgramadas } from './rituals/daily_programado';
import { avisarRiesgoSemana } from './carga';
import { miDia, resumenMiDia } from './mi_dia';
import { listClientes } from './db/clientes';
import { usuariosParaMiDia } from './db/usuarios';
import { log } from './logger';
import { avisarKpisListos, avisarSinHoras } from './avisos_push';

/** Instante en hora de Guayaquil. dia: 0 domingo … 6 sábado. clave: YYYY-MM-DD. */
export interface Momento {
  dia: number;
  hora: number;
  minuto: number;
  clave: string;
  ms: number;
}

const formatoMomento = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function momentoLocal(d: Date = new Date()): Momento {
  const p = Object.fromEntries(formatoMomento.formatToParts(d).map((x) => [x.type, x.value]));
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    dia: dias[p.weekday ?? 'Mon'] ?? 1,
    hora: Number(p.hour),
    minuto: Number(p.minute),
    clave: `${p.year}-${p.month}-${p.day}`,
    ms: d.getTime(),
  };
}

/** Mes anterior (YYYY-MM) a una fecha YYYY-MM-DD. */
export function mesAnterior(clave: string): string {
  const [y, m] = clave.split('-').map(Number);
  const prev = new Date(Date.UTC(y!, (m ?? 1) - 2, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Devuelve la clave de la ventana si el job toca ahora, o null. */
type Ventana = (m: Momento) => string | null;

/**
 * Hora fija: toca desde hh:mm hasta hh:mm + tolerancia (minutos), en los días que pase el filtro. La tolerancia
 * recupera un tick perdido por un despliegue sin disparar, en el primer arranque, jobs de días o meses anteriores.
 */
export function aLas(hora: number, minuto: number, opts: { tolerancia?: number; cuando?: (m: Momento) => boolean } = {}): Ventana {
  const tolerancia = opts.tolerancia ?? 120;
  return (m) => {
    if (opts.cuando && !opts.cuando(m)) return null;
    const pasados = m.hora * 60 + m.minuto - (hora * 60 + minuto);
    return pasados >= 0 && pasados < tolerancia ? m.clave : null;
  };
}

/** Intervalo: una ventana por tramo de `minutos` (p. ej. cada 30 min). */
export function cada(minutos: number): Ventana {
  return (m) => `t${Math.floor(m.ms / (minutos * 60_000))}`;
}

const esLaborable = (m: Momento) => m.dia >= 1 && m.dia <= 5;
const esDomingo = (m: Momento) => m.dia === 0;
const esLunes = (m: Momento) => m.dia === 1;
const esPrimeroDeMes = (m: Momento) => m.clave.endsWith('-01');
/** Primer día del correo «Mi día» (docs/22). */
export const MI_DIA_DESDE = '2026-11-02';

const ctxCron = (tenantId: string): DbCtx => ({ db: serviceClient(), tenantId, usuarioId: null, origen: 'cron' });

/** Corre fn por tenant; el fallo de uno no detiene al resto y queda en el resultado. */
async function porTenant(fn: (ctx: DbCtx) => Promise<unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const t of await tenantsActivos()) {
    try {
      out[t] = await fn(ctxCron(t));
    } catch (err) {
      out[t] = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return out;
}

async function porMesaActiva(ctx: DbCtx, fn: (mesa: Awaited<ReturnType<typeof listMesas>>[number]) => Promise<unknown>) {
  const out: Record<string, unknown> = {};
  for (const mesa of (await listMesas(ctx)).filter((x) => x.activa)) {
    try {
      out[mesa.nombre] = (await fn(mesa)) ?? 'ok';
    } catch (err) {
      out[mesa.nombre] = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return out;
}

export interface Job {
  nombre: string;
  descripcion: string;
  ventana: Ventana;
  /** Solo en los jobs de intervalo: cada cuántos minutos corre (lo usa el vigía para saber si se atrasó). */
  intervaloMin?: number;
  /** false: corre en cada tick sin registro en cron_runs (p. ej. reintento de notificaciones, idempotente). */
  registrar?: boolean;
  /** Si devuelve false, el job no aplica ahora (p. ej. sin clave de IA) y no consume la ventana. */
  habilitado?: () => boolean;
  ejecutar: (m: Momento) => Promise<unknown>;
}

export const JOBS: Job[] = [
  {
    nombre: 'notificaciones',
    // Cada correo sale al crearse; esto solo reintenta los que fallaron. Cada 5 min (antes cada minuto: 1.440
    // consultas al día para casi siempre no encontrar nada).
    descripcion: 'Reintento de correos pendientes, cada 5 min',
    ventana: cada(5),
    registrar: false,
    ejecutar: () => procesarPendientes(),
  },
  {
    nombre: 'reconcile',
    descripcion: 'Reconciliación con Basecamp, cada 30 min',
    ventana: cada(30),
    intervaloMin: 30,
    ejecutar: () => porTenant((ctx) => reconcileTenant(ctx)),
  },
  {
    // Red de seguridad del webhook todo_created: to-dos nuevos, renombres, movimientos, responsables y eliminados.
    // Basecamp es origen aceptado (23/09/2026): lo creado a mano entra solo.
    nombre: 'estructura',
    // Cada 30 min desde el 18/11/2026 (antes 15): el webhook trae los cambios al instante y esto era la mayor carga
    // de la base (lee las tareas y proyectos de cada cliente en cada pasada).
    descripcion: 'Estructura de Basecamp, cada 30 min',
    ventana: cada(30),
    intervaloMin: 30,
    ejecutar: () =>
      porTenant(async (ctx) => {
        const out: Record<string, unknown> = {};
        for (const c of await clientesConBasecamp(ctx.tenantId))
          out[c.nombre] = await importarBasecampCliente(ctx, c.id).catch((e: Error) => ({ error: e.message }));
        return out;
      }),
  },
  {
    // Avisa a quien tiene tareas en curso y no puso horas hoy en el timesheet (pedido de Luis, 29/11; docs/24).
    nombre: 'sin_horas',
    descripcion: 'Aviso de «no has puesto horas hoy», lunes a viernes 17:30',
    ventana: aLas(17, 30, { cuando: esLaborable }),
    ejecutar: () => porTenant((ctx) => avisarSinHoras(ctx)),
  },
  {
    nombre: 'horas',
    descripcion: 'Horas de Basecamp, cada 6 h',
    ventana: cada(360),
    intervaloMin: 360,
    ejecutar: () => porTenant((ctx) => sincronizarHoras(ctx)),
  },
  {
    // Reuniones y visitas de los eventos de Basecamp (y de Google en la fase 2): restan capacidad y cuentan en la
    // rentabilidad. Solo horarios: nunca títulos (docs/23).
    nombre: 'reuniones',
    descripcion: 'Reuniones y visitas de los calendarios, cada 2 h',
    ventana: cada(120),
    intervaloMin: 120,
    ejecutar: () => porTenant((ctx) => sincronizarReuniones(ctx)),
  },
  {
    nombre: 'limpieza',
    descripcion: 'Contadores de límites y registro de jobs viejos, diario 03:30',
    ventana: aLas(3, 30),
    ejecutar: async () => {
      await serviceClient().rpc('limites_limpiar');
      await limpiarCronRuns();
    },
  },
  {
    nombre: 'informe_mensual',
    descripcion: 'Informe ejecutivo del mes anterior por mesa (solo se redacta; Operaciones lo publica), día 1 08:00',
    ventana: aLas(8, 0, { cuando: esPrimeroDeMes }),
    habilitado: iaDisponible,
    ejecutar: (m) => {
      const mes = mesAnterior(m.clave);
      return porTenant((ctx) =>
        porMesaActiva(ctx, async (mesa) => {
          await generarInformeMensual(ctx, mesa.id, mes);
          await notificar(
            { tenantId: ctx.tenantId },
            {
              tipo: 'informe_mensual',
              titulo: `Informe de ${mesLegible(mes)} listo para revisar: ${mesa.nombre}`,
              cuerpo: 'BackIO redactó el informe ejecutivo del mes. Revísalo y publícalo en Basecamp desde Informes.',
              ruta: '/informes',
            },
            { roles: ['operaciones', 'admin'] },
          );
        }),
      );
    },
  },
  {
    nombre: 'recurrencias',
    descripcion: 'Fees recurrentes (genera el mes siguiente cuando llega el día configurado), diario 08:05',
    ventana: aLas(8, 5),
    ejecutar: () => porTenant((ctx) => procesarRecurrencias(ctx)),
  },
  {
    nombre: 'kpis_congelar',
    descripcion: 'Congela los KPIs automáticos del mes (y trimestre) anterior sin pisar ajustes, día 1 08:10',
    ventana: aLas(8, 10, { cuando: esPrimeroDeMes }),
    ejecutar: (m) => {
      const mes = mesAnterior(m.clave);
      const mesActual = Number(m.clave.slice(5, 7));
      const periodos = [mes, ...(mesActual % 3 === 1 ? [trimestreDe(mes)] : [])];
      return porTenant(async (ctx) => {
        const out: Record<string, number> = {};
        for (const p of periodos) out[p] = await congelarPeriodo(ctx, p);
        // Aviso a cada persona: campana y push (docs/24). Si el día 1 cae en fin de semana, solo campana.
        await avisarKpisListos(ctx, mesLegible(mes));
        return out;
      });
    },
  },
  {
    // El día completo, recién terminado: suma lo que se cerró después de publicar el cierre y cubre los días sin cierre. Un
    // fin de semana o feriado no deja foto (fotoDaily).
    nombre: 'foto_daily',
    descripcion: 'Evolutivo: foto del día que terminó, de cada mesa, 00:10',
    ventana: aLas(0, 10),
    ejecutar: (m) =>
      porTenant((ctx) =>
        porMesaActiva(ctx, (mesa) => fotoDaily(ctx, mesa, sumarDias(m.clave, -1), 'cron').then((f) => (f ? 'ok' : 'no hábil'))),
      ),
  },
  {
    nombre: 'foto_semana',
    descripcion: 'Evolutivo: foto de la semana que cierra, domingo 17:55 (antes de las señales)',
    ventana: aLas(17, 55, { cuando: esDomingo }),
    ejecutar: (m) => porTenant((ctx) => fotoWeekly(ctx, m.clave)),
  },
  {
    nombre: 'senales',
    descripcion: 'Señales y agenda del weekly, domingo 18:00',
    ventana: aLas(18, 0, { cuando: esDomingo }),
    ejecutar: () =>
      porTenant(async (ctx) => {
        // El domingo pertenece a la semana que termina: las señales son para la que empieza el lunes (28/10/2026; antes
        // quedaban guardadas en la semana que se cerraba y el weekly del lunes abría sin señales).
        const lunes = await ensureSemana(ctx, sumarDias(hoyLocal(), 1));
        const todas = await recalcularSenales(ctx, lunes.id);
        // El correo trae solo lo que falta atender, y dice cuántas quedan fuera de las 15 que muestra.
        const s = todas.filter((x) => !x.atendida);
        const criticas = s.filter((x) => x.severidad === 'critica');
        const lineas = s.slice(0, 15).map((x) => `• [${x.severidad.toUpperCase()}] ${x.titulo} → ${temaAgenda(x.tipo)}`);
        if (s.length > 15) lineas.push(`… y ${s.length - 15} más en BackIO → Weekly.`);
        await notificar(
          { tenantId: ctx.tenantId },
          {
            tipo: 'agenda_weekly',
            titulo: criticas.length
              ? `Agenda del weekly: ${criticas.length} ${criticas.length === 1 ? 'crítica' : 'críticas'} de ${s.length} señales`
              : `Agenda del weekly: ${s.length} ${s.length === 1 ? 'señal' : 'señales'} por atender`,
            cuerpo: lineas.length ? lineas.join('\n') : 'Sin señales por atender esta semana.',
            ruta: '/weekly',
            correo: s.length ? correoAgenda(s) : undefined,
          },
          { roles: ['operaciones', 'admin'] },
        );
        return s.length;
      }),
  },
  {
    // Foto diaria del color de cada cliente y aviso a su ejecutiva y al líder de la mesa si cambió (docs/22).
    nombre: 'salud_clientes',
    descripcion: 'Salud de los clientes y aviso si cambia de color, L-V 07:30',
    ventana: aLas(7, 30, { cuando: esLaborable }),
    ejecutar: () => porTenant((ctx) => fotoSaludClientes(ctx)),
  },
  {
    // Riesgo de la semana (docs/05): tareas que no entran en la capacidad de su responsable; aviso al líder de la mesa
    // y a la ejecutiva de la cuenta para repartir, recortar o avisar al cliente a tiempo.
    nombre: 'riesgo_semana',
    descripcion: 'Tareas en riesgo de la semana y aviso a líderes y ejecutivas, lunes 07:35',
    ventana: aLas(7, 35, { cuando: esLunes }),
    ejecutar: () => porTenant((ctx) => avisarRiesgoSemana(ctx)),
  },
  {
    // Cuentas al día (docs/25): abre la factura pendiente del mes y avisa los cobros en riesgo, un aviso por nivel.
    nombre: 'cuentas_al_dia',
    descripcion: 'Facturas del mes por abrir y aviso de cobros en riesgo, L-V 08:15',
    ventana: aLas(8, 15, { cuando: esLaborable }),
    ejecutar: () => porTenant((ctx) => revisarCuentas(ctx)),
  },
  {
    // Novedades para el cliente (docs/26): un borrador por empresa activa. Nada sale sin que una persona lo apruebe.
    nombre: 'novedades',
    descripcion: 'Borrador de novedades para el cliente, el último día hábil de la semana 08:00',
    ventana: aLas(8, 0, { cuando: esLaborable }),
    ejecutar: (m) => porTenant((ctx) => prepararSemana(ctx, m.clave)),
  },
  {
    nombre: 'novedades_recordatorio',
    descripcion: 'Recuerda por la campana las novedades sin enviar, el último día hábil de la semana 15:00',
    ventana: aLas(15, 0, { cuando: esLaborable }),
    ejecutar: (m) => porTenant((ctx) => recordarSemana(ctx, m.clave)),
  },
  {
    // «Mi día» (docs/22): un correo por persona con lo suyo de hoy; quien lo desactivó lo recibe solo en la campana.
    nombre: 'mi_dia',
    descripcion: 'Mi día por correo a cada persona con tareas, L-V 07:45',
    // Empieza el lunes 2/11/2026, para que el equipo esté avisado antes del primer correo.
    ventana: aLas(7, 45, { cuando: (m) => esLaborable(m) && m.clave >= MI_DIA_DESDE }),
    ejecutar: () =>
      porTenant(async (ctx) => {
        const usuarios = await usuariosParaMiDia(ctx.tenantId);
        const clientes = new Map((await listClientes(ctx, { incluirInactivos: true })).map((c) => [c.id, c.nombre]));
        let correo = 0,
          campana = 0;
        for (const u of usuarios) {
          const r = resumenMiDia(await miDia(ctx, u.id), (id) => clientes.get(id) ?? '', { nombre: u.nombre });
          if (!r) continue;
          await notificar(ctx, { tipo: 'mi_dia', ...r, ruta: '/mi-dia' }, { usuarioIds: [u.id] }, { soloCampana: !u.avisos_mi_dia });
          if (u.avisos_mi_dia) correo += 1;
          else campana += 1;
        }
        return { correo, campana };
      }),
  },
  {
    // Aperturas que alguien dejó programadas (docs/05). Si a la hora falta algo, avisa e insiste durante 60 minutos.
    nombre: 'daily_programado',
    descripcion: 'Publica las aperturas programadas que ya llegaron a su hora, cada 5 min',
    ventana: cada(5),
    intervaloMin: 5,
    ejecutar: () => porTenant((ctx) => publicarProgramadas(ctx)),
  },
  {
    nombre: 'daily_recordatorio_apertura',
    descripcion: 'Recuerda por la campana la apertura que no se ha publicado, L-V 11:30',
    ventana: aLas(11, 30, { cuando: esLaborable }),
    ejecutar: () => porTenant((ctx) => recordarDaily(ctx, 'apertura')),
  },
  {
    nombre: 'daily_recordatorio_cierre',
    // A la mañana siguiente (23/12/2026; antes a las 18:00): el cierre se puede hacer hasta el final del siguiente día hábil.
    descripcion: 'Recuerda por la campana el cierre del día hábil anterior que no se ha publicado, L-V 09:30',
    ventana: aLas(9, 30, { cuando: esLaborable }),
    ejecutar: () => porTenant((ctx) => recordarDaily(ctx, 'cierre')),
  },
  {
    // Avisa (Sentry + correo a admin, una vez por problema) si un job de hora fija no corrió en su ventana o si uno
    // de intervalo lleva demasiado sin correr. Ver lib/vigia.ts.
    nombre: 'vigia',
    descripcion: 'Revisa que los demás jobs hayan corrido, cada hora',
    ventana: cada(60),
    ejecutar: (m) => vigilar(JOBS, m.ms),
  },
];

export const jobPorNombre = (nombre: string): Job | undefined => JOBS.find((j) => j.nombre === nombre);

/** Resumen corto para el registro: si algún tenant o mesa falló, ok = false. */
function resumir(resultado: unknown): { ok: boolean; detalle: string } {
  const texto = JSON.stringify(resultado ?? null) ?? 'null';
  return { ok: !texto.includes('"error"'), detalle: texto };
}

/**
 * Ejecuta un job si le toca (o siempre, con `manual`). Devuelve null si no tocaba o ya se había ejecutado.
 * Los errores no salen de aquí: quedan en cron_runs y en el log.
 */
export async function ejecutarJob(
  job: Job,
  m: Momento,
  opts: { manual?: boolean } = {},
): Promise<{ ventana: string; resultado: unknown } | null> {
  if (job.habilitado && !job.habilitado()) return null;
  const ventana = opts.manual ? `manual:${new Date(m.ms).toISOString()}` : job.ventana(m);
  if (!ventana) return null;
  if (job.registrar !== false && !(await reclamarVentana(job.nombre, ventana))) return null;
  try {
    const resultado = await job.ejecutar(m);
    if (job.registrar !== false) {
      const r = resumir(resultado);
      await cerrarVentana(job.nombre, ventana, r.ok, r.detalle);
      if (!r.ok) log.error(`[jobs] ${job.nombre} ${ventana} con errores`, r.detalle.slice(0, 500));
    }
    return { ventana, resultado };
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : String(err);
    log.error(`[jobs] ${job.nombre} ${ventana} falló`, mensaje);
    if (job.registrar !== false) await cerrarVentana(job.nombre, ventana, false, mensaje);
    return { ventana, resultado: { error: mensaje } };
  }
}
