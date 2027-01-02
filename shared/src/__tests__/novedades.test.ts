import { describe, expect, it } from 'vitest';
import {
  diaDeNovedades,
  elegirNovedades,
  estadoDeLinea,
  fechaDeGrupo,
  revisarTexto,
  trataDeUsted,
  tituloDudoso,
  tocaNovedades,
  type TareaNovedad,
} from '../novedades';

const HOY = '2027-01-08'; // viernes
const DESDE = '2027-01-01T13:00:00.000Z';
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
const elegir = (...ts: TareaNovedad[]) => elegirNovedades(ts, { desde: DESDE, hoy: HOY }).map((l) => [l.requerimiento_id, l.seccion]);

describe('qué entra', () => {
  it('reparte lo terminado, lo que avanza y lo que espera al cliente', () => {
    expect(
      elegir(
        tarea('hecha', { estado_operativo: 'completado', completado_at: '2027-01-06T15:00:00Z' }),
        tarea('avanza'),
        tarea('revision', { estado_operativo: 'en_revision' }),
        tarea('espera', { estado_operativo: 'bloqueado', estado_aprobacion: 'pendiente_cliente' }),
      ),
    ).toEqual([
      ['hecha', 'entregamos'],
      ['avanza', 'estamos'],
      ['revision', 'estamos'],
      ['espera', 'necesitamos'],
    ]);
  });
  it('lo terminado antes del último envío ya se contó', () => {
    expect(elegir(tarea('a', { estado_operativo: 'completado', completado_at: '2026-12-31T15:00:00Z' }))).toEqual([]);
  });
  it('completada manda sobre una aprobación que quedó pendiente', () => {
    const t = tarea('a', { estado_operativo: 'completado', completado_at: '2027-01-06T15:00:00Z', estado_aprobacion: 'pendiente_cliente' });
    expect(elegir(t)).toEqual([['a', 'entregamos']]);
  });
  it('lo quieto hace más de 14 días, lo cancelado y lo que no empieza no entran', () => {
    expect(
      elegir(
        tarea('quieta', { ultima_actualizacion: '2026-12-24T15:00:00Z' }),
        tarea('cancelada', { estado_operativo: 'cancelado', estado_aprobacion: 'pendiente_cliente' }),
        tarea('sin_empezar', { estado_operativo: 'backlog' }),
        tarea('reprogramada', { estado_operativo: 'reprogramado' }),
      ),
    ).toEqual([]);
    expect(elegir(tarea('justo', { ultima_actualizacion: '2026-12-25T15:00:00Z' }))).toHaveLength(1);
  });
  it('una fecha vencida no se propone; una de hoy sí', () => {
    const fechas = elegirNovedades([tarea('a', { fecha_entrega: '2027-01-07' }), tarea('b', { fecha_entrega: HOY })], {
      desde: DESDE,
      hoy: HOY,
    });
    expect(Object.fromEntries(fechas.map((l) => [l.requerimiento_id, l.fecha]))).toEqual({ a: null, b: HOY });
  });
  it('lo que espera al cliente va de lo más antiguo a lo más nuevo, con su día', () => {
    const w = (id: string, d: string) => tarea(id, { estado_aprobacion: 'pendiente_cliente', ultima_actualizacion: `${d}T15:00:00Z` });
    const xs = elegirNovedades([w('nueva', '2027-01-07'), w('vieja', '2026-11-02')], { desde: DESDE, hoy: HOY });
    expect(xs.map((l) => [l.requerimiento_id, l.fecha])).toEqual([
      ['vieja', '2026-11-02'],
      ['nueva', '2027-01-07'],
    ]);
  });
});

describe('fecha de varias tareas juntas', () => {
  it('la última en lo entregado y en lo previsto; si a una le falta, ninguna; la primera en lo que se espera', () => {
    expect(fechaDeGrupo('entregamos', ['2027-01-05', '2027-01-06'])).toBe('2027-01-06');
    expect(fechaDeGrupo('estamos', ['2027-01-15', '2027-01-20'])).toBe('2027-01-20');
    expect(fechaDeGrupo('estamos', ['2027-01-15', null])).toBeNull();
    expect(fechaDeGrupo('necesitamos', ['2027-01-05', '2027-01-06'])).toBe('2027-01-05');
  });
});

describe('estado de una línea', () => {
  const hecha = tarea('h', { estado_operativo: 'completado', completado_at: '2027-01-06T15:00:00Z' });
  it('terminada solo cuando lo están todas', () => {
    expect(estadoDeLinea([hecha, tarea('b')])).toBe('en_proceso');
    expect(estadoDeLinea([hecha, { ...hecha, id: 'c' }])).toBe('terminado');
  });
  it('una cancelada no cuenta; si no queda ninguna, la línea sale', () => {
    expect(estadoDeLinea([hecha, tarea('x', { estado_operativo: 'cancelado' })])).toBe('terminado');
    expect(estadoDeLinea([tarea('x', { estado_operativo: 'cancelado' })])).toBe('fuera');
    expect(estadoDeLinea([])).toBe('fuera');
  });
  it('espera al cliente mientras una lo espere', () => {
    expect(estadoDeLinea([hecha, tarea('b', { estado_aprobacion: 'pendiente_cliente' })])).toBe('espera');
  });
});

describe('cuándo toca', () => {
  it('el viernes, o el último día hábil si el viernes es feriado', () => {
    expect(diaDeNovedades('2027-01-08')).toBe(true);
    expect(diaDeNovedades('2027-01-07')).toBe(false);
    expect(diaDeNovedades('2027-01-07', ['2027-01-08'])).toBe(true);
    expect(diaDeNovedades('2027-01-08', ['2027-01-08'])).toBe(false);
    expect(diaDeNovedades('2027-01-09')).toBe(false);
  });
  it('quincenal salta una semana; semanal no', () => {
    expect(tocaNovedades('semanal', '2026-12-28', '2027-01-04')).toBe(true);
    expect(tocaNovedades('quincenal', '2026-12-28', '2027-01-04')).toBe(false);
    expect(tocaNovedades('quincenal', '2026-12-21', '2027-01-04')).toBe(true);
    expect(tocaNovedades('quincenal', null, '2027-01-04')).toBe(true);
    expect(tocaNovedades('semanal', '2027-01-04', '2027-01-04')).toBe(false);
  });
});

describe('lo que el código no deja salir', () => {
  const x = { equipo: ['Carla Mora', 'Luz Andrade'], propios: ['Campaña Doña Carla'] };
  const y = { equipo: ['Carla Mora', 'Luz Andrade'], propios: [] };
  it.each([
    ['Arte que hizo Carla', 'Carla'],
    ['Arte de carla mora', 'Carla'],
    ['Pauta por $200', 'monto'],
    ['Pauta de 200 dólares', 'monto'],
    ['Video atrasado', 'atrasado'],
    ['Reproceso del arte', 'Reproceso'],
    ['Ver en Basecamp', 'Basecamp'],
    ['Míralo en https://x.test', 'enlace'],
  ])('%s', (texto, pista) => {
    expect(revisarTexto(texto, y).join(' ')).toContain(pista);
  });
  it('deja pasar lo normal, aunque se parezca', () => {
    for (const t of ['6 artes de diciembre', 'Video con luz natural', 'Guion del vencimiento de pólizas', 'Soporte 24 horas'])
      expect(revisarTexto(t, y)).toEqual([]);
  });
  it('un nombre que también es del cliente o del proyecto sí puede salir', () => {
    expect(revisarTexto('Video de Doña Carla', x)).toEqual([]);
  });
});

it('reconoce el trato de usted', () => {
  for (const t of ['Lista para su revisión', 'Enviar sus comentarios', 'Lo que necesitamos de usted', 'SU aprobación'])
    expect(trataDeUsted(t)).toBe(true);
  for (const t of ['Lista para tu revisión', 'Suplemento de verano', 'Artes de sushi', 'Consumo responsable'])
    expect(trataDeUsted(t)).toBe(false);
});

it('marca los títulos dudosos', () => {
  for (const t of ['cambios v3', 'Arte v2', 'URGENTE banner', 'corregir lo de ayer', '¿va este?', 'NO enviar aún'])
    expect(tituloDudoso(t)).toBeTruthy();
  for (const t of ['Video de lanzamiento', 'Parrilla de enero', 'Cambio de aceite: post']) expect(tituloDudoso(t)).toBeNull();
});
