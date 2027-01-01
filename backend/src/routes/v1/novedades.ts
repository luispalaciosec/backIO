/**
 * Novedades para el cliente (docs/26). Solo personas de gestión con sesión de BackIO: ni colaboradores, ni llaves de API, ni
 * agentes. Cambiar, aprobar y enviar: la ejecutiva de la cuenta, operaciones, gerencia y admin.
 */
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { MAX_FRASE } from '@backio/shared';
import { ctxOf } from '../../lib/auth/middleware';
import { esGerenciaOAdmin, esGestionHumana } from '../../lib/auth/roles';
import { MAX_LOGO, guardarLogo } from '../../lib/logos';
import { limitar } from '../../lib/limite';
import { aprobarYEnviar, copiarEnlace, previaNovedades, reintentar } from '../../lib/novedades/enviar';
import {
  conServicio,
  configurar,
  cuentaNovedades,
  exigirAprobador,
  guardarBorrador,
  omitir,
  pendientes,
  prepararBorrador,
  verNovedades,
} from '../../lib/novedades/service';
import { unaLinea, zValidator } from '../../lib/validacion';

export const novedades = new Hono();

novedades.use('*', async (c, next) => {
  if (!esGestionHumana(c.get('auth'))) return c.json({ error: 'Las novedades para el cliente son para personas de gestión' }, 403);
  await next();
});

const todas = (c: Context) => esGerenciaOAdmin(c.get('auth')) || c.get('auth').rol === 'operaciones';
const id = z.string().uuid();
const parametros = (...xs: string[]) => zValidator('param', z.object(Object.fromEntries(xs.map((x) => [x, id]))));
const quien = (c: Context) => c.get('auth').ctx.usuarioId ?? 'x';
const vista = async (c: Context, status: 200 | 201 = 200) =>
  c.json(await verNovedades(ctxOf(c), c.req.param('clienteId')!, todas(c)), status);

novedades.get('/pendientes', async (c) => {
  const items = (await pendientes(ctxOf(c))).map(({ ejecutivas: _, ...p }) => p);
  return c.json({ items });
});
novedades.get('/:clienteId', parametros('clienteId'), (c) => vista(c));

novedades.put(
  '/:clienteId/config',
  parametros('clienteId'),
  zValidator('json', z.object({ activa: z.boolean(), frecuencia: z.enum(['semanal', 'quincenal']), reciben: z.array(id).max(50) })),
  async (c) => {
    await configurar(ctxOf(c), c.req.param('clienteId'), c.req.valid('json'), todas(c));
    return vista(c);
  },
);

/** Llama a la IA (costo): hasta 20 por hora y persona. */
novedades.post(
  '/:clienteId/borrador',
  parametros('clienteId'),
  limitar('novedades_borrador', 20, 3600, quien),
  zValidator('json', z.object({ rehacer: z.boolean().default(false) })),
  async (c) => {
    const ctx = ctxOf(c);
    const { cuenta } = await cuentaNovedades(conServicio(ctx), c.req.param('clienteId'));
    exigirAprobador(ctx, cuenta, todas(c));
    await prepararBorrador(ctx, c.req.param('clienteId'), c.req.valid('json'));
    return vista(c, 201);
  },
);

novedades.put(
  '/:clienteId/borrador/:id',
  parametros('clienteId', 'id'),
  zValidator(
    'json',
    z.object({
      asunto: unaLinea(0, 120),
      nota: z.string().trim().max(600),
      lineas: z.array(z.object({ id, frase: unaLinea(0, MAX_FRASE), incluida: z.boolean(), sin_fecha: z.boolean().optional() })).max(100),
    }),
  ),
  async (c) => {
    await guardarBorrador(ctxOf(c), c.req.param('clienteId'), c.req.param('id'), c.req.valid('json'), todas(c));
    return vista(c);
  },
);
novedades.get('/:clienteId/borrador/:id/correo', parametros('clienteId', 'id'), async (c) =>
  c.json(await previaNovedades(ctxOf(c), c.req.param('clienteId'), c.req.param('id'), todas(c))),
);
novedades.post(
  '/:clienteId/borrador/:id/enviar',
  parametros('clienteId', 'id'),
  zValidator('json', z.object({ huella: z.string().regex(/^[0-9a-f]{64}$/) })),
  async (c) => {
    const r = await aprobarYEnviar(ctxOf(c), c.req.param('clienteId'), c.req.param('id'), todas(c), c.req.valid('json').huella);
    return c.json({ ...r, vista: await verNovedades(ctxOf(c), c.req.param('clienteId'), todas(c)) });
  },
);
novedades.post(
  '/:clienteId/borrador/:id/omitir',
  parametros('clienteId', 'id'),
  zValidator('json', z.object({ motivo: unaLinea(3, 200) })),
  async (c) => {
    await omitir(ctxOf(c), c.req.param('clienteId'), c.req.param('id'), c.req.valid('json').motivo, todas(c));
    return vista(c);
  },
);

const persona = z.object({ contacto_id: id });
novedades.post('/:clienteId/enviadas/:id/reintentar', parametros('clienteId', 'id'), zValidator('json', persona), async (c) => {
  await reintentar(ctxOf(c), c.req.param('clienteId'), c.req.param('id'), c.req.valid('json').contacto_id, todas(c));
  return vista(c);
});
novedades.post(
  '/:clienteId/enlace',
  parametros('clienteId'),
  limitar('novedades_enlace', 30, 3600, quien),
  zValidator('json', persona),
  async (c) => c.json({ url: await copiarEnlace(ctxOf(c), c.req.param('clienteId'), c.req.valid('json').contacto_id, todas(c)) }, 201),
);

/** Logo de la empresa: el archivo va como cuerpo de la petición. */
novedades.put('/:clienteId/logo', parametros('clienteId'), limitar('logo', 20, 3600, quien), async (c) => {
  const ctx = conServicio(ctxOf(c));
  const { cuenta } = await cuentaNovedades(ctx, c.req.param('clienteId'));
  exigirAprobador(ctx, cuenta, todas(c));
  const archivo = Buffer.from(await c.req.arrayBuffer());
  if (archivo.length > MAX_LOGO) return c.json({ error: 'La imagen es demasiado grande (máximo 1 MB)' }, 413);
  return c.json({ logo_url: await guardarLogo(ctx, cuenta.duena.id, archivo) });
});
