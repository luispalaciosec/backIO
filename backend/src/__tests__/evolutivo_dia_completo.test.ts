import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mesa } from '@backio/shared';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  return {
    tareas: [] as unknown[],
    reprogramaciones: [] as unknown[],
    publicaciones: [] as unknown[],
    cierres: [] as unknown[],
    seleccion: [] as { requerimiento_id: string; fecha: string; created_at: string }[],
    foto: null as Record<string, unknown> | null,
    guardadas: [] as [string | null, Record<string, unknown>][],
    semana: null as Record<string, unknown> | null,
    semanas: [] as [string | null, Record<string, unknown>][],
  };
});
vi.mock('../lib/db/evolutivo', () => {
  const nada = async () => [];
  return {
    listTareasEvolutivo: async () => m.tareas,
    listReprocesosDesde: nada,
    listReprogramacionesDesde: async () => m.reprogramaciones,
    listEventosDailyFecha: nada,
    listEventosBloqueo: nada,
    listPublicacionesDaily: async () => m.publicaciones,
    listEventosEstado: nada,
    listHorasPorTareaDesde: nada,
    listEventosCierre: async () => m.cierres,
    getDailySnapshot: async () => m.foto,
    guardarDailySnapshot: async (id: string | null, f: Record<string, unknown>) => void m.guardadas.push([id, f]),
    getWeeklySnapshot: async () => m.semana,
    guardarWeeklySnapshot: async (id: string | null, f: Record<string, unknown>) => void m.semanas.push([id, f]),
  };
});
vi.mock('../lib/db/mesas', () => ({ alcanceMesa: async () => ({ clienteIds: ['c'], proyectoIds: [] }), listMesas: async () => [] }));
vi.mock('../lib/db/usuarios', () => ({ listUsuarios: async () => [{ id: 'ana', nombre: 'Ana' }] }));
vi.mock('../lib/db/semanas', () => ({ ensureSemana: async () => ({ id: 's1' }) }));
vi.mock('../lib/db/feriados', () => ({ leerFeriados: async () => ['2027-01-13'] }));
vi.mock('../lib/db/daily_seleccion', () => ({ listSeleccion: async () => m.seleccion }));

import { fechaEntregaAl, fotoDaily, sumarCierreSemana, type MetricasDia } from '../lib/evolutivo';

const ctx = { tenantId: 't' } as never;
const mesa = { id: 'm1', nombre: 'Mesa' } as Mesa;
const MAR = '2027-01-12';
const tarea = (id: string, p: Record<string, unknown> = {}) => ({
  id,
  owner_agencia: ['ana'],
  estado_operativo: 'priorizado',
  completado_at: null,
  created_at: '2026-12-01T15:00:00Z',
  planificacion: 'planificado',
  fecha_entrega: MAR,
  fecha_entrega_original: MAR,
  ...p,
});
const elegir = (dia: string, ...ids: string[]) => ids.map((id) => ({ requerimiento_id: id, fecha: dia, created_at: `${dia}T13:00:00Z` }));
const cierre = (fecha: string, at: string) => ({ accion: 'publicar_daily_cierre', created_at: at, detalle: { fecha, message_id: 7 } });
const ahora = (iso: string) => vi.setSystemTime(new Date(iso));
const ultima = () => m.guardadas.at(-1)![1] as { metricas: MetricasDia; seleccion: string[]; publicado: boolean; origen: string };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  Object.assign(m, {
    tareas: [],
    reprogramaciones: [],
    publicaciones: [],
    cierres: [],
    seleccion: [],
    foto: null,
    guardadas: [],
    semana: null,
    semanas: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('un día se mide completo', () => {
  it('lo terminado después de un cierre de las 18:00 suma en la foto de las 00:10', async () => {
    m.tareas = [tarea('a', { completado_at: '2027-01-12T21:00:00Z' }), tarea('b', { completado_at: '2027-01-13T01:15:00Z' })]; // 16:00 y 20:15
    m.seleccion = elegir(MAR, 'a', 'b');
    m.publicaciones = [cierre(MAR, '2027-01-12T23:00:00Z')];
    m.foto = { id: 'f', origen: 'cierre', publicado: true, seleccion: ['a', 'b'], metricas: {} };
    ahora('2027-01-13T05:10:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cron');
    expect(ultima()).toMatchObject({ publicado: true, origen: 'cierre' });
    expect(ultima().metricas).toMatchObject({ cerradas_planificadas: 2, cumplimiento_pct: 100, cerradas_tras_cierre: 1 });
  });
  it('lo marcado a la mañana siguiente no cuenta en ese día', async () => {
    m.tareas = [tarea('a', { completado_at: '2027-01-13T13:30:00Z' })]; // 08:30 del día siguiente
    m.seleccion = elegir(MAR, 'a');
    ahora('2027-01-13T14:00:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cierre');
    expect(ultima().metricas).toMatchObject({ planificadas: 1, cerradas_planificadas: 0, cumplimiento_pct: 0 });
  });
  it('cambiar la fecha de entrega después no mejora el día', async () => {
    m.tareas = [
      tarea('a', { completado_at: '2027-01-12T20:00:00Z' }),
      tarea('b', { completado_at: '2027-01-12T20:00:00Z' }),
      tarea('c', { fecha_entrega: '2027-01-15' }),
    ];
    m.reprogramaciones = [
      { requerimiento_id: 'c', created_at: '2027-01-13T14:00:00Z', motivo: null, fecha_anterior: MAR, fecha_nueva: '2027-01-15' },
    ];
    m.seleccion = elegir(MAR, 'a', 'b', 'c');
    ahora('2027-01-13T14:05:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cierre');
    expect(ultima().metricas).toMatchObject({ para_hoy: 3, cumplimiento_pct: 67 });
  });
  it('lo preparado para mañana que se termina hoy cuenta hoy y no baja el cumplimiento de mañana', async () => {
    const MIE = '2027-01-20';
    m.tareas = [
      tarea('adelantada', { fecha_entrega: MIE, completado_at: '2027-01-20T01:15:00Z' }), // martes 19, 20:15
      tarea('b', { fecha_entrega: MIE, completado_at: '2027-01-20T20:00:00Z' }),
      tarea('sabado', { fecha_entrega: '2027-01-18', completado_at: '2027-01-16T16:00:00Z' }),
    ];
    m.seleccion = [...elegir(MIE, 'adelantada', 'b'), ...elegir('2027-01-18', 'sabado')];
    ahora('2027-01-21T05:10:00Z');
    await fotoDaily(ctx, mesa, MIE, 'cron');
    expect(ultima().metricas).toMatchObject({ planificadas: 1, cerradas_planificadas: 1, cumplimiento_pct: 100 });
    await fotoDaily(ctx, mesa, '2027-01-19', 'cron');
    expect(ultima().metricas.cerradas_fuera).toBe(1);
    // Lo elegido para el lunes y terminado el sábado cuenta el lunes, dentro de lo planificado.
    await fotoDaily(ctx, mesa, '2027-01-18', 'cron');
    expect(ultima().metricas).toMatchObject({ planificadas: 1, cerradas_planificadas: 1 });
  });
  it('si se reabrió, sigue contando para mañana', async () => {
    m.tareas = [tarea('a', { fecha_entrega: '2027-01-20' })];
    m.cierres = [{ entidad_id: 'a', created_at: '2027-01-20T01:15:00Z', detalle: {} }];
    m.seleccion = elegir('2027-01-20', 'a');
    ahora('2027-01-21T05:10:00Z');
    await fotoDaily(ctx, mesa, '2027-01-20', 'cron');
    expect(ultima().metricas).toMatchObject({ planificadas: 1, cumplimiento_pct: 0 });
  });
  it('quitar una tarea después del cierre no la saca de lo planificado', async () => {
    m.tareas = [tarea('a'), tarea('b')];
    m.seleccion = elegir(MAR, 'a'); // b se quitó a las 18:30
    m.publicaciones = [cierre(MAR, '2027-01-12T23:00:00Z')];
    m.foto = { id: 'f', origen: 'cierre', publicado: true, seleccion: ['a', 'b'], metricas: {} };
    ahora('2027-01-13T05:10:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cron');
    expect(ultima().metricas.planificadas).toBe(2);
    expect(ultima().seleccion).toEqual(['a', 'b']);
  });
  it('una tarea cerrada ese día y reabierta después cuenta como cerrada', async () => {
    m.tareas = [tarea('a')];
    m.cierres = [{ entidad_id: 'a', created_at: '2027-01-12T20:00:00Z', detalle: { completed_at: '2027-01-12T20:00:00Z' } }];
    m.seleccion = elegir(MAR, 'a');
    ahora('2027-01-13T05:10:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cron');
    expect(ultima().metricas.cumplimiento_pct).toBe(100);
  });
  it('lo terminado el sábado cuenta el lunes, fuera del daily, y no el viernes', async () => {
    m.tareas = [tarea('a', { fecha_entrega: '2027-01-08', completado_at: '2027-01-09T16:00:00Z' })];
    m.seleccion = elegir('2027-01-08', 'a');
    ahora('2027-01-09T05:10:00Z');
    await fotoDaily(ctx, mesa, '2027-01-08', 'cron');
    expect(ultima().metricas).toMatchObject({ planificadas: 1, cerradas_total: 0, cumplimiento_pct: 0 });
    ahora('2027-01-12T05:10:00Z');
    await fotoDaily(ctx, mesa, '2027-01-11', 'cron');
    expect(ultima().metricas).toMatchObject({ planificadas: 0, cerradas_fuera: 1 });
  });
  it('un fin de semana o un feriado no deja foto', async () => {
    for (const d of ['2027-01-09', '2027-01-13']) await fotoDaily(ctx, mesa, d, 'cron');
    expect(m.guardadas).toEqual([]);
  });
});

describe('cierre publicado al día siguiente', () => {
  it('con la foto de las 00:10 hecha, solo la marca publicada: las cifras no cambian', async () => {
    m.tareas = [tarea('a', { completado_at: '2027-01-12T20:00:00Z' })];
    m.publicaciones = [cierre(MAR, '2027-01-13T14:20:00Z')];
    const metricas = { planificadas: 3 };
    m.foto = { id: 'f', origen: 'cron', publicado: false, seleccion: ['a'], metricas };
    ahora('2027-01-13T14:20:00Z');
    await fotoDaily(ctx, mesa, MAR, 'cierre');
    expect(m.guardadas).toHaveLength(1);
    expect(ultima()).toMatchObject({ metricas, publicado: true, origen: 'cierre', message_id: 7 });
  });
  it('el cierre del viernes hecho el lunes corrige solo el conteo de su semana', async () => {
    m.publicaciones = [cierre('2027-01-07', '2027-01-07T23:00:00Z'), cierre('2027-01-08', '2027-01-11T14:00:00Z')];
    m.semana = { id: 'w', origen: 'cron', metricas: { dailies_cierre: 1, cerradas: 9 } };
    await sumarCierreSemana(ctx, 'm1', '2027-01-08');
    expect(m.semanas).toEqual([['w', expect.objectContaining({ metricas: { dailies_cierre: 2, cerradas: 9 } })]]);
  });
  it('sin foto de la semana no hace nada', async () => {
    await sumarCierreSemana(ctx, 'm1', '2027-01-08');
    expect(m.semanas).toEqual([]);
  });
});

it('fecha de entrega vigente en un momento', () => {
  const rp = [
    { requerimiento_id: 'a', fecha_anterior: '2027-01-12', created_at: '2027-01-13T14:00:00Z' },
    { requerimiento_id: 'a', fecha_anterior: '2027-01-14', created_at: '2027-01-14T14:00:00Z' },
  ];
  const a = { id: 'a', fecha_entrega: '2027-01-20' };
  expect(fechaEntregaAl(a, '2027-01-13T05:00:00Z', rp)).toBe('2027-01-12');
  expect(fechaEntregaAl(a, '2027-01-13T20:00:00Z', rp)).toBe('2027-01-14');
  expect(fechaEntregaAl(a, '2027-01-15T05:00:00Z', rp)).toBe('2027-01-20');
});
