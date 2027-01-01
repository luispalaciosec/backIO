/**
 * PIN de las páginas del cliente (portal y novedades): comparación con el hash y bloqueo tras 8 fallos por token+IP o 30 por
 * token (cualquier IP) en 15 min. Los contadores viven en Postgres (`limites`, migración 28): sobreviven reinicios y despliegues.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { ipCliente } from '../ip';
import { estadoLimite, limpiarLimite, sumarIntento } from '../limite';
import { leerHashPin, pinCoincide } from './pin';

const VENTANA_SEG = 15 * 60;
const MAX_POR_IP = 8;
const MAX_POR_TOKEN = 30;
/** El token es una credencial: en la tabla de límites solo va su huella. */
export const huella = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 24);

/** Credencial: el hash de `portal_pines` o, solo mientras no se migre, el PIN en claro de config. */
export interface PinCliente {
  hash: string | null;
  claro: string | null;
}
function coincide(dado: string, pin: PinCliente): boolean {
  if (pin.hash) return pinCoincide(dado, pin.hash);
  const a = Buffer.from(dado),
    b = Buffer.from(pin.claro ?? '');
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function pinDe(c: { id: string; config?: Record<string, unknown> | null }): Promise<PinCliente> {
  const hash = await leerHashPin(c.id);
  const claro = (c.config?.portal_pin as string | undefined) || null;
  return { hash, claro: hash ? null : claro };
}
/** null = puede pasar. Con varios (una empresa con varios proyectos) sirve cualquiera; si uno tiene PIN, se pide. */
export async function verificarPin(c: Context, token: string, pines: PinCliente[]): Promise<Response | null> {
  const puestos = pines.filter((p) => p.hash || p.claro);
  if (!puestos.length) return null;
  const kIp = `pin:${huella(token)}:${ipCliente(c)}`;
  const kToken = `pin:${huella(token)}:*`;
  // Bloqueado si ya acumuló el máximo de fallos (por IP o por token) en la ventana.
  const [eIp, eToken] = await Promise.all([
    estadoLimite(kIp, MAX_POR_IP - 1, VENTANA_SEG),
    estadoLimite(kToken, MAX_POR_TOKEN - 1, VENTANA_SEG),
  ]);
  if (eIp.excedido || eToken.excedido) return c.json({ error: 'Demasiados intentos. Espera 15 minutos.', requiere_pin: true }, 429);
  const dado = (c.req.header('x-portal-pin') ?? '').slice(0, 20);
  if (puestos.some((p) => coincide(dado, p))) {
    await limpiarLimite(kIp);
    return null;
  }
  await Promise.all([sumarIntento(kIp, MAX_POR_IP, VENTANA_SEG), sumarIntento(kToken, MAX_POR_TOKEN, VENTANA_SEG)]);
  return c.json({ error: 'PIN requerido', requiere_pin: true }, 401);
}
