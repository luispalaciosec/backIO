/**
 * Único directorio que sirve datos SIN autenticación interna.
 * Todo lo que sale de aquí pasa por sanitizeForClient() + assertClientSafe().
 */
import { Hono } from 'hono';
import { serviceClient, getProyectoByPortalToken } from '../lib/db';
import { sanitizeForClient, assertClientSafe } from '../lib/visibility';
import { portalExpirado } from '../lib/portal/token';
import { generarResumen } from '../lib/portal/resumen';
import { huella, pinDe, verificarPin } from '../lib/portal/acceso_pin';
import { limitar } from '../lib/limite';
import { log } from '../lib/logger';

export const portal = new Hono();

portal.use('*', async (c, next) => {
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'private, no-store');
  await next();
});

async function cargar(token: string) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const ctx = { db: serviceClient(), tenantId: '', usuarioId: null, origen: 'portal' as const };
  const r = await getProyectoByPortalToken(ctx, token);
  if (!r || portalExpirado(r.proyecto.fecha_entrega)) return null;
  return r;
}

portal.get('/:token', async (c) => {
  const r = await cargar(c.req.param('token'));
  if (!r) return c.json({ error: 'Portal no disponible' }, 404);
  const bloqueo = await verificarPin(c, c.req.param('token'), [await pinDe({ id: r.proyecto.cliente_id, config: r.cliente.config })]);
  if (bloqueo) return bloqueo;

  const safe = sanitizeForClient(r.proyecto, r.requerimientos);
  const out = {
    ...safe,
    cliente: { nombre: r.cliente.nombre, logo_url: r.cliente.logo_url, color_primario: r.cliente.color_primario },
  };
  assertClientSafe(out);
  return c.json(out);
});

// El resumen llama a la IA (costo): 10 por hora por enlace, además de la caché de 6 h (auditoría 10/10, punto 11).
portal.post(
  '/:token/resumen',
  limitar('portal_resumen', 10, 3600, (c) => huella(c.req.param('token') ?? '')),
  async (c) => {
    const r = await cargar(c.req.param('token'));
    if (!r) return c.json({ error: 'Portal no disponible' }, 404);
    const bloqueo = await verificarPin(c, c.req.param('token'), [await pinDe({ id: r.proyecto.cliente_id, config: r.cliente.config })]);
    if (bloqueo) return bloqueo;
    const safe = sanitizeForClient(r.proyecto, r.requerimientos);
    try {
      const resumen = await generarResumen(r.proyecto.id, r.proyecto.tenant_id, safe, r.cliente.nombre);
      return c.json({ resumen });
    } catch (err) {
      // El detalle (configuración, errores del proveedor de IA o de la base) va al log, nunca al visitante anónimo.
      log.error('[portal] resumen', r.proyecto.id, err instanceof Error ? err.message : err);
      return c.json({ error: 'El resumen no está disponible en este momento. Intenta más tarde.' }, 503);
    }
  },
);
