import { Hono } from 'hono';
import { requireScope, ctxOf } from '../../lib/auth/middleware';
import { z } from 'zod';
import { zValidator } from '../../lib/validacion';
import { getMesa, listUsuarios } from '../../lib/db';
import { guardarMesaPreferida } from '../../lib/db/usuarios';
import { listMesas } from '../../lib/db/mesas';
import type { DbCtx } from '../../lib/db/client';

export const usuarios = new Hono();

/** `?incluir=inactivos` suma a quienes ya no tienen acceso (con `activo: false`), para mostrar nombres en la historia. */
usuarios.get('/', requireScope('read:capacidad'), async (c) => {
  const items = await listUsuarios(ctxOf(c), { incluirInactivos: c.req.query('incluir') === 'inactivos' });
  return c.json({ items: items.map(({ email: _e, mesa_preferida: _m, ...u }) => u), total: items.length });
});

/**
 * La mesa guardada, solo si sigue activa. Si no, null (toda la agencia): filtrar por una mesa desactivada deja todas las
 * pantallas en cero y sin ningún botón marcado. Si no se pueden leer las mesas, también null: /me no debe fallar por esto.
 */
async function preferidaActiva(ctx: DbCtx, mesaId: string | null | undefined): Promise<string | null> {
  if (!mesaId) return null;
  const mesas = await listMesas(ctx).catch(() => []);
  return mesas.some((m) => m.id === mesaId && m.activa) ? mesaId : null;
}

usuarios.get('/me', async (c) => {
  const a = c.get('auth');
  // Mesa preferida (migración 57): sale de la lista en caché, así /me no suma una consulta por pantalla.
  const yo = a.ctx.usuarioId ? (await listUsuarios(ctxOf(c))).find((u) => u.id === a.ctx.usuarioId) : undefined;
  return c.json({
    tipo: a.tipo,
    nombre: a.nombre,
    rol: a.rol,
    scopes: a.scopes,
    tenant_id: a.ctx.tenantId,
    usuario_id: a.ctx.usuarioId,
    mesa_preferida: await preferidaActiva(ctxOf(c), yo?.mesa_preferida),
  });
});

/** La mesa que la persona eligió en la barra de mesa y período; las demás pantallas abren en ella. Null = toda la agencia. */
usuarios.put('/me/mesa', zValidator('json', z.object({ mesa_id: z.string().uuid().nullable() })), async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.usuarioId) return c.json({ error: 'Solo una persona tiene mesa preferida' }, 400);
  const { mesa_id } = c.req.valid('json');
  if (mesa_id && !(await getMesa(ctx, mesa_id))) return c.json({ error: 'Mesa no encontrada' }, 404);
  await guardarMesaPreferida(ctx, ctx.usuarioId, mesa_id);
  return c.json({ ok: true });
});
