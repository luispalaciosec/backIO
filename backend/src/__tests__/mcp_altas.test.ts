/** Altas por un agente (tarea y acuerdo del weekly): siempre plan + confirm_plan (regla 4), sin adivinar nombres. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
type Plan = { tool: string; parametros: unknown; usuario_id: string | null; api_key_id: string | null };
type Fila = Record<string, unknown>;
const m = vi.hoisted(() => ({
  planes: new Map<string, unknown>(),
  tomarPlan: vi.fn(),
  guardarResultado: vi.fn(),
  crearTarea: vi.fn(),
  insertAcuerdo: vi.fn(),
  audit: vi.fn(),
  actor: vi.fn(),
}));
vi.mock('../lib/db/audit', () => ({ audit: m.audit }));
vi.mock('../lib/requerimientos/crear', async (orig) => ({ ...(await orig<object>()), crearTarea: m.crearTarea }));
vi.mock('../lib/db/semanas', async (orig) => ({
  ...(await orig<object>()),
  ensureSemana: async () => ({ id: ID(50), numero_iso: 52 }),
  insertAcuerdo: m.insertAcuerdo,
}));
vi.mock('../lib/mcp/plans', () => ({
  guardarPlan: async (c: { usuarioId: string | null; apiKeyId?: string }, tool: string, parametros: unknown) => {
    const id = `plan_${'a'.repeat(11)}${m.planes.size}`;
    m.planes.set(id, { tool, parametros, usuario_id: c.usuarioId, api_key_id: c.apiKeyId ?? null });
    return { plan_id: id, expira_en: 'pronto' };
  },
  verPlan: async (_c: unknown, id: string) => m.planes.get(id) ?? null,
  tomarPlan: m.tomarPlan,
  guardarResultado: m.guardarResultado,
}));

import { BasecampClient, BasecampSinConectar } from '../lib/basecamp/client';
import { buildMcpServer } from '../lib/mcp/server';

/** Dos empresas (A y B): las consultas de verdad filtran por tenant. */
const TABLAS: Record<string, Fila[]> = {
  usuarios: [
    { id: ID(1), tenant_id: 'A', nombre: 'Ana López', activo: true, basecamp_user_id: 10 },
    { id: ID(2), tenant_id: 'A', nombre: 'Pablo Ruiz', activo: true, basecamp_user_id: null },
    { id: ID(3), tenant_id: 'A', nombre: 'Pablo Mena', activo: true, basecamp_user_id: 12 },
    { id: ID(4), tenant_id: 'B', nombre: 'Berta Ajena', activo: true, basecamp_user_id: 13 },
  ],
  clientes: [
    { id: ID(11), tenant_id: 'A', nombre: 'Café Andino', slug: 'cafe-andino', activo: true, basecamp_project_id: 900 },
    { id: ID(12), tenant_id: 'A', nombre: 'Café Norte', slug: 'cafe-norte', activo: true, basecamp_project_id: null },
    { id: ID(13), tenant_id: 'B', nombre: 'Cliente Ajeno', slug: 'ajeno', activo: true, basecamp_project_id: 901 },
  ],
  proyectos: [
    { id: ID(21), tenant_id: 'A', nombre: 'Navidad', cliente_id: ID(11), basecamp_todolist_id: 77 },
    { id: ID(22), tenant_id: 'A', nombre: 'Sin lista', cliente_id: ID(11), basecamp_todolist_id: null },
    { id: ID(23), tenant_id: 'B', nombre: 'Ajeno', cliente_id: ID(13), basecamp_todolist_id: 78 },
  ],
  mesas: [{ id: ID(31), tenant_id: 'A', nombre: 'Mesa Norte', slug: 'norte' }],
  semanas: [{ id: ID(51), tenant_id: 'B' }],
  requerimientos: [
    { id: ID(41), tenant_id: 'A', titulo_interno: 'Reel', peso: 1 },
    { id: ID(42), tenant_id: 'B', titulo_interno: 'AJENA', peso: 1 },
  ],
};
function baseFalsa() {
  const consulta = (filas: Fila[]) => {
    const q: Record<string, unknown> = {
      eq: (campo: string, v: unknown) => consulta(filas.filter((f) => f[campo] === v)),
      is: (campo: string, v: unknown) => consulta(filas.filter((f) => (f[campo] ?? null) === v)),
      maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: filas, error: null }).then(ok),
    };
    for (const k of ['select', 'order', 'gte', 'lte', 'range', 'in', 'limit']) q[k] = () => q;
    return q;
  };
  return { from: (t: string) => consulta(TABLAS[t] ?? []) };
}

const TODOS = ['write:requerimientos', 'write:actas'];
const persona = (rol = 'operaciones', scopes = TODOS, usuarioId = ID(1)) => ({
  tipo: 'usuario',
  rol,
  perfil: 'oauth',
  scopes,
  ctx: { db: baseFalsa(), tenantId: 'A', usuarioId, origen: 'ui' },
});
const llaveCliente = {
  tipo: 'api_key',
  perfil: 'cliente',
  clienteId: ID(11),
  scopes: TODOS,
  ctx: { db: baseFalsa(), tenantId: 'A', usuarioId: null, apiKeyId: 'k1', origen: 'api' },
};
async function llamar(name: string, args: Fila, auth: unknown = persona()) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(auth as never).connect(a);
  const c = new Client({ name: 'prueba', version: '1' });
  await c.connect(b);
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const texto = r.content[0]!.text;
  return { error: !!r.isError, texto, datos: (texto.startsWith('{') ? JSON.parse(texto) : {}) as Record<string, never> };
}
const planes = () => [...m.planes.values()] as Plan[];

beforeEach(() => {
  m.planes.clear();
  m.audit.mockReset();
  m.guardarResultado.mockReset();
  m.tomarPlan.mockReset().mockImplementation(async (_c: unknown, id: string) => m.planes.get(id)!);
  m.crearTarea.mockReset().mockResolvedValue({ requerimiento: { id: 'r9', titulo_interno: 'Post' }, basecamp: { todo_id: 5 } });
  m.insertAcuerdo.mockReset().mockResolvedValue({ id: 'a9' });
  m.actor.mockReset().mockResolvedValue({});
  vi.spyOn(BasecampClient, 'forActor').mockImplementation(m.actor);
});

describe('MCP: crear una tarea', () => {
  const pedido = { titulo: 'Post', cliente: 'Café Andino', proyecto_id: ID(21), owners: ['Ana'], fecha_entrega: '2999-01-05' };

  it('el plan muestra todo por nombre, avisa que también se crea en Basecamp y no crea nada', async () => {
    const { datos } = await llamar('plan_requirement_create', pedido);
    expect(datos.plan).toMatchObject({
      cliente: 'Café Andino',
      proyecto: 'Navidad',
      owners: ['Ana López'],
      visible_cliente: false,
      en_basecamp: true,
    });
    expect(datos.advertencias).toEqual([expect.stringContaining('a nombre de quien confirma')]);
    // El to-do se crea sin pedir a Basecamp que avise a los responsables: el plan no lo promete.
    expect(JSON.stringify(datos.advertencias)).not.toContain('avisa');
    expect(m.crearTarea).not.toHaveBeenCalled();
  });
  it('confirmar usa la misma alta que la pantalla, oculta al cliente y con el plan_id en la auditoría', async () => {
    const { datos } = await llamar('plan_requirement_create', pedido);
    const r = await llamar('confirm_plan', { plan_id: datos.plan_id });
    expect(m.crearTarea).toHaveBeenCalledTimes(1);
    expect(m.crearTarea).toHaveBeenCalledWith(
      expect.objectContaining({ origen: 'mcp', tenantId: 'A' }),
      expect.objectContaining({
        cliente_id: ID(11),
        proyecto_id: ID(21),
        titulo_interno: 'Post',
        owner_agencia: [ID(1)],
        visible_cliente: false,
      }),
      { auditoriaExtra: { plan_id: datos.plan_id } },
    );
    expect(r.datos).toEqual({ requerimiento_id: 'r9', titulo: 'Post', basecamp: { todo_id: 5 } });
    expect(m.guardarResultado).toHaveBeenCalled();
  });
  it('sin Basecamp conectado no ofrece un plan que después fallaría', async () => {
    m.actor.mockRejectedValue(new BasecampSinConectar());
    const r = await llamar('plan_requirement_create', pedido);
    expect(r.texto).toContain('Conectar mi Basecamp');
    expect(m.planes.size).toBe(0);
  });
  it('sin fecha o fuera de un proyecto sincronizado dice que no va a Basecamp, y no pide la cuenta', async () => {
    for (const x of [
      { ...pedido, fecha_entrega: undefined },
      { ...pedido, proyecto_id: ID(22) },
      { ...pedido, proyecto_id: undefined },
    ])
      expect((await llamar('plan_requirement_create', x)).datos.plan).toMatchObject({ en_basecamp: false });
    expect(m.actor).not.toHaveBeenCalled();
    const sinFecha = await llamar('plan_requirement_create', { ...pedido, fecha_entrega: undefined });
    expect(sinFecha.datos.advertencias).toEqual([expect.stringContaining('sin fecha')]);
  });
  it('avisa si un responsable no está en Basecamp o si la fecha ya pasó', async () => {
    const { datos } = await llamar('plan_requirement_create', { ...pedido, owners: ['Pablo Ruiz'], fecha_entrega: '2020-01-05' });
    expect((datos.advertencias as unknown as string[]).join(' ')).toMatch(
      /Pablo Ruiz.*sin asignarle.*ya pasó|ya pasó.*Pablo Ruiz.*sin asignarle/,
    );
  });
  it('un cliente o una persona ambiguos no generan plan', async () => {
    expect((await llamar('plan_requirement_create', { ...pedido, proyecto_id: undefined, cliente: 'café' })).texto).toContain('ambiguo');
    expect((await llamar('plan_requirement_create', { ...pedido, owners: ['Pablo'] })).texto).toContain('ambiguo');
    expect(m.planes.size).toBe(0);
  });
  it('no acepta cliente, proyecto ni persona de otra empresa, ni un proyecto de otro cliente', async () => {
    for (const x of [
      { ...pedido, proyecto_id: undefined, cliente: ID(13) },
      { ...pedido, proyecto_id: ID(23) },
      { ...pedido, owners: [ID(4)] },
      { ...pedido, cliente: 'Café Norte' },
    ])
      expect((await llamar('plan_requirement_create', x)).error).toBe(true);
    // Un proyecto ajeno responde como si no existiera: su nombre no sale en el error.
    expect((await llamar('plan_requirement_create', { ...pedido, proyecto_id: ID(23) })).datos).toEqual({
      error: 'Proyecto no encontrado',
    });
    expect(m.planes.size).toBe(0);
  });
  it('no la puede pedir un colaborador, una llave de cliente ni quien no tiene el permiso', async () => {
    for (const a of [persona('colaborador'), llaveCliente, persona('operaciones', ['write:actas'])])
      expect((await llamar('plan_requirement_create', pedido, a)).error).toBe(true);
    expect(m.planes.size).toBe(0);
  });
});

describe('MCP: crear un acuerdo del weekly', () => {
  const pedido = { descripcion: 'Enviar arte', responsable: 'Ana', fecha_compromiso: '2999-01-15', mesa: 'norte' };

  it('plan y confirmación: queda en la semana actual y en su mesa, con el plan_id en la auditoría', async () => {
    const { datos } = await llamar('plan_agreement_create', { ...pedido, requerimiento_id: ID(41) });
    expect(datos.plan).toMatchObject({ responsable: 'Ana López', mesa: 'Mesa Norte', tarea: 'Reel', semana: 52 });
    expect(m.insertAcuerdo).not.toHaveBeenCalled();
    expect((await llamar('confirm_plan', { plan_id: datos.plan_id })).datos).toEqual({ acuerdo_id: 'a9' });
    expect(m.insertAcuerdo).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'A' }), {
      semana_id: ID(50),
      descripcion: 'Enviar arte',
      responsable_id: ID(1),
      fecha_compromiso: '2999-01-15',
      mesa_id: ID(31),
      requerimiento_id: ID(41),
    });
    expect(m.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ accion: 'crear_acuerdo', entidad_id: 'a9', detalle: { plan_id: datos.plan_id } }),
    );
  });
  it('sin mesa, el plan dice que es del weekly de toda la agencia', async () => {
    expect((await llamar('plan_agreement_create', { ...pedido, mesa: undefined })).datos.plan).toMatchObject({ mesa: 'Toda la agencia' });
  });
  it('fecha que no es posterior a hoy, mesa que no existe, o semana y tarea de otra empresa: no hay plan', async () => {
    for (const x of [{ fecha_compromiso: '2020-01-15' }, { mesa: 'sur' }, { semana_id: ID(51) }, { requerimiento_id: ID(42) }]) {
      const r = await llamar('plan_agreement_create', { ...pedido, ...x });
      expect(r.error).toBe(true);
      expect(r.texto).not.toContain('AJENA');
    }
    expect(m.planes.size).toBe(0);
  });
});

describe('MCP: confirmar un alta', () => {
  it('exige el permiso de esa alta y la misma credencial, sin gastar el plan', async () => {
    const { datos } = await llamar('plan_agreement_create', {
      descripcion: 'Enviar arte',
      responsable: 'Ana',
      fecha_compromiso: '2999-01-15',
    });
    const otroPermiso = await llamar('confirm_plan', { plan_id: datos.plan_id }, persona('operaciones', ['write:requerimientos']));
    expect(otroPermiso.texto).toContain('Scope requerido: write:actas');
    const otraPersona = await llamar('confirm_plan', { plan_id: datos.plan_id }, persona('operaciones', TODOS, ID(3)));
    expect(otraPersona.texto).toContain('otra credencial');
    expect(m.tomarPlan).not.toHaveBeenCalled();
    expect(planes()).toHaveLength(1);
  });
});
