/**
 * Daily narrado: arma el mensaje estructurado (mismos datos que el daily) y lo redacta.
 * La persona que abre/cierra la mesa edita y publica.
 */
import type { Mesa } from '@backio/shared';
import type { DbCtx } from '../db/client';
import { listBacklog } from '../db/requerimientos';
import { listUsuarios } from '../db/usuarios';
import { listClientes } from '../db/clientes';
import { alcanceMesa } from '../db/mesas';
import { seccionesDaily } from '../rituals/daily';
import { cierresQueCuentan, diaMedido, medirDia } from '../evolutivo';
import { dailyItemTexto, type DailyItem, type DailyMensaje, type DailyKpis } from '../mcp/publish';
import { generarTexto } from './index';
import { sincronizarHoras } from '../horas';
import { log } from '../logger';
import { diaLegible, diaLocal, horaLocal, hoyLocal, nombrePersona, MOTIVOS_REPROGRAMACION } from '@backio/shared';

/** El daily no se arma ni se publica con tareas sin responsable: nadie sabría a quién preguntar. */

const horasSincronizadasAt = new Map<string, number>();
/** Trae las horas desde el día que se mide. Una vez cada 10 minutos por día; las de hoy no cuentan como traídas las de ayer. */
async function horasAlDia(ctx: DbCtx, dia: string, hoy: string): Promise<void> {
  const clave = `${ctx.tenantId}|${dia}`;
  if (Date.now() - (horasSincronizadasAt.get(clave) ?? 0) < 10 * 60_000) return;
  horasSincronizadasAt.set(clave, Date.now());
  const dias = Math.round((Date.parse(hoy) - Date.parse(dia)) / 86_400_000) + 1;
  await sincronizarHoras(ctx, { dias }).catch((e: unknown) =>
    log.warn('[daily] horas del día sin actualizar antes del cierre', e instanceof Error ? e.message : String(e)),
  );
}

export class DailySinResponsable extends Error {
  constructor(public tareas: string[]) {
    super(
      `El daily tiene ${tareas.length} tarea${tareas.length === 1 ? '' : 's'} sin responsable. Asigna a alguien antes de publicar: ${tareas.slice(0, 5).join('; ')}${tareas.length > 5 ? '…' : ''}`,
    );
  }
}

export async function armarDailyMensaje(
  ctx: DbCtx,
  mesa: Mesa,
  tipo: 'apertura' | 'cierre',
  notas: string[],
  responsable: string,
  dia: string = hoyLocal(),
): Promise<DailyMensaje> {
  const hoy = hoyLocal();
  const anterior = tipo === 'cierre' && dia < hoy;
  const [alcance, usuarios, clientes] = await Promise.all([
    alcanceMesa(ctx, mesa.id, { sinPrueba: true }),
    listUsuarios(ctx, { incluirInactivos: true }),
    listClientes(ctx, { incluirInactivos: true }),
  ]);
  const activos = await listBacklog(ctx, { solo_activos: true, mesa: alcance, dia });
  const s = await seccionesDaily(ctx, activos, { dia });
  const nombre = (id?: string) => {
    const u = usuarios.find((x) => x.id === id);
    return u ? nombrePersona(u) : 'sin asignar';
  };
  const cliente = (id: string) => clientes.find((x) => x.id === id)?.nombre ?? '';
  // Ejecutiva de la cuenta: va en lo que vence y en los bloqueos, que es lo que ella destraba con el cliente.
  const conCuenta = (i: DailyItem, clienteId: string): DailyItem => {
    const e = clientes.find((x) => x.id === clienteId)?.ejecutiva_id;
    return e ? { ...i, cuenta: nombre(e) } : i;
  };
  const linea = (r: {
    id: string;
    titulo_interno: string;
    cliente_id: string;
    owner_agencia: string[];
    fecha_entrega: string | null;
    basecamp_url: string | null;
    dias_atraso: number;
  }): DailyItem => ({
    id: r.id,
    cliente: cliente(r.cliente_id),
    titulo: r.titulo_interno,
    owner: nombre(r.owner_agencia[0]),
    owners: r.owner_agencia.map(nombre),
    fecha: r.fecha_entrega,
    url: r.basecamp_url,
    atraso_dias: r.dias_atraso > 0 ? r.dias_atraso : undefined,
  });
  const sinResp = [...new Map([...s.hoy, ...s.vencen, ...s.atrasadas, ...s.bloqueos, ...s.cambios].map((r) => [r.id, r])).values()].filter(
    (r) => r.owner_agencia.length === 0,
  );
  if (sinResp.length) throw new DailySinResponsable(sinResp.map((r) => `${r.titulo_interno} (${cliente(r.cliente_id)})`));
  // Cierre: qué se completó ese día, separando lo que estaba en el daily de lo que no. Lo terminado en un fin de semana o
  // feriado cuenta en el siguiente día hábil. Al cerrar un día anterior, lo elegido que se marcó después va aparte.
  let completadas: DailyItem[] = [],
    completadasFuera: DailyItem[] = [],
    marcadasDespues: DailyItem[] = [],
    kpis: DailyKpis | undefined,
    reabiertas = new Set<string>();
  if (tipo === 'cierre') {
    // Horas del timesheet al día antes de medir: marcan las tareas «en curso» con avance (pedido del 27/11). Si Basecamp no
    // responde, el cierre sale igual con las horas que ya había.
    await horasAlDia(ctx, dia, hoy);
    // Indicadores del día: los mismos que guarda la foto del evolutivo (antes se calculaban aparte y no coincidían; revisión
    // del 29/10/2026).
    const { datos, cifras: foto } = await medirDia(ctx, mesa, dia, anterior);
    const cerradas = cierresQueCuentan(datos, dia);
    const cuentaEn = (r: { completado_at: string | null }) => diaMedido(diaLocal(r.completado_at) ?? '', dia, datos.feriados);
    const hechas = (await listBacklog(ctx, { estado: 'completado', mesa: alcance, dia })).filter((r) => r.completado_at);
    const deEseDia = hechas.filter((r) => cuentaEn(r) === dia || cerradas.has(r.id));
    completadas = deEseDia.filter((r) => r.daily_fecha === dia).map(linea);
    completadasFuera = deEseDia.filter((r) => r.daily_fecha !== dia).map(linea);
    if (anterior) {
      marcadasDespues = hechas.filter((r) => r.daily_fecha === dia && cuentaEn(r) > dia && !cerradas.has(r.id)).map(linea);
      reabiertas = cerradas;
    }
    kpis = {
      ...foto.metricas,
      por_persona: foto.por_persona.map(({ nombre, planificadas, para_hoy, en_curso, con_avance, cerradas, fuera }) => ({
        nombre,
        planificadas,
        para_hoy,
        en_curso,
        con_avance,
        cerradas,
        fuera,
      })),
    };
  }
  return {
    tipo,
    responsable,
    fecha: dia,
    notas,
    ...(tipo === 'cierre' ? { completadas, completadas_fuera: completadasFuera, kpis } : {}),
    ...(anterior ? { marcadas_despues: marcadasDespues, pendientes_al: `${diaLegible(hoy)}, ${horaLocal(new Date().toISOString())}` } : {}),
    hoy: s.hoy.map((r) => (reabiertas.has(r.id) ? { ...linea(r), reabierta: true } : linea(r))),
    vencen: s.vencen.map((r) => conCuenta(linea(r), r.cliente_id)),
    atrasadas: s.atrasadas.map((r) => conCuenta(linea(r), r.cliente_id)),
    bloqueos: s.bloqueos.map((r) => conCuenta(linea(r), r.cliente_id)),
    cambios: s.cambios.map((r) => ({
      ...linea(r),
      fecha_anterior: r.cambio.de,
      motivo: MOTIVOS_REPROGRAMACION.find((x) => x.valor === r.cambio.motivo)?.label ?? null,
    })),
  };
}

/**
 * Secciones del daily, en su orden y con su título fijo. Los títulos con emoji son el formato del equipo en Basecamp
 * (decisión de Luis, 11/10): los pone el código, no la IA, para que no varíen de un día a otro.
 */
export const SECCIONES_DAILY: Record<'apertura' | 'cierre', [clave: string, titulo: string][]> = {
  apertura: [
    ['foco', '🎯 Foco del día'],
    ['mesa', '📋 En la mesa hoy'],
    ['vence', '⏰ Vence hoy o mañana'],
    ['atrasado', '⏳ Atrasado sin iniciar'],
    ['bloqueos', '⛔ Bloqueos'],
    ['cambios', '📅 Cambios de fecha'],
  ],
  cierre: [
    ['balance', '🎯 Balance del día'],
    ['completado', '✅ Completado hoy'],
    ['fuera', '➕ Completadas fuera del daily'],
    ['despues', '🕘 Marcadas después del día'],
    ['abierto', '⏳ Quedó abierto'],
    ['bloqueos', '⛔ Bloqueos'],
    ['manana', '➡️ Para mañana'],
  ],
};

/** En el cierre de un día anterior no se habla de «hoy» ni de «mañana». */
const TITULOS_ANTERIOR: Record<string, string> = { completado: '✅ Completado ese día', manana: '➡️ Lo que sigue' };

/**
 * Arma el mensaje con los títulos fijos a partir del texto de la IA, que marca cada sección con `[[clave]]`.
 * Respeta el orden canónico, omite secciones vacías o desconocidas y las que no corresponden al tipo. Si la IA no
 * usó ninguna marca, devuelve su texto tal cual (mejor publicar algo que fallar).
 */
export function armarDaily(tipo: 'apertura' | 'cierre', texto: string, anterior = false): string {
  const partes = new Map<string, string[]>();
  let actual: string | null = null;
  for (const linea of texto.split('\n')) {
    const m = /^\s*\[\[([a-z_]+)\]\]\s*$/.exec(linea);
    if (m) {
      actual = m[1]!;
      if (!partes.has(actual)) partes.set(actual, []);
      continue;
    }
    if (actual) partes.get(actual)!.push(linea);
  }
  if (!partes.size) return texto.trim();
  return SECCIONES_DAILY[tipo]
    .map(([clave, titulo]) => {
      const cuerpo = (partes.get(clave) ?? []).join('\n').trim();
      const visible = anterior ? (TITULOS_ANTERIOR[clave] ?? titulo) : titulo;
      return cuerpo ? `**${visible}**\n${cuerpo}` : null;
    })
    .filter((x): x is string => x !== null)
    .join('\n\n');
}

const claves = (tipo: 'apertura' | 'cierre') => SECCIONES_DAILY[tipo].map(([c]) => `[[${c}]]`).join(', ');

const SYSTEM_DAILY = `Redacta el mensaje de {TIPO} de mesa para el board Daily de Basecamp que lee el equipo de producción.
Formato OBLIGATORIO (markdown simple, se convierte a HTML):
- Cada sección empieza con una línea que contiene SOLO su marca, sin título: {CLAVES}. El sistema pone los títulos.
  En una apertura: foco (una sola frase sin viñeta), mesa (lo que se trabaja hoy, por persona), vence (qué vence hoy o mañana y quién lo tiene), atrasado (cuántas tareas atrasadas sin iniciar hay y las 3 más antiguas), bloqueos, cambios (fechas movidas: de cuál a cuál y por qué).
  En un cierre: balance (una frase que lea el cumplimiento del plan y lo que entró sin planificar), completado (por persona), fuera (lo cerrado sin estar en la selección del día, por persona), despues (solo si viene marcadas_despues_del_dia), abierto (lo de hoy que no se cerró, por persona), bloqueos, manana (qué sigue mañana).
- Debajo de cada marca, viñetas con "- " (una idea por viñeta, máximo 4). Omite la sección entera si no hay nada que decir.
- Nombres de tareas en negrita (**así**) y el responsable después de dos puntos.
- Fechas como día/mes (22/09), nunca 2026-09-22. Sin títulos propios, sin #, sin tablas, sin emojis, sin saludos ni despedidas.
Contenido: bloqueos que hay que destrabar (con el nombre de quien puede destrabar si está en los datos).
No relaciones tareas entre sí ni agregues causas o consecuencias que no estén en los datos.
En un cierre: kpis trae los indicadores del día (cumplimiento de lo que se entregaba hoy, tareas en curso, entradas fuera de planificación, reprocesos, vencidas abiertas); úsalos en el balance con sus números, sin inventar otros. Las tareas en curso se entregan otro día: son trabajo de varios días, no incumplimientos; si tuvieron avance hoy, reconócelo. completadas_hoy y completadas_fuera_del_daily son lo que sí se cerró (dilo por persona, reconociendo el trabajo sin exagerar); hoy_se_trabaja es lo que quedó abierto de la selección del día.
Si viene dia_que_se_cierra, el cierre es de un día anterior y se lee después: nombra ese día, no digas «hoy» para lo que pasó en él, y en manana di qué sigue. marcadas_despues_del_dia son tareas que se marcaron cuando ese día ya había terminado: menciónalas aparte, por persona; no son incumplimiento, pero tampoco cuentan como cerradas ese día. Una tarea que «se reabrió» sí cuenta como cerrada ese día.
Tono de compañero de mesa, no de jefe.`;

export async function narrarDaily(ctx: DbCtx, mesa: Mesa, m: DailyMensaje): Promise<string> {
  const payload = {
    mesa: mesa.nombre,
    tipo: m.tipo,
    fecha: m.fecha,
    notas_del_responsable: m.notas,
    ...(m.pendientes_al
      ? {
          dia_que_se_cierra: diaLegible(m.fecha),
          pendientes_al: m.pendientes_al,
          marcadas_despues_del_dia: (m.marcadas_despues ?? []).map(dailyItemTexto),
        }
      : {}),
    ...(m.tipo === 'cierre'
      ? {
          kpis: m.kpis,
          completadas_hoy: (m.completadas ?? []).map(dailyItemTexto),
          completadas_fuera_del_daily: (m.completadas_fuera ?? []).map(dailyItemTexto),
        }
      : {}),
    hoy_se_trabaja: m.hoy.map(dailyItemTexto),
    vencen_hoy_o_manana_sin_iniciar: m.vencen.map(dailyItemTexto),
    atrasadas_sin_iniciar: m.atrasadas.map(dailyItemTexto),
    bloqueos_nuevos_24h: m.bloqueos.map(dailyItemTexto),
    fechas_cambiadas_24h: m.cambios.map(dailyItemTexto),
  };
  const g = await generarTexto(ctx, {
    tipo: 'daily',
    entidad: { tipo: 'mesa', id: mesa.id },
    payload,
    system: SYSTEM_DAILY.replace('{TIPO}', m.tipo).replace('{CLAVES}', claves(m.tipo)),
    maxTokens: 900,
    cacheMs: 5 * 60_000,
  });
  return armarDaily(m.tipo, g.texto, !!m.pendientes_al);
}
