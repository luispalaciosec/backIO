/**
 * Aperturas programadas (docs/05): cada 5 minutos se mira qué toca. La mesa que la programó decide el día y la hora; el
 * mensaje se arma al salir, con las tareas y notas de ese momento, y a nombre de quien la programó. BackIO nunca publica una
 * apertura que nadie programó, ni una vacía o vieja: en esos casos avisa por la campana.
 */
import type { Mesa, Usuario } from '@backio/shared';
import { diaLegible, hoyLocal, inicioDiaLocal, nombrePersona } from '@backio/shared';
import { type DbCtx, serviceClient } from '../db/client';
import { listBacklog } from '../db/requerimientos';
import { listUsuarios } from '../db/usuarios';
import { alcanceMesa, getMesa } from '../db/mesas';
import { leerCredencialesPersona } from '../db/credenciales';
import { listPublicacionesDaily } from '../db/evolutivo';
import { listPorSalir, marcar, reservar, type Programacion } from '../db/daily_programacion';
import { diaDePublicacion } from '../evolutivo';
import { notificar } from '../notificaciones';
import { log } from '../logger';
import { seccionesDaily, sinResponsable } from './daily';
import { publicarDaily } from './publicar_daily';

/** Cuánto se insiste después de la hora programada. */
const MINUTOS_DE_ESPERA = 60;
/** Una fila «publicando» más tiempo que esto es de un proceso que se cortó: no se sabe si el mensaje salió. */
const MINUTOS_SALIENDO = 10;

export interface SituacionProgramada {
  publicada: boolean;
  elegidas: number;
  sinResponsable: number;
  /** ¿Sigue activa quien la programó? */
  activa: boolean;
  /** ¿Tiene conectado su Basecamp? */
  conectada: boolean;
}
export type Accion = 'esperar' | 'publicar' | 'dar_por_hecha' | 'avisar_y_esperar' | 'vencer' | 'revisar';

const salida = (p: Pick<Programacion, 'fecha' | 'hora'>) =>
  Date.parse(inicioDiaLocal(p.fecha)) + (Number(p.hora.slice(0, 2)) * 60 + Number(p.hora.slice(3, 5))) * 60_000;

/** La decisión, sin efectos: se prueba sola. */
export function queHacer(p: Programacion, ahora: Date, e: SituacionProgramada): Accion {
  if (e.publicada) return 'dar_por_hecha';
  if (p.estado === 'publicando') return ahora.getTime() - Date.parse(p.updated_at) > MINUTOS_SALIENDO * 60_000 ? 'revisar' : 'esperar';
  const pasados = (ahora.getTime() - salida(p)) / 60_000;
  if (pasados < 0) return 'esperar';
  if (!e.activa || pasados > MINUTOS_DE_ESPERA) return 'vencer';
  if (!e.elegidas || e.sinResponsable || !e.conectada) return 'avisar_y_esperar';
  return 'publicar';
}

/** Qué falta, en palabras de quien lo puede arreglar. */
function queFalta(e: SituacionProgramada): string | null {
  if (!e.activa) return 'Quien la programó ya no está activo en BackIO.';
  if (!e.elegidas) return 'No hay ninguna tarea elegida para ese día.';
  if (e.sinResponsable) return `Hay ${e.sinResponsable} ${e.sinResponsable === 1 ? 'tarea' : 'tareas'} sin responsable.`;
  if (!e.conectada) return 'Quien la programó no tiene conectado su Basecamp.';
  return null;
}

/** A quien la programó y al líder de la mesa; si ninguno sigue activo, a operaciones y gerencia: no se calla. */
async function avisar(ctx: DbCtx, mesa: Mesa, p: Programacion, personas: Usuario[], titulo: string, cuerpo: string): Promise<void> {
  const activas = personas.filter((u) => u.activo);
  const suyos = activas.filter((u) => u.id === p.programada_por || u.id === mesa.lider_id);
  const destino = (suyos.length ? suyos : activas.filter((u) => u.rol === 'operaciones' || u.rol === 'gerencia')).map((u) => u.id);
  if (!destino.length) return;
  await notificar(
    ctx,
    { tipo: 'daily_programado', titulo, cuerpo, ruta: `/daily?mesa=${mesa.id}&dia=${p.fecha}` },
    { usuarioIds: destino },
    { soloCampana: true },
  );
}

async function situacion(ctx: DbCtx, mesa: Mesa, p: Programacion, persona: Usuario | undefined): Promise<SituacionProgramada> {
  const [publicaciones, credenciales, alcance] = await Promise.all([
    listPublicacionesDaily(ctx, mesa.id, inicioDiaLocal(p.fecha)),
    leerCredencialesPersona(p.programada_por),
    alcanceMesa(ctx, mesa.id, { sinPrueba: true }),
  ]);
  const activos = await listBacklog(ctx, { solo_activos: true, mesa: alcance, dia: p.fecha });
  const s = await seccionesDaily(ctx, activos, { dia: p.fecha });
  return {
    publicada: publicaciones.some((x) => x.accion === 'publicar_daily_apertura' && diaDePublicacion(x) === p.fecha),
    elegidas: s.hoy.length,
    sinResponsable: sinResponsable(s).length,
    activa: !!persona?.activo,
    conectada: !!credenciales,
  };
}

async function atender(ctx: DbCtx, p: Programacion, personas: Usuario[], ahora: Date): Promise<string> {
  // Lo que aún no llega a su hora no se mira: la mayoría de las pasadas no hacen nada.
  if (p.estado === 'programada' && ahora.getTime() < salida(p)) return 'esperar';
  const mesa = await getMesa(ctx, p.mesa_id);
  if (!mesa) return 'sin mesa';
  const persona = personas.find((u) => u.id === p.programada_por);
  const e = await situacion(ctx, mesa, p, persona);
  const accion = queHacer(p, ahora, e);
  const fila = { id: p.id, desde: p.estado };
  const cual = `La apertura del ${diaLegible(p.fecha)} de ${mesa.nombre}`;
  if (accion === 'esperar') return accion;
  if (accion === 'dar_por_hecha') {
    await marcar(ctx, fila, { estado: 'publicada', detalle: null });
    return accion;
  }
  if (accion === 'revisar') {
    const detalle = 'No se sabe si el mensaje llegó a Basecamp. Revisa el tablero antes de publicarla.';
    await marcar(ctx, fila, { estado: 'revisar', detalle });
    await avisar(ctx, mesa, p, personas, `${cual}: revisa si salió`, detalle);
    return accion;
  }
  if (accion === 'vencer') {
    const detalle = queFalta(e) ?? p.detalle ?? 'Pasó más de una hora de la programada.';
    await marcar(ctx, fila, { estado: 'vencida', detalle });
    await avisar(ctx, mesa, p, personas, `${cual} no salió`, `${detalle} Puedes publicarla con un clic.`);
    return accion;
  }
  if (accion === 'avisar_y_esperar') {
    if (p.avisada_at) return accion;
    const detalle = queFalta(e)!;
    await marcar(ctx, fila, { avisada_at: ahora.toISOString(), detalle });
    await avisar(ctx, mesa, p, personas, `${cual} está esperando`, `${detalle} Si lo corriges, sale sola; se intenta durante una hora.`);
    return accion;
  }
  if (!(await reservar(ctx, p))) return 'cambió';
  const saliendo = { id: p.id, desde: 'publicando' as const };
  const r = await publicarDaily({ ...ctx, db: serviceClient(), usuarioId: p.programada_por, origen: 'cron' }, mesa, {
    tipo: 'apertura',
    dia: p.fecha,
    quien: nombrePersona(persona!),
  }).catch((err: unknown) => {
    log.error('[daily programado] no se pudo armar', err instanceof Error ? err.message : String(err));
    return { ok: false as const, motivo: 'basecamp' as const, error: '' };
  });
  if (r.ok || r.motivo === 'ya_publicado') {
    await marcar(ctx, saliendo, { estado: 'publicada', detalle: null });
    return 'publicada';
  }
  if (r.motivo === 'incierto') {
    await marcar(ctx, saliendo, { estado: 'revisar', detalle: r.error });
    await avisar(ctx, mesa, p, personas, `${cual}: revisa si salió`, r.error);
    return 'revisar';
  }
  log.warn('[daily programado] no se publicó', r.error);
  // El texto de Basecamp queda en el registro técnico; a la persona se le dice qué pasó con palabras de BackIO.
  const detalle =
    r.motivo === 'sin_responsable'
      ? 'Hay tareas sin responsable.'
      : 'Basecamp no aceptó la publicación. Revisa tu conexión en «Mi Basecamp».';
  await marcar(ctx, saliendo, { estado: 'programada', detalle, ...(p.avisada_at ? {} : { avisada_at: ahora.toISOString() }) });
  if (!p.avisada_at) await avisar(ctx, mesa, p, personas, `${cual} está esperando`, `${detalle} Se vuelve a intentar durante una hora.`);
  return 'reintentar';
}

/** Atiende todo lo programado que ya llegó a su hora. El fallo de una mesa no detiene a las demás. */
export async function publicarProgramadas(ctx: DbCtx, ahora = new Date()): Promise<Record<string, unknown>> {
  const filas = await listPorSalir(ctx, hoyLocal(ahora));
  if (!filas.length) return {};
  const personas = await listUsuarios(ctx, { incluirInactivos: true });
  const out: Record<string, unknown> = {};
  for (const p of filas)
    out[`${p.mesa_id}|${p.fecha}`] = await atender(ctx, p, personas, ahora).catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }));
  return out;
}
