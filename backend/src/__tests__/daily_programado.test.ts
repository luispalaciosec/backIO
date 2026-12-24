import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { AuthInfo } from '../lib/auth/middleware';
import type { Programacion } from '../lib/db/daily_programacion';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  return {
    filas: [] as Programacion[],
    publicaciones: [] as unknown[],
    activos: [] as Record<string, unknown>[],
    conectada: true,
    personaActiva: true,
    lider: 'lider' as string | null,
    liderActivo: true,
    clientes: [] as Record<string, unknown>[],
    publicar: vi.fn(),
    reservar: vi.fn(),
    marcar: vi.fn(),
    guardar: vi.fn(),
    cancelar: vi.fn(),
    notificar: vi.fn(),
    audit: vi.fn(),
  };
});
const mesa = () => ({ id: 'm1', nombre: 'Mesa Omega', activa: true, lider_id: m.lider, basecamp_board_daily_id: 8 });
vi.mock('../lib/db/daily_programacion', () => ({
  listPorSalir: async () => m.filas,
  getProgramacion: async () => m.filas[0] ?? null,
  reservar: m.reservar,
  marcar: m.marcar,
  guardarProgramacion: m.guardar,
  cancelarProgramacion: m.cancelar,
}));
vi.mock('../lib/db/evolutivo', async (orig) => ({
  ...(await orig<object>()),
  listPublicacionesDaily: async () => m.publicaciones,
  listAgregadosDaily: async () => [],
  listReprogramacionesDesde: async () => [],
  listEventosBloqueo: async () => [],
}));
vi.mock('../lib/db/feriados', () => ({ leerFeriados: async () => ['2027-01-15'] }));
vi.mock('../lib/db/daily_preparacion', () => ({ listPreparacion: async () => [], guardarPreparacion: vi.fn() }));
vi.mock('../lib/db/credenciales', () => ({ leerCredencialesPersona: async () => (m.conectada ? {} : null) }));
vi.mock('../lib/db/audit', () => ({ audit: m.audit }));
vi.mock('../lib/db/usuarios', async (orig) => ({
  ...(await orig<object>()),
  listUsuarios: async () => [
    { id: 'grace', nombre: 'Grace Franco', activo: m.personaActiva, rol: 'ejecutiva' },
    { id: 'lider', nombre: 'Líder', activo: m.liderActivo, rol: 'lider' },
    { id: 'ope', nombre: 'Operaciones', activo: true, rol: 'operaciones' },
    { id: 'ex', nombre: 'Ya no está', activo: false, rol: 'operaciones' },
  ],
}));
vi.mock('../lib/db/mesas', async (orig) => ({
  ...(await orig<object>()),
  getMesa: async () => mesa(),
  listMesas: async () => [mesa()],
  alcanceMesa: async () => ({ clienteIds: ['c'], proyectoIds: [] }),
}));
vi.mock('../lib/db/clientes', async (orig) => ({
  ...(await orig<object>()),
  listClientes: async () => m.clientes,
  idsClientesDePrueba: async () => new Set<string>(),
}));
vi.mock('../lib/db/requerimientos', async (orig) => ({ ...(await orig<object>()), listBacklog: async () => m.activos }));
vi.mock('../lib/rituals/publicar_daily', async (orig) => ({ ...(await orig<object>()), publicarDaily: m.publicar }));
vi.mock('../lib/notificaciones', async (orig) => ({ ...(await orig<object>()), notificar: m.notificar }));

const { publicarProgramadas, queHacer } = await import('../lib/rituals/daily_programado');
const { recordarDaily } = await import('../lib/rituals/daily_compartido');
const { semanas } = await import('../routes/v1/semanas');

const HOY = '2027-01-13';
const a = (hora: string) => new Date(`${HOY}T${hora}:00-05:00`);
const fila = (x: Partial<Programacion> = {}): Programacion => ({
  id: 'p1',
  mesa_id: 'm1',
  fecha: HOY,
  hora: '09:00:00',
  programada_por: 'grace',
  estado: 'programada',
  avisada_at: null,
  detalle: null,
  updated_at: a('08:00').toISOString(),
  ...x,
});
const listo = { publicada: false, elegidas: 3, sinResponsable: 0, activa: true, conectada: true };
const ctx = { tenantId: 't', usuarioId: null, db: {}, origen: 'cron' } as never;
const tarea = (x: Record<string, unknown> = {}) => ({
  id: 'a',
  cliente_id: 'c',
  titulo_interno: 'A',
  daily_fecha: HOY,
  owner_agencia: ['grace'],
  estado_operativo: 'en_ejecucion',
  fecha_entrega: null,
  ...x,
});
const correr = (hora: string) => {
  vi.setSystemTime(a(hora));
  return publicarProgramadas(ctx);
};
const ultimoEstado = () => m.marcar.mock.calls.at(-1)?.[2] as { estado?: string; detalle?: string } | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: a('08:00') });
  Object.assign(m, {
    filas: [fila()],
    publicaciones: [],
    activos: [tarea()],
    conectada: true,
    personaActiva: true,
    lider: 'lider',
    liderActivo: true,
    clientes: [{ id: 'c', activo: true, mesa_id: 'm1', ejecutiva_id: 'grace', nombre: 'C' }],
  });
  for (const f of [m.publicar, m.reservar, m.marcar, m.guardar, m.cancelar, m.notificar, m.audit]) f.mockReset();
  m.reservar.mockResolvedValue(true);
  m.guardar.mockResolvedValue(true);
  m.cancelar.mockResolvedValue(true);
  m.notificar.mockResolvedValue(1);
  m.publicar.mockResolvedValue({ ok: true, id: 1, url: 'u', resumen: {} });
});
afterEach(() => vi.useRealTimers());

describe('qué hacer con una apertura programada a las 09:00', () => {
  it.each([
    ['08:59, todo listo', '08:59', {}, {}, 'esperar'],
    ['09:00, todo listo', '09:00', {}, {}, 'publicar'],
    ['09:05, ya salió con el botón', '09:05', {}, { publicada: true }, 'dar_por_hecha'],
    ['09:05, sin tareas', '09:05', {}, { elegidas: 0 }, 'avisar_y_esperar'],
    ['09:05, sin responsable', '09:05', {}, { sinResponsable: 1 }, 'avisar_y_esperar'],
    ['09:05, sin conexión', '09:05', {}, { conectada: false }, 'avisar_y_esperar'],
    ['09:20, ya corregido', '09:20', { avisada_at: 'x' }, {}, 'publicar'],
    ['10:00, último intento', '10:00', {}, {}, 'publicar'],
    ['10:01, sin publicar', '10:01', {}, {}, 'vencer'],
    ['persona inactiva', '09:05', {}, { activa: false }, 'vencer'],
    ['de ayer', '09:00', { fecha: '2027-01-12' }, {}, 'vencer'],
    ['saliendo hace 5 min', '09:05', { estado: 'publicando', updated_at: a('09:00').toISOString() }, {}, 'esperar'],
    ['saliendo hace 11 min', '09:11', { estado: 'publicando', updated_at: a('09:00').toISOString() }, {}, 'revisar'],
  ])('%s', (_t, hora, p, e, esperado) => {
    expect(queHacer(fila(p as Partial<Programacion>), a(hora), { ...listo, ...e })).toBe(esperado);
  });
});

describe('publicar lo programado', () => {
  it('sale a nombre de quien la programó, sin texto de IA', async () => {
    await correr('09:00');
    const [c, , p] = m.publicar.mock.calls[0]!;
    expect(c).toMatchObject({ usuarioId: 'grace', origen: 'cron' });
    expect(p).toEqual({ tipo: 'apertura', dia: HOY, quien: 'Grace Franco' });
    expect(ultimoEstado()).toMatchObject({ estado: 'publicada' });
    expect(m.notificar).not.toHaveBeenCalled();
  });
  it('si la cambiaron o cancelaron en ese momento, no se publica', async () => {
    m.reservar.mockResolvedValue(false);
    await correr('09:00');
    expect(m.publicar).not.toHaveBeenCalled();
  });
  it('si falta algo avisa una sola vez a quien la programó y al líder, con el motivo', async () => {
    m.activos = [];
    await correr('09:00');
    expect(m.notificar).toHaveBeenCalledTimes(1);
    expect(m.notificar.mock.calls[0]![1]).toMatchObject({ ruta: `/daily?mesa=m1&dia=${HOY}` });
    expect((m.notificar.mock.calls[0]![1] as { cuerpo: string }).cuerpo).toContain('ninguna tarea');
    expect(m.notificar.mock.calls[0]![2]).toEqual({ usuarioIds: ['grace', 'lider'] });
    expect(m.notificar.mock.calls[0]![3]).toEqual({ soloCampana: true });
    m.filas = [fila({ avisada_at: a('09:00').toISOString() })];
    await correr('09:05');
    expect(m.notificar).toHaveBeenCalledTimes(1);
    expect(m.publicar).not.toHaveBeenCalled();
  });
  it('pasada la hora queda vencida y avisa', async () => {
    await correr('10:01');
    expect(ultimoEstado()).toMatchObject({ estado: 'vencida' });
    expect(m.notificar).toHaveBeenCalledTimes(1);
    expect(m.publicar).not.toHaveBeenCalled();
  });
  it('si la persona ya no está activa, avisa solo al líder', async () => {
    m.personaActiva = false;
    await correr('09:00');
    expect(ultimoEstado()).toMatchObject({ estado: 'vencida' });
    expect(m.notificar.mock.calls[0]![2]).toEqual({ usuarioIds: ['lider'] });
  });
  it('si tampoco hay líder activo, avisa a operaciones: nunca vence en silencio', async () => {
    m.personaActiva = false;
    m.lider = null;
    await correr('09:00');
    expect(m.notificar.mock.calls[0]![2]).toEqual({ usuarioIds: ['ope'] });
    m.notificar.mockClear();
    Object.assign(m, { lider: 'lider', liderActivo: false });
    await correr('09:00');
    expect(m.notificar.mock.calls[0]![2]).toEqual({ usuarioIds: ['ope'] });
  });
  it('si ya salió con el botón, se da por hecha sin avisar', async () => {
    m.publicaciones = [{ accion: 'publicar_daily_apertura', created_at: a('08:50').toISOString(), detalle: { fecha: HOY } }];
    await correr('09:00');
    expect(ultimoEstado()).toMatchObject({ estado: 'publicada' });
    expect(m.notificar).not.toHaveBeenCalled();
    expect(m.publicar).not.toHaveBeenCalled();
  });
  it('si Basecamp no confirma, queda por revisar y no se reintenta', async () => {
    m.publicar.mockResolvedValue({ ok: false, motivo: 'incierto', error: 'Basecamp no confirmó' });
    await correr('09:00');
    expect(ultimoEstado()).toMatchObject({ estado: 'revisar' });
    expect(m.notificar).toHaveBeenCalledTimes(1);
  });
  it('un rechazo claro vuelve a programada para intentar otra vez, y avisa', async () => {
    m.publicar.mockResolvedValue({ ok: false, motivo: 'basecamp', error: 'Basecamp 403' });
    await correr('09:00');
    expect(ultimoEstado()).toMatchObject({ estado: 'programada' });
    // El texto de Basecamp no se guarda ni se muestra.
    expect(JSON.stringify([m.marcar.mock.calls, m.notificar.mock.calls])).not.toContain('403');
    expect(m.notificar).toHaveBeenCalledTimes(1);
  });
  it('un error en una mesa no detiene a las demás', async () => {
    m.filas = [fila(), fila({ id: 'p2' })];
    m.publicar.mockRejectedValueOnce(new Error('base caída'));
    await correr('09:00');
    expect(m.publicar).toHaveBeenCalledTimes(2);
  });
});

const MESA = '40000000-0000-4000-8000-000000000002';
const pedir = (method: 'PUT' | 'DELETE', body: Record<string, unknown>, rol = 'ejecutiva', usuarioId: string | null = 'grace') =>
  new Hono()
    .use('*', async (c, next) => {
      c.set('auth', {
        tipo: 'usuario',
        rol,
        scopes: [],
        nombre: 'Grace Franco',
        perfil: 'sesion',
        ctx: { db: {}, tenantId: 't', usuarioId, origen: 'ui' },
      } as unknown as AuthInfo);
      await next();
    })
    .route('/semanas', semanas)
    .request('/semanas/daily/programacion', {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mesa_id: MESA, dia: HOY, ...body }),
    });

describe('programar, cambiar y cancelar', () => {
  beforeEach(() => void (m.filas = []));
  it('guarda la hora a nombre de quien la programa', async () => {
    expect((await pedir('PUT', { hora: '09:30' })).status).toBe(200);
    expect(m.guardar.mock.calls[0]!.slice(1)).toEqual(['grace', 'm1', HOY, '09:30']);
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ accion: 'programar_daily', detalle: { fecha: HOY, hora: '09:30' } });
  });
  it('una hora de hoy que ya pasó, o un día que no toca, no se puede', async () => {
    expect((await pedir('PUT', { hora: '07:30' })).status).toBe(422);
    expect((await pedir('PUT', { hora: '09:30', dia: '2027-01-20' })).status).toBe(422);
    expect((await pedir('PUT', { hora: '25:00' })).status).toBe(400);
    expect(m.guardar).not.toHaveBeenCalled();
  });
  it('sin Basecamp conectado lo dice al programar, no a la hora de salir', async () => {
    m.conectada = false;
    expect((await pedir('PUT', { hora: '09:30' })).status).toBe(422);
  });
  it('lo que ya está saliendo no se cambia ni se cancela', async () => {
    m.guardar.mockResolvedValue(false);
    m.cancelar.mockResolvedValue(false);
    expect((await pedir('PUT', { hora: '09:30' })).status).toBe(409);
    expect((await pedir('DELETE', {})).status).toBe(409);
  });
  it('si la apertura ya salió, no se programa', async () => {
    m.publicaciones = [{ accion: 'publicar_daily_apertura', created_at: a('07:50').toISOString(), detalle: { fecha: HOY } }];
    expect((await pedir('PUT', { hora: '09:30' })).status).toBe(409);
  });
  it('una ejecutiva sin cuentas en la mesa no puede; operaciones y el líder sí', async () => {
    m.clientes = [];
    expect((await pedir('PUT', { hora: '09:30' })).status).toBe(403);
    expect((await pedir('DELETE', {})).status).toBe(403);
    expect((await pedir('PUT', { hora: '09:30' }, 'operaciones')).status).toBe(200);
    expect((await pedir('PUT', { hora: '09:30' }, 'ejecutiva', 'lider')).status).toBe(200);
  });
});

describe('días que ofrece la pantalla', () => {
  const dias = async () => {
    const auth = { tipo: 'usuario', rol: 'ejecutiva', scopes: [], perfil: 'sesion', ctx: { db: {}, tenantId: 't', usuarioId: 'grace' } };
    const app = new Hono()
      .use('*', async (c, next) => {
        c.set('auth', auth as unknown as AuthInfo);
        await next();
      })
      .route('/semanas', semanas);
    return (await app.request(`/semanas/daily/dias?mesa=${MESA}`)).json();
  };
  it('el anterior solo si falta su cierre; el siguiente salta feriados', async () => {
    vi.setSystemTime(new Date('2027-01-14T14:00:00Z')); // jueves; el viernes 15 es feriado
    expect(await dias()).toEqual({ anterior: '2027-01-13', hoy: '2027-01-14', siguiente: '2027-01-18' });
    m.publicaciones = [{ accion: 'publicar_daily_cierre', created_at: '2027-01-14T13:00:00Z', detalle: { fecha: '2027-01-13' } }];
    expect(await dias()).toEqual({ anterior: null, hoy: '2027-01-14', siguiente: '2027-01-18' });
  });
});

describe('recordatorios', () => {
  beforeEach(() => void (m.filas = []));
  it('el del cierre pregunta por el día hábil anterior', async () => {
    vi.setSystemTime(a('09:30'));
    m.publicaciones = [{ accion: 'publicar_daily_cierre', created_at: a('08:00').toISOString(), detalle: { fecha: '2027-01-12' } }];
    expect((await recordarDaily(ctx, 'cierre')).mesas).toBe(0);
    m.publicaciones = [{ accion: 'publicar_daily_cierre', created_at: '2027-01-12T14:00:00Z', detalle: { fecha: '2027-01-11' } }];
    expect((await recordarDaily(ctx, 'cierre')).mesas).toBe(1);
    expect(m.notificar.mock.calls[0]![1]).toMatchObject({
      titulo: 'Falta el cierre del martes 12 de Mesa Omega',
      ruta: '/daily?mesa=m1&dia=2027-01-12',
    });
  });
  it('el de la apertura no molesta si está programada para más tarde', async () => {
    vi.setSystemTime(a('11:30'));
    m.filas = [fila({ hora: '12:00:00' })];
    expect((await recordarDaily(ctx, 'apertura')).mesas).toBe(0);
    m.filas = [fila({ hora: '09:00:00', estado: 'vencida' })];
    expect((await recordarDaily(ctx, 'apertura')).mesas).toBe(1);
  });
  it('un feriado no hay recordatorios', async () => {
    vi.setSystemTime(new Date('2027-01-15T16:30:00Z'));
    expect((await recordarDaily(ctx, 'apertura')).mesas).toBe(0);
    expect((await recordarDaily(ctx, 'cierre')).mesas).toBe(0);
  });
});
