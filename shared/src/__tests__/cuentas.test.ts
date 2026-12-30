import { describe, expect, it } from 'vitest';
import {
  alertasDeCuenta,
  aQuienLlamar,
  estadoFactura,
  estaciones,
  mapaDeCuenta,
  mismaEmpresa,
  nombresCortos,
  papelesEnPalabras,
  modoDeCobro,
  audiencia,
  semaforos,
  sumarHabiles,
  topeDeFactura,
  topeDelMes,
  vencimientoDe,
  type Contacto,
  type CuentaDatos,
  type Factura,
  type Pagador,
  type PapelAsignado,
  type ProyectoCobro,
} from '../cuentas';

const contacto = (id: string, x: Partial<Contacto> = {}): Contacto => ({
  id,
  nombre: `Persona ${id}`,
  cargo: null,
  correo: `${id}@x.test`,
  telefono: null,
  salio_el: null,
  ...x,
});
const pagador = (x: Partial<Pagador> = {}): Pagador => ({
  id: 'p1',
  nombre: 'Empresa SA',
  ruc: null,
  dia_tope: 20,
  plazo_dias: 30,
  plazo_desde: 'emision',
  entrega_retencion: true,
  factura_mensual: true,
  activo: true,
  ...x,
});
const factura = (x: Partial<Factura> = {}): Factura => ({
  id: 'f1',
  pagador_id: 'p1',
  proyecto_id: null,
  periodo: '2026-12-01',
  concepto: 'Fee diciembre',
  numero: null,
  emitida_el: null,
  enviada_el: null,
  enviada_a: null,
  recibida_el: null,
  recibida_medio: null,
  recibida_confirmo: null,
  pagada_el: null,
  no_corresponde_at: null,
  rebotado_at: null,
  anulada_at: null,
  creada_el: '2026-12-01',
  ...x,
});
const enviada = (dia: string, x: Partial<Factura> = {}) => factura({ numero: '001-1', emitida_el: dia, enviada_el: dia, ...x });
const proyecto = (x: Partial<ProyectoCobro> = {}): ProyectoCobro => ({
  id: 'pr1',
  nombre: 'Landing',
  creado_el: '2027-01-04',
  empezo_el: null,
  entregado_el: null,
  estado: 'activo',
  modo: null,
  explicito: false,
  motivo: null,
  proforma_numero: null,
  proforma_aprobada: false,
  ...x,
});
const papel = (p: PapelAsignado['papel'], c: string | null, r: string | null = null): PapelAsignado => ({
  papel: p,
  pagador_id: p === 'recibe' || p === 'paga' ? 'p1' : null,
  contacto_id: c,
  reemplazo_id: r,
});
const completo = [papel('decide', 'a', 'b'), papel('aprueba', 'b', 'a'), papel('recibe', 'c', 'd'), papel('paga', 'd', 'c')];
const cuenta = (x: Partial<CuentaDatos> = {}): CuentaDatos => ({
  cliente_id: 'cl1',
  contactos: ['a', 'b', 'c', 'd'].map((i) => contacto(i)),
  pagadores: [pagador()],
  papeles: completo,
  confirmado_el: '2026-12-01',
  facturas: [],
  proyectos: [],
  ...x,
});
const tipos = (c: CuentaDatos, hoy: string, feriados: string[] = []) =>
  alertasDeCuenta(c, hoy, feriados).map((a) => `${a.tipo}:${a.nivel}`);

describe('fecha tope', () => {
  it('en un mes corto usa el último día', () => {
    expect(topeDelMes('2027-02', 31)).toBe('2027-02-28');
    expect(topeDelMes('2028-02', 30)).toBe('2028-02-29');
    expect(topeDelMes('2027-04', 31)).toBe('2027-04-30');
  });
  it('la factura mensual usa el tope de su mes', () => {
    expect(topeDeFactura(factura(), pagador())).toBe('2026-12-20');
  });
  it('la de un proyecto usa el próximo tope desde que se emite, aunque cambie el año', () => {
    const f = factura({ periodo: null, proyecto_id: 'pr1', emitida_el: '2026-12-28' });
    expect(topeDeFactura(f, pagador())).toBe('2027-01-20');
    expect(topeDeFactura({ ...f, emitida_el: '2026-12-20' }, pagador())).toBe('2026-12-20');
  });
  it('sin día tope no hay fecha tope', () => {
    expect(topeDeFactura(factura(), pagador({ dia_tope: null }))).toBeNull();
  });
});

describe('vencimiento', () => {
  it('desde la emisión', () => {
    expect(vencimientoDe(enviada('2026-12-05'), pagador(), '2026-12-10')).toBe('2027-01-04');
  });
  it('desde la recepción: sin confirmar todavía no vence', () => {
    const p = pagador({ plazo_desde: 'recepcion' });
    expect(vencimientoDe(enviada('2026-12-05'), p, '2027-06-01')).toBeNull();
    expect(vencimientoDe(enviada('2026-12-05', { recibida_el: '2026-12-10' }), p, '2026-12-11')).toBe('2027-01-09');
  });
  it('desde el tope: si se perdió, cuenta desde el del mes siguiente', () => {
    const p = pagador({ plazo_desde: 'tope' });
    expect(vencimientoDe(enviada('2026-12-05', { recibida_el: '2026-12-10' }), p, '2026-12-11')).toBe('2027-01-19');
    expect(vencimientoDe(enviada('2026-12-05', { recibida_el: '2026-12-22' }), p, '2026-12-23')).toBe('2027-02-19');
    expect(vencimientoDe(enviada('2026-12-05'), p, '2026-12-23')).toBe('2027-02-19');
  });
  it('sin plazo o sin enviar no vence', () => {
    expect(vencimientoDe(enviada('2026-12-05'), pagador({ plazo_dias: null }), '2027-12-01')).toBeNull();
    expect(vencimientoDe(factura(), pagador(), '2027-12-01')).toBeNull();
  });
});

describe('mapa', () => {
  it('completo y confirmado: verde', () => {
    expect(mapaDeCuenta(cuenta(), '2026-12-30').color).toBe('verde');
  });
  it('sin llenar: gris, no rojo', () => {
    expect(mapaDeCuenta(cuenta({ contactos: [], papeles: [] }), '2026-12-30').color).toBe('gris');
  });
  it('sin reemplazo: amarillo', () => {
    const m = mapaDeCuenta(cuenta({ papeles: [...completo.slice(0, 3), papel('paga', 'd')] }), '2026-12-30');
    expect(m.color).toBe('amarillo');
  });
  it('nadie recibe: rojo; que nadie decida ni apruebe no es una falta', () => {
    expect(mapaDeCuenta(cuenta({ papeles: completo.filter((p) => p.papel !== 'recibe') }), '2026-12-30').color).toBe('rojo');
    expect(mapaDeCuenta(cuenta({ papeles: completo.filter((p) => p.papel !== 'decide') }), '2026-12-30').color).toBe('verde');
    const m = mapaDeCuenta(cuenta({ papeles: completo.slice(2) }), '2026-12-30');
    expect([m.color, m.cliente]).toEqual(['verde', []]);
  });
  it('solo quien recibe y quien paga necesitan reemplazo', () => {
    const p = [papel('decide', 'a'), papel('aprueba', 'b'), ...completo.slice(2)];
    expect(mapaDeCuenta(cuenta({ papeles: p }), '2026-12-30').color).toBe('verde');
    const c = cuenta({ papeles: p, contactos: [contacto('a', { salio_el: '2026-12-15' }), contacto('b'), contacto('c'), contacto('d')] });
    expect(mapaDeCuenta(c, '2026-12-30').color).toBe('amarillo');
  });
  it('el recorrido tiene tantas estaciones como personas: los papeles seguidos de una misma se juntan', () => {
    const forma = (papeles: CuentaDatos['papeles']) => {
      const m = mapaDeCuenta(cuenta({ papeles }), '2026-12-30');
      return estaciones([...m.cliente, ...m.pagadores[0]!.papeles]).map((e) => `${e.persona?.id ?? '-'}:${papelesEnPalabras(e.papeles)}`);
    };
    expect(forma(completo)).toHaveLength(4);
    expect(forma([papel('decide', 'a', 'b'), papel('aprueba', 'a', 'b'), papel('recibe', 'c'), papel('paga', 'c')])).toEqual([
      'a:Decide y aprueba',
      'c:Recibe la factura y paga',
    ]);
    expect(forma([papel('decide', 'a'), papel('recibe', 'c'), papel('paga', 'a')])).toEqual(['a:Decide', 'c:Recibe la factura', 'a:Paga']);
    // Donde no hay nadie, cada hueco se ve por separado.
    expect(forma([])).toEqual(['-:Recibe la factura', '-:Paga']);
    // Con reemplazos distintos no se juntan: se perdería uno.
    expect(forma([papel('recibe', 'c', 'a'), papel('paga', 'c', 'b')])).toHaveLength(2);
  });
  it('quien recibe se fue: rojo aunque haya reemplazo', () => {
    const c = cuenta({ contactos: [contacto('a'), contacto('b'), contacto('c', { salio_el: '2026-12-15' }), contacto('d')] });
    expect(mapaDeCuenta(c, '2026-12-30').color).toBe('rojo');
  });
  it('una salida con fecha futura todavía no cuenta', () => {
    const c = cuenta({ contactos: [contacto('a'), contacto('b'), contacto('c', { salio_el: '2027-01-15' }), contacto('d')] });
    expect(mapaDeCuenta(c, '2026-12-30').color).toBe('verde');
    expect(mapaDeCuenta(c, '2027-01-15').color).toBe('rojo');
  });
  it('una sola persona cubre todo: bien si tiene reemplazo; si no, amarillo y lo dice', () => {
    const uno = (re?: string) =>
      mapaDeCuenta(cuenta({ papeles: (['decide', 'aprueba', 'recibe', 'paga'] as const).map((x) => papel(x, 'a', re)) }), '2026-12-30');
    expect(uno('b').color).toBe('verde');
    expect(uno().color).toBe('amarillo');
    expect(uno().motivos.join()).toContain('una sola persona');
  });
  it('sin confirmar en 90 días: amarillo', () => {
    expect(mapaDeCuenta(cuenta({ confirmado_el: '2026-10-01' }), '2026-12-30').por_confirmar).toBe(true);
    expect(mapaDeCuenta(cuenta({ confirmado_el: '2026-10-02' }), '2026-12-30').por_confirmar).toBe(false);
    expect(mapaDeCuenta(cuenta({ confirmado_el: null }), '2026-12-30').color).toBe('amarillo');
  });
  it('cada razón social activa se mira por separado', () => {
    const c = cuenta({ pagadores: [pagador(), pagador({ id: 'p2', nombre: 'Fideicomiso' })] });
    expect(mapaDeCuenta(c, '2026-12-30').color).toBe('rojo');
    expect(mapaDeCuenta({ ...c, pagadores: [pagador(), pagador({ id: 'p2', activo: false })] }, '2026-12-30').color).toBe('verde');
  });
});

describe('a quién llamar', () => {
  it('quien recibe, si no su reemplazo', () => {
    expect(aQuienLlamar(cuenta(), 'p1', '2026-12-30')?.id).toBe('c');
    const c = cuenta({ contactos: [contacto('a'), contacto('b'), contacto('c', { salio_el: '2026-12-15' }), contacto('d')] });
    expect(aQuienLlamar(c, 'p1', '2026-12-30')?.id).toBe('d');
  });
  it('se fueron la persona y su reemplazo: nunca sugiere a ninguno de los dos', () => {
    const fuera = { salio_el: '2026-12-15' };
    const c = cuenta({ contactos: [contacto('a'), contacto('b'), contacto('c', fuera), contacto('d', fuera)] });
    expect(aQuienLlamar(c, 'p1', '2026-12-30')?.id).toBe('b');
    expect(mapaDeCuenta(c, '2026-12-30').color).toBe('rojo');
  });
});

describe('alertas de facturas', () => {
  it('por facturar: 5 días hábiles antes del tope, contando feriados', () => {
    // Tope domingo 20/12/2026; 5 hábiles antes: lunes 14.
    const c = cuenta({ facturas: [factura()] });
    expect(tipos(c, '2026-12-13')).toEqual([]);
    expect(tipos(c, '2026-12-14')).toEqual(['por_facturar:1']);
    expect(tipos(c, '2026-12-11', ['2026-12-16'])).toEqual(['por_facturar:1']);
  });
  it('se pasó el tope sin facturar: sube', () => {
    expect(tipos(cuenta({ facturas: [factura()] }), '2026-12-21')).toEqual(['por_facturar:2']);
  });
  it('sin confirmar: 2 días hábiles y a los 5 sube', () => {
    const c = cuenta({ facturas: [enviada('2026-12-01')] });
    expect(tipos(c, '2026-12-02')).toEqual([]);
    expect(tipos(c, '2026-12-03')).toEqual(['sin_confirmar:1']);
    expect(tipos(c, '2026-12-08')).toEqual(['sin_confirmar:2']);
  });
  it('sin confirmar: sube 2 días hábiles antes del tope aunque no hayan pasado 5', () => {
    const c = cuenta({ facturas: [enviada('2026-12-15')] });
    expect(tipos(c, '2026-12-17')).toEqual(['sin_confirmar:2']);
  });
  it('enviada a última hora: si el tope está encima, avisa sin esperar los 2 días', () => {
    expect(tipos(cuenta({ facturas: [enviada('2026-12-18')] }), '2026-12-18')).toEqual(['sin_confirmar:2']);
  });
  it('perdió la fecha tope lo dice en el título', () => {
    const [a] = alertasDeCuenta(cuenta({ facturas: [enviada('2026-12-15')] }), '2026-12-22', []);
    expect(a?.titulo).toContain('perdió la fecha tope');
  });
  it('rebote o «ya no me corresponde»: al instante, en lugar de sin confirmar', () => {
    const f = enviada('2026-12-01', { rebotado_at: '2026-12-01T15:00:00Z' });
    expect(tipos(cuenta({ facturas: [f] }), '2026-12-01')).toEqual(['correo_fallido:1']);
    expect(tipos(cuenta({ facturas: [f] }), '2026-12-08')).toEqual(['correo_fallido:2']);
  });
  it('recibida apaga la alerta; pagada y anulada también', () => {
    const r = { recibida_el: '2026-12-03', recibida_medio: 'llamada' as const };
    expect(tipos(cuenta({ facturas: [enviada('2026-12-01', r)] }), '2026-12-10')).toEqual([]);
    expect(tipos(cuenta({ facturas: [enviada('2026-12-01', { pagada_el: '2026-12-09' })] }), '2027-03-01')).toEqual([]);
    expect(tipos(cuenta({ facturas: [enviada('2026-12-01', { anulada_at: '2026-12-09T00:00:00Z' })] }), '2027-03-01')).toEqual([]);
  });
  it('vencida: desde el día siguiente avisa también a operaciones y gerencia', () => {
    // Emitida 01/12 + 30 = jueves 31/12.
    const c = cuenta({ facturas: [enviada('2026-12-01', { recibida_el: '2026-12-02', recibida_medio: 'llamada' })] });
    expect(tipos(c, '2026-12-31')).toEqual([]);
    expect(tipos(c, '2027-01-01')).toEqual(['vencida:2']);
  });
});

describe('alertas de personas', () => {
  const sin = (id: string) => ['a', 'b', 'c', 'd'].map((i) => contacto(i, i === id ? { salio_el: '2026-12-15' } : {}));
  it('se va quien recibe: una sola alerta aunque también pague', () => {
    const p = [papel('decide', 'a', 'b'), papel('aprueba', 'b', 'a'), papel('recibe', 'c', 'd'), papel('paga', 'c', 'd')];
    const as = alertasDeCuenta(cuenta({ contactos: sin('c'), papeles: p }), '2026-12-30', []);
    expect(as.map((a) => a.tipo)).toEqual(['persona_salio']);
    expect(as[0]?.contacto_id).toBe('c');
  });
  it('se va quien solo decide: no avisa', () => {
    const p = [papel('decide', 'a', 'b'), papel('aprueba', 'b'), papel('recibe', 'c', 'd'), papel('paga', 'd', 'c')];
    expect(tipos(cuenta({ contactos: sin('a'), papeles: p }), '2026-12-30')).toEqual([]);
  });
  it('mapa sin llenar: no avisa', () => {
    expect(tipos(cuenta({ contactos: [], papeles: [] }), '2026-12-30')).toEqual([]);
  });
});

describe('proyectos fuera de fee', () => {
  it('modo: lo escrito manda; si no, recurrencia = fee y cotización = aparte', () => {
    expect(modoDeCobro({ recurrencia_id: 'r', prometio_cotizacion_id: null }, null)).toBe('fee');
    expect(modoDeCobro({ recurrencia_id: null, prometio_cotizacion_id: 'q' }, null)).toBe('aparte');
    expect(modoDeCobro({ recurrencia_id: null, prometio_cotizacion_id: null }, null)).toBeNull();
    expect(modoDeCobro({ recurrencia_id: 'r', prometio_cotizacion_id: null }, 'aparte')).toBe('aparte');
  });
  const con = (x: Partial<ProyectoCobro>, facturas: Factura[] = []) => cuenta({ proyectos: [proyecto(x)], facturas });
  it('en marcha sin definir cobro: 2 días hábiles; los anteriores al arranque no avisan', () => {
    expect(tipos(con({ empezo_el: '2027-01-04' }), '2027-01-05')).toEqual([]);
    expect(tipos(con({ empezo_el: '2027-01-04' }), '2027-01-06')).toEqual(['sin_definir_cobro:1']);
    expect(tipos(con({ empezo_el: '2027-01-04', creado_el: '2026-12-29' }), '2027-01-06')).toEqual([]);
  });
  it('aparte y sin proforma aprobada: 2 y 5 días hábiles', () => {
    const x = { modo: 'aparte' as const, explicito: true, empezo_el: '2027-01-04' };
    expect(tipos(con(x), '2027-01-06')).toEqual(['sin_proforma:1']);
    expect(tipos(con(x), '2027-01-11')).toEqual(['sin_proforma:2']);
    expect(tipos(con({ ...x, proforma_aprobada: true }), '2027-01-11')).toEqual([]);
  });
  it('entregado sin factura: día hábil siguiente y a los 3 sube', () => {
    const x = { modo: 'aparte' as const, explicito: true, proforma_aprobada: true, empezo_el: '2027-01-04', entregado_el: '2027-01-08' };
    expect(tipos(con(x), '2027-01-08')).toEqual([]);
    expect(tipos(con(x), '2027-01-11')).toEqual(['sin_factura:1']);
    expect(tipos(con(x), '2027-01-13')).toEqual(['sin_factura:2']);
    const f = enviada('2027-01-08', { periodo: null, proyecto_id: 'pr1', recibida_el: '2027-01-08', recibida_medio: 'llamada' });
    expect(tipos(con(x, [f]), '2027-01-13')).toEqual([]);
    // Con anticipo facturado y saldo pendiente, sigue avisando.
    const saldo = factura({ id: 'f2', periodo: null, proyecto_id: 'pr1', creada_el: '2027-01-08' });
    expect(tipos(con(x, [f, saldo]), '2027-01-13')).toContain('sin_factura:2');
  });
  it('de una cotización y entregado antes del arranque: no avisa', () => {
    const x = {
      modo: 'aparte' as const,
      proforma_aprobada: true,
      creado_el: '2026-10-01',
      empezo_el: '2026-10-02',
      entregado_el: '2026-11-08',
    };
    expect(tipos(con(x), '2027-01-13')).toEqual([]);
  });
  it('sin cobro, en fee, cancelado o pausado: nada', () => {
    const x = { empezo_el: '2027-01-04', entregado_el: '2027-01-08' };
    expect(tipos(con({ ...x, modo: 'sin_cobro' }), '2027-02-01')).toEqual([]);
    expect(tipos(con({ ...x, modo: 'fee' }), '2027-02-01')).toEqual([]);
    expect(tipos(con({ ...x, estado: 'cancelado' }), '2027-02-01')).toEqual([]);
  });
});

describe('a quién se avisa', () => {
  it('según el tipo y el nivel', () => {
    expect(audiencia('persona_salio', 1)).toEqual(['ejecutiva', 'operaciones', 'gerencia']);
    expect(audiencia('correo_fallido', 1)).toEqual(['ejecutiva', 'operaciones']);
    expect(audiencia('sin_confirmar', 1)).toEqual(['ejecutiva']);
    expect(audiencia('sin_confirmar', 2)).toEqual(['ejecutiva', 'operaciones', 'gerencia']);
    expect(audiencia('sin_definir_cobro', 1)).toEqual(['ejecutiva']);
  });
});

describe('semáforos y estado', () => {
  it('estado de la factura', () => {
    expect(estadoFactura(factura())).toBe('por_facturar');
    expect(estadoFactura(enviada('2026-12-01'))).toBe('enviada');
    expect(estadoFactura(enviada('2026-12-01', { recibida_el: '2026-12-02' }))).toBe('recibida');
    expect(estadoFactura(enviada('2026-12-01', { pagada_el: '2026-12-02' }))).toBe('pagada');
    expect(estadoFactura(factura({ anulada_at: 'x' }))).toBe('anulada');
  });
  it('vencida sin confirmar: avisa las dos cosas', () => {
    const c = cuenta({ facturas: [enviada('2026-12-01')] });
    expect(tipos(c, '2027-01-04')).toEqual(['vencida:2', 'sin_confirmar:2']);
    const no = cuenta({ facturas: [enviada('2026-12-01', { no_corresponde_at: 'x' })] });
    expect(tipos(no, '2027-01-04')).toEqual(['correo_fallido:2', 'vencida:2']);
  });
  it('un proyecto de antes del arranque no avisa por la proforma, aunque se defina aparte', () => {
    const x = proyecto({ creado_el: '2026-11-02', empezo_el: '2026-11-02', modo: 'aparte', explicito: true });
    expect(tipos(cuenta({ proyectos: [x] }), '2027-01-11')).toEqual([]);
  });
  it('sin datos es gris: no se da por cobrado lo que no se sabe', () => {
    expect(semaforos(cuenta({ contactos: [], papeles: [] }), '2026-12-30', [])).toEqual({ facturas: 'gris', pagos: 'gris' });
  });
  it('vencida pone pagos en rojo; por vencer, en amarillo', () => {
    const c = cuenta({ facturas: [enviada('2026-12-01', { recibida_el: '2026-12-02', recibida_medio: 'llamada' })] });
    expect(semaforos(c, '2026-12-10', []).pagos).toBe('verde');
    expect(semaforos(c, '2026-12-28', []).pagos).toBe('amarillo');
    expect(semaforos(c, '2027-01-02', []).pagos).toBe('rojo');
  });
  it('vencida aunque nadie la haya confirmado: pagos también en rojo', () => {
    expect(semaforos(cuenta({ facturas: [enviada('2026-12-01')] }), '2027-01-05', []).pagos).toBe('rojo');
  });
  it('si falta quien recibe o quien paga, esa luz no dice «al día»', () => {
    const pagada = [enviada('2026-12-05', { recibida_el: '2026-12-06', pagada_el: '2026-12-10' })];
    const sin = (p: string) => cuenta({ facturas: pagada, papeles: completo.filter((x) => x.papel !== p) });
    expect(semaforos(cuenta({ facturas: pagada }), '2026-12-12', [])).toEqual({ facturas: 'verde', pagos: 'verde' });
    expect(semaforos(sin('recibe'), '2026-12-12', [])).toEqual({ facturas: 'rojo', pagos: 'verde' });
    expect(semaforos(sin('paga'), '2026-12-12', [])).toEqual({ facturas: 'verde', pagos: 'rojo' });
  });
  it('el mapa dice cuál es el siguiente paso, con la razón social si hay varias', () => {
    const paso = (x: Partial<CuentaDatos>) => mapaDeCuenta(cuenta(x), '2026-12-30').paso;
    expect(paso({})).toBeNull();
    expect(paso({ contactos: [], papeles: [] })).toBe('Llenar el mapa: quién recibe y quién paga');
    expect(paso({ papeles: completo.filter((x) => x.papel !== 'paga') })).toBe('Poner quién paga');
    expect(paso({ pagadores: [pagador(), pagador({ id: 'p2', nombre: 'Fideicomiso' })] })).toBe(
      'Poner quién recibe la factura en Fideicomiso',
    );
  });
  it('sumarHabiles salta fines de semana y feriados', () => {
    expect(sumarHabiles('2026-12-31', 2, ['2027-01-01'])).toBe('2027-01-05');
    expect(sumarHabiles('2026-12-20', -5)).toBe('2026-12-14');
  });
});

describe('clientes que parecen de una misma empresa', () => {
  const grupos = (...xs: string[]) => mismaEmpresa(xs.map((nombre) => ({ id: nombre, nombre }))).map((g) => [g.nombre, g.ids.length]);
  it('por lo que va antes del separador o por el primer nombre', () => {
    expect(grupos('Acme || Redes', 'Acme || Web', 'Otra Cosa')).toEqual([['Acme', 2]]);
    expect(grupos('ACME', 'Acme - Pauta', 'Acmé Redes')).toEqual([['ACME', 3]]);
    expect(grupos('Tornillos Redes', 'Tornillos Web')).toEqual([['Tornillos', 2]]);
  });
  it('dentro de su empresa se nombran sin repetir el prefijo', () => {
    expect(nombresCortos(['Acme || Redes', 'Acme || Web - Pauta'])).toEqual(['Redes', 'Web - Pauta']);
    expect(nombresCortos(['Acme || Redes', 'Otra || Web'])).toEqual(['Acme || Redes', 'Otra || Web']);
    expect(nombresCortos(['Acme Redes', 'Acme Web'])).toEqual(['Acme Redes', 'Acme Web']);
    expect(nombresCortos(['Acme || Redes'])).toEqual(['Acme || Redes']);
  });
  it('una palabra común no los hace de la misma empresa', () => {
    expect(grupos('Banco Uno', 'Banco Dos', 'Hotel Norte', 'Hotel Sur', 'La Casa', 'La Mesa')).toEqual([]);
  });
});
