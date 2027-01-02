/**
 * Novedades para el cliente (docs/26): qué entra cada semana, en qué sección y qué no puede salir. Reglas puras: la IA solo
 * redacta lo que aquí se eligió, y una persona lo aprueba.
 */
import type { EstadoAprobacion, EstadoOperativo } from './types';
import { diaLocal, esHabil, lunesDe, siguienteHabil, sumarDias } from './fechas';

export type SeccionNovedad = 'entregamos' | 'estamos' | 'necesitamos';
export const SECCIONES: readonly SeccionNovedad[] = ['entregamos', 'estamos', 'necesitamos'];
export const SECCION_LABEL: Record<SeccionNovedad, string> = {
  entregamos: 'Entregamos',
  estamos: 'Estamos en',
  necesitamos: 'Necesitamos de ti',
};
export type FrecuenciaNovedades = 'semanal' | 'quincenal';
export const FRECUENCIA_LABEL: Record<FrecuenciaNovedades, string> = { semanal: 'Cada semana', quincenal: 'Cada dos semanas' };

/** Líneas que salen marcadas por sección; el resto queda a mano. */
export const MAX_LINEAS = 6;
export const MAX_FRASE = 160;
const DIAS_MOVIMIENTO = 14;

/** Lo que las reglas miran de una tarea. Sin título ni responsables. */
export interface TareaNovedad {
  id: string;
  proyecto_id: string;
  estado_operativo: EstadoOperativo;
  estado_aprobacion: EstadoAprobacion;
  fecha_entrega: string | null;
  completado_at: string | null;
  /** Día en que el responsable dice que entregó: manda sobre completado_at. */
  entregado_el: string | null;
  ultima_actualizacion: string;
}
export interface LineaPropuesta {
  requerimiento_id: string;
  proyecto_id: string;
  seccion: SeccionNovedad;
  /** Día en que se terminó, entrega prevista o desde cuándo se espera al cliente. */
  fecha: string | null;
}

export const diaTerminada = (t: Pick<TareaNovedad, 'completado_at' | 'entregado_el'>): string | null =>
  diaLocal(t.entregado_el ?? t.completado_at);
const esperaCliente = (t: TareaNovedad) => t.estado_aprobacion === 'pendiente_cliente';

/** `desde`: instante del último envío. Lo completado manda sobre una aprobación que quedó pendiente en BackIO. */
export function elegirNovedades(tareas: readonly TareaNovedad[], x: { desde: string; hoy: string }): LineaPropuesta[] {
  const limite = sumarDias(x.hoy, -DIAS_MOVIMIENTO);
  const de = (seccion: SeccionNovedad, xs: LineaPropuesta[]) => xs.map((l) => ({ ...l, seccion }));
  const linea = (t: TareaNovedad, fecha: string | null): LineaPropuesta => ({
    requerimiento_id: t.id,
    proyecto_id: t.proyecto_id,
    seccion: 'estamos',
    fecha,
  });
  const abiertas = tareas.filter((t) => t.estado_operativo !== 'completado' && t.estado_operativo !== 'cancelado');
  const porFecha = (a: LineaPropuesta, b: LineaPropuesta) => (a.fecha ?? '9999').localeCompare(b.fecha ?? '9999');
  return [
    ...de(
      'entregamos',
      tareas
        .filter((t) => t.estado_operativo === 'completado' && !!t.completado_at && Date.parse(t.completado_at) > Date.parse(x.desde))
        .map((t) => linea(t, diaTerminada(t)))
        .sort((a, b) => porFecha(b, a)),
    ),
    ...de(
      'estamos',
      abiertas
        .filter(
          (t) =>
            !esperaCliente(t) &&
            (t.estado_operativo === 'en_ejecucion' || t.estado_operativo === 'en_revision') &&
            diaLocal(t.ultima_actualizacion) >= limite,
        )
        .map((t) => linea(t, t.fecha_entrega && t.fecha_entrega >= x.hoy ? t.fecha_entrega : null))
        .sort(porFecha),
    ),
    ...de(
      'necesitamos',
      abiertas
        .filter(esperaCliente)
        .map((t) => linea(t, diaLocal(t.ultima_actualizacion)))
        .sort(porFecha),
    ),
  ];
}

/** Fecha de una línea que junta varias tareas. */
export function fechaDeGrupo(seccion: SeccionNovedad, fechas: readonly (string | null)[]): string | null {
  const xs = fechas.filter((f): f is string => !!f).sort();
  if (seccion === 'necesitamos') return xs[0] ?? null;
  // Una entrega prevista sin fecha deja al grupo sin fecha: no se promete por ella.
  if (seccion === 'estamos' && xs.length < fechas.length) return null;
  return xs.at(-1) ?? null;
}

export type EstadoLinea = 'en_proceso' | 'terminado' | 'espera' | 'fuera';
/** Cómo va hoy lo que cubre una línea. Sin tareas vigentes, la línea sale. */
export function estadoDeLinea(tareas: readonly TareaNovedad[]): EstadoLinea {
  const vivas = tareas.filter((t) => t.estado_operativo !== 'cancelado');
  if (!vivas.length) return 'fuera';
  if (vivas.every((t) => t.estado_operativo === 'completado')) return 'terminado';
  return vivas.some((t) => t.estado_operativo !== 'completado' && esperaCliente(t)) ? 'espera' : 'en_proceso';
}

/** El viernes o, si es feriado, el último día hábil de esa semana. */
export function diaDeNovedades(hoy: string, feriados: readonly string[] = []): boolean {
  return esHabil(hoy, feriados) && lunesDe(siguienteHabil(hoy, feriados)) !== lunesDe(hoy);
}
/** `ultimo`: lunes de las últimas novedades enviadas u omitidas. */
export function tocaNovedades(f: FrecuenciaNovedades, ultimo: string | null, lunes: string): boolean {
  return !ultimo || ultimo <= sumarDias(lunes, f === 'quincenal' ? -14 : -7);
}

// ---------- Lo que no puede salir ----------

const plano = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const palabras = (s: string) => s.match(/[\p{L}\p{M}\d]+/gu) ?? [];
const INTERNAS =
  /^(atras(o|os|ad[oa]s?)|retras(o|os|ad[oa]s?)|reproceso?s?|reprogramad[oa]s?|incumpl\p{L}*|basecamp|backio|prometio|timesheet)$/u;
const MONTO = /(?:US)?\$\s*\d|\bUSD\b|\d\s*d[oó]lares\b/i;
const ENLACE = /https?:|www\.|\S@\S/i;
/** Nombres que también son palabras corrientes: solo cuentan si van con mayúscula y no abren la frase. */
const TAMBIEN_PALABRA = new Set([
  'luz',
  'paz',
  'mar',
  'sol',
  'flor',
  'rosa',
  'blanca',
  'alba',
  'estrella',
  'angel',
  'victoria',
  'aurora',
  'gloria',
  'perla',
  'pilar',
  'dolores',
  'consuelo',
  'domingo',
  'leon',
]);

/**
 * Lo que impide enviar un texto, en palabras de quien lo corrige. `propios`: nombres del cliente y del proyecto, que pueden
 * coincidir con el de alguien del equipo.
 */
export function revisarTexto(texto: string, x: { equipo: readonly string[]; propios: readonly string[] }): string[] {
  const xs = palabras(texto);
  const out: string[] = [];
  const interna = xs.find((p) => INTERNAS.test(plano(p)));
  if (interna) out.push(`Usa la palabra «${interna}», que es interna`);
  if (MONTO.test(texto)) out.push('Lleva un monto');
  if (ENLACE.test(texto)) out.push('Lleva un enlace o un correo');
  const permitidas = new Set(x.propios.flatMap(palabras).map(plano));
  for (const nombre of x.equipo) {
    const primero = palabras(nombre)[0];
    if (!primero || primero.length < 3 || permitidas.has(plano(primero))) continue;
    const comun = TAMBIEN_PALABRA.has(plano(primero));
    const i = xs.findIndex((p, k) => plano(p) === plano(primero) && (!comun || (k > 0 && p[0] !== p[0]!.toLowerCase())));
    if (i >= 0) out.push(`Nombra a ${primero}, del equipo`);
  }
  return [...new Set(out)];
}

/** Al cliente se le habla de tú. «Su» también puede ser de un tercero: solo sirve para dejar en duda lo que propone la IA. */
export const trataDeUsted = (texto: string): boolean => palabras(texto).some((p) => /^(usted(es)?|sus?|suy[oa]s?)$/.test(plano(p)));

/** Un título que conviene releer antes de contárselo al cliente. */
export function tituloDudoso(titulo: string): string | null {
  const t = plano(titulo);
  if (/\bv\s?\d+\b|\bcambios\b|\bajustes?\b|\bcorr(egir|eccion|ecciones)\b/.test(t)) return 'Parece una corrección interna';
  if (/\burgente\b|\bintern[oa]s?\b|\bno (enviar|publicar|mostrar)\b|\bojo\b|[?¿!¡]/.test(t)) return 'Parece una nota interna';
  return null;
}

// ---------- Pantalla de trabajo de la ejecutiva ----------

export type EstadoEnvio = 'enviando' | 'enviado' | 'fallo' | 'rebotado';
export interface LineaVista {
  id: string;
  proyecto_id: string;
  proyecto: string;
  seccion: SeccionNovedad;
  requerimiento_ids: string[];
  frase: string;
  fecha: string | null;
  incluida: boolean;
  revisar: string | null;
  orden: number;
  /** Solo para el equipo. */
  titulos: string[];
  /** Lo que impide enviarla tal como está. */
  problemas: string[];
}
export interface PersonaNovedades {
  id: string;
  nombre: string;
  cargo: string | null;
  correo: string | null;
  recibe: boolean;
  /** Pidió no recibirlas. */
  baja: boolean;
  /** Decide o aprueba, según el mapa de la cuenta. */
  sugerida: boolean;
  visto_at: string | null;
}
export interface NovedadesVista {
  cliente_id: string;
  cliente: string;
  activa: boolean;
  frecuencia: FrecuenciaNovedades;
  puede: boolean;
  logo_url: string | null;
  personas: PersonaNovedades[];
  borrador: {
    id: string;
    periodo: string;
    asunto: string;
    nota: string;
    redactada: boolean;
    problemas: string[];
    lineas: LineaVista[];
  } | null;
  anteriores: {
    id: string;
    periodo: string;
    asunto: string;
    estado: 'enviada' | 'omitida';
    motivo_omision: string | null;
    cerrada_at: string | null;
    envios: { contacto_id: string; nombre: string; estado: EstadoEnvio }[];
  }[];
}
export interface NovedadPendiente {
  cliente_id: string;
  cliente: string;
  periodo: string;
  mia: boolean;
}
export interface PreviaNovedades {
  asunto: string;
  para: { nombre: string; correo: string }[];
  responde_a: string;
  problemas: string[];
  /** De lo que se está viendo: si algo cambia antes de enviar, el envío se detiene. */
  huella: string;
  html: string | null;
}
