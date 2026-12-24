import { describe, expect, it, vi } from 'vitest';

const e = vi.hoisted(() => ({
  upsert: vi.fn(async (_ctx: { db: unknown }, filas: unknown[]) => filas.length),
  audit: vi.fn(),
  servicio: { quien: 'servicio' },
}));

vi.mock('../lib/db/client', () => ({ serviceClient: () => e.servicio }));
vi.mock('../lib/db/horas', () => ({
  listRequerimientosConTodo: async () => [{ basecamp_todo_id: 70, id: 'r1' }],
  upsertHoras: e.upsert,
  listHorasDesde: async () => [],
}));
vi.mock('../lib/db/clientes', () => ({ listClientes: async () => [{ id: 'c1', basecamp_project_id: 10 }] }));
vi.mock('../lib/db/usuarios', () => ({ listUsuarios: async () => [{ id: 'u1', basecamp_user_id: 1, activo: true }] }));
vi.mock('../lib/db/audit', () => ({ audit: e.audit }));
vi.mock('../lib/basecamp/client', () => ({
  BasecampClient: {
    forTenant: async () => ({
      timesheetSafe: async () => [{ id: 900, bucket_id: 10, parent_id: 70, person_id: 1, fecha: '2026-12-24', horas: 2 }],
    }),
  },
}));

const { sincronizarHoras } = await import('../lib/horas');

describe('traer horas desde la pantalla', () => {
  it('guarda con el servicio (la tabla solo se lee con sesión) y deja la auditoría a nombre de la persona', async () => {
    const ctx = { tenantId: 't', usuarioId: 'luis', origen: 'ui', db: { quien: 'persona' } };
    await sincronizarHoras(ctx as never, { dias: 1 });
    expect(e.upsert.mock.calls[0]![0]).toMatchObject({ tenantId: 't', db: e.servicio });
    expect(e.audit.mock.calls[0]![0]).toBe(ctx);
  });
});
