import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  return {
    previo: {} as Record<string, unknown>,
    updates: [] as unknown[],
    auditoria: [] as { detalle: unknown }[],
    agregadas: [] as unknown[],
    quitadas: [] as unknown[],
  };
});
vi.mock('../lib/db', () => ({
  getRequerimiento: async () => m.previo,
  updateRequerimiento: async (_c: unknown, _id: string, cambios: Record<string, unknown>) => {
    m.updates.push(cambios);
    return { ...m.previo, ...cambios };
  },
  audit: async (_c: unknown, e: { detalle: unknown }) => void m.auditoria.push(e),
}));
vi.mock('../lib/db/feriados', () => ({ leerFeriados: async () => ['2026-12-25'] }));
vi.mock('../lib/db/daily_seleccion', async (orig) => ({
  ...(await orig<object>()),
  agregarSeleccion: async (_c: unknown, ids: string[], dia: string) => void m.agregadas.push([ids, dia]),
  quitarSeleccion: async (_c: unknown, ids: string[], dia: string) => void m.quitadas.push([ids, dia]),
  conSeleccion: async (_c: unknown, filas: object[]) => filas.map((f) => ({ ...f, daily_fecha: 'vista' })),
}));

import { vistaDesde } from '../lib/db/daily_seleccion';
import { actualizarRequerimiento, ReglaError } from '../lib/requerimientos/actualizar';

describe('la selección vista desde un día', () => {
  const sel = [
    { requerimiento_id: 'a', fecha: '2026-12-22' },
    { requerimiento_id: 'a', fecha: '2026-12-23' },
    { requerimiento_id: 'b', fecha: '2026-12-22' },
  ];
  const ver = (dia: string) => vistaDesde([{ id: 'a' }, { id: 'b' }, { id: 'c' }], sel, dia).map((r) => r.daily_fecha);
  it('elegir una tarea para mañana no la saca de hoy', () => {
    expect(ver('2026-12-22')).toEqual(['2026-12-22', '2026-12-22', null]);
    expect(ver('2026-12-23')).toEqual(['2026-12-23', '2026-12-22', null]);
  });
  it('un día futuro no se ve desde antes', () => {
    expect(ver('2026-12-21')).toEqual([null, null, null]);
  });
  it('manda la tabla, no lo que diga la columna anterior', () => {
    expect(vistaDesde([{ id: 'c', daily_fecha: '2026-12-22' }], sel, '2026-12-22')[0]!.daily_fecha).toBeNull();
  });
});

describe('elegir y quitar', () => {
  const ctx = { tenantId: 't', usuarioId: 'u1', origen: 'ui' } as never;
  const opts = { colaborador: false, exigirMotivo: true };
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-23T15:00:00Z'), toFake: ['Date'] });
    m.previo = { id: 'r1', titulo_interno: 'Pieza', owner_agencia: ['u1'], estado_operativo: 'priorizado', fecha_entrega: null };
    m.updates = [];
    m.auditoria = [];
    m.agregadas = [];
    m.quitadas = [];
  });
  afterEach(() => vi.useRealTimers());
  const error = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof ReglaError ? e.status : e),
    );

  it('una fecha agrega ese día y no toca la fila de la tarea', async () => {
    const r = await actualizarRequerimiento(ctx, 'r1', { daily_fecha: '2026-12-24' }, opts);
    expect(m.agregadas).toEqual([[['r1'], '2026-12-24']]);
    expect(m.quitadas).toEqual([]);
    expect(m.updates).toEqual([]);
    expect(m.auditoria[0]!.detalle).toEqual({ daily_fecha: '2026-12-24' });
    expect(r.requerimiento.daily_fecha).toBe('vista');
  });
  it('null quita solo hoy', async () => {
    await actualizarRequerimiento(ctx, 'r1', { daily_fecha: null }, opts);
    expect(m.quitadas).toEqual([[['r1'], '2026-12-23']]);
    expect(m.auditoria[0]!.detalle).toEqual({ daily_fecha: null, daily_quita: '2026-12-23' });
  });
  it('se puede quitar de mañana sin tocar hoy', async () => {
    await actualizarRequerimiento(ctx, 'r1', { daily_fecha: null }, { ...opts, quitarDia: '2026-12-24' });
    expect(m.quitadas).toEqual([[['r1'], '2026-12-24']]);
  });
  it('solo hoy o el siguiente día hábil (el 25 es feriado)', async () => {
    for (const d of ['2026-12-22', '2026-12-25', '2026-12-28'])
      expect(await error(actualizarRequerimiento(ctx, 'r1', { daily_fecha: d }, opts))).toBe(422);
    expect(m.agregadas).toEqual([]);
    vi.setSystemTime(new Date('2026-12-24T15:00:00Z'));
    expect(await error(actualizarRequerimiento(ctx, 'r1', { daily_fecha: '2026-12-28' }, opts))).toBeNull();
  });
  it('un colaborador no elige tareas ajenas, y nadie elige una sin responsable', async () => {
    m.previo.owner_agencia = ['otra'];
    expect(await error(actualizarRequerimiento(ctx, 'r1', { daily_fecha: '2026-12-23' }, { ...opts, colaborador: true }))).toBe(403);
    m.previo.owner_agencia = [];
    expect(await error(actualizarRequerimiento(ctx, 'r1', { daily_fecha: '2026-12-23' }, opts))).toBe(422);
    expect(m.agregadas).toEqual([]);
  });
  it('junto con otro cambio, la tarea se actualiza sin la columna anterior', async () => {
    await actualizarRequerimiento(ctx, 'r1', { daily_fecha: '2026-12-23', prioridad: 'alta' }, opts);
    expect(m.updates).toEqual([{ prioridad: 'alta' }]);
    expect(m.auditoria[0]!.detalle).toEqual({ prioridad: 'alta', daily_fecha: '2026-12-23' });
  });
});
