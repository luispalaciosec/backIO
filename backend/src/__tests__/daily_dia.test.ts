import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mesa } from '@backio/shared';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  process.env.BASECAMP_ACCOUNT_ID = '1';
  return {
    tareas: [] as Record<string, unknown>[],
    seleccion: [] as { requerimiento_id: string; fecha: string; created_at: string }[],
    cierres: [] as unknown[],
    reprogramaciones: [] as unknown[],
    horas: vi.fn(),
  };
});
vi.mock('../lib/db/evolutivo', async (orig) => {
  const nada = async () => [];
  return {
    ...(await orig<object>()),
    listTareasEvolutivo: async () => m.tareas,
    listReprocesosDesde: nada,
    listReprogramacionesDesde: async () => m.reprogramaciones,
    listEventosDailyFecha: nada,
    listEventosBloqueo: nada,
    listPublicacionesDaily: nada,
    listEventosEstado: nada,
    listHorasPorTareaDesde: nada,
    listEventosCierre: async () => m.cierres,
    getDailySnapshot: async () => null,
  };
});
vi.mock('../lib/db/mesas', () => ({ alcanceMesa: async () => ({ clienteIds: ['c'], proyectoIds: [] }) }));
vi.mock('../lib/db/usuarios', () => ({ listUsuarios: async () => [{ id: 'ana', nombre: 'Ana', activo: true }] }));
vi.mock('../lib/db/clientes', () => ({ listClientes: async () => [{ id: 'c', nombre: 'Cliente A', ejecutiva_id: null }] }));
vi.mock('../lib/db/feriados', () => ({ leerFeriados: async () => [] }));
vi.mock('../lib/db/daily_seleccion', () => ({ listSeleccion: async () => m.seleccion }));
vi.mock('../lib/horas', () => ({ sincronizarHoras: m.horas }));
vi.mock('../lib/db/requerimientos', () => ({
  // La vista desde un día, como la da lib/db: ese día si se eligió o, si no, el último anterior.
  listBacklog: async (_c: unknown, f: { estado?: string; dia: string }) =>
    m.tareas
      .filter((t) => (f.estado ? t.estado_operativo === f.estado : t.estado_operativo !== 'completado'))
      .map((t) => ({
        ...t,
        daily_fecha:
          m.seleccion
            .filter((s) => s.requerimiento_id === t.id && s.fecha <= f.dia)
            .map((s) => s.fecha)
            .sort()
            .at(-1) ?? null,
      })),
}));

const { armarDailyMensaje } = await import('../lib/ia/daily');
const { cuerpoDaily, tituloDaily } = await import('../lib/mcp/publish');
const { validarDia } = await import('../lib/rituals/publicar_daily');
const { BasecampClient, BasecampIncierto } = await import('../lib/basecamp/client');

const ctx = { tenantId: 't' } as never;
const mesa = { id: 'm1', nombre: 'Mesa' } as Mesa;
const MAR = '2027-01-12';
const MIE = '2027-01-13';
const tarea = (id: string, x: Record<string, unknown> = {}) => ({
  id,
  titulo_interno: `Tarea ${id}`,
  cliente_id: 'c',
  owner_agencia: ['ana'],
  estado_operativo: 'priorizado',
  completado_at: null,
  created_at: '2026-12-01T15:00:00Z',
  ultima_actualizacion: '2026-12-01T15:00:00Z',
  fecha_entrega: MAR,
  fecha_entrega_original: MAR,
  basecamp_url: null,
  dias_atraso: 0,
  ...x,
});
const elegir = (dia: string, ...ids: string[]) => ids.map((id) => ({ requerimiento_id: id, fecha: dia, created_at: `${dia}T13:00:00Z` }));
const ids = (xs?: { id?: string }[]) => (xs ?? []).map((x) => x.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-13T14:20:00Z') }); // miércoles 09:20
  Object.assign(m, { tareas: [], seleccion: [], cierres: [], reprogramaciones: [] });
  m.horas.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('qué días se pueden preparar y cerrar', () => {
  const hoy = '2026-12-23'; // miércoles
  it('apertura: hoy o el siguiente día hábil', () => {
    expect(validarDia('apertura', hoy, hoy, [])).toBeNull();
    expect(validarDia('apertura', '2026-12-24', hoy, [])).toBeNull();
    expect(validarDia('apertura', '2026-12-28', hoy, [])).toContain('jueves 24/12');
    expect(validarDia('apertura', '2026-12-22', hoy, [])).toBeTruthy();
  });
  it('cierre: hoy o el día hábil anterior, saltando feriados', () => {
    expect(validarDia('cierre', '2026-12-22', hoy, [])).toBeNull();
    expect(validarDia('cierre', '2026-12-21', hoy, [])).toContain('martes 22/12');
    expect(validarDia('cierre', '2026-12-24', hoy, [])).toBeTruthy();
    expect(validarDia('cierre', '2026-12-24', '2026-12-28', ['2026-12-25'])).toBeNull();
  });
});

describe('cierre del día anterior', () => {
  beforeEach(() => {
    m.tareas = [
      tarea('cerrada', { estado_operativo: 'completado', completado_at: '2027-01-13T01:15:00Z' }), // martes 20:15
      tarea('despues', { estado_operativo: 'completado', completado_at: '2027-01-13T13:30:00Z' }), // miércoles 08:30
      tarea('reabierta', { estado_operativo: 'en_ejecucion' }),
      tarea('abierta'),
      tarea('fuera', { estado_operativo: 'completado', completado_at: '2027-01-12T16:00:00Z' }),
    ];
    m.seleccion = [...elegir(MAR, 'cerrada', 'despues', 'reabierta', 'abierta'), ...elegir(MIE, 'abierta')];
    m.cierres = [{ entidad_id: 'reabierta', created_at: '2027-01-12T20:00:00Z', detalle: { completed_at: '2027-01-12T20:00:00Z' } }];
  });
  it('separa lo cerrado ese día de lo marcado después, que no sube el cumplimiento', async () => {
    const r = await armarDailyMensaje(ctx, mesa, 'cierre', [], 'Ana', MAR);
    expect(ids(r.completadas)).toEqual(['cerrada']);
    expect(ids(r.completadas_fuera)).toEqual(['fuera']);
    expect(ids(r.marcadas_despues)).toEqual(['despues']);
    expect(ids(r.hoy)).toEqual(['reabierta', 'abierta']);
    expect(r.hoy.map((i) => !!i.reabierta)).toEqual([true, false]);
    expect(r.kpis).toMatchObject({ planificadas: 4, cerradas_planificadas: 2, cumplimiento_pct: 50 });
  });
  it('el mensaje lleva la fecha del día, dice a qué hora están los pendientes y no habla de «hoy» en los títulos', async () => {
    const r = await armarDailyMensaje(ctx, mesa, 'cierre', [], 'Ana', MAR);
    expect(tituloDaily(r, mesa)).toContain('12/01');
    const html = cuerpoDaily(r);
    expect(html).toContain('Pendientes al miércoles 13, 09:20');
    expect(html).toContain('🕘 <strong>Marcadas después del día</strong>');
    expect(html).toContain('se reabrió');
    const titulos = html.split('\n').filter((l) => /<p>[^<]*<strong>/.test(l) && !l.includes('RESPONSABLE'));
    expect(titulos.length).toBeGreaterThan(6);
    expect(titulos.join(' ')).not.toMatch(/hoy/i);
  });
  it('trae de Basecamp las horas de ese día antes de medir', async () => {
    // Otro tenant: las horas se traen una vez cada 10 minutos por día.
    const otro = { tenantId: 't-horas' } as never;
    await armarDailyMensaje(otro, mesa, 'cierre', [], 'Ana', MAR);
    expect(m.horas).toHaveBeenCalledWith(otro, { dias: 2 });
  });
  it('los cambios de fecha son los de ese día', async () => {
    m.reprogramaciones = [
      { requerimiento_id: 'abierta', created_at: '2027-01-12T15:00:00Z', motivo: null, fecha_anterior: MAR, fecha_nueva: MIE },
      { requerimiento_id: 'reabierta', created_at: '2027-01-13T14:00:00Z', motivo: null, fecha_anterior: MAR, fecha_nueva: MIE },
    ];
    const r = await armarDailyMensaje(ctx, mesa, 'cierre', [], 'Ana', MAR);
    expect(ids(r.cambios)).toEqual(['abierta']);
  });
});

it('el lunes, lo terminado el sábado sale en «fuera del daily», como en las cifras', async () => {
  vi.setSystemTime(new Date('2027-01-11T23:00:00Z'));
  m.tareas = [tarea('sab', { estado_operativo: 'completado', completado_at: '2027-01-09T16:00:00Z', fecha_entrega: '2027-01-08' })];
  m.seleccion = elegir('2027-01-08', 'sab');
  const r = await armarDailyMensaje(ctx, mesa, 'cierre', [], 'Ana', '2027-01-11');
  expect(ids(r.completadas_fuera)).toEqual(['sab']);
  expect(r.kpis!.cerradas_fuera).toBe(1);
});

it('la apertura de mañana usa lo elegido para mañana y cuenta los vencimientos desde ese día', async () => {
  m.tareas = [
    tarea('hoy', { fecha_entrega: MIE }),
    tarea('manana', { fecha_entrega: '2027-01-20' }),
    tarea('vence', { fecha_entrega: '2027-01-15' }),
  ];
  m.seleccion = [...elegir(MIE, 'hoy'), ...elegir('2027-01-14', 'manana')];
  const r = await armarDailyMensaje(ctx, mesa, 'apertura', [], 'Ana', '2027-01-14');
  expect(r.fecha).toBe('2027-01-14');
  expect(ids(r.hoy)).toEqual(['manana']);
  expect(ids(r.vencen)).toEqual(['vence']);
  expect(ids(r.atrasadas)).toEqual(['hoy']);
});

describe('publicar sin repetir cuando Basecamp no confirma', () => {
  const cliente = () => {
    const bc = Object.create(BasecampClient.prototype) as InstanceType<typeof BasecampClient>;
    Object.assign(bc, { refreshIfNeeded: async () => undefined, throttle: async () => undefined, tokens: { access_token: 'a' } });
    return bc;
  };
  it('un 502 al crear no se reintenta y queda como incierto', async () => {
    const f = vi.fn(async () => new Response('', { status: 502 }));
    vi.stubGlobal('fetch', f);
    await expect(cliente().createMessage(1, 2, { subject: 's', content: 'c' }, { sinReintentos: true })).rejects.toBeInstanceOf(
      BasecampIncierto,
    );
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('un corte de red también, y un 429 sí se reintenta', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(cliente().createMessage(1, 2, { subject: 's', content: 'c' }, { sinReintentos: true })).rejects.toBeInstanceOf(
      BasecampIncierto,
    );
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '0.01' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 5, app_url: 'u' }), { status: 201 }));
    vi.stubGlobal('fetch', f);
    await expect(cliente().createMessage(1, 2, { subject: 's', content: 'c' }, { sinReintentos: true })).resolves.toEqual({
      id: 5,
      app_url: 'u',
    });
  });
});
