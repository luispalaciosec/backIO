import { describe, expect, it } from 'vitest';
import type { RequerimientoMetricas } from '@backio/shared';

process.env.SUPABASE_URL ??= 'https://prueba.supabase.co';
process.env.SUPABASE_ANON_KEY ??= 'anon-prueba';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'service-prueba';
const { cumpleFiltro } = await import('./requerimientos');

const r = (p: Partial<RequerimientoMetricas>) =>
  ({
    cliente_id: 'c1',
    proyecto_id: 'p1',
    owner_agencia: ['ana'],
    estado_operativo: 'en_ejecucion',
    dias_atraso: 0,
    fecha_entrega: '2026-11-20',
    fecha_entrega_original: '2026-11-18',
    ...p,
  }) as RequerimientoMetricas;

// El backlog activo sale del caché y se filtra en memoria: tiene que dar lo mismo que la consulta (consultaBacklog).
describe('filtro del backlog en memoria', () => {
  it('cliente, proyecto, responsable y estado', () => {
    expect(cumpleFiltro(r({}), { cliente_id: 'c1', proyecto_id: 'p1', owner: 'ana', estado: 'en_ejecucion' })).toBe(true);
    expect(cumpleFiltro(r({}), { cliente_id: 'c2' })).toBe(false);
    expect(cumpleFiltro(r({}), { owner: 'beto' })).toBe(false);
    expect(cumpleFiltro(r({}), { estado: ['bloqueado', 'en_revision'] })).toBe(false);
    expect(cumpleFiltro(r({ estado_operativo: 'completado' }), { solo_activos: true })).toBe(false);
  });
  it('fechas: sin fecha no pasa un rango (como en SQL)', () => {
    expect(cumpleFiltro(r({}), { desde: '2026-11-20', hasta: '2026-11-22' })).toBe(true);
    expect(cumpleFiltro(r({}), { hasta: '2026-11-19' })).toBe(false);
    expect(cumpleFiltro(r({ fecha_entrega: null }), { hasta: '2026-12-31' })).toBe(false);
    expect(cumpleFiltro(r({}), { original_desde: '2026-11-19' })).toBe(false);
    expect(cumpleFiltro(r({}), { min_dias_atraso: 1 })).toBe(false);
  });
  it('mesa: sus clientes o sus proyectos', () => {
    expect(cumpleFiltro(r({}), { mesa: { clienteIds: [], proyectoIds: ['p1'] } })).toBe(true);
    expect(cumpleFiltro(r({}), { mesa: { clienteIds: ['c1'], proyectoIds: [] } })).toBe(true);
    expect(cumpleFiltro(r({ proyecto_id: null }), { mesa: { clienteIds: ['c9'], proyectoIds: ['p1'] } })).toBe(false);
  });
});
