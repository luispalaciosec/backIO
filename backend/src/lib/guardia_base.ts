/**
 * Guardia de la base (caída del 09/12/2026: 13 horas sin servicio sin que nadie se enterara).
 *
 * El disyuntor (db/disyuntor.ts) ya sabe cuándo la base deja de responder; la guardia actúa sobre eso:
 *  - A los 5 minutos de caída avisa por correo y push a las personas admin (y a ALERTA_CORREOS).
 *  - A los 10 minutos reinicia el proyecto de Supabase con la API de administración, si hay SUPABASE_ACCESS_TOKEN.
 *    Si sigue caída, reintenta cada 20 minutos, hasta 3 reinicios; después avisa que no se recupera sola.
 *  - Cuando vuelve, avisa cuánto duró.
 *
 * Como la base está caída justo cuando hay que avisar, los destinatarios (correo y dispositivos) se recuerdan en memoria
 * mientras la base responde. ALERTA_CORREOS cubre el caso de un proceso que arrancó con la base ya caída.
 * Corre aparte del scheduler: el scheduler se detiene mientras la base está en pausa.
 */
import { env, frontendOrigins } from '../config/env';
import { caidaDesdeMs } from './db/disyuntor';
import { tenantsActivos } from './db/cron_runs';
import { usuariosActivosPorRol } from './db/notificaciones';
import { suscripcionesDe, type SuscripcionPush } from './db/push';
import { mandarPush } from './push';
import { emailHabilitado, plantillaHtml, sendEmail } from './notificaciones/email';
import { log } from './logger';

const MIN = 60_000;
export const AVISO_TRAS_MS = 5 * MIN;
export const REINICIO_TRAS_MS = 10 * MIN;
export const ENTRE_REINICIOS_MS = 20 * MIN;
export const MAX_REINICIOS = 3;
const REFRESCO_DESTINATARIOS_MS = 30 * MIN;

export type Accion = 'avisar_caida' | 'reiniciar' | 'avisar_sin_recuperar' | 'avisar_vuelta';

export interface EstadoGuardia {
  /** Inicio de la caída que se está siguiendo (0 = ninguna). */
  caidaDesde: number;
  avisada: boolean;
  reinicios: number;
  ultimoReinicio: number;
  rendida: boolean;
}

export const estadoInicial = (): EstadoGuardia => ({ caidaDesde: 0, avisada: false, reinicios: 0, ultimoReinicio: 0, rendida: false });

/** Decide qué hacer en este minuto. Puro: el estado nuevo y las acciones. */
export function decidir(
  e: EstadoGuardia,
  caidaDesde: number,
  ahora: number,
  puedeReiniciar: boolean,
): { estado: EstadoGuardia; acciones: Accion[]; duracionMs: number } {
  if (!caidaDesde) {
    const duracionMs = e.caidaDesde ? ahora - e.caidaDesde : 0;
    return { estado: estadoInicial(), acciones: e.avisada ? ['avisar_vuelta'] : [], duracionMs };
  }
  const s: EstadoGuardia = e.caidaDesde ? { ...e } : { ...estadoInicial(), caidaDesde };
  const dur = ahora - s.caidaDesde;
  const acciones: Accion[] = [];
  if (!s.avisada && dur >= AVISO_TRAS_MS) {
    acciones.push('avisar_caida');
    s.avisada = true;
  }
  const tocaOtro = !s.ultimoReinicio || ahora - s.ultimoReinicio >= ENTRE_REINICIOS_MS;
  if (puedeReiniciar && dur >= REINICIO_TRAS_MS && s.reinicios < MAX_REINICIOS && tocaOtro) {
    acciones.push('reiniciar');
    s.reinicios += 1;
    s.ultimoReinicio = ahora;
  }
  // Hace falta una persona: ya se reinició 3 veces y sigue caída, o no hay token y pasó una hora.
  const agotada = puedeReiniciar ? s.reinicios >= MAX_REINICIOS && tocaOtro : dur >= 60 * MIN;
  if (!s.rendida && agotada && !acciones.includes('reiniciar')) {
    acciones.push('avisar_sin_recuperar');
    s.rendida = true;
  }
  return { estado: s, acciones, duracionMs: dur };
}

/** Ref del proyecto a partir de SUPABASE_URL (https://<ref>.supabase.co). */
export function refProyecto(url: string): string | null {
  const m = /^https:\/\/([a-z0-9]+)\.supabase\.co/i.exec(url);
  return m ? m[1]! : null;
}

export const minutos = (ms: number) => {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
};

// ── Destinatarios recordados ──────────────────────────────────────────────────────────────────────────────────────
let correos = new Set<string>();
let dispositivos: Pick<SuscripcionPush, 'id' | 'endpoint' | 'p256dh' | 'auth'>[] = [];
let refrescadoAt = 0;

async function refrescarDestinatarios(ahora: number): Promise<void> {
  if (ahora - refrescadoAt < REFRESCO_DESTINATARIOS_MS) return;
  refrescadoAt = ahora;
  try {
    const nuevosCorreos = new Set<string>();
    const nuevos: typeof dispositivos = [];
    for (const tenantId of await tenantsActivos()) {
      const admins = await usuariosActivosPorRol(tenantId, ['admin']);
      for (const a of admins) if (a.email) nuevosCorreos.add(a.email.toLowerCase());
      if (admins.length)
        nuevos.push(
          ...(await suscripcionesDe(
            tenantId,
            admins.map((a) => a.id),
          )),
        );
    }
    correos = nuevosCorreos;
    dispositivos = nuevos.map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth }));
  } catch (err) {
    // Se queda con la lista anterior.
    log.warn('[guardia] no se pudieron refrescar los destinatarios', err instanceof Error ? err.message : err);
  }
}

function todosLosCorreos(): string[] {
  const extra = (env().ALERTA_CORREOS ?? '')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c.includes('@'));
  return [...new Set([...correos, ...extra])];
}

async function avisar(titulo: string, cuerpo: string): Promise<void> {
  const url = `${frontendOrigins()[0] ?? 'https://backio.vercel.app'}/admin/servicios`;
  const destinos = todosLosCorreos();
  if (emailHabilitado()) {
    await Promise.all(
      destinos.map((to) =>
        sendEmail({
          to,
          subject: `BackIO · ${titulo}`,
          html: plantillaHtml(titulo, cuerpo, url, { accion: 'Ver servicios' }),
          text: `${titulo}\n\n${cuerpo}\n\n${url}`,
        }).catch((err) => log.error('[guardia] no salió el correo de alerta', err instanceof Error ? err.message : err)),
      ),
    );
  }
  const { ok } = await mandarPush(dispositivos, 'guardia_base', { titulo, cuerpo, ruta: '/admin/servicios' }, null, 'high').catch(() => ({
    ok: [] as string[],
  }));
  log.info(`[guardia] aviso «${titulo}»: ${destinos.length} correos, ${ok.length} dispositivos`);
}

async function reiniciarSupabase(): Promise<boolean> {
  const token = env().SUPABASE_ACCESS_TOKEN;
  const ref = refProyecto(env().SUPABASE_URL);
  if (!token || !ref) return false;
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/restart`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      log.error(`[guardia] Supabase no aceptó el reinicio (HTTP ${res.status})`);
      return false;
    }
    log.error('[guardia] base caída: se pidió reiniciar el proyecto de Supabase');
    return true;
  } catch (err) {
    log.error('[guardia] no se pudo pedir el reinicio', err instanceof Error ? err.message : err);
    return false;
  }
}

let estado = estadoInicial();

export async function tickGuardia(ahora = Date.now()): Promise<void> {
  const caida = caidaDesdeMs();
  if (!caida) await refrescarDestinatarios(ahora);
  const puede = !!env().SUPABASE_ACCESS_TOKEN && !!refProyecto(env().SUPABASE_URL);
  const r = decidir(estado, caida, ahora, puede);
  estado = r.estado;
  for (const a of r.acciones) {
    if (a === 'avisar_caida')
      await avisar(
        'La base de datos no responde',
        `BackIO está sin servicio desde hace ${minutos(r.duracionMs)}.\n${
          puede
            ? 'Si sigue así, se reinicia sola a los 10 minutos.'
            : 'Hay que reiniciarla: Supabase → Project Settings → General → Restart project.'
        }`,
      );
    if (a === 'reiniciar') {
      const pedido = await reiniciarSupabase();
      if (pedido)
        await avisar(
          `Reiniciando la base (intento ${estado.reinicios} de ${MAX_REINICIOS})`,
          `Lleva ${minutos(r.duracionMs)} sin responder. Se pidió reiniciar el proyecto de Supabase; tarda unos minutos y no se pierden datos.`,
        );
    }
    if (a === 'avisar_sin_recuperar')
      await avisar(
        'La base sigue sin responder',
        `Lleva ${minutos(r.duracionMs)} caída${
          estado.reinicios ? ` y ya se reinició ${estado.reinicios} veces` : ''
        }. Revisa Supabase (estado, memoria, disco) y, si sigue igual, abre un ticket en Supabase Support.`,
      );
    if (a === 'avisar_vuelta')
      await avisar(
        'La base volvió a responder',
        `BackIO estuvo sin servicio ${minutos(r.duracionMs)}. Las tareas atrasadas se ponen al día solas.`,
      );
  }
}

/** Arranca la guardia: cada minuto. Solo en el proceso que corre el scheduler (producción). */
export function startGuardia(): void {
  if (process.env.ENABLE_INTERNAL_CRON !== '1') return;
  log.info(`[guardia] activa · reinicio automático ${env().SUPABASE_ACCESS_TOKEN ? 'sí' : 'no (falta SUPABASE_ACCESS_TOKEN)'}`);
  const tick = () => void tickGuardia().catch((err) => log.error('[guardia] tick', err instanceof Error ? err.message : err));
  setInterval(tick, MIN);
  setTimeout(tick, 20_000);
}
