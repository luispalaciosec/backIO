/** RUC del cliente (migración 60): tabla aparte y solo para personas de gestión con sesión de la UI. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const m = vi.hoisted(() => ({ auth: {} as Record<string, unknown>, ficha: vi.fn() }));
vi.mock('../lib/auth/middleware', async (orig) => ({
  ...(await orig<object>()),
  requireScope: () => async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('auth', m.auth);
    await next();
  },
}));
vi.mock('../lib/clientes/ficha', () => ({ fichaCliente: m.ficha }));

import { guardarRuc, rucDeCliente } from '../lib/db/datos_fiscales';
import { clientes } from '../routes/v1/clientes';

type Fila = Record<string, unknown>;
let filas: Fila[] = [];
let error: { code: string; message: string } | null = null;
const upsert = vi.fn();
/** Dos empresas (A y B): `eq` filtra de verdad. */
const consulta = (xs: Fila[]) => ({
  select: () => consulta(xs),
  eq: (campo: string, v: unknown) => consulta(xs.filter((f) => f[campo] === v)),
  maybeSingle: async () => ({ data: error ? null : (xs[0] ?? null), error }),
});
const db = { from: () => ({ ...consulta(filas), upsert: (f: Fila, o: unknown) => (upsert(f, o), Promise.resolve({ error })) }) };
const ctx = { db, tenantId: 'A', usuarioId: 'u1', origen: 'ui' } as never;
const app = new Hono().route('/', clientes);
const pedir = async (auth: Fila) => {
  m.auth = { ctx, scopes: ['read:proyectos'], ...auth };
  return (await app.request('/c1/ficha')).json() as Promise<{ ruc?: string | null }>;
};

beforeEach(() => {
  error = null;
  upsert.mockReset();
  m.ficha.mockReset().mockResolvedValue({ cliente: { id: 'c1', nombre: 'Acme' } });
  filas = [
    { cliente_id: 'c1', tenant_id: 'A', ruc: '1790012345001' },
    { cliente_id: 'c2', tenant_id: 'B', ruc: '0990099999001' },
  ];
});

describe('RUC del cliente', () => {
  it('se guarda con su empresa, reemplazando el anterior', async () => {
    await guardarRuc(ctx, 'c1', '1790012345001');
    expect(upsert).toHaveBeenCalledWith({ cliente_id: 'c1', tenant_id: 'A', ruc: '1790012345001' }, { onConflict: 'cliente_id' });
  });
  it('no entrega el de otra empresa', async () => {
    expect(await rucDeCliente(ctx, 'c1')).toBe('1790012345001');
    expect(await rucDeCliente(ctx, 'c2')).toBeNull();
  });
  it('sin la migración 60 aplicada la ficha abre igual; otro error sí se avisa', async () => {
    error = { code: 'PGRST205', message: 'no existe' };
    expect(await rucDeCliente(ctx, 'c1')).toBeNull();
    error = { code: '57014', message: 'tiempo agotado' };
    await expect(rucDeCliente(ctx, 'c1')).rejects.toThrow();
  });
  it('la ficha lo muestra a gestión con sesión de BackIO', async () => {
    for (const rol of ['admin', 'gerencia', 'operaciones', 'ejecutiva'])
      expect((await pedir({ tipo: 'usuario', rol })).ruc).toBe('1790012345001');
  });
  it('un agente, aunque actúe por alguien de gestión, y una llave de API no lo reciben', async () => {
    for (const a of [
      { tipo: 'usuario', rol: 'admin', perfil: 'oauth' },
      { tipo: 'api_key', perfil: 'operaciones' },
      { tipo: 'api_key', perfil: 'admin', scopes: ['admin'] },
    ]) {
      const r = await pedir(a);
      expect(r).toHaveProperty('cliente');
      expect(r).not.toHaveProperty('ruc');
    }
  });
  it('un colaborador no ve la ficha ni el RUC', async () => {
    expect(JSON.stringify(await pedir({ tipo: 'usuario', rol: 'colaborador' }))).not.toContain('1790012345001');
  });
});
