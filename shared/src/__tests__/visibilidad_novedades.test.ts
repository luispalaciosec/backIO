/** ZONA DE REVISIÓN: lo que sale al cliente en el correo y en su página (docs/02-visibilidad.md). */
import { describe, expect, it } from 'vitest';
import type { TareaNovedad } from '../novedades';
import { contenidoNovedad, paginaCliente, type LineaNovedad, type NovedadGuardada } from '../visibility/novedades';
import { assertClientSafe } from '../visibility/sanitize';

const HOY = '2027-01-08';
const tarea = (id: string, x: Partial<TareaNovedad> = {}): TareaNovedad => ({
  id,
  proyecto_id: 'p1',
  estado_operativo: 'en_ejecucion',
  estado_aprobacion: 'no_aplica',
  fecha_entrega: null,
  completado_at: null,
  entregado_el: null,
  ultima_actualizacion: '2027-01-07T15:00:00.000Z',
  ...x,
});
const linea = (id: string, x: Partial<LineaNovedad> = {}): LineaNovedad => ({
  seccion: 'estamos',
  proyecto_id: 'p1',
  requerimiento_ids: [id],
  frase: `Frase ${id}`,
  fecha: null,
  incluida: true,
  ...x,
});
const novedad = (lineas: LineaNovedad[], x: Partial<NovedadGuardada> = {}): NovedadGuardada => ({
  estado: 'enviada',
  periodo: '2027-01-04',
  enviada_el: '2027-01-08',
  nota: 'Hola',
  lineas,
  contenido: null,
  ...x,
});
const hecha = (id: string, x: Partial<TareaNovedad> = {}) =>
  tarea(id, { estado_operativo: 'completado', completado_at: '2027-01-06T15:00:00Z', ...x });
const proyectos = new Map([
  ['p1', 'Campaña'],
  ['p2', 'Redes'],
]);
const pagina = (novedades: NovedadGuardada[], tareas: TareaNovedad[], p = proyectos) =>
  paginaCliente({
    empresa: { nombre: 'Empresa', logo_url: null },
    ejecutiva: { nombre: 'Ejecutiva', correo: 'e@x.test' },
    novedades,
    tareas,
    proyectos: p,
    hoy: HOY,
  });

describe('solo sale lo aprobado', () => {
  it('un borrador no sale, aunque sus tareas estén completas', () => {
    const p = pagina([novedad([linea('a')], { estado: 'borrador' })], [hecha('a')]);
    expect(p.proyectos).toEqual([]);
    expect(JSON.stringify(p)).not.toContain('Frase a');
  });
  it('una línea sin marcar o sin frase no sale, ni como cantidad', () => {
    const p = pagina(
      [novedad([linea('a', { incluida: false }), linea('b', { frase: ' ' }), linea('c')])],
      [tarea('a'), tarea('b'), tarea('c')],
    );
    expect(p.proyectos).toEqual([{ nombre: 'Campaña', lineas: [{ frase: 'Frase c', estado: 'en_proceso', fecha: null }] }]);
  });
  it('el título interno no llega aunque alguien pase la tarea entera', () => {
    const t = { ...tarea('a'), titulo_interno: 'SECRETO cambios v3', owner_agencia: ['u1'], veces_reproceso: 4 };
    const n = novedad([linea('a')]);
    const p = pagina([n], [t]);
    expect(JSON.stringify(p)).not.toContain('SECRETO');
    expect(JSON.stringify(p)).not.toContain('p1');
    expect(() => assertClientSafe(p)).not.toThrow();
    expect(JSON.stringify(contenidoNovedad(n, { tareas: [t], proyectos, hoy: HOY }))).not.toContain('SECRETO');
  });
});

describe('el estado se mueve solo', () => {
  it('pasa a terminado al completarse, y vuelve si se reabre', () => {
    const n = [novedad([linea('a', { seccion: 'entregamos' })])];
    expect(pagina(n, [hecha('a')]).proyectos[0]!.lineas[0]).toEqual({ frase: 'Frase a', estado: 'terminado', fecha: '2027-01-06' });
    expect(pagina(n, [tarea('a')]).proyectos[0]!.lineas[0]).toEqual({ frase: 'Frase a', estado: 'en_proceso', fecha: null });
  });
  it('sale de «Necesitamos de ti» cuando el cliente responde', () => {
    const n = [novedad([linea('a', { seccion: 'necesitamos', fecha: '2027-01-05' })])];
    expect(pagina(n, [tarea('a', { estado_aprobacion: 'pendiente_cliente' })]).necesitamos).toEqual([
      { frase: 'Frase a', desde: '2027-01-05' },
    ]);
    const despues = pagina(n, [tarea('a', { estado_aprobacion: 'aprobado' })]);
    expect(despues.necesitamos).toEqual([]);
    expect(despues.proyectos).toEqual([]);
  });
  it('no promete una fecha vencida ni una que ya cambió', () => {
    const f = (aprobada: string, actual: string) =>
      pagina([novedad([linea('a', { fecha: aprobada })])], [tarea('a', { fecha_entrega: actual })]).proyectos[0]!.lineas[0]!.fecha;
    expect(f('2027-01-15', '2027-01-15')).toBe('2027-01-15');
    expect(f('2027-01-07', '2027-01-07')).toBeNull();
    expect(f('2027-01-15', '2027-01-29')).toBeNull();
  });
  it('una tarea cancelada o borrada desaparece', () => {
    expect(pagina([novedad([linea('a'), linea('b')])], [tarea('a', { estado_operativo: 'cancelado' })]).proyectos).toEqual([]);
  });
});

describe('de qué empresa es', () => {
  it('un proyecto separado de la empresa deja de verse, también en las semanas anteriores', () => {
    const vieja = novedad([linea('a', { proyecto_id: 'p2' })], {
      periodo: '2026-12-28',
      enviada_el: '2026-12-31',
      contenido: { nota: '', lineas: [{ seccion: 'entregamos', proyecto_id: 'p2', proyecto: 'Redes', frase: 'Vieja', fecha: null }] },
    });
    const n = [novedad([linea('a', { proyecto_id: 'p2' }), linea('b')]), vieja];
    expect(pagina(n, [tarea('a', { proyecto_id: 'p2' }), tarea('b')]).anteriores).toHaveLength(1);
    const sin = pagina(n, [tarea('a', { proyecto_id: 'p2' }), tarea('b')], new Map([['p1', 'Campaña']]));
    expect(sin.proyectos.map((p) => p.nombre)).toEqual(['Campaña']);
    expect(sin.anteriores).toEqual([]);
  });
  it('la semana vigente es la última enviada; un borrador nuevo no la cambia', () => {
    const p = pagina(
      [novedad([linea('b')], { estado: 'borrador', periodo: '2027-01-11', enviada_el: null }), novedad([linea('a')])],
      [tarea('a'), tarea('b')],
    );
    expect(p.actualizado_el).toBe('2027-01-08');
    expect(p.proyectos[0]!.lineas.map((l) => l.frase)).toEqual(['Frase a']);
  });
});

it('el correo ordena por lo que pasa hoy, no por lo que decía el borrador', () => {
  const c = contenidoNovedad(
    novedad([linea('a'), linea('b', { seccion: 'necesitamos' }), linea('c', { seccion: 'entregamos' })], { estado: 'borrador' }),
    {
      tareas: [hecha('a'), tarea('b', { estado_aprobacion: 'aprobado' }), tarea('c')],
      proyectos,
      hoy: HOY,
    },
  );
  expect(c.lineas.map((l) => [l.frase, l.seccion])).toEqual([
    ['Frase a', 'entregamos'],
    ['Frase c', 'estamos'],
  ]);
});
