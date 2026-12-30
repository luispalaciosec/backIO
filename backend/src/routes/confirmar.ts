/** Público, sin sesión: el cliente confirma que recibió una factura (docs/25). El enlace del correo es la credencial. */
import { Hono } from 'hono';
import { z } from 'zod';
import { responderConfirmacion, verConfirmacion } from '../lib/cuentas/confirmacion';
import { ipCliente } from '../lib/ip';
import { limitar } from '../lib/limite';
import { zValidator } from '../lib/validacion';

export const confirmar = new Hono();

confirmar.use('*', async (c, next) => {
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'private, no-store');
  await next();
});
confirmar.use('*', limitar('confirmar', 30, 60, ipCliente));

const NO_SIRVE = { error: 'Este enlace no sirve o ya caducó' };

/** Ver no confirma nada: los antivirus de correo abren los enlaces solos. */
confirmar.get('/:token', async (c) => {
  const v = await verConfirmacion(c.req.param('token'));
  return v ? c.json(v) : c.json(NO_SIRVE, 404);
});

confirmar.post('/:token', zValidator('json', z.object({ respuesta: z.enum(['recibida', 'no_corresponde']) })), async (c) => {
  const v = await responderConfirmacion(c.req.param('token'), c.req.valid('json').respuesta);
  return v ? c.json(v) : c.json(NO_SIRVE, 404);
});
