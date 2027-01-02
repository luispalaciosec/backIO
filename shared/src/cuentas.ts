/**
 * Cuentas al día (docs/25): reglas del mapa del cliente, las fechas de cobro y las alertas. Son funciones puras: reciben los
 * datos de una cuenta y devuelven qué está bien, qué falta y a quién llamar. Una alerta no se guarda: se calcula, y por eso
 * desaparece sola cuando se corrige la causa.
 */
import { anteriorHabil, fechaDMA, siguienteHabil, sumarDias } from './fechas';

/** Lo que ya existía al arrancar no genera alertas de proyecto: se ve, pero no inunda el primer día. */
export const INICIO_CUENTAS = '2026-12-30';
/** Cada cuánto confirma la ejecutiva que el mapa sigue igual. */
export const DIAS_VIGENCIA_MAPA = 90;
/** Tope para posponer una alerta. */
export const HABILES_POSPONER = 2;

export type Papel = 'decide' | 'aprueba' | 'recibe' | 'paga';
export const PAPELES: readonly Papel[] = ['decide', 'aprueba', 'recibe', 'paga'];
export const PAPEL_LABEL: Record<Papel, string> = {
  decide: 'Decide',
  aprueba: 'Aprueba',
  recibe: 'Recibe la factura',
  paga: 'Paga',
};
/** Recibe y Paga son de cada razón social; Decide y Aprueba, del cliente. */
export const esPapelDeCobro = (p: Papel): boolean => p === 'recibe' || p === 'paga';

export type PlazoDesde = 'emision' | 'recepcion' | 'tope';
export type MedioRecibida = 'correo_backio' | 'llamada' | 'whatsapp' | 'correo' | 'retencion' | 'otro';
export const MEDIO_LABEL: Record<MedioRecibida, string> = {
  correo_backio: 'Correo de BackIO',
  llamada: 'Llamada',
  whatsapp: 'WhatsApp',
  correo: 'Correo',
  retencion: 'Entregó la retención',
  otro: 'Otro medio',
};
export type ModoCobro = 'fee' | 'aparte' | 'sin_cobro';
export const MODO_LABEL: Record<ModoCobro, string> = {
  fee: 'Dentro del fee',
  aparte: 'Se factura aparte',
  sin_cobro: 'Sin cobro',
};
/** Gris: todavía no hay datos. No es lo mismo que estar bien. */
export type ColorCuenta = 'verde' | 'amarillo' | 'rojo' | 'gris';

export interface Contacto {
  id: string;
  nombre: string;
  cargo: string | null;
  correo: string | null;
  telefono: string | null;
  salio_el: string | null;
  /** Recibe las novedades de la semana (docs/26). */
  recibe_novedades?: boolean;
  /** Pidió no recibirlas. */
  novedades_baja_at?: string | null;
}
export interface Pagador {
  id: string;
  nombre: string;
  ruc: string | null;
  dia_tope: number | null;
  plazo_dias: number | null;
  plazo_desde: PlazoDesde;
  entrega_retencion: boolean;
  factura_mensual: boolean;
  activo: boolean;
}
export interface PapelAsignado {
  papel: Papel;
  pagador_id: string | null;
  contacto_id: string | null;
  reemplazo_id: string | null;
}
export interface Factura {
  id: string;
  pagador_id: string;
  proyecto_id: string | null;
  /** Primer día del mes que cobra (facturas mensuales). */
  periodo: string | null;
  concepto: string;
  numero: string | null;
  emitida_el: string | null;
  enviada_el: string | null;
  enviada_a: string | null;
  recibida_el: string | null;
  recibida_medio: MedioRecibida | null;
  recibida_confirmo: string | null;
  pagada_el: string | null;
  no_corresponde_at: string | null;
  rebotado_at: string | null;
  anulada_at: string | null;
  creada_el: string;
}
export interface ProyectoCobro {
  id: string;
  nombre: string;
  /** De qué cliente es, si la empresa tiene varios. */
  cliente?: string;
  creado_el: string;
  /** Día en que arrancó el trabajo; null si ninguna tarea está en marcha. */
  empezo_el: string | null;
  /** Día en que se terminó la última tarea; null si queda algo abierto. */
  entregado_el: string | null;
  estado: string;
  modo: ModoCobro | null;
  /** El modo lo eligió una persona (no viene de la recurrencia ni de la cotización). */
  explicito: boolean;
  motivo: string | null;
  proforma_numero: string | null;
  proforma_aprobada: boolean;
}
export interface CuentaDatos {
  cliente_id: string;
  contactos: Contacto[];
  pagadores: Pagador[];
  papeles: PapelAsignado[];
  /** Último día en que se confirmó el mapa. */
  confirmado_el: string | null;
  facturas: Factura[];
  proyectos: ProyectoCobro[];
}

// ---------- Días ----------

/** Suma n días hábiles (n negativo: resta). El día de partida no cuenta. */
export function sumarHabiles(dia: string, n: number, feriados: readonly string[] = []): string {
  let d = dia;
  for (let i = 0; i < Math.abs(n); i++) d = n > 0 ? siguienteHabil(d, feriados) : anteriorHabil(d, feriados);
  return d;
}

/** Día tope de un mes (YYYY-MM). En un mes corto, el último día. */
export function topeDelMes(mes: string, dia: number): string {
  const [a, m] = mes.split('-').map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}

/** Primer día tope que cae en `dia` o después. */
function proximoTope(dia: string, diaTope: number): string {
  const este = topeDelMes(dia.slice(0, 7), diaTope);
  if (este >= dia) return este;
  return topeDelMes(sumarDias(`${dia.slice(0, 7)}-28`, 7).slice(0, 7), diaTope);
}

/** Hasta cuándo recibe el cliente esta factura. Mensual: el tope de su mes. De proyecto: el próximo desde que se emite. */
export function topeDeFactura(f: Factura, p: Pagador | undefined): string | null {
  if (!p?.dia_tope) return null;
  return f.periodo ? topeDelMes(f.periodo.slice(0, 7), p.dia_tope) : proximoTope(f.emitida_el ?? f.creada_el, p.dia_tope);
}

/** Cuándo vence. Null si no se sabe: sin plazo, sin enviar o, si corre desde la recepción, sin confirmar. */
export function vencimientoDe(f: Factura, p: Pagador | undefined, hoy: string): string | null {
  if (!p || p.plazo_dias === null || !f.enviada_el) return null;
  if (p.plazo_desde === 'emision') return sumarDias(f.emitida_el ?? f.enviada_el, p.plazo_dias);
  if (p.plazo_desde === 'recepcion') return f.recibida_el ? sumarDias(f.recibida_el, p.plazo_dias) : null;
  const tope = topeDeFactura(f, p);
  if (!tope || !p.dia_tope) return null;
  // Si no llegó a tiempo, entra en el corte siguiente.
  const llego = f.recibida_el ?? hoy;
  return sumarDias(llego > tope ? proximoTope(llego, p.dia_tope) : tope, p.plazo_dias);
}

export type EstadoFactura = 'por_facturar' | 'enviada' | 'recibida' | 'pagada' | 'anulada';
export function estadoFactura(f: Factura): EstadoFactura {
  if (f.anulada_at) return 'anulada';
  if (f.pagada_el) return 'pagada';
  if (f.recibida_el) return 'recibida';
  return f.enviada_el ? 'enviada' : 'por_facturar';
}

/** Cómo se cobra un proyecto: lo que eligió la ejecutiva; si no, de dónde nació. */
export function modoDeCobro(
  p: { recurrencia_id: string | null; prometio_cotizacion_id: string | null },
  elegido: ModoCobro | null | undefined,
): ModoCobro | null {
  if (elegido) return elegido;
  if (p.recurrencia_id) return 'fee';
  return p.prometio_cotizacion_id ? 'aparte' : null;
}

// ---------- Mapa ----------

export const seFue = (c: Pick<Contacto, 'salio_el'>, hoy: string): boolean => !!c.salio_el && c.salio_el <= hoy;

export interface PapelMapa {
  papel: Papel;
  color: ColorCuenta;
  persona: Contacto | null;
  reemplazo: Contacto | null;
  /** Qué falta, en palabras. Null si está completo. */
  falta: string | null;
}
export interface MapaCuenta {
  color: ColorCuenta;
  motivos: string[];
  /** Lo primero que falta en el mapa, como acción. Null si nadie falta en el cobro. */
  paso: string | null;
  por_confirmar: boolean;
  /** Decide y Aprueba, solo si alguien los tiene: en muchas empresas no son pasos aparte. */
  cliente: PapelMapa[];
  /** Recibe y Paga, por cada razón social activa. */
  pagadores: { pagador_id: string; papeles: PapelMapa[] }[];
}

const PEOR: Record<ColorCuenta, number> = { verde: 0, gris: 1, amarillo: 2, rojo: 3 };
const peor = (cs: ColorCuenta[]): ColorCuenta => cs.reduce<ColorCuenta>((a, b) => (PEOR[b] > PEOR[a] ? b : a), 'verde');

function papelDelMapa(c: CuentaDatos, papel: Papel, pagadorId: string | null, hoy: string): PapelMapa {
  const a = c.papeles.find((x) => x.papel === papel && x.pagador_id === pagadorId);
  const persona = c.contactos.find((x) => x.id === a?.contacto_id) ?? null;
  const reemplazo = c.contactos.find((x) => x.id === a?.reemplazo_id) ?? null;
  const base = { papel, persona, reemplazo };
  const grave: ColorCuenta = esPapelDeCobro(papel) ? 'rojo' : 'amarillo';
  if (!persona) return { ...base, color: grave, falta: 'Falta la persona' };
  if (seFue(persona, hoy)) return { ...base, color: grave, falta: 'Ya no trabaja ahí' };
  // Exigir reemplazo a quien decide o aprueba sería pedir gente que una empresa chica no tiene: la plata se atasca en quien recibe o paga.
  if (!esPapelDeCobro(papel)) return { ...base, color: 'verde', falta: null };
  if (!reemplazo) return { ...base, color: 'amarillo', falta: 'Falta el reemplazo' };
  if (seFue(reemplazo, hoy)) return { ...base, color: 'amarillo', falta: 'El reemplazo ya no trabaja ahí' };
  return { ...base, color: 'verde', falta: null };
}

export const UNA_SOLA_PERSONA = 'Todo depende de una sola persona';

export function mapaDeCuenta(c: CuentaDatos, hoy: string): MapaCuenta {
  const activos = c.pagadores.filter((p) => p.activo);
  const cliente = (['decide', 'aprueba'] as const).map((p) => papelDelMapa(c, p, null, hoy)).filter((x) => x.persona);
  const pagadores = activos.map((p) => ({
    pagador_id: p.id,
    papeles: (['recibe', 'paga'] as const).map((x) => papelDelMapa(c, x, p.id, hoy)),
  }));
  if (!c.papeles.some((p) => p.contacto_id)) {
    const paso = 'Llenar el mapa: quién recibe y quién paga';
    return { color: 'gris', motivos: ['Mapa sin llenar'], paso, por_confirmar: false, cliente, pagadores };
  }
  const motivos: string[] = [];
  let paso: string | null = null;
  const anotar = (x: PapelMapa, donde: string) => {
    if (x.falta) motivos.push(`${PAPEL_LABEL[x.papel]}${donde}: ${x.falta.toLowerCase()}`);
  };
  cliente.forEach((x) => anotar(x, ''));
  for (const g of pagadores) {
    const nombre = activos.find((p) => p.id === g.pagador_id)?.nombre;
    g.papeles.forEach((x) => anotar(x, activos.length > 1 ? ` (${nombre})` : ''));
    const roto = g.papeles.find((x) => x.color === 'rojo');
    if (roto) paso ??= `Poner quién ${roto.papel === 'recibe' ? 'recibe la factura' : 'paga'}${activos.length > 1 ? ` en ${nombre}` : ''}`;
  }
  const todos = [...cliente, ...pagadores.flatMap((g) => g.papeles)];
  const personas = new Set(todos.map((x) => x.persona?.id ?? null));
  const unaSola = personas.size === 1 && !personas.has(null) && todos.every((x) => !x.reemplazo || seFue(x.reemplazo, hoy));
  if (unaSola) motivos.push(UNA_SOLA_PERSONA);
  const por_confirmar = !c.confirmado_el || sumarDias(c.confirmado_el, DIAS_VIGENCIA_MAPA) <= hoy;
  if (por_confirmar) motivos.push('Falta confirmar que el mapa sigue igual');
  const extra: ColorCuenta[] = por_confirmar ? ['amarillo'] : [];
  return { color: peor([...todos.map((x) => x.color), ...extra]), motivos, paso, por_confirmar, cliente, pagadores };
}

export interface EstacionMapa extends PapelMapa {
  /** Todo lo que hace esta persona en este punto del recorrido. */
  papeles: Papel[];
}
/** El recorrido, con tantas estaciones como personas: los papeles seguidos de una misma persona son una sola. */
export function estaciones(xs: PapelMapa[]): EstacionMapa[] {
  const out: EstacionMapa[] = [];
  for (const x of xs) {
    const u = out.at(-1);
    if (u && u.persona && u.persona.id === x.persona?.id && u.reemplazo?.id === x.reemplazo?.id) {
      u.papeles.push(x.papel);
      // Manda el papel más delicado: si quien se fue también recibe o paga, es rojo.
      if (PEOR[x.color] > PEOR[u.color]) Object.assign(u, { color: x.color, falta: x.falta });
    } else out.push({ ...x, papeles: [x.papel] });
  }
  return out;
}
/** «Decide y aprueba», «Recibe la factura y paga». */
export function papelesEnPalabras(ps: readonly Papel[]): string {
  const xs = ps.map((p, i) => (i ? PAPEL_LABEL[p].toLowerCase() : PAPEL_LABEL[p]));
  return xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}` : (xs[0] ?? '');
}

/** Palabras con las que empiezan empresas distintas: solas no dicen que sean la misma. */
const GENERICAS = new Set(
  'banco grupo clinica hotel corporacion empresa fundacion universidad colegio laboratorio laboratorios comercial industrias cooperativa constructora importadora farmacia farmacias hospital restaurante seguros cuenta cliente proyecto nuevo nueva campana'.split(
    ' ',
  ),
);
const sinTildes = (x: string) =>
  x
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
/** Lo que va antes de «||», «|», «:», «·» o « - »; sin separador, la primera palabra si es propia de la empresa. */
function raizDeNombre(nombre: string): string {
  const [antes = nombre, ...resto] = nombre.split(/\s*(?:\|+|[:·–—]|\s-\s)\s*/);
  if (resto.length && antes.trim().length >= 3) return antes.trim();
  const palabra = nombre.trim().split(/\s+/)[0]!;
  return palabra.length >= 4 && !GENERICAS.has(sinTildes(palabra)) ? palabra : nombre.trim();
}
/** Los nombres sin el prefijo que todos repiten: «Acme || Redes» y «Acme || Web» quedan en «Redes» y «Web». */
export function nombresCortos(xs: string[]): string[] {
  const partes = xs.map((x) => /^(.+?)\s*(?:\|+|[:·–—]|\s-\s)\s*(.+)$/.exec(x));
  const raiz = partes[0] && sinTildes(partes[0][1]!);
  return xs.length > 1 && partes.every((p) => p && sinTildes(p[1]!) === raiz) ? partes.map((p) => p![2]!) : xs;
}
/** Clientes que por su nombre parecen de una misma empresa. Es una sugerencia: siempre la confirma una persona. */
export function mismaEmpresa(xs: { id: string; nombre: string }[]): { nombre: string; ids: string[] }[] {
  const g = new Map<string, { nombre: string; ids: string[] }>();
  for (const x of xs) {
    const raiz = raizDeNombre(x.nombre);
    const k = sinTildes(raiz);
    g.set(k, { nombre: g.get(k)?.nombre ?? raiz, ids: [...(g.get(k)?.ids ?? []), x.id] });
  }
  return [...g.values()].filter((y) => y.ids.length > 1);
}

/** A quién llamar por un cobro: quien recibe, su reemplazo, quien paga… siempre alguien que siga trabajando ahí. */
export function aQuienLlamar(c: CuentaDatos, pagadorId: string | null, hoy: string): Contacto | null {
  for (const papel of ['recibe', 'paga', 'aprueba', 'decide'] as const) {
    const x = papelDelMapa(c, papel, esPapelDeCobro(papel) ? pagadorId : null, hoy);
    for (const p of [x.persona, x.reemplazo]) if (p && !seFue(p, hoy)) return p;
  }
  return null;
}

// ---------- Alertas ----------

export type TipoAlerta =
  'persona_salio' | 'correo_fallido' | 'por_facturar' | 'sin_confirmar' | 'vencida' | 'sin_definir_cobro' | 'sin_proforma' | 'sin_factura';

export interface AlertaCuenta {
  /** Identifica la alerta entre un cálculo y otro: tipo + de qué factura, proyecto o persona es. */
  clave: string;
  tipo: TipoAlerta;
  nivel: 1 | 2;
  color: 'amarillo' | 'rojo';
  cliente_id: string;
  titulo: string;
  /** Qué hacer ahora. */
  accion: string;
  factura_id: string | null;
  proyecto_id: string | null;
  contacto_id: string | null;
  llamar: Contacto | null;
}

export type Audiencia = 'ejecutiva' | 'operaciones' | 'gerencia';
/** A quién se avisa. En el segundo nivel, siempre a los tres. */
export function audiencia(tipo: TipoAlerta, nivel: 1 | 2): Audiencia[] {
  if (nivel === 2 || tipo === 'persona_salio') return ['ejecutiva', 'operaciones', 'gerencia'];
  return tipo === 'correo_fallido' ? ['ejecutiva', 'operaciones'] : ['ejecutiva'];
}

const nombreFactura = (f: Factura) => (f.numero ? `Factura ${f.numero}` : f.concepto);

/** Lo que falta en el recorrido y, aparte, si ya venció: una enviada sin confirmar también puede estar vencida. */
function alertasDeFactura(c: CuentaDatos, f: Factura, hoy: string, feriados: readonly string[]): AlertaCuenta[] {
  const p = c.pagadores.find((x) => x.id === f.pagador_id);
  const llamar = aQuienLlamar(c, f.pagador_id, hoy);
  const base = { cliente_id: c.cliente_id, factura_id: f.id, proyecto_id: f.proyecto_id, contacto_id: null, llamar };
  return [alertaDeRecorrido(f, p, hoy, feriados, base), alertaVencida(f, p, hoy, base)].filter((a) => a !== null);
}

type BaseAlerta = Pick<AlertaCuenta, 'cliente_id' | 'factura_id' | 'proyecto_id' | 'contacto_id' | 'llamar'>;

function alertaDeRecorrido(
  f: Factura,
  p: Pagador | undefined,
  hoy: string,
  feriados: readonly string[],
  base: BaseAlerta,
): AlertaCuenta | null {
  const estado = estadoFactura(f);
  const tope = topeDeFactura(f, p);
  if (estado === 'por_facturar') {
    if (!tope || hoy < sumarHabiles(tope, -5, feriados)) return null;
    const tarde = hoy > tope;
    return {
      ...base,
      clave: `por_facturar:${f.id}`,
      tipo: 'por_facturar',
      nivel: tarde ? 2 : 1,
      color: tarde ? 'rojo' : 'amarillo',
      titulo: tarde
        ? `${f.concepto}: pasó la fecha tope (${fechaDMA(tope)}) y no se factura`
        : `${f.concepto}: falta facturar y el cliente recibe hasta el ${fechaDMA(tope)}`,
      accion: 'Pide a administración que la emita y regístrala como enviada.',
    };
  }
  if (estado === 'enviada') {
    const enviada = f.enviada_el!;
    const cercaTope = !!tope && hoy >= sumarHabiles(tope, -2, feriados);
    const nivel = cercaTope || hoy >= sumarHabiles(enviada, 5, feriados) ? 2 : 1;
    const perdio = !!tope && hoy > tope;
    const cola = perdio ? ' y perdió la fecha tope' : '';
    if (f.no_corresponde_at || f.rebotado_at) {
      return {
        ...base,
        clave: `correo_fallido:${f.id}`,
        tipo: 'correo_fallido',
        nivel,
        color: 'rojo',
        titulo: f.no_corresponde_at
          ? `${nombreFactura(f)}: quien la recibió dice que ya no le corresponde${cola}`
          : `${nombreFactura(f)}: el correo de confirmación rebotó${cola}`,
        accion: 'Averigua quién recibe ahora las facturas, corrige el mapa y vuelve a enviarla.',
      };
    }
    if (nivel === 1 && hoy < sumarHabiles(enviada, 2, feriados)) return null;
    return {
      ...base,
      clave: `sin_confirmar:${f.id}`,
      tipo: 'sin_confirmar',
      nivel,
      color: 'rojo',
      titulo: `${nombreFactura(f)}: enviada el ${fechaDMA(enviada)}, nadie confirma que la recibió${cola}`,
      accion: 'Llama y confirma que la recibieron y que está en proceso de pago.',
    };
  }
  return null;
}

function alertaVencida(f: Factura, p: Pagador | undefined, hoy: string, base: BaseAlerta): AlertaCuenta | null {
  const vence = f.pagada_el || f.anulada_at ? null : vencimientoDe(f, p, hoy);
  if (!vence || hoy <= vence) return null;
  return {
    ...base,
    clave: `vencida:${f.id}`,
    tipo: 'vencida',
    // Diseño aprobado: vencida avisa a todos desde el primer día.
    nivel: 2,
    color: 'rojo',
    titulo: `${nombreFactura(f)}: venció el ${fechaDMA(vence)} y no figura pagada`,
    accion: 'Confirma con administración si ya entró el pago. Si entró, márcala pagada; si no, llama al cliente.',
  };
}

function alertaDeProyecto(c: CuentaDatos, p: ProyectoCobro, hoy: string, feriados: readonly string[]): AlertaCuenta | null {
  if (p.estado === 'cancelado' || p.modo === 'fee' || p.modo === 'sin_cobro') return null;
  const base = {
    cliente_id: c.cliente_id,
    factura_id: null,
    proyecto_id: p.id,
    contacto_id: null,
    llamar: null,
  };
  if (p.modo === null) {
    if (p.creado_el < INICIO_CUENTAS || !p.empezo_el || hoy < sumarHabiles(p.empezo_el, 2, feriados)) return null;
    return {
      ...base,
      clave: `sin_definir_cobro:${p.id}`,
      tipo: 'sin_definir_cobro',
      nivel: 1,
      color: 'amarillo',
      titulo: `${p.nombre}: ya está en marcha y no dice cómo se cobra`,
      accion: 'Elige si va dentro del fee, se factura aparte o no se cobra.',
    };
  }
  const suyas = c.facturas.filter((f) => f.proyecto_id === p.id && !f.anulada_at);
  const facturado = suyas.length > 0 && suyas.every((f) => f.enviada_el);
  if (p.entregado_el && !facturado) {
    if (!p.explicito && p.entregado_el < INICIO_CUENTAS) return null;
    if (hoy >= sumarHabiles(p.entregado_el, 1, feriados)) {
      return {
        ...base,
        clave: `sin_factura:${p.id}`,
        tipo: 'sin_factura',
        nivel: hoy >= sumarHabiles(p.entregado_el, 3, feriados) ? 2 : 1,
        color: 'rojo',
        titulo: `${p.nombre}: entregado el ${fechaDMA(p.entregado_el)} y falta facturar`,
        accion: 'Pide a administración que emita la factura y regístrala.',
      };
    }
  }
  if (p.creado_el < INICIO_CUENTAS) return null;
  if (p.proforma_aprobada || facturado || !p.empezo_el || hoy < sumarHabiles(p.empezo_el, 2, feriados)) return null;
  const sube = hoy >= sumarHabiles(p.empezo_el, 5, feriados);
  return {
    ...base,
    clave: `sin_proforma:${p.id}`,
    tipo: 'sin_proforma',
    nivel: sube ? 2 : 1,
    color: sube ? 'rojo' : 'amarillo',
    titulo: `${p.nombre}: se está trabajando sin proforma aprobada`,
    accion: 'Consigue la aprobación de la proforma o detén el trabajo hasta tenerla.',
  };
}

const ORDEN_ALERTA: TipoAlerta[] = [
  'persona_salio',
  'correo_fallido',
  'vencida',
  'sin_confirmar',
  'sin_factura',
  'por_facturar',
  'sin_proforma',
  'sin_definir_cobro',
];

/** Todo lo que pone en riesgo un cobro de la cuenta, lo más grave primero. */
export function alertasDeCuenta(c: CuentaDatos, hoy: string, feriados: readonly string[] = []): AlertaCuenta[] {
  const as: AlertaCuenta[] = [];
  const activos = new Set(c.pagadores.filter((p) => p.activo).map((p) => p.id));
  for (const persona of c.contactos.filter((x) => seFue(x, hoy))) {
    const suyos = c.papeles.filter(
      (p) => p.contacto_id === persona.id && esPapelDeCobro(p.papel) && !!p.pagador_id && activos.has(p.pagador_id),
    );
    if (!suyos.length) continue;
    const papeles = [...new Set(suyos.map((p) => p.papel))];
    const pagador = suyos[0]!.pagador_id;
    const abiertas = c.facturas.filter(
      (f) => suyos.some((p) => p.pagador_id === f.pagador_id) && ['por_facturar', 'enviada', 'recibida'].includes(estadoFactura(f)),
    ).length;
    as.push({
      clave: `persona_salio:${persona.id}`,
      tipo: 'persona_salio',
      // Es la causa de lo demás: va primera y avisa a todos desde el inicio.
      nivel: 2,
      color: 'rojo',
      cliente_id: c.cliente_id,
      titulo: `${persona.nombre} ya no trabaja ahí y era quien ${papeles.map((p) => (p === 'recibe' ? 'recibía las facturas' : 'pagaba')).join(' y ')}`,
      accion: `Pon a otra persona en el mapa${abiertas ? ` y revisa ${abiertas === 1 ? 'la factura abierta' : `las ${abiertas} facturas abiertas`}` : ''}.`,
      factura_id: null,
      proyecto_id: null,
      contacto_id: persona.id,
      llamar: aQuienLlamar(c, pagador, hoy),
    });
  }
  const deProyectos = c.proyectos.flatMap((p) => alertaDeProyecto(c, p, hoy, feriados) ?? []);
  const sinFactura = new Set(deProyectos.filter((a) => a.tipo === 'sin_factura').map((a) => a.proyecto_id));
  for (const f of c.facturas) {
    for (const a of alertasDeFactura(c, f, hoy, feriados))
      // «Entregado y falta facturar» ya cubre la factura pendiente de ese proyecto.
      if (!(a.tipo === 'por_facturar' && a.proyecto_id && sinFactura.has(a.proyecto_id))) as.push(a);
  }
  as.push(...deProyectos);
  return as.sort(
    (a, b) => PEOR[b.color] - PEOR[a.color] || b.nivel - a.nivel || ORDEN_ALERTA.indexOf(a.tipo) - ORDEN_ALERTA.indexOf(b.tipo),
  );
}

/**
 * Semáforos de facturas y pagos. Gris si no hay datos: nunca se da por cobrado lo que no se sabe. Y con el mapa ya empezado, si
 * nadie recibe o nadie paga, esa luz va en rojo aunque hoy no haya una factura atascada.
 */
export function semaforos(c: CuentaDatos, hoy: string, feriados: readonly string[] = []): { facturas: ColorCuenta; pagos: ColorCuenta } {
  const alertas = alertasDeCuenta(c, hoy, feriados);
  const mapa = mapaDeCuenta(c, hoy);
  const falta = (papel: Papel) =>
    mapa.color !== 'gris' && mapa.pagadores.some((g) => g.papeles.some((x) => x.papel === papel && x.color === 'rojo'));
  const vivas = c.facturas.filter((f) => !f.anulada_at);
  const deFacturas = alertas.filter((a) => a.tipo !== 'vencida').map((a) => a.color);
  const facturas: ColorCuenta = falta('recibe') ? 'rojo' : deFacturas.length ? peor(deFacturas) : vivas.length ? 'verde' : 'gris';
  if (falta('paga') || alertas.some((a) => a.tipo === 'vencida')) return { facturas, pagos: 'rojo' };
  const vencen = vivas
    .filter((f) => f.enviada_el && !f.pagada_el)
    .map((f) =>
      vencimientoDe(
        f,
        c.pagadores.find((p) => p.id === f.pagador_id),
        hoy,
      ),
    );
  if (vencen.some((v) => v && v < hoy)) return { facturas, pagos: 'rojo' };
  if (vencen.some((v) => v && sumarDias(v, -5) <= hoy)) return { facturas, pagos: 'amarillo' };
  const sabe = vivas.some((f) => f.pagada_el) || vencen.some(Boolean);
  return { facturas, pagos: sabe ? 'verde' : 'gris' };
}

// ---------- Lo que entrega la API ----------

export interface AlertaVista extends AlertaCuenta {
  nota: string | null;
  pospuesta_hasta: string | null;
}
export interface CuentaResumen {
  cliente_id: string;
  cliente: string;
  ejecutivas: { id: string; nombre: string }[];
  /** Los clientes que son de esta empresa (sin contarla a ella). Vacío: el cliente va solo. */
  clientes: { id: string; nombre: string; salud: ColorCuenta }[];
  /** Quien consulta es ejecutiva de la cuenta. */
  mia: boolean;
  mapa: Pick<MapaCuenta, 'color' | 'motivos' | 'paso' | 'por_confirmar'>;
  entregables: ColorCuenta;
  facturas: ColorCuenta;
  pagos: ColorCuenta;
  alertas: AlertaVista[];
  /** Proyectos abiertos de antes del arranque que no dicen cómo se cobran: se cuentan, no se alertan. */
  anteriores_sin_definir: number;
}
export interface FacturaVista extends Factura {
  estado: EstadoFactura;
  tope: string | null;
  vence: string | null;
  /** Null si no hay monto o si quien consulta no puede verlo (ver `ve_montos`). */
  monto: number | null;
  /** Último correo de confirmación enviado al cliente. */
  correo: { enviado_at: string; respuesta: 'recibida' | 'no_corresponde' | null } | null;
}
export interface CuentaDetalle extends Omit<CuentaResumen, 'mapa' | 'facturas'> {
  mapa: MapaCuenta;
  semaforo_facturas: ColorCuenta;
  confirmado_el: string | null;
  contactos: Contacto[];
  pagadores: Pagador[];
  papeles: PapelAsignado[];
  facturas: FacturaVista[];
  proyectos: ProyectoCobro[];
  ve_montos: boolean;
}
/** Id de la razón social que todavía no se guarda: la primera escritura la crea. */
export const PAGADOR_PRINCIPAL = 'principal';
