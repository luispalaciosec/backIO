import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cuerpoDaily, tituloDaily, type DailyItem, type DailyMensaje } from '../lib/mcp/publish';

/** El mensaje del mismo día no cambió con el daily flexible (23/12/2026): esta foto se tomó con el código anterior. */
const item = (id: string, x: Partial<DailyItem> = {}): DailyItem => ({
  id,
  cliente: 'Cliente A',
  titulo: `Tarea ${id}`,
  owner: 'Ana',
  owners: ['Ana', 'Beto'],
  fecha: '2027-01-12',
  url: `https://bc/${id}`,
  ...x,
});
const base: DailyMensaje = {
  tipo: 'apertura',
  responsable: 'Ana',
  fecha: '2027-01-12',
  notas: ['Una nota'],
  hoy: [item('a')],
  vencen: [item('b', { cuenta: 'Caro' })],
  atrasadas: [item('c', { atraso_dias: 3 })],
  bloqueos: [],
  cambios: [item('d', { fecha_anterior: '2027-01-08', motivo: 'Insumos' })],
};
const cierre: DailyMensaje = {
  ...base,
  tipo: 'cierre',
  completadas: [item('e')],
  completadas_fuera: [item('f')],
  kpis: {
    planificadas: 3,
    para_hoy: 2,
    en_curso: 1,
    en_curso_con_avance: 1,
    cerradas_planificadas: 1,
    cumplimiento_pct: 50,
    cerradas_fuera: 1,
    cerradas_total: 2,
    nuevas_hoy: 2,
    nuevas_no_planificadas: 1,
    nuevas_urgentes: 1,
    reprocesos_hoy: 0,
    reprogramaciones_24h: 1,
    bloqueos_nuevos: 0,
    vencidas_abiertas: 4,
    por_persona: [{ nombre: 'Ana', planificadas: 3, para_hoy: 2, en_curso: 1, con_avance: 1, cerradas: 1, fuera: 1 }],
  },
};

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T23:05:00Z') }));
afterEach(() => vi.useRealTimers());

it.each([
  ['apertura', base],
  ['cierre', cierre],
])('%s de hoy: mismo título y mismo cuerpo', (_t, m) => {
  expect(`${tituloDaily(m, { nombre: 'Mesa' } as never)}\n${cuerpoDaily(m)}`).toMatchSnapshot();
});
