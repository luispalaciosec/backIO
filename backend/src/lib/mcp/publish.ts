/**
 * Publicación en Basecamp. Las mesas trabajan con Message Boards ("Daily (apertura/cierre)" y
 * "Weekly (Status Semanal)"): Plan Operativo y Acta de Cierre van como MENSAJE en el board Weekly de la
 * mesa, con el título que el equipo ya usa. Apertura y cierre van al board Daily.
 * Sin mesa (documento de toda la agencia) se usa tenants.config.basecamp_docs_project_id como Doc.
 */
import type { Acta, Mesa } from '@backio/shared';
import type { DbCtx } from '../db/client';
import { DbError } from '../db/client';
import {
  basecampDocsProjectId,
  guardarBasecampDocActa,
  liberarReservaActa,
  marcarPublicacionSemana,
  reservarActaParaPublicar,
} from '../db/actas_publicacion';
import { BasecampClient } from '../basecamp/client';
import { getMesa } from '../db/mesas';
import { getSemana } from '../db/semanas';
import { listUsuarios } from '../db/usuarios';
import { log } from '../logger';
import { horaLocal, semaforo } from '@backio/shared';
import type { AcumuladoSemana } from '../rituals/acumulado';

const fmtFecha = (iso: string) => iso.slice(0, 10);
const fmtCorta = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)}/${m}/${y}`;
};

export function tituloWeekly(acta: Acta, semana: { numero_iso: number; fecha_inicio: string; fecha_fin: string }): string {
  if (acta.tipo === 'informe_mensual')
    return `${fmtFecha(semana.fecha_fin)} || ${acta.markdown.split('\n')[0]?.replace(/^#\s*/, '') ?? 'Informe mensual'}`;
  return acta.tipo === 'plan_operativo'
    ? `${fmtFecha(semana.fecha_inicio)} || Status Semanal Operativo - Semana ${semana.numero_iso}`
    : `${fmtFecha(semana.fecha_fin)} || Acta de Cierre - Semana ${semana.numero_iso}`;
}

/**
 * Publica un acta una sola vez. El acta se «reserva» con un update condicional antes de llamar a Basecamp: dos
 * llamadas simultáneas (REST o MCP) ya no publican dos mensajes (auditoría 10/10, S7). Si Basecamp falla, se libera.
 */
export async function publicarActaEnBasecamp(ctx: DbCtx, acta: Acta): Promise<{ acta_id: string; basecamp_doc_id: number; url: string }> {
  // A nombre de quien publica (su cuenta de Basecamp); se pide antes de reservar el acta (migración 33).
  const bc = await BasecampClient.forActor(ctx);
  const reservado = new Date().toISOString();
  const claim = await reservarActaParaPublicar(ctx, acta.id, reservado);
  if (!claim?.length) throw new DbError('El acta ya fue publicada', 409);
  try {
    return await publicarReservada(ctx, acta, bc);
  } catch (err) {
    await liberarReservaActa(ctx, acta.id, reservado);
    throw err;
  }
}

async function publicarReservada(
  ctx: DbCtx,
  acta: Acta,
  bc: BasecampClient,
): Promise<{ acta_id: string; basecamp_doc_id: number; url: string }> {
  const html = markdownBasico(acta.markdown);
  let doc: { id: number; app_url: string };

  if (acta.mesa_id) {
    const mesa = await getMesa(ctx, acta.mesa_id);
    if (!mesa?.basecamp_project_id) throw new Error(`La mesa ${mesa?.nombre ?? acta.mesa_id} no tiene proyecto Basecamp configurado`);
    if (!mesa.basecamp_board_weekly_id)
      throw new Error(`La mesa ${mesa.nombre} no tiene board Weekly configurado (Admin → Mesas → Detectar boards)`);
    const semana = await getSemana(ctx, acta.semana_id);
    if (!semana) throw new Error('Semana no encontrada');
    doc = await bc.createMessage(mesa.basecamp_project_id, mesa.basecamp_board_weekly_id, {
      subject: tituloWeekly(acta, semana),
      content: html,
    });
  } else {
    const projectId = await basecampDocsProjectId(ctx);
    if (!projectId) throw new Error('El acta no es de una mesa y falta tenants.config.basecamp_docs_project_id');
    const dock = await bc.getDock(projectId);
    const vault = dock.find((d) => d.name === 'vault');
    if (!vault) throw new Error('El proyecto de actas no tiene Docs & Files habilitado');
    const titulo = `${acta.tipo === 'plan_operativo' ? 'Plan Operativo' : acta.tipo === 'cierre' ? 'Acta de Cierre' : 'Informe mensual'} · ${acta.markdown.split('\n')[0]?.replace(/^#\s*/, '') ?? acta.id}`;
    doc = await bc.createDocument(projectId, vault.id, { title: titulo, content: html });
  }

  await guardarBasecampDocActa(ctx, acta.id, doc.id);
  if (acta.tipo !== 'informe_mensual') {
    const ahora = new Date().toISOString();
    await marcarPublicacionSemana(
      ctx,
      acta.semana_id,
      acta.tipo === 'plan_operativo' ? { plan_publicado_at: ahora } : { acta_publicada_at: ahora },
    );
  }
  return { acta_id: acta.id, basecamp_doc_id: doc.id, url: doc.app_url };
}

/** Línea del daily: título enlazado al to-do de Basecamp cuando existe. */
export interface DailyItem {
  /** La tarea: permite saber qué falta sumar a un daily ya publicado («Agregar a la apertura»). */
  id?: string;
  cliente: string;
  titulo: string;
  owner: string;
  owners?: string[];
  fecha: string | null;
  url: string | null;
  atraso_dias?: number;
  /** Ejecutiva de la cuenta (migración 37): se menciona una vez por cliente en lo que vence, lo atrasado y los bloqueos. */
  cuenta?: string;
  /** Solo en «Fechas cambiadas»: la fecha de antes y el motivo (etiqueta legible). */
  fecha_anterior?: string | null;
  motivo?: string | null;
  /** Se cerró el día que se está cerrando y después se reabrió: cuenta como cerrada aunque siga pendiente. */
  reabierta?: boolean;
}
export interface DailyMensaje {
  tipo: 'apertura' | 'cierre';
  responsable: string;
  fecha: string;
  notas: string[];
  hoy: DailyItem[];
  vencen: DailyItem[];
  /** Priorizadas con la fecha pasada y sin empezar, de la más vieja a la más nueva. */
  atrasadas: DailyItem[];
  bloqueos: DailyItem[];
  cambios: DailyItem[];
  narrativa?: string;
  /** Solo en el cierre: completadas hoy que estaban en el daily, y completadas hoy que no estaban. */
  completadas?: DailyItem[];
  completadas_fuera?: DailyItem[];
  /** Solo en el cierre de un día anterior: elegidas que se marcaron después de ese día. No cuentan como cerradas ese día. */
  marcadas_despues?: DailyItem[];
  /** Solo en el cierre de un día anterior: cuándo se miraron los pendientes («miércoles 23, 09:20»). */
  pendientes_al?: string;
  /** Solo en el cierre: indicadores del día. */
  kpis?: DailyKpis;
}
export interface DailyKpis {
  planificadas: number;
  cerradas_planificadas: number;
  cumplimiento_pct: number | null;
  cerradas_fuera: number;
  cerradas_total: number;
  nuevas_hoy: number;
  nuevas_no_planificadas: number;
  nuevas_urgentes: number;
  reprocesos_hoy: number;
  reprogramaciones_24h: number;
  bloqueos_nuevos: number;
  vencidas_abiertas: number;
  para_hoy?: number;
  en_curso?: number;
  en_curso_con_avance?: number;
  por_persona: {
    nombre: string;
    planificadas: number;
    para_hoy?: number;
    en_curso?: number;
    con_avance?: number;
    cerradas: number;
    fuera: number;
  }[];
}

/** Bloque de métricas del cierre. Lista, no tabla: Basecamp no admite tablas en mensajes. */
export function kpisDaily(k: DailyKpis, men?: Menciones, cuando = 'hoy'): string {
  const pct = k.cumplimiento_pct === null ? 'sin plan' : `${k.cumplimiento_pct}%`;
  const color =
    k.cumplimiento_pct === null
      ? '#888'
      : ({ verde: '#1e8449', amarillo: '#b9770e', rojo: '#c0392b' } as const)[semaforo(k.cumplimiento_pct) ?? 'rojo'];
  const fila = (etiqueta: string, valor: string) => `<li>${etiqueta}: <strong>${valor}</strong></li>`;
  const general = `<ul>${[
    fila(
      `Cumplimiento de lo que se entregaba ${cuando}`,
      `${k.cerradas_planificadas} de ${k.para_hoy ?? k.planificadas} · <span style="color:${color}">${pct}</span>`,
    ),
    ...(k.en_curso
      ? [
          fila(
            'En curso (se entregan otro día)',
            `${k.en_curso}${k.en_curso_con_avance ? ` · ${k.en_curso_con_avance} con avance ${cuando}` : ''}`,
          ),
        ]
      : []),
    fila('Cerradas fuera del daily', String(k.cerradas_fuera)),
    fila(`Total cerradas ${cuando}`, String(k.cerradas_total)),
    fila(
      `Entraron ${cuando} fuera de planificación`,
      `${k.nuevas_no_planificadas + k.nuevas_urgentes} de ${k.nuevas_hoy} nuevas${k.nuevas_urgentes ? ` (${k.nuevas_urgentes} urgente${k.nuevas_urgentes === 1 ? '' : 's'})` : ''}`,
    ),
    fila(`Reprocesos abiertos ${cuando}`, String(k.reprocesos_hoy)),
    fila('Reprogramaciones (24 h)', String(k.reprogramaciones_24h)),
    fila('Bloqueos nuevos', String(k.bloqueos_nuevos)),
    fila('Vencidas que siguen abiertas', String(k.vencidas_abiertas)),
  ].join('')}</ul>`;
  if (!k.por_persona.length) return general;
  // Pedido de Carolina (27/11): una tarea de varios días no es «0 de 10». Se mide lo que se entregaba hoy y lo demás se
  // muestra como en curso, con cuántas tuvieron avance (horas o un cambio de estado hoy).
  const personas = `<p><em>Por persona · cerradas / para entregar ${cuando}</em></p><ul>${k.por_persona
    .map((p) => {
      const base = p.para_hoy ?? p.planificadas;
      const cerradasHoy = Math.min(p.cerradas, base);
      const plan = base
        ? `<strong>${cerradasHoy} / ${base}</strong> · ${Math.round((cerradasHoy / base) * 100)}%`
        : `<strong>nada vencía ${cuando}</strong>`;
      const curso = p.en_curso ? ` · ${p.en_curso} en curso${p.con_avance ? ` (${p.con_avance} con avance ${cuando})` : ''}` : '';
      return `<li>${mencion(p.nombre, men)}: ${plan}${curso}${p.fuera ? ` · +${p.fuera} fuera del daily` : ''}</li>`;
    })
    .join('')}</ul>`;
  return general + personas;
}

export function dailyItemTexto(i: DailyItem): string {
  const cambio =
    i.fecha_anterior !== undefined ? ` (antes ${i.fecha_anterior ?? 'sin fecha'}${i.motivo ? `; motivo: ${i.motivo}` : ''})` : '';
  return `${i.cliente} · ${i.titulo} · ${i.owner}${i.fecha ? ` · ${i.fecha}` : ''}${i.atraso_dias ? ` (${i.atraso_dias} días de atraso)` : ''}${cambio}${i.reabierta ? ' (se reabrió)' : ''}`;
}

/** Tareas atrasadas sin iniciar que se listan en el mensaje; el resto se cuenta y se ve en BackIO. */
export const MAX_ATRASADAS_DAILY = 15;

export function tituloDaily(m: DailyMensaje, mesa: Mesa): string {
  return `${m.tipo === 'apertura' ? '🟢APERTURA' : '🔴CIERRE'} DE MESA - ${fmtCorta(m.fecha)} - ${mesa.nombre.toUpperCase()}`;
}

/** Línea en blanco en un mensaje de Basecamp (Trix ignora <p> vacíos; <br> sí se respeta). */
const SALTO = '<div><br></div>';

/** nombre de usuario en BackIO → attachable_sgid de Basecamp. Con esto el nombre sale como @mención real. */
export type Menciones = Map<string, string>;
const mencion = (nombre: string, men?: Menciones) => {
  const sgid = men?.get(nombre);
  return sgid ? `<bc-attachment sgid="${esc(sgid)}" content-type="application/vnd.basecamp.mention"></bc-attachment>` : esc(nombre);
};
/** Reemplaza los nombres conocidos por @menciones en el HTML ya generado (solo en texto, nunca dentro de etiquetas). */
export function mencionarEnHtml(html: string, men?: Menciones): string {
  if (!men?.size) return html;
  const nombres = [...men.keys()].sort((a, b) => b.length - a.length);
  return html
    .split(/(<[^>]+>)/)
    .map((parte) => {
      if (parte.startsWith('<')) return parte;
      let t = parte;
      // Solo la palabra completa: «Ana» no se menciona dentro de «Mariana» (revisión del 29/10/2026). La mención ya
      // puesta es una etiqueta, así que un nombre más corto no la vuelve a tocar.
      for (const n of nombres) {
        const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu');
        t = t
          .split(/(<bc-attachment[^>]*><\/bc-attachment>)/)
          .map((x) => (x.startsWith('<') ? x : x.replace(re, () => mencion(n, men))))
          .join('');
      }
      return t;
    })
    .join('');
}

export function cuerpoDaily(m: DailyMensaje, men?: Menciones): string {
  // Cierre de un día anterior: se lee al día siguiente, así que «hoy» confundiría.
  const anterior = !!m.pendientes_al;
  const cuando = anterior ? 'ese día' : 'hoy';
  const tarea = (i: DailyItem) => {
    const titulo = i.url ? `<a href="${esc(i.url)}">${esc(i.titulo)}</a>` : esc(i.titulo);
    const atraso = i.atraso_dias ? ` <span style="color:#c0392b">(${i.atraso_dias} d de atraso)</span>` : '';
    const fecha =
      i.fecha_anterior !== undefined
        ? ` · ${i.fecha_anterior ? `${esc(fmtCorta(i.fecha_anterior))} → ` : ''}<strong>${i.fecha ? esc(fmtCorta(i.fecha)) : 'sin fecha'}</strong>${i.motivo ? ` · Motivo: ${esc(i.motivo)}` : ' · <em>sin motivo</em>'}`
        : i.fecha
          ? ` · ${esc(fmtCorta(i.fecha))}`
          : '';
    return `${titulo} · ${(i.owners?.length ? i.owners : [i.owner]).map((o) => mencion(o, men)).join(', ')}${fecha}${atraso}${i.reabierta ? ' · <em>se reabrió</em>' : ''}`;
  };
  const li = (xs: DailyItem[]) =>
    xs.length ? `<ul>${xs.map((i) => `<li><strong>${esc(i.cliente)}</strong> · ${tarea(i)}</li>`).join('')}</ul>` : '<p><em>Nada.</em></p>';
  // Por cliente: la ejecutiva de la cuenta se menciona una vez por cliente, no en cada tarea (la apertura del 30/10
  // mencionaba a Carolina unas 40 veces). Con `max`, se listan las primeras y el resto se cuenta.
  const porCliente = (xs: DailyItem[], max = Infinity) => {
    if (!xs.length) return '<p><em>Nada.</em></p>';
    const visibles = xs.slice(0, max);
    const grupos = new Map<string, DailyItem[]>();
    for (const i of visibles) grupos.set(i.cliente, [...(grupos.get(i.cliente) ?? []), i]);
    const resto = xs.length - visibles.length;
    return `<ul>${[...grupos.entries()]
      .map(([cliente, ys]) => {
        const cuenta = ys.find((y) => y.cuenta)?.cuenta;
        return `<li><strong>${esc(cliente)}</strong>${cuenta ? ` · Cuenta: ${mencion(cuenta, men)}` : ''}<ul>${ys.map((i) => `<li>${tarea(i)}</li>`).join('')}</ul></li>`;
      })
      .join('')}</ul>${resto > 0 ? `<p><em>Y ${resto} más: están en el backlog de BackIO.</em></p>` : ''}`;
  };
  return [
    // La hora real de la publicación (antes era fija: «9H00 AM» o «6H00 PM» aunque se publicara a otra hora).
    `<p><strong>RESPONSABLE:</strong> ${esc(m.responsable)} · <strong>Hora:</strong> ${horaLocal(new Date().toISOString()).replace(':', 'H')}</p>`,
    ...(m.narrativa ? [mencionarEnHtml(markdownBasico(m.narrativa, { saltos: true }), men), SALTO] : []),
    `<p>📌 <strong>Notas clave del día</strong></p>`,
    m.notas.length ? `<ul>${m.notas.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p><em>Nada.</em></p>',
    ...(m.tipo === 'cierre' && m.kpis ? [SALTO, `<p>📊 <strong>Métricas del día</strong></p>`, kpisDaily(m.kpis, men, cuando)] : []),
    ...(m.tipo === 'cierre'
      ? [
          SALTO,
          `<p>✅ <strong>Completado ${cuando}</strong></p>`,
          ...(m.completadas?.length
            ? [`<p><em>Por persona</em></p>`, porPersonaDaily(m.completadas, men), `<p><em>Por tarea</em></p>`]
            : []),
          li(m.completadas ?? []),
          SALTO,
          `<p>➕ <strong>Completadas fuera del daily</strong></p>`,
          ...(m.completadas_fuera?.length
            ? [`<p><em>Por persona</em></p>`, porPersonaDaily(m.completadas_fuera, men), `<p><em>Por tarea</em></p>`]
            : []),
          li(m.completadas_fuera ?? []),
          ...(m.marcadas_despues?.length
            ? [
                SALTO,
                `<p>🕘 <strong>Marcadas después del día</strong></p>`,
                '<p><em>Se marcaron en Basecamp cuando el día ya había terminado: no cuentan como cerradas ese día.</em></p>',
                porPersonaDaily(m.marcadas_despues, men),
              ]
            : []),
        ]
      : []),
    SALTO,
    ...(m.pendientes_al ? [`<p><em>Pendientes al ${esc(m.pendientes_al)}</em></p>`] : []),
    `<p>🎯 <strong>${anterior ? 'Quedó abierto' : m.tipo === 'cierre' ? 'Quedó abierto de lo de hoy' : 'Hoy se trabaja'}</strong></p>`,
    ...(m.hoy.length ? [`<p><em>Por persona</em></p>`, porPersonaDaily(m.hoy, men), `<p><em>Por tarea</em></p>`] : []),
    li(m.hoy),
    SALTO,
    `<p>⏰ <strong>${anterior ? 'Por vencer, sin iniciar' : 'Vence hoy o mañana sin iniciar'}</strong></p>`,
    porCliente(m.vencen),
    SALTO,
    `<p>⏳ <strong>Atrasado sin iniciar${m.atrasadas.length ? ` (${m.atrasadas.length})` : ''}</strong></p>`,
    porCliente(m.atrasadas, MAX_ATRASADAS_DAILY),
    SALTO,
    `<p>⛔ <strong>Bloqueos nuevos</strong></p>`,
    porCliente(m.bloqueos),
    SALTO,
    `<p>📅 <strong>Fechas cambiadas</strong></p>`,
    li(m.cambios),
    `<p style="color:#888;font-size:12px">${m.narrativa ? `Redactado por BackIO, publicado por ${esc(m.responsable)}` : 'Generado por BackIO'}</p>`,
  ].join('\n');
}

/**
 * Bloque "por persona" del daily: persona → board (cliente) → tareas. Basecamp no admite tablas en
 * mensajes, así que va como lista anidada. Una tarea con varios responsables aparece bajo cada uno.
 */
export function porPersonaDaily(hoy: DailyItem[], men?: Menciones): string {
  const porPersona = new Map<string, DailyItem[]>();
  for (const i of hoy) for (const o of i.owners?.length ? i.owners : [i.owner]) porPersona.set(o, [...(porPersona.get(o) ?? []), i]);
  const personas = [...porPersona.keys()].sort((a, b) => a.localeCompare(b, 'es'));
  const tarea = (i: DailyItem) =>
    `${i.url ? `<a href="${esc(i.url)}">${esc(i.titulo)}</a>` : esc(i.titulo)}${i.fecha ? ` · ${esc(fmtCorta(i.fecha))}` : ''}`;
  return `<ul>${personas
    .map((p) => {
      const xs = porPersona.get(p)!;
      const boards = new Map<string, DailyItem[]>();
      for (const i of xs) boards.set(i.cliente, [...(boards.get(i.cliente) ?? []), i]);
      return `<li><strong>👤 ${mencion(p, men)}</strong> · ${xs.length} ${xs.length === 1 ? 'tarea' : 'tareas'}<ul>${[...boards.entries()].map(([b, ys]) => `<li><strong>${esc(b)}</strong><ul>${ys.map((i) => `<li>${tarea(i)}</li>`).join('')}</ul></li>`).join('')}</ul></li>`;
    })
    .join('')}</ul>`;
}

export async function publicarDailyEnBasecamp(ctx: DbCtx, mesa: Mesa, m: DailyMensaje): Promise<{ id: number; url: string }> {
  if (!mesa.basecamp_project_id || !mesa.basecamp_board_daily_id)
    throw new Error(`La mesa ${mesa.nombre} no tiene board Daily configurado`);
  // El daily sale a nombre de quien lo publica, no de quien conectó la integración (migración 33).
  const bc = await BasecampClient.forActor(ctx);
  const r = await bc.createMessage(
    mesa.basecamp_project_id,
    mesa.basecamp_board_daily_id,
    { subject: tituloDaily(m, mesa), content: cuerpoDaily(m, await mencionesDailyBasecamp(ctx, bc)) },
    // Un mensaje repetido avisa dos veces a toda la mesa.
    { sinReintentos: true },
  );
  return { id: r.id, url: r.app_url };
}

/** Lo que una segunda ejecutiva suma a un daily ya publicado: va como comentario del mismo mensaje. */
export function cuerpoAgregado(
  a: { notas: string[]; hoy: DailyItem[]; completadas: DailyItem[]; completadas_fuera: DailyItem[] },
  tipo: 'apertura' | 'cierre',
  quien: string,
  men?: Menciones,
): string {
  const lista = (xs: DailyItem[]) =>
    `<ul>${xs.map((i) => `<li><strong>${esc(i.cliente)}</strong> · ${esc(i.titulo)} · ${(i.owners?.length ? i.owners : [i.owner]).map((o) => mencion(o, men)).join(', ')}</li>`).join('')}</ul>`;
  const bloque = (titulo: string, xs: DailyItem[]) => (xs.length ? [`<p><strong>${titulo}</strong></p>`, lista(xs)] : []);
  return [
    `<p>➕ <strong>Agregado por ${esc(quien)}</strong> · <strong>Hora:</strong> ${horaLocal(new Date().toISOString()).replace(':', 'H')}</p>`,
    ...(a.notas.length
      ? [`<p>📌 <strong>Notas clave del día</strong></p>`, `<ul>${a.notas.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`]
      : []),
    ...bloque(tipo === 'cierre' ? '🎯 Quedó abierto de lo de hoy' : '🎯 Hoy se trabaja', a.hoy),
    ...bloque('✅ Completado hoy', a.completadas),
    ...bloque('➕ Completadas fuera del daily', a.completadas_fuera),
  ].join('\n');
}

/** Comenta en el mensaje del daily, a nombre de quien agrega. Basecamp avisa a quienes siguen el mensaje. */
export async function comentarDailyEnBasecamp(
  ctx: DbCtx,
  mesa: Mesa,
  messageId: number,
  armar: (men: Menciones) => string,
): Promise<{ id: number; url: string }> {
  if (!mesa.basecamp_project_id) throw new Error(`La mesa ${mesa.nombre} no tiene proyecto de Basecamp`);
  const bc = await BasecampClient.forActor(ctx);
  const r = await bc.createComment(mesa.basecamp_project_id, messageId, armar(await mencionesDailyBasecamp(ctx, bc)));
  return { id: r.id, url: r.app_url };
}

/** A cuántas personas avisa un mensaje nuevo: las del proyecto de la mesa. null si Basecamp no responde (la vista previa sigue). */
export async function personasDelProyectoDaily(ctx: DbCtx, mesa: Mesa): Promise<number | null> {
  if (!mesa.basecamp_project_id) return null;
  try {
    const bc = await BasecampClient.forTenant(ctx.tenantId);
    return (await bc.request<unknown[]>('GET', `/projects/${mesa.basecamp_project_id}/people.json`)).length;
  } catch (err) {
    log.error('[daily] personas del proyecto', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Usuarios de BackIO con basecamp_user_id → sgid de mención. Si Basecamp falla, el mensaje sale con nombres sin etiqueta. */
export async function mencionesDailyBasecamp(ctx: DbCtx, bc: BasecampClient): Promise<Menciones> {
  const men: Menciones = new Map();
  try {
    const [usuarios, personas] = await Promise.all([listUsuarios(ctx), bc.listPeopleSafe()]);
    const sgidPorId = new Map(personas.filter((p) => p.sgid).map((p) => [p.id, p.sgid as string]));
    for (const u of usuarios) {
      const sgid = u.basecamp_user_id ? sgidPorId.get(u.basecamp_user_id) : undefined;
      if (sgid) men.set(u.nombre, sgid);
    }
  } catch (err) {
    log.error('[daily] menciones', err instanceof Error ? err.message : err);
  }
  return men;
}

/** Descubre en el dock del proyecto de la mesa los boards Daily y Weekly por título. */
export async function detectarBoardsMesa(
  ctx: DbCtx,
  mesa: Mesa,
): Promise<{ daily: number | null; weekly: number | null; boards: { id: number; title: string }[] }> {
  if (!mesa.basecamp_project_id) throw new Error('Mesa sin proyecto Basecamp');
  const bc = await BasecampClient.forTenant(ctx.tenantId);
  const dock = await bc.getDock(mesa.basecamp_project_id);
  const boards = dock.filter((d) => d.name === 'message_board' && d.enabled).map((d) => ({ id: d.id, title: d.title }));
  const daily = boards.find((b) => /daily|apertura/i.test(b.title))?.id ?? null;
  const weekly = boards.find((b) => /weekly|semanal|status/i.test(b.title))?.id ?? null;
  return { daily, weekly, boards };
}

export interface MensajeElegible {
  id: number;
  asunto: string;
  creado: string;
  autor: string | null;
  url: string;
  tablero: string;
}

/**
 * Mensajes recientes de los tableros del proyecto de la mesa, con la cuenta de Basecamp de quien publica (ve lo mismo
 * que vería en Basecamp). Primero el tablero del weekly/status. Solo metadatos; el asunto no se guarda (D1c).
 */
export async function mensajesDeMesa(ctx: DbCtx, mesa: Mesa): Promise<MensajeElegible[]> {
  if (!mesa.basecamp_project_id) throw new Error(`La mesa ${mesa.nombre} no tiene proyecto de Basecamp`);
  const bc = await BasecampClient.forActor(ctx);
  const dock = await bc.getDock(mesa.basecamp_project_id);
  const boards = dock
    .filter((d) => d.name === 'message_board' && d.enabled)
    .sort((a, b) => Number(/weekly|semanal|status/i.test(b.title)) - Number(/weekly|semanal|status/i.test(a.title)));
  const listas = await Promise.all(
    boards.map(async (b) => (await bc.listMessagesSafe(mesa.basecamp_project_id as number, b.id)).map((m) => ({ ...m, tablero: b.title }))),
  );
  return listas.flat();
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Conversión mínima markdown → HTML (títulos, listas, tablas, negritas). Basecamp acepta HTML simple. */
export function markdownBasico(md: string, opts: { saltos?: boolean } = {}): string {
  // `\|`, `\*`, `\_` y `\\` son literales (mdTexto en rituals/documents.ts). La cursiva no toma el «_» dentro de una
  // palabra (archivo_final_v2).
  const inline = (s: string) => {
    const literales: string[] = [];
    const t = s.replace(/\\([\\|*_])/g, (_m, c: string) => `\uE000${literales.push(c) - 1}\uE000`);
    return esc(t)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])/gu, '<em>$1</em>')
      .replace(/\uE000(\d+)\uE000/g, (_m, n: string) => esc(literales[Number(n)]!));
  };
  const out: string[] = [];
  const lineas = md.split('\n');
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i]!;
    if (/^\|/.test(l)) {
      const filas: string[] = [];
      while (i < lineas.length && /^\|/.test(lineas[i]!)) {
        filas.push(lineas[i]!);
        i++;
      }
      i--;
      const celdas = (f: string) =>
        f
          .split(/(?<!\\)\|/)
          .slice(1, -1)
          .map((c) => c.trim());
      const [head, , ...body] = filas;
      out.push(
        '<table><thead><tr>' +
          celdas(head!)
            .map((c) => `<th>${inline(c)}</th>`)
            .join('') +
          '</tr></thead><tbody>' +
          body
            .map(
              (f) =>
                '<tr>' +
                celdas(f)
                  .map((c) => `<td>${inline(c)}</td>`)
                  .join('') +
                '</tr>',
            )
            .join('') +
          '</tbody></table>',
      );
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) {
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`);
      continue;
    }
    if (/^- /.test(l)) {
      const items: string[] = [];
      while (i < lineas.length && /^- /.test(lineas[i]!)) {
        items.push(lineas[i]!.slice(2));
        i++;
      }
      i--;
      out.push('<ul>' + items.map((x) => `<li>${inline(x.replace(/^\[ \] /, '☐ ').replace(/^\[x\] /, '☑ '))}</li>`).join('') + '</ul>');
      continue;
    }
    if (l.trim() === '---') continue;
    if (l.trim() === '') {
      const prev = out[out.length - 1];
      if (opts.saltos && prev && prev !== SALTO && !/^<p><strong>[^<]*<\/strong><\/p>$/.test(prev)) out.push(SALTO);
      continue;
    }
    out.push(`<p>${inline(l)}</p>`);
  }
  return out.join('\n');
}

/**
 * Weekly acumulado como comentario de Basecamp (formato de la ejecutiva de Orión, 27/11): leyenda de íconos, resumen con
 * semáforo, conteo por estado, por equipo y por persona, y el detalle de cada tarea con sus piezas. Listas, no tablas.
 */
export function cuerpoAcumulado(a: AcumuladoSemana, mesa: Mesa, men?: Menciones): string {
  const ESTILO: Record<string, string> = { verde: '#1e8449', amarillo: '#b9770e', rojo: '#c0392b' };
  const BOLA: Record<string, string> = { verde: '🟢', amarillo: '🟡', rojo: '🔴' };
  const pct = (c: { cumplimiento_pct: number | null; semaforo: string | null; cerradas_plan: number; para_entregar: number }) =>
    c.cumplimiento_pct === null
      ? 'sin entregas comprometidas'
      : `${BOLA[c.semaforo ?? 'rojo']} <strong style="color:${ESTILO[c.semaforo ?? 'rojo']}">${c.cumplimiento_pct}%</strong> (${c.cerradas_plan} de ${c.para_entregar} que tocaba entregar)`;
  const icono = new Map(a.estados.map((e) => [e.estado, e.icono]));
  const conteo = (c: AcumuladoSemana['resumen']) =>
    a.estados
      .filter((e) => c.por_estado[e.estado])
      .map((e) => `${e.icono} ${c.por_estado[e.estado]}`)
      .join(' · ');
  const r = a.resumen;
  const partes: string[] = [];
  partes.push(`<h1>📌 Resumen semanal · ${esc(mesa.nombre)}</h1>`);
  partes.push(`<div>Del ${esc(fmtCorta(a.semana.inicio))} al ${esc(fmtCorta(a.semana.fin))}</div>`);
  partes.push(
    `<div><strong>Estado de las tareas:</strong> ${a.estados.map((e) => `${e.icono} ${esc(e.etiqueta)}`).join(' · ')}</div>${SALTO}`,
  );
  partes.push(
    `<ul><li>Cumplimiento: ${pct(r)}</li><li>Tareas de la semana: <strong>${r.total}</strong> · ${conteo(r)}</li><li>Piezas realizadas: <strong>${r.piezas}</strong></li></ul>`,
  );
  for (const e of a.equipos) {
    partes.push(`${SALTO}<h2>${esc(e.nombre)}</h2>`);
    partes.push(
      `<ul><li>Cumplimiento: ${pct(e)}</li><li>${e.total} tareas · ${conteo(e)}</li><li>Piezas: <strong>${e.piezas}</strong>${e.participacion_piezas_pct !== null ? ` · ${e.participacion_piezas_pct}% del total` : ''}</li></ul>`,
    );
    for (const p of e.personas) {
      partes.push(
        `<div><strong>${mencion(p.nombre, men)}</strong> · ${p.total} tareas · ${p.piezas} piezas${p.cumplimiento_pct !== null ? ` · ${p.cumplimiento_pct}%` : ''}</div>`,
      );
      partes.push(
        `<ul>${p.tareas
          .map((t) => {
            const titulo = t.url ? `<a href="${esc(t.url)}">${esc(t.titulo)}</a>` : esc(t.titulo);
            const ayuda = t.con_ayuda_de.length ? ` · con ayuda de ${t.con_ayuda_de.map((n) => mencion(n, men)).join(', ')}` : '';
            const piezas = t.piezas ? ` <span style="color:#c0392b">(${t.piezas} ${t.piezas === 1 ? 'pieza' : 'piezas'})</span>` : '';
            return `<li>${icono.get(t.estado)} ${titulo} · ${esc(t.cliente)}${t.fecha ? ` · ${esc(fmtCorta(t.fecha))}` : ''}${ayuda}${piezas}</li>`;
          })
          .join('')}</ul>`,
      );
    }
  }
  partes.push(
    `${SALTO}<div><em>Cumplimiento: entregadas (✅ terminadas y 🔎 en revisión del cliente) ÷ todo lo que tocaba entregar en la semana (además, ⚠️ ajustes y ❌ no cumplidas). Cada tarea cuenta una vez; las nuevas y las en curso no entran. Verde desde 90 %, amarillo desde 70 %.</em></div>`,
  );
  return partes.join('');
}
