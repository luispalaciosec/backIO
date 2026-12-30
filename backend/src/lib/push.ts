/**
 * Avisos push al celular y al navegador (Web Push, docs/24-avisos-push; aprobado por Luis el 29/11/2026).
 *
 * - Cada persona los activa por dispositivo (`push_suscripciones`). El aviso viaja cifrado por el servicio de push del
 *   navegador (Google, Apple, Mozilla), que no puede leerlo.
 * - Solo de lunes a viernes de 8:00 a 19:00 (hora de Guayaquil). Fuera de ese horario no sale nada al celular: el aviso
 *   queda en la campana de BackIO, como siempre.
 * - Administración prende o apaga cada tipo y elige el ícono (Admin → Avisos push). Por defecto, todos prendidos.
 * - Solo títulos cortos y un enlace: nunca texto de Basecamp (regla 1).
 */
// web-push 4 es solo ESM y sin export por defecto: se importa la función por nombre.
import { sendNotification } from 'web-push';
import { env, frontendOrigins } from '../config/env';
import { log } from './logger';
import { borrarSuscripcionVencida, leerConfigPush, marcarEnvio, suscripcionesDe, type SuscripcionPush } from './db/push';

export const TIPOS_PUSH = {
  daily_publicado: 'El daily de su mesa está publicado: para que lo revisen',
  weekly_publicado: 'El plan, el acta o el acumulado del weekly está publicado',
  kpis_listos: 'Sus KPIs del mes están listos',
  aprobacion_cliente: 'El cliente aprobó o pidió ajustes en una tarea suya',
  cobro_en_riesgo: 'Un cobro de sus cuentas está en riesgo o falta un paso',
  sin_horas: 'No pusieron horas hoy en sus tareas en curso (17:30)',
} as const;
export type TipoPush = keyof typeof TIPOS_PUSH;

export const ICONO_POR_DEFECTO = '/icon-192.png';

export function pushConfigurado(): boolean {
  const e = env();
  return !!(e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY);
}

export function clavePublicaPush(): string | null {
  return env().VAPID_PUBLIC_KEY ?? null;
}

/** Lunes a viernes, de 8:00 a 19:00 en Guayaquil. */
export function enHorarioDeAvisos(ahora = new Date()): boolean {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(ahora);
  const dia = partes.find((p) => p.type === 'weekday')?.value ?? '';
  const hora = Number(partes.find((p) => p.type === 'hour')?.value ?? -1);
  return !['Sat', 'Sun'].includes(dia) && hora >= 8 && hora < 19;
}

export interface AvisoPush {
  titulo: string;
  cuerpo: string;
  /** Ruta de BackIO que abre el aviso (por defecto, Mi día). */
  ruta?: string;
}

/** Ícono de la notificación: el que eligió administración, o el de BackIO. Siempre una URL absoluta. */
function urlIcono(icono: string | null): string {
  const base = frontendOrigins()[0] ?? '';
  const i = icono?.trim() || ICONO_POR_DEFECTO;
  return /^https:\/\//.test(i) ? i : `${base}${i.startsWith('/') ? i : `/${i}`}`;
}

type Destino = Pick<SuscripcionPush, 'id' | 'endpoint' | 'p256dh' | 'auth'>;

/**
 * Envía el aviso a esos dispositivos sin tocar la base: lo usa también la guardia cuando la base está caída
 * (lib/guardia_base.ts). Devuelve los que salieron y los vencidos (404/410), que borra quien llama si puede.
 */
export async function mandarPush(
  subs: Destino[],
  tag: string,
  aviso: AvisoPush,
  icono: string | null = null,
  urgency: 'normal' | 'high' = 'normal',
): Promise<{ ok: string[]; vencidas: string[] }> {
  const ok: string[] = [];
  const vencidas: string[] = [];
  if (!pushConfigurado() || !subs.length) return { ok, vencidas };
  const e = env();
  const vapid = {
    subject: e.VAPID_SUBJECT || frontendOrigins()[0] || 'https://backio.vercel.app',
    publicKey: e.VAPID_PUBLIC_KEY!,
    privateKey: e.VAPID_PRIVATE_KEY!,
  };
  const payload = JSON.stringify({
    titulo: aviso.titulo.slice(0, 120),
    cuerpo: aviso.cuerpo.slice(0, 240),
    url: aviso.ruta?.startsWith('/') ? aviso.ruta : '/mi-dia',
    icono: urlIcono(icono),
    tag,
  });
  await Promise.all(
    subs.map(async (s) => {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: 4 * 3600,
          vapidDetails: vapid,
          urgency,
        });
        ok.push(s.id);
      } catch (err) {
        const codigo = (err as { statusCode?: number }).statusCode;
        if (codigo === 404 || codigo === 410) vencidas.push(s.id);
        else log.warn('[push] no salió un aviso', { tag, codigo, error: err instanceof Error ? err.message : String(err) });
      }
    }),
  );
  return { ok, vencidas };
}

/**
 * Envía un aviso a los dispositivos de esas personas. No lanza errores: un aviso que no sale no debe tumbar lo que lo
 * originó. `forzar` (solo para «Probar en este dispositivo») ignora el horario y la configuración.
 */
export async function enviarPush(
  tenantId: string,
  usuarioIds: string[],
  tipo: TipoPush | 'prueba',
  aviso: AvisoPush,
  opts: { forzar?: boolean } = {},
): Promise<{ enviados: number; motivo?: string }> {
  try {
    if (!pushConfigurado()) return { enviados: 0, motivo: 'sin_configurar' };
    if (!usuarioIds.length) return { enviados: 0 };
    if (!opts.forzar && !enHorarioDeAvisos()) return { enviados: 0, motivo: 'fuera_de_horario' };
    const config = await leerConfigPush(tenantId);
    if (!opts.forzar && tipo !== 'prueba' && config.tipos[tipo] === false) return { enviados: 0, motivo: 'apagado' };
    const subs = await suscripcionesDe(tenantId, [...new Set(usuarioIds)]);
    if (!subs.length) return { enviados: 0 };
    const { ok, vencidas } = await mandarPush(subs, tipo, aviso, config.icono);
    // 404/410: el dispositivo ya no existe (desinstalaron o quitaron el permiso). Se borra.
    for (const id of vencidas) await borrarSuscripcionVencida(id);
    await marcarEnvio(ok);
    return { enviados: ok.length };
  } catch (err) {
    log.error('[push] error al enviar', err);
    return { enviados: 0, motivo: 'error' };
  }
}
