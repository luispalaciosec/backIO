/**
 * Armar y publicar el daily de un día dado (docs/05): el de hoy, la apertura del siguiente día hábil o el cierre del anterior.
 * Lo usan el botón de la pantalla y la apertura programada, con el mismo candado y la misma verificación de duplicados.
 */
import type { Mesa } from '@backio/shared';
import { anteriorHabil, diaLegible, diaLocal, horaLocal, hoyLocal, inicioDiaLocal, siguienteHabil } from '@backio/shared';
import { type DbCtx, serviceClient } from '../db/client';
import { audit } from '../db/audit';
import { listUsuarios } from '../db/usuarios';
import { listPreparacion, type TipoDaily } from '../db/daily_preparacion';
import { leerFeriados } from '../db/feriados';
import { listAgregadosDaily, listPublicacionesDaily } from '../db/evolutivo';
import { diaDePublicacion, fotoDaily, sumarCierreSemana } from '../evolutivo';
import { armarDailyMensaje, DailySinResponsable } from '../ia/daily';
import { comentarDailyEnBasecamp, cuerpoAgregado, publicarDailyEnBasecamp, type DailyMensaje } from '../mcp/publish';
import { BasecampIncierto } from '../basecamp/client';
import { avisarPublicacion } from '../avisos_push';
import { conCandado } from '../candado';
import { log } from '../logger';
import { huellaDaily, nombreDe, notasUnificadas, pendienteDeAgregar, responsablesDaily } from './daily_compartido';

/** ¿Se puede preparar o cerrar ese día? Devuelve el motivo si no. */
export function validarDia(tipo: TipoDaily, dia: string, hoy: string, feriados: readonly string[]): string | null {
  if (dia === hoy) return null;
  if (tipo === 'apertura') {
    const siguiente = siguienteHabil(hoy, feriados);
    return dia === siguiente ? null : `La apertura se prepara para hoy o para el siguiente día hábil, el ${diaLegible(siguiente, true)}.`;
  }
  const anterior = anteriorHabil(hoy, feriados);
  return dia === anterior ? null : `El cierre se hace de hoy o del día hábil anterior, el ${diaLegible(anterior, true)}.`;
}

export interface PedidoDaily {
  tipo: TipoDaily;
  dia: string;
  quien: string;
  notas?: string[];
  responsable?: string;
  narrativa?: string;
}

/** El mensaje como saldría ahora: notas de todas, responsables y lo ya publicado de ese día para saber qué falta sumar. */
export async function armarDailyCompartido(ctx: DbCtx, mesa: Mesa, p: PedidoDaily) {
  const { tipo, dia } = p;
  const inicio = inicioDiaLocal(dia);
  const [prep, usuarios, publicadas, agregados] = await Promise.all([
    listPreparacion(ctx, mesa.id, dia, tipo),
    listUsuarios(ctx, { incluirInactivos: true }),
    listPublicacionesDaily(ctx, mesa.id, inicio),
    listAgregadosDaily(ctx, mesa.id, inicio),
  ]);
  const nombre = nombreDe(usuarios);
  const m: DailyMensaje = {
    ...(await armarDailyMensaje(
      ctx,
      mesa,
      tipo,
      notasUnificadas(prep, nombre, p.notas ?? []),
      p.responsable ?? responsablesDaily(prep, nombre, p.quien),
      dia,
    )),
    narrativa: p.narrativa?.trim() || undefined,
  };
  const previas = publicadas.filter((x) => x.accion === `publicar_daily_${tipo}` && diaDePublicacion(x) === dia);
  const sumadas = agregados.filter((x) => x.accion === `agregar_daily_${tipo}` && diaDePublicacion(x) === dia);
  // Una publicación anterior a este registro no trae `ids` y su contenido se considera nuevo.
  const ya = [...previas, ...sumadas].map((x) => x.detalle);
  return { m, previas, agregado: pendienteDeAgregar(m, ya) };
}

export interface ResumenDaily {
  hoy: number;
  vencen: number;
  atrasadas: number;
  bloqueos: number;
  cambios: number;
  completadas: number;
}
export type ResultadoPublicar =
  | { ok: true; id: number; url: string; resumen: ResumenDaily; agregado?: boolean }
  | {
      ok: false;
      motivo: 'dia_invalido' | 'ya_publicado' | 'sin_responsable' | 'sin_mensaje' | 'nada_nuevo' | 'basecamp' | 'incierto';
      error: string;
      hora?: string;
      tareas?: string[];
    };

const texto = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Publica una apertura o un cierre. Uno por mesa, día y tipo: el candado ordena las llamadas simultáneas y la auditoría dice
 * si ya salió. Con `agregar`, lo nuevo va como comentario del mismo mensaje; con `repetir`, sale otro mensaje.
 */
export async function publicarDaily(
  ctx: DbCtx,
  mesa: Mesa,
  p: PedidoDaily & { agregar?: boolean; repetir?: boolean },
): Promise<ResultadoPublicar> {
  const hoy = hoyLocal();
  const { tipo, dia, quien } = p;
  const invalido = validarDia(tipo, dia, hoy, await leerFeriados(ctx.tenantId));
  if (invalido) return { ok: false, motivo: 'dia_invalido', error: invalido };
  if (dia > hoy)
    return {
      ok: false,
      motivo: 'dia_invalido',
      error: `La apertura del ${diaLegible(dia, true)} se publica ese día. Puedes dejarla programada para que salga sola.`,
    };
  return conCandado(`daily|${ctx.tenantId}|${mesa.id}|${tipo}|${dia}`, async (): Promise<ResultadoPublicar> => {
    let armado: Awaited<ReturnType<typeof armarDailyCompartido>>;
    try {
      armado = await armarDailyCompartido(ctx, mesa, p);
    } catch (err) {
      if (err instanceof DailySinResponsable) return { ok: false, motivo: 'sin_responsable', error: err.message, tareas: err.tareas };
      throw err;
    }
    const { m, previas, agregado } = armado;
    const resumen: ResumenDaily = {
      hoy: m.hoy.length,
      vencen: m.vencen.length,
      atrasadas: m.atrasadas.length,
      bloqueos: m.bloqueos.length,
      cambios: m.cambios.length,
      completadas: (m.completadas?.length ?? 0) + (m.completadas_fuera?.length ?? 0),
    };
    const ultima = previas[previas.length - 1];
    if (ultima && p.agregar) {
      const messageId = ultima.detalle.message_id;
      if (!messageId) return { ok: false, motivo: 'sin_mensaje', error: 'No se encontró el mensaje publicado para comentar en él.' };
      if (agregado.vacio) return { ok: false, motivo: 'nada_nuevo', error: 'No hay nada nuevo que agregar: todo ya salió en el mensaje.' };
      try {
        const r = await comentarDailyEnBasecamp(ctx, mesa, messageId, (men) => cuerpoAgregado(agregado, tipo, quien, men));
        await audit(ctx, {
          accion: `agregar_daily_${tipo}`,
          entidad: 'mesa',
          entidad_id: mesa.id,
          detalle: { fecha: dia, message_id: messageId, comment_id: r.id, url: r.url, ...huellaDaily(m) },
        });
        return { ok: true, ...r, agregado: true, resumen };
      } catch (err) {
        return { ok: false, motivo: 'basecamp', error: texto(err) };
      }
    }
    if (ultima && !p.repetir) {
      const hora = horaLocal(ultima.created_at);
      const cual = `${tipo === 'apertura' ? 'La apertura' : 'El cierre'}${dia === hoy ? '' : ` del ${diaLegible(dia, true)}`}`;
      const salio = diaLocal(ultima.created_at);
      const cuando = salio === hoy ? 'hoy' : `el ${diaLegible(salio, true)}`;
      return { ok: false, motivo: 'ya_publicado', error: `${cual} de ${mesa.nombre} ya se publicó ${cuando} a las ${hora}.`, hora };
    }
    try {
      const r = await publicarDailyEnBasecamp(ctx, mesa, m);
      await audit(ctx, {
        accion: `publicar_daily_${tipo}`,
        entidad: 'mesa',
        entidad_id: mesa.id,
        detalle: { fecha: dia, message_id: r.id, url: r.url, ...huellaDaily(m) },
      });
      // Aviso al equipo de la mesa (campana y push, docs/24); en segundo plano.
      void avisarPublicacion(ctx, mesa, tipo, dia === hoy ? undefined : diaLegible(dia));
      // Evolutivo: el cierre publicado deja la foto del día (no bloquea la respuesta si falla).
      if (tipo === 'cierre') {
        const servicio = { ...ctx, db: serviceClient() };
        await fotoDaily(servicio, mesa, dia, 'cierre')
          .then(() => (dia < hoy ? sumarCierreSemana(servicio, mesa.id, dia) : undefined))
          .catch((e: Error) => log.error('[evolutivo] foto del cierre', e.message));
      }
      return { ok: true, ...r, resumen };
    } catch (err) {
      return { ok: false, motivo: err instanceof BasecampIncierto ? 'incierto' : 'basecamp', error: texto(err) };
    }
  });
}
