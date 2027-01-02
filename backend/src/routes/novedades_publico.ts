/**
 * Público, sin sesión: la página de novedades del cliente (docs/26). ZONA DE REVISIÓN. El enlace personal es la credencial y,
 * si el cliente tiene PIN del portal, también se pide aquí. Todo sale de paginaCliente().
 */
import { Hono, type Context } from 'hono';
import { ipCliente } from '../lib/ip';
import { limitar } from '../lib/limite';
import { abrirEnlace, darseDeBaja, registrarVisto, verPagina, type Visita } from '../lib/novedades/pagina';
import { pinDe, verificarPin } from '../lib/portal/acceso_pin';

export const novedadesPublico = new Hono();

novedadesPublico.use('*', async (c, next) => {
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'private, no-store');
  await next();
});
novedadesPublico.use('*', limitar('novedades', 60, 60, ipCliente));

const NO_SIRVE = { error: 'Este enlace no sirve o ya caducó' };

async function entrar(c: Context, hacer: (v: Visita) => Promise<Response>): Promise<Response> {
  const token = c.req.param('token') ?? '';
  const v = await abrirEnlace(token);
  if (!v) return c.json(NO_SIRVE, 404);
  const pines = await Promise.all([...new Map([v.x.cuenta.duena, ...v.x.cuenta.clientes].map((y) => [y.id, y])).values()].map(pinDe));
  return (await verificarPin(c, token, pines)) ?? hacer(v);
}

novedadesPublico.get('/:token', (c) => entrar(c, async (v) => c.json(await verPagina(v))));
novedadesPublico.post('/:token/visto', (c) =>
  entrar(c, async (v) => {
    await registrarVisto(v);
    return c.json({ ok: true });
  }),
);
/** Pide un clic en la página: los antivirus abren los enlaces de los correos. */
novedadesPublico.post('/:token/baja', (c) =>
  entrar(c, async (v) => {
    await darseDeBaja(v);
    return c.json({ ok: true });
  }),
);
