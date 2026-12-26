/** Mesa preferida (migración 57): si ya no está activa, las pantallas abren en toda la agencia y no en cero (26/12/2026). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const m = vi.hoisted(() => ({ preferida: null as string | null, mesas: vi.fn() }));
vi.mock('../lib/db', async (orig) => ({
  ...(await orig<object>()),
  listUsuarios: async () => [{ id: 'u1', nombre: 'Ana', mesa_preferida: m.preferida }],
}));
vi.mock('../lib/db/mesas', async (orig) => ({ ...(await orig<object>()), listMesas: m.mesas }));

import { usuarios } from '../routes/v1/usuarios';

const app = new Hono()
  .use('*', async (c, next) => {
    c.set('auth', {
      tipo: 'usuario',
      nombre: 'Ana',
      rol: 'gerencia',
      scopes: [],
      ctx: { db: {}, tenantId: 'A', usuarioId: 'u1', origen: 'ui' },
    } as never);
    await next();
  })
  .route('/', usuarios);
const preferida = async () => {
  const r = await app.request('/me');
  expect(r.status).toBe(200);
  return ((await r.json()) as { mesa_preferida: string | null }).mesa_preferida;
};

beforeEach(() => {
  m.mesas.mockReset().mockResolvedValue([
    { id: 'activa', activa: true },
    { id: 'cerrada', activa: false },
  ]);
});

describe('GET /usuarios/me: mesa preferida', () => {
  it('devuelve la guardada si está activa', async () => {
    m.preferida = 'activa';
    expect(await preferida()).toBe('activa');
  });
  it('si la mesa se desactivó o ya no existe, abre en toda la agencia', async () => {
    for (const id of ['cerrada', 'borrada']) {
      m.preferida = id;
      expect(await preferida()).toBeNull();
    }
  });
  it('sin mesa guardada no consulta las mesas', async () => {
    m.preferida = null;
    expect(await preferida()).toBeNull();
    expect(m.mesas).not.toHaveBeenCalled();
  });
  it('si no se pueden leer las mesas, la sesión abre igual', async () => {
    m.preferida = 'activa';
    m.mesas.mockRejectedValue(new Error('base ocupada'));
    expect(await preferida()).toBeNull();
  });
});
