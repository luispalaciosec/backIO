/**
 * Fechas de negocio: BackIO opera en hora de Guayaquil (UTC-5, sin horario de verano). En la base todo va en UTC;
 * aquí se decide a qué día local pertenece un instante y dónde empieza o termina un día local.
 * Una sola definición para backend y frontend (auditoría 10/10, B4 y B5).
 */
export const ZONA = 'America/Guayaquil';
const OFFSET = '-05:00';

const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día local (YYYY-MM-DD) de un instante ISO. Si ya viene una fecha sin hora, se devuelve tal cual. */
export function diaLocal(iso: string): string;
export function diaLocal(iso: string | null | undefined): string | null;
export function diaLocal(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (iso.length <= 10) return iso;
  return formatoDia.format(new Date(iso));
}

/** Hoy en Guayaquil (YYYY-MM-DD). */
export function hoyLocal(ahora: Date = new Date()): string {
  return formatoDia.format(ahora);
}

/** Suma n días a una fecha YYYY-MM-DD (n puede ser negativo). */
export function sumarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** ¿Se trabaja ese día? De lunes a viernes, menos los feriados (Admin → Feriados). */
export function esHabil(dia: string, feriados: readonly string[] = []): boolean {
  const d = new Date(`${dia}T12:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6 && !feriados.includes(dia);
}

/** El día hábil que sigue a `dia`. */
export function siguienteHabil(dia: string, feriados: readonly string[] = []): string {
  let d = sumarDias(dia, 1);
  while (!esHabil(d, feriados)) d = sumarDias(d, 1);
  return d;
}

/** El día hábil anterior a `dia`. */
export function anteriorHabil(dia: string, feriados: readonly string[] = []): string {
  let d = sumarDias(dia, -1);
  while (!esHabil(d, feriados)) d = sumarDias(d, -1);
  return d;
}

/** En qué día hábil cuenta lo que pasó en `dia`: el mismo o, si no fue hábil, el siguiente que sí. */
export function diaQueCuenta(dia: string, feriados: readonly string[] = []): string {
  return esHabil(dia, feriados) ? dia : siguienteHabil(dia, feriados);
}

/** Lunes de la semana de una fecha YYYY-MM-DD. */
export function lunesDe(dia: string): string {
  const dow = (new Date(`${dia}T12:00:00Z`).getUTCDay() + 6) % 7;
  return sumarDias(dia, -dow);
}

/** Instante ISO (UTC) en que empieza el día local. */
export function inicioDiaLocal(dia: string): string {
  return new Date(`${dia}T00:00:00${OFFSET}`).toISOString();
}

/** Último segundo del día local, como instante ISO (UTC). */
export function finDiaLocal(dia: string): string {
  return new Date(`${dia}T23:59:59${OFFSET}`).toISOString();
}

const formatoHora = new Intl.DateTimeFormat('es-EC', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Hora local (HH:MM) de un instante ISO. */
export function horaLocal(iso: string): string {
  return formatoHora.format(new Date(iso));
}

/** '2026-10-29' → '29/10/2026', como se muestran las fechas al equipo. */
export function fechaDMA(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** '2026-12-23' → 'miércoles 23' o, con el mes, 'miércoles 23/12'. */
export function diaLegible(dia: string, conMes = false): string {
  const d = `${DIAS_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]} ${Number(dia.slice(8, 10))}`;
  return conMes ? `${d}/${dia.slice(5, 7)}` : d;
}

/** '2026-10' → 'octubre 2026'. */
export function mesLegible(mes: string): string {
  const [a, m] = mes.split('-');
  const nombres = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return `${nombres[Number(m) - 1] ?? mes} ${a}`;
}
