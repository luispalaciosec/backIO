/** Alta de una tarea: la misma función para la pantalla y para los agentes. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  orden: [] as string[],
  proyecto: null as Record<string, unknown> | null,
  insertar: vi.fn(),
  empujar: vi.fn(),
  actor: vi.fn(),
  audit: vi.fn(),
  conPlan: false,
}));
vi.mock('../lib/db', async (orig) => ({
  ...(await orig<object>()),
  getProyecto: async () => m.proyecto,
  insertRequerimientos: m.insertar,
  audit: m.audit,
}));
vi.mock('../lib/db/semanas', async (orig) => ({
  ...(await orig<object>()),
  ensureSemana: async () => ({ id: 's1', plan_publicado_at: null, fecha_fin: '2999-01-07' }),
  semanaTienePlan: async () => m.conPlan,
}));
vi.mock('../lib/basecamp/write', async (orig) => ({ ...(await orig<object>()), pushRequerimiento: m.empujar }));

import { BasecampClient, BasecampSinConectar } from '../lib/basecamp/client';
import { crearTarea } from '../lib/requerimientos/crear';

const ctx = { db: {}, tenantId: 'A', usuarioId: 'u1', origen: 'ui' } as never;
const pedido = (extra: object = {}) =>
  ({ cliente_id: 'c1', proyecto_id: 'p1', titulo_interno: 'Post', visible_cliente: false, fecha_entrega: '2999-01-05', ...extra }) as never;

beforeEach(() => {
  m.orden = [];
  m.conPlan = false;
  m.proyecto = { id: 'p1', cliente_id: 'c1', basecamp_todolist_id: 77 };
  m.audit.mockReset();
  m.insertar.mockReset().mockImplementation(async (_c: unknown, [r]: object[]) => (m.orden.push('insertar'), [{ id: 'r1', ...r }]));
  m.empujar.mockReset().mockImplementation(async () => (m.orden.push('basecamp'), { todo_id: 5 }));
  m.actor.mockReset().mockImplementation(async () => (m.orden.push('cuenta'), { soy: 'bc' }));
  vi.spyOn(BasecampClient, 'forActor').mockImplementation(m.actor);
});

describe('crearTarea', () => {
  it('en un proyecto sincronizado y con fecha: revisa la cuenta, crea y la baja a Basecamp', async () => {
    const r = await crearTarea(ctx, pedido());
    expect(m.orden).toEqual(['cuenta', 'insertar', 'basecamp']);
    expect(r).toMatchObject({ requerimiento: { id: 'r1' }, basecamp: { todo_id: 5 } });
  });
  it('sin Basecamp conectado no crea nada', async () => {
    m.actor.mockRejectedValue(new BasecampSinConectar());
    await expect(crearTarea(ctx, pedido())).rejects.toBeInstanceOf(BasecampSinConectar);
    expect(m.insertar).not.toHaveBeenCalled();
  });
  it('sin fecha, sin proyecto o con un proyecto sin lista, no toca Basecamp', async () => {
    await crearTarea(ctx, pedido({ fecha_entrega: null }));
    await crearTarea(ctx, pedido({ proyecto_id: null }));
    m.proyecto = { id: 'p1', basecamp_todolist_id: null };
    await crearTarea(ctx, pedido());
    expect(m.insertar).toHaveBeenCalledTimes(3);
    expect(m.actor).not.toHaveBeenCalled();
    expect(m.empujar).not.toHaveBeenCalled();
  });
  it('si Basecamp falla, la tarea queda creada y el error se devuelve', async () => {
    m.empujar.mockRejectedValue(new Error('Basecamp 503'));
    expect(await crearTarea(ctx, pedido())).toMatchObject({ requerimiento: { id: 'r1' }, basecamp: { error: 'Basecamp 503' } });
  });
  it('si la semana ya tiene plan, nace como no planificada; lo que pida la persona manda', async () => {
    m.conPlan = true;
    expect((await crearTarea(ctx, pedido())).requerimiento.planificacion).toBe('no_planificado');
    expect((await crearTarea(ctx, pedido({ planificacion: 'urgente' }))).requerimiento.planificacion).toBe('urgente');
  });
  it('audita el alta, con el detalle extra si viene', async () => {
    await crearTarea(ctx, pedido(), { auditoriaExtra: { plan_id: 'plan_1' } });
    expect(m.audit).toHaveBeenCalledWith(ctx, {
      accion: 'crear',
      entidad: 'requerimiento',
      entidad_id: 'r1',
      detalle: { plan_id: 'plan_1' },
    });
  });
});
