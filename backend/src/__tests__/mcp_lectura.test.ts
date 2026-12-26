/**
 * get_requirement y list_agreements contra una base simulada con dos empresas: las consultas de verdad filtran por
 * tenant, así que quitar un filtro rompe estas pruebas.
 */
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildMcpServer } from '../lib/mcp/server';

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
type Fila = Record<string, unknown>;
const tarea = (id: string, tenant_id: string, extra: Fila = {}): Fila => ({
  id,
  tenant_id,
  cliente_id: 'c1',
  proyecto_id: null,
  bloque_nombre: null,
  titulo_interno: `Tarea ${tenant_id}`,
  etiqueta_cliente: null,
  visible_cliente: false,
  estado_operativo: 'priorizado',
  peso: '1.50',
  owner_agencia: ['u1'],
  piezas: 1,
  dias_atraso: 2,
  dias_sin_movimiento: 4,
  ...extra,
});
const acuerdo = (id: string, extra: Fila = {}): Fila => ({
  id,
  tenant_id: 'A',
  semana_id: ID(50),
  descripcion: id,
  responsable_id: 'u1',
  fecha_compromiso: '2999-01-02',
  estado: 'pendiente',
  mesa_id: null,
  requerimiento_id: null,
  proyecto_id: null,
  ...extra,
});
const TABLAS: Record<string, Fila[]> = {
  v_requerimientos_metricas: [
    tarea(ID(1), 'A', { columna_nueva: 'NO-DEBE-SALIR' }),
    tarea(ID(2), 'B'),
    tarea(ID(3), 'A', { deleted_at: '2026-12-01' }),
  ],
  usuarios: [
    { id: 'u1', tenant_id: 'A', nombre: 'Ana López', activo: true },
    { id: 'u2', tenant_id: 'A', nombre: 'Pablo Ruiz', activo: true },
    { id: 'u3', tenant_id: 'A', nombre: 'Pablo Mena', activo: true },
    { id: 'u4', tenant_id: 'A', nombre: 'Eva Salió', activo: false },
  ],
  clientes: [{ id: 'c1', tenant_id: 'A', nombre: 'Café Andino', slug: 'cafe-andino', activo: true }],
  mesas: [{ id: ID(70), tenant_id: 'A', nombre: 'Mesa Norte', slug: 'norte', activo: true, activa: true }],
  semanas: [
    { id: ID(50), tenant_id: 'A' },
    { id: ID(51), tenant_id: 'B' },
  ],
  acuerdos: [
    acuerdo('vencido', { fecha_compromiso: '2020-01-02' }),
    acuerdo('de-pablo', { responsable_id: 'u2', mesa_id: ID(70), requerimiento_id: ID(1) }),
    acuerdo('de-quien-salio', { responsable_id: 'u4' }),
    acuerdo('cumplido', { estado: 'cumplido', fecha_compromiso: '2020-01-02' }),
    acuerdo('AJENO', { tenant_id: 'B', semana_id: ID(51) }),
  ],
};

/** Lo mínimo del cliente de Supabase que usan estas consultas. Los filtros por igualdad se aplican de verdad. */
function baseFalsa() {
  const consulta = (filas: Fila[]) => {
    const q = {
      select: () => q,
      order: () => q,
      gte: () => q,
      lte: () => q,
      range: () => q,
      eq: (campo: string, v: unknown) => consulta(filas.filter((f) => f[campo] === v)),
      is: (campo: string, v: unknown) => consulta(filas.filter((f) => (f[campo] ?? null) === v)),
      maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
      then: (ok: (r: { data: Fila[]; error: null }) => unknown) => Promise.resolve({ data: filas, error: null }).then(ok),
    };
    return q;
  };
  return { from: (t: string) => consulta(TABLAS[t] ?? []) };
}

const credencial = (tenantId = 'A', extra: Fila = {}) => ({
  tipo: 'usuario',
  rol: 'operaciones',
  perfil: 'oauth',
  scopes: ['read:backlog', 'read:senales'],
  ctx: { db: baseFalsa(), tenantId, usuarioId: 'u1', origen: 'ui' },
  ...extra,
});
async function llamar(name: string, args: Fila = {}, auth: unknown = credencial()) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(auth as never).connect(a);
  const c = new Client({ name: 'prueba', version: '1' });
  await c.connect(b);
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const texto = r.content[0]!.text;
  return { error: !!r.isError, texto, datos: r.isError ? {} : (JSON.parse(texto) as Fila) };
}
const ids = (d: Fila) => (d.items as { id: string }[]).map((x) => x.id);

describe('MCP: get_requirement', () => {
  it('devuelve la tarea con nombres y métricas, sin columnas de más', async () => {
    const r = await llamar('get_requirement', { requerimiento_id: ID(1) });
    expect(r.datos).toMatchObject({ id: ID(1), cliente: 'Café Andino', owners: ['Ana López'], peso: 1.5, dias_atraso: 2 });
    expect(r.texto).not.toContain('NO-DEBE-SALIR');
  });
  it('no entrega la tarea de otra empresa: responde igual que si no existiera', async () => {
    const ajena = await llamar('get_requirement', { requerimiento_id: ID(2) });
    const inexistente = await llamar('get_requirement', { requerimiento_id: ID(9) });
    expect(ajena.error).toBe(true);
    expect(ajena.texto).toBe(inexistente.texto);
    expect((await llamar('get_requirement', { requerimiento_id: ID(1) }, credencial('B'))).error).toBe(true);
  });
  it('una llave de cliente o sin read:backlog no la lee', async () => {
    const cliente = credencial('A', { tipo: 'api_key', perfil: 'cliente' });
    expect((await llamar('get_requirement', { requerimiento_id: ID(1) }, cliente)).error).toBe(true);
    const sinPermiso = await llamar('get_requirement', { requerimiento_id: ID(1) }, credencial('A', { scopes: ['read:senales'] }));
    expect(sinPermiso.texto).toContain('Scope requerido: read:backlog');
  });
});

describe('MCP: list_agreements', () => {
  it('por defecto trae los pendientes de su empresa, con el nombre aunque la persona ya no esté, y marca los vencidos', async () => {
    const { datos } = await llamar('list_agreements');
    expect(ids(datos)).toEqual(['vencido', 'de-pablo', 'de-quien-salio']);
    expect(datos.items).toEqual([
      expect.objectContaining({ id: 'vencido', responsable: 'Ana López', vencido: true }),
      expect.objectContaining({ id: 'de-pablo', mesa: 'Mesa Norte', requerimiento_id: ID(1), vencido: false }),
      expect.objectContaining({ id: 'de-quien-salio', responsable: 'Eva Salió' }),
    ]);
  });
  it('con una semana trae también los cerrados, que no cuentan como vencidos', async () => {
    const { datos } = await llamar('list_agreements', { semana_id: ID(50) });
    expect(ids(datos)).toContain('cumplido');
    expect(datos.items).toContainEqual(expect.objectContaining({ id: 'cumplido', estado: 'cumplido', vencido: false }));
  });
  it('filtra por persona y por mesa; un nombre ambiguo o una mesa que no existe es un error', async () => {
    expect(ids((await llamar('list_agreements', { responsable: 'Pablo Ruiz' })).datos)).toEqual(['de-pablo']);
    expect(ids((await llamar('list_agreements', { mesa: 'norte' })).datos)).toEqual(['de-pablo']);
    expect((await llamar('list_agreements', { responsable: 'Pablo' })).texto).toContain('ambiguo');
    expect((await llamar('list_agreements', { mesa: 'sur' })).error).toBe(true);
  });
  it('la semana de otra empresa no se encuentra', async () => {
    const r = await llamar('list_agreements', { semana_id: ID(51) });
    expect(r.error).toBe(true);
    expect(r.texto).not.toContain('AJENO');
  });
  it('una llave de cliente o sin read:senales no los lee', async () => {
    expect((await llamar('list_agreements', {}, credencial('A', { tipo: 'api_key', perfil: 'cliente' }))).error).toBe(true);
    const sinPermiso = await llamar('list_agreements', {}, credencial('A', { scopes: ['read:backlog'] }));
    expect(sinPermiso.texto).toContain('Scope requerido: read:senales');
  });
});
