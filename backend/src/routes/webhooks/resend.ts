/**
 * Avisos de Resend: un correo de confirmación que no llegó pone la factura en rojo (docs/25) y uno de novedades deja de
 * enviarse a esa persona (docs/26). Firma estándar de Svix:
 * HMAC-SHA256 de `id.timestamp.cuerpo` con el secreto en base64. Sin secreto configurado se rechaza todo.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { env } from '../../config/env';
import { ETIQUETA_ENLACE, registrarRebote } from '../../lib/cuentas/confirmacion';
import { ETIQUETA_NOVEDAD, registrarReboteNovedad } from '../../lib/novedades/enviar';

export const resendWebhook = new Hono();

const NO_LLEGO = new Set(['email.bounced', 'email.failed', 'email.suppressed']);
const evento = z.object({ type: z.string(), data: z.object({ email_id: z.string().max(100), tags: z.unknown().optional() }) });
const conEnlace = z.object({ [ETIQUETA_ENLACE]: z.string().uuid() });
const conNovedad = z.object({ [ETIQUETA_NOVEDAD]: z.string().uuid() });

export function firmaValida(
  raw: string,
  h: { id?: string; ts?: string; firma?: string },
  secreto: string | undefined,
  ahora = Date.now(),
): boolean {
  if (!secreto || !h.id || !h.ts || !h.firma) return false;
  const ts = Number(h.ts);
  if (!Number.isFinite(ts) || Math.abs(ahora / 1000 - ts) > 300) return false;
  const esperada = createHmac('sha256', Buffer.from(secreto.replace(/^whsec_/, ''), 'base64'))
    .update(`${h.id}.${h.ts}.${raw}`)
    .digest();
  return h.firma.split(' ').some((x) => {
    const [version, valor] = x.split(',');
    const dada = Buffer.from(valor ?? '', 'base64');
    return version === 'v1' && dada.length === esperada.length && timingSafeEqual(dada, esperada);
  });
}

resendWebhook.post('/', async (c) => {
  const raw = await c.req.text();
  const h = { id: c.req.header('svix-id'), ts: c.req.header('svix-timestamp'), firma: c.req.header('svix-signature') };
  if (!firmaValida(raw, h, env().RESEND_WEBHOOK_SECRET)) return c.text('unauthorized', 401);
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(raw);
  } catch {
    return c.json({ error: 'bad json' }, 400);
  }
  const e = evento.safeParse(cuerpo);
  if (!e.success || !NO_LLEGO.has(e.data.type)) return c.json({ ok: true, ignorado: true });
  const novedad = conNovedad.safeParse(e.data.data.tags);
  if (novedad.success)
    return c.json({ ok: true, registrado: await registrarReboteNovedad(e.data.data.email_id, novedad.data[ETIQUETA_NOVEDAD]) });
  const tags = conEnlace.safeParse(e.data.data.tags);
  return c.json({ ok: true, registrado: await registrarRebote(e.data.data.email_id, tags.data?.[ETIQUETA_ENLACE]) });
});
