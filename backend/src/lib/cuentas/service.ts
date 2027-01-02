/**
 * Cuentas al día (docs/25): arma cada cuenta (empresa dueña con sus fees), calcula mapa, semáforos y alertas con las reglas
 * de @backio/shared, y valida cada cambio. Las rutas ya comprobaron que quien pide es una persona de gestión.
 */
import type {
  Cliente,
  ColorCuenta,
  Contacto,
  CuentaDatos,
  CuentaDetalle,
  CuentaResumen,
  EstadoFactura,
  Factura,
  FacturaVista,
  MedioRecibida,
  ModoCobro,
  Pagador,
  Papel,
  PlazoDesde,
  ProyectoCobro,
  Salud,
  Usuario,
} from '@backio/shared';
import {
  HABILES_POSPONER,
  INICIO_CUENTAS,
  PAGADOR_PRINCIPAL,
  alertasDeCuenta,
  diaLocal,
  esPapelDeCobro,
  estadoFactura,
  hoyLocal,
  mapaDeCuenta,
  mesLegible,
  modoDeCobro,
  seFue,
  semaforos,
  sumarDias,
  sumarHabiles,
  topeDeFactura,
  vencimientoDe,
} from '@backio/shared';
import { randomUUID } from 'node:crypto';
import { audit } from '../db/audit';
import { DbError, serviceClient, type DbCtx } from '../db/client';
import { clienteDuplicado, insertCliente, listClientes, ponerEmpresa, slugify } from '../db/clientes';
import { ultimaSaludPorCliente } from '../db/cliente_salud';
import { rucDeCliente } from '../db/datos_fiscales';
import { leerFeriados } from '../db/feriados';
import { listUsuarios } from '../db/usuarios';
import { log } from '../logger';
import {
  actualizarContacto,
  actualizarFactura,
  actualizarPagador,
  cerrarEnlaces,
  getFactura,
  guardarCobros,
  guardarConfirmacionMapa,
  guardarMonto,
  guardarNotaAlerta,
  guardarPapel,
  insertarContacto,
  insertarFactura,
  insertarPagador,
  leerMontos,
  leerTablasCuentas,
  proformasAprobadas,
  proyectosParaCobro,
  tareasDeProyectos,
  ultimosEnlaces,
  type FilaAlerta,
  type FilaProyectoCobro,
  type TablasCuentas,
  type TareaDeCobro,
} from '../db/cuentas';

/** La empresa dueña y sus fees: comparten mapa y facturas. */
export interface Cuenta {
  duena: Cliente;
  /** La dueña y sus fees que siguen activos (todos, si ya ninguno lo está). */
  clientes: Cliente[];
  /** Los de todos, también los dados de baja: ahí pueden haber quedado personas y facturas. La dueña va primero. */
  ids: string[];
  ejecutivas: string[];
  activa: boolean;
}

/**
 * Agrupa clientes en cuentas. Ejecutiva: la de la empresa; si no tiene, las de sus fees. Los de prueba no entran. La cuenta es
 * siempre de la empresa dueña, aunque esté dada de baja: ahí viven el mapa y las facturas. Es la misma regla de
 * `auth_es_ejecutiva_de` (migración 61).
 */
export function agruparCuentas(clientes: Cliente[], dePrueba = false): Cuenta[] {
  const reales = clientes.filter((c) => !!c.es_prueba === dePrueba);
  const porId = new Map(reales.map((c) => [c.id, c]));
  const grupos = new Map<string, Cliente[]>();
  for (const c of reales) {
    const duena = c.empresa_id && porId.has(c.empresa_id) ? c.empresa_id : c.id;
    grupos.set(duena, [...(grupos.get(duena) ?? []), c]);
  }
  return [...grupos].map(([id, todos]) => {
    const duena = porId.get(id)!;
    const activos = todos.filter((c) => c.activo);
    const xs = activos.length ? activos : todos;
    const suyas = duena.ejecutiva_id ? [duena.ejecutiva_id] : xs.flatMap((c) => c.ejecutiva_id ?? []);
    const ids = [id, ...todos.map((c) => c.id).filter((x) => x !== id)];
    return { duena, clientes: xs, ids, ejecutivas: [...new Set(suyas)], activa: activos.length > 0 };
  });
}

/** La cuenta de un cliente. Uno de prueba se abre desde su ficha, con los de prueba: nunca junto a una empresa real. */
export const cuentaDeCliente = (clientes: Cliente[], clienteId: string): Cuenta | undefined =>
  agruparCuentas(clientes, !!clientes.find((c) => c.id === clienteId)?.es_prueba).find((c) => c.ids.includes(clienteId));

const EN_MARCHA = new Set(['en_ejecucion', 'en_revision', 'completado']);

/** Cuándo arrancó y cuándo se entregó un proyecto, según sus tareas. */
export function avanceDeCobro(
  p: Pick<FilaProyectoCobro, 'fecha_inicio' | 'created_at'>,
  tareas: TareaDeCobro[],
  hoy: string,
): { empezo_el: string | null; entregado_el: string | null } {
  const vivas = tareas.filter((t) => t.estado_operativo !== 'cancelado');
  if (!vivas.some((t) => EN_MARCHA.has(t.estado_operativo))) return { empezo_el: null, entregado_el: null };
  const inicio = [p.fecha_inicio ?? '', diaLocal(p.created_at)].sort().at(-1)!;
  const cierres = vivas.map((t) => (t.estado_operativo === 'completado' ? diaLocal(t.completado_at) : null));
  return {
    empezo_el: inicio > hoy ? hoy : inicio,
    entregado_el: cierres.every((d): d is string => !!d) ? cierres.sort().at(-1)! : null,
  };
}

const pagadorVirtual = (c: Cliente): Pagador => ({
  id: PAGADOR_PRINCIPAL,
  nombre: c.nombre,
  ruc: null,
  dia_tope: null,
  plazo_dias: null,
  plazo_desde: 'emision',
  entrega_retencion: true,
  factura_mensual: false,
  activo: true,
});

export interface CuentaArmada {
  cuenta: Cuenta;
  datos: CuentaDatos;
  anotadas: Map<string, FilaAlerta>;
  anteriores_sin_definir: number;
  /** Primer mes que se factura, por razón social. */
  mensual_desde: Map<string, string>;
}

function armar(
  cuenta: Cuenta,
  t: TablasCuentas,
  proyectos: FilaProyectoCobro[],
  tareas: Map<string, TareaDeCobro[]>,
  hoy: string,
): CuentaArmada {
  const id = cuenta.duena.id;
  // Primero lo de la empresa dueña: si un fee tuvo su propio mapa antes de tener empresa, manda el de ella.
  const de = <T extends { cliente_id: string }>(xs: T[]) => cuenta.ids.flatMap((c) => xs.filter((x) => x.cliente_id === c));
  const ids = new Set(cuenta.clientes.map((c) => c.id));
  const cobros = new Map(t.cobros.map((c) => [c.proyecto_id, c]));
  const nombreDe = new Map(cuenta.clientes.length > 1 ? cuenta.clientes.map((c) => [c.id, c.nombre]) : []);
  const suyos = proyectos
    .filter((p) => ids.has(p.cliente_id))
    .map((p): ProyectoCobro => {
      const escrito = cobros.get(p.id);
      const modo = modoDeCobro(p, escrito?.modo);
      return {
        id: p.id,
        nombre: p.nombre,
        cliente: nombreDe.get(p.cliente_id),
        creado_el: diaLocal(p.created_at),
        ...avanceDeCobro(p, tareas.get(p.id) ?? [], hoy),
        estado: p.estado,
        modo,
        explicito: !!escrito,
        motivo: escrito?.motivo ?? null,
        proforma_numero: escrito?.proforma_numero ?? null,
        // PrometIO solo manda a BackIO cotizaciones ya aprobadas.
        proforma_aprobada: !!escrito?.proforma_aprobada_el || !!p.prometio_cotizacion_id,
      };
    });
  const viejo = (p: ProyectoCobro) => p.modo === null && p.creado_el < INICIO_CUENTAS;
  const pagadores = de(t.pagadores);
  return {
    cuenta,
    datos: {
      cliente_id: id,
      contactos: de(t.contactos),
      pagadores: pagadores.length ? pagadores.map(({ mensual_desde: _, ...p }) => p) : [pagadorVirtual(cuenta.duena)],
      papeles: de(t.papeles),
      confirmado_el: de(t.mapas)[0]?.confirmado_el ?? null,
      facturas: de(t.facturas),
      // Los de antes del arranque ya terminados no se muestran: no hay nada que decidir.
      proyectos: suyos.filter((p) => !(viejo(p) && p.estado === 'completado')),
    },
    anotadas: new Map(de(t.alertas).map((a) => [a.clave, a])),
    mensual_desde: new Map(pagadores.flatMap((p) => (p.mensual_desde ? [[p.id, p.mensual_desde] as const] : []))),
    anteriores_sin_definir: suyos.filter((p) => viejo(p) && p.estado !== 'completado').length,
  };
}

/** Las cuentas activas del tenant y las que todavía deben, o solo la de un cliente (su empresa dueña). */
export async function armarCuentas(ctx: DbCtx, opts: { clienteId?: string; hoy?: string } = {}): Promise<CuentaArmada[]> {
  const hoy = opts.hoy ?? hoyLocal();
  const clientes = await listClientes(ctx, { incluirInactivos: true });
  let cuentas = opts.clienteId ? [cuentaDeCliente(clientes, opts.clienteId)].filter((c) => !!c) : agruparCuentas(clientes);
  if (!cuentas.length) return [];
  const t = await leerTablasCuentas(ctx, opts.clienteId ? cuentas[0]!.ids : undefined);
  // Un cliente dado de baja sigue a la vista mientras deba; su ficha, mientras tenga facturas que consultar.
  const abierta = (f: Factura) => !['pagada', 'anulada'].includes(estadoFactura(f));
  const conFactura = new Set(t.facturas.filter((f) => opts.clienteId || abierta(f)).map((f) => f.cliente_id));
  cuentas = cuentas.filter((c) => c.activa || c.ids.some((x) => conFactura.has(x)));
  if (!cuentas.length) return [];
  const proyectos = await proyectosParaCobro(
    ctx,
    cuentas.flatMap((c) => c.clientes.map((x) => x.id)),
    t.cobros.map((c) => c.proyecto_id),
  );
  const escritos = new Map(t.cobros.map((c) => [c.proyecto_id, c.modo]));
  const mirar = proyectos.filter((p) => {
    const modo = modoDeCobro(p, escritos.get(p.id));
    return modo === 'aparte' || (modo === null && diaLocal(p.created_at) >= INICIO_CUENTAS);
  });
  const tareas = new Map<string, TareaDeCobro[]>();
  for (const x of await tareasDeProyectos(
    ctx,
    mirar.map((p) => p.id),
  ))
    tareas.set(x.proyecto_id, [...(tareas.get(x.proyecto_id) ?? []), x]);
  return cuentas.map((c) => armar(c, t, proyectos, tareas, hoy));
}

const PEOR: Record<Salud, number> = { verde: 0, amarillo: 1, rojo: 2 };
function entregables(c: Cuenta, salud: Map<string, Salud>): ColorCuenta {
  const xs = c.clientes.flatMap((x) => salud.get(x.id) ?? []);
  return xs.length ? xs.reduce((a, b) => (PEOR[b] > PEOR[a] ? b : a)) : 'gris';
}

function resumir(
  a: CuentaArmada,
  x: { usuarioId: string | null; usuarios: Usuario[]; salud: Map<string, Salud>; feriados: string[]; hoy: string },
): CuentaResumen {
  const mapa = mapaDeCuenta(a.datos, x.hoy);
  return {
    cliente_id: a.cuenta.duena.id,
    cliente: a.cuenta.duena.nombre,
    ejecutivas: x.usuarios.filter((u) => a.cuenta.ejecutivas.includes(u.id)).map((u) => ({ id: u.id, nombre: u.nombre })),
    clientes: a.cuenta.clientes
      .filter((c) => c.id !== a.cuenta.duena.id)
      .map((c) => ({ id: c.id, nombre: c.nombre, salud: x.salud.get(c.id) ?? 'gris' })),
    mia: !!x.usuarioId && a.cuenta.ejecutivas.includes(x.usuarioId),
    mapa: { color: mapa.color, motivos: mapa.motivos, paso: mapa.paso, por_confirmar: mapa.por_confirmar },
    entregables: entregables(a.cuenta, x.salud),
    ...semaforos(a.datos, x.hoy, x.feriados),
    alertas: alertasDeCuenta(a.datos, x.hoy, x.feriados).map((al) => ({
      ...al,
      nota: a.anotadas.get(al.clave)?.nota ?? null,
      pospuesta_hasta: a.anotadas.get(al.clave)?.pospuesta_hasta ?? null,
    })),
    anteriores_sin_definir: a.anteriores_sin_definir,
  };
}

async function contexto(ctx: DbCtx, hoy: string) {
  const [usuarios, salud, feriados] = await Promise.all([
    listUsuarios(ctx),
    // La foto de cada mañana (docs/22): el mismo color que ya muestran la ficha y el dashboard.
    ultimaSaludPorCliente(ctx, sumarDias(hoy, -10), sumarDias(hoy, 1)),
    leerFeriados(ctx.tenantId),
  ]);
  return { usuarioId: ctx.usuarioId, usuarios, salud, feriados, hoy };
}

const RANGO: Record<ColorCuenta, number> = { rojo: 3, amarillo: 2, gris: 1, verde: 0 };
/** Lo rojo arriba; luego, por nombre. */
export function ordenarResumenes(xs: CuentaResumen[]): CuentaResumen[] {
  const peso = (c: CuentaResumen) => {
    // Sin quien reciba o pague también va arriba, aunque todavía no haya una factura atascada.
    const nivel = Math.max(c.mapa.color === 'rojo' ? 10 : 0, ...c.alertas.map((a) => (a.color === 'rojo' ? 10 + a.nivel : a.nivel)));
    return nivel * 100 + RANGO[c.pagos] * 10 + RANGO[c.facturas] + RANGO[c.mapa.color];
  };
  return [...xs].sort((a, b) => peso(b) - peso(a) || a.cliente.localeCompare(b.cliente, 'es'));
}

/** PrometIO también manda contactos del CRM que todavía no son clientes: sin mesa, ejecutiva, proyectos ni nada cargado, no salen. */
const conTrabajo = ({ cuenta, datos }: CuentaArmada): boolean =>
  cuenta.clientes.some((c) => c.mesa_id || c.ejecutiva_id) ||
  datos.proyectos.length + datos.contactos.length + datos.facturas.length > 0 ||
  datos.pagadores.some((p) => p.id !== PAGADOR_PRINCIPAL);

export async function resumenCuentas(ctx: DbCtx, hoy = hoyLocal()): Promise<CuentaResumen[]> {
  const [cuentas, x] = await Promise.all([armarCuentas(ctx, { hoy }), contexto(ctx, hoy)]);
  return ordenarResumenes(cuentas.filter(conTrabajo).map((a) => resumir(a, x)));
}

export async function detalleCuenta(ctx: DbCtx, clienteId: string, gerencia: boolean, hoy = hoyLocal()): Promise<CuentaDetalle | null> {
  const [[a], x] = await Promise.all([armarCuentas(ctx, { clienteId, hoy }), contexto(ctx, hoy)]);
  if (!a) return null;
  const { mapa: _, facturas: semaforo, ...r } = resumir(a, x);
  const ve_montos = gerencia || r.mia;
  const ids = a.datos.facturas.map((f) => f.id);
  const [montos, correos] = await Promise.all([ve_montos ? leerMontos(ctx, ids) : new Map<string, number>(), ultimosEnlaces(ctx, ids)]);
  const vista = (f: Factura): FacturaVista => {
    const p = a.datos.pagadores.find((y) => y.id === f.pagador_id);
    return {
      ...f,
      estado: estadoFactura(f),
      tope: topeDeFactura(f, p),
      vence: vencimientoDe(f, p, hoy),
      monto: montos.get(f.id) ?? null,
      correo: correos.get(f.id) ?? null,
    };
  };
  return {
    ...r,
    mapa: mapaDeCuenta(a.datos, hoy),
    semaforo_facturas: semaforo,
    confirmado_el: a.datos.confirmado_el,
    contactos: a.datos.contactos,
    pagadores: a.datos.pagadores,
    papeles: a.datos.papeles,
    facturas: a.datos.facturas
      .map(vista)
      .sort((p, q) => (q.periodo ?? q.emitida_el ?? q.creada_el).localeCompare(p.periodo ?? p.emitida_el ?? p.creada_el)),
    proyectos: a.datos.proyectos,
    ve_montos,
  };
}

// ---------- Cambios ----------

/** La cuenta de un cliente, para escribir en ella. Lee con service role filtrando por tenant. */
async function cuentaDe(ctx: DbCtx, clienteId: string): Promise<CuentaArmada> {
  const [a] = await armarCuentas({ ...ctx, db: serviceClient() }, { clienteId });
  if (!a) throw new DbError('Cliente no encontrado', 404);
  return a;
}
const registrar = (ctx: DbCtx, accion: string, entidad: string, id: string | null, detalle: Record<string, unknown>) =>
  audit(ctx, { accion, entidad, entidad_id: id, detalle });

/** Id real de la razón social; si todavía es la «principal» que se muestra por defecto, la crea. */
async function resolverPagador(ctx: DbCtx, a: CuentaArmada, id: string): Promise<string> {
  const reales = a.datos.pagadores.filter((p) => p.id !== PAGADOR_PRINCIPAL);
  if (id !== PAGADOR_PRINCIPAL) {
    if (!reales.some((p) => p.id === id)) throw new DbError('Razón social no encontrada', 404);
    return id;
  }
  if (reales[0]) return reales[0].id;
  const c = a.cuenta.duena;
  const ruc = await rucDeCliente({ ...ctx, db: serviceClient() }, c.id);
  return insertarPagador(ctx, { cliente_id: c.id, nombre: c.nombre, ruc, principal: true });
}

export interface DatosContacto {
  nombre: string;
  cargo?: string | null;
  correo?: string | null;
  telefono?: string | null;
}
export async function crearContacto(ctx: DbCtx, clienteId: string, d: DatosContacto): Promise<string> {
  const a = await cuentaDe(ctx, clienteId);
  const id = await insertarContacto(ctx, { ...d, cliente_id: a.datos.cliente_id });
  // Datos personales: en la auditoría va el id, no el nombre ni el correo.
  await registrar(ctx, 'crear_contacto', 'cuenta_contacto', id, { cliente_id: a.datos.cliente_id });
  return id;
}
export async function editarContacto(
  ctx: DbCtx,
  clienteId: string,
  id: string,
  d: Partial<DatosContacto> & { salio_el?: string | null },
): Promise<void> {
  if (d.salio_el && d.salio_el > hoyLocal()) throw new DbError('La fecha no puede ser futura', 422);
  const a = await cuentaDe(ctx, clienteId);
  await actualizarContacto(ctx, a.cuenta.ids, id, d);
  // Quien se fue ya no puede confirmar desde un correo anterior.
  if (d.salio_el) await cerrarEnlaces(ctx, { contacto_id: id });
  await registrar(ctx, d.salio_el ? 'contacto_salio' : 'editar_contacto', 'cuenta_contacto', id, {
    cliente_id: a.datos.cliente_id,
    campos: Object.keys(d),
    ...(d.salio_el !== undefined ? { salio_el: d.salio_el } : {}),
  });
}

/** Pone a una persona en uno o varios papeles; `soltar`, los que deja vacíos. */
export async function asignarPapeles(
  ctx: DbCtx,
  clienteId: string,
  d: { papeles: Papel[]; soltar?: Papel[]; pagador_id?: string | null; contacto_id: string | null; reemplazo_id: string | null },
  hoy = hoyLocal(),
): Promise<void> {
  const a = await cuentaDe(ctx, clienteId);
  if (d.contacto_id && d.contacto_id === d.reemplazo_id) throw new DbError('El reemplazo tiene que ser otra persona', 422);
  const cambios = [
    ...d.papeles.map((papel) => ({ papel, contacto_id: d.contacto_id, reemplazo_id: d.contacto_id ? d.reemplazo_id : null })),
    ...(d.soltar ?? []).map((papel) => ({ papel, contacto_id: null, reemplazo_id: null })),
  ].map((x) => ({
    ...x,
    antes: a.datos.papeles.find((p) => p.papel === x.papel && (!esPapelDeCobro(x.papel) || p.pagador_id === d.pagador_id)),
  }));
  // Primero se revisa todo: o cambian todos los papeles o ninguno.
  for (const x of cambios) {
    for (const id of [x.contacto_id, x.reemplazo_id]) {
      if (!id) continue;
      const c = a.datos.contactos.find((y: Contacto) => y.id === id);
      if (!c) throw new DbError('Persona no encontrada', 404);
      // Quien ya estaba puede quedarse (se cambia solo el otro); nadie que se fue entra a un papel.
      if (seFue(c, hoy) && id !== x.antes?.contacto_id && id !== x.antes?.reemplazo_id)
        throw new DbError(`${c.nombre} ya no trabaja ahí`, 422);
    }
    const anterior = a.datos.contactos.find((c) => c.id === x.antes?.contacto_id);
    if (!x.contacto_id && esPapelDeCobro(x.papel) && anterior && seFue(anterior, hoy))
      throw new DbError(`Elige quién toma el lugar de ${anterior.nombre}`, 422);
  }
  const deCobro = cambios.some((x) => esPapelDeCobro(x.papel));
  const pagador = deCobro ? await resolverPagador(ctx, a, d.pagador_id ?? PAGADOR_PRINCIPAL) : null;
  for (const { antes, ...x } of cambios) {
    const pagador_id = esPapelDeCobro(x.papel) ? pagador : null;
    await guardarPapel(ctx, a.datos.cliente_id, { ...x, pagador_id });
    await registrar(ctx, 'asignar_papel', 'cuenta', a.datos.cliente_id, {
      papel: x.papel,
      pagador_id,
      antes: antes ? { contacto_id: antes.contacto_id, reemplazo_id: antes.reemplazo_id } : null,
      despues: { contacto_id: x.contacto_id, reemplazo_id: x.reemplazo_id },
    });
  }
  // Al empezar a llenarlo corre la vigencia; después, cambiar un papel no es haber revisado todo el mapa.
  if (!a.datos.confirmado_el) await guardarConfirmacionMapa(ctx, a.datos.cliente_id);
}

/**
 * Une varios clientes en una empresa: desde entonces comparten mapa, facturas y alertas. `clientes` es la lista completa: los
 * que ya eran de esa empresa y no vienen, se separan. Devuelve el id de la empresa.
 *
 * Unir cambia quién ve los montos, así que una ejecutiva solo une cuentas que ya son suyas.
 */
export async function unirEnEmpresa(
  ctx: DbCtx,
  d: { empresa: { id: string } | { nombre: string }; clientes: string[] },
  puedeTodas: boolean,
): Promise<string> {
  const db = { ...ctx, db: serviceClient() };
  const todos = (await listClientes(db, { incluirInactivos: true })).filter((c) => !c.es_prueba);
  const cuentas = agruparCuentas(todos);
  const existente = 'id' in d.empresa ? d.empresa.id : null;
  const elegidos = [...new Set(d.clientes)].filter((id) => id !== existente);
  const deId = (id: string) => {
    const c = todos.find((x) => x.id === id);
    if (!c) throw new DbError('Cliente no encontrado', 404);
    return c;
  };
  const empresa = existente ? deId(existente) : null;
  if (empresa?.empresa_id) throw new DbError(`${empresa.nombre} ya es de otra empresa. Elige la empresa principal.`, 422);
  if (!empresa && !elegidos.length) throw new DbError('Elige al menos un proyecto de la empresa', 422);
  for (const c of elegidos.map(deId)) {
    const suyos = todos.filter((x) => x.empresa_id === c.id && !elegidos.includes(x.id));
    if (suyos.length) throw new DbError(`${c.nombre} ya agrupa a ${suyos.map((x) => x.nombre).join(', ')}. Elígelo como empresa.`, 422);
  }
  const salen = empresa ? todos.filter((c) => c.empresa_id === empresa.id && !elegidos.includes(c.id)).map((c) => c.id) : [];
  if (!puedeTodas) {
    const tocadas = cuentas.filter((c) => [...elegidos, ...(empresa ? [empresa.id] : [])].some((id) => c.ids.includes(id)));
    // La empresa puede no tener ejecutiva todavía (llega así de PrometIO); los proyectos sí tienen que ser suyos.
    const ajena = tocadas.find(
      (c) => !c.ejecutivas.includes(ctx.usuarioId ?? '') && (c.ejecutivas.length > 0 || c.ids.some((id) => elegidos.includes(id))),
    );
    if (ajena) throw new DbError(`${ajena.duena.nombre} no es de tus cuentas. Pídelo a operaciones o gerencia.`, 403);
  }
  let id = existente;
  if (!id && 'nombre' in d.empresa) {
    const { nombre } = d.empresa;
    const slug = slugify(nombre).slice(0, 60) || `empresa-${Date.now()}`;
    const igual = await clienteDuplicado(db, slug, null);
    if (igual) throw new DbError(`Ya existe ${igual.nombre}. Elígela en la lista en vez de crearla.`, 409);
    id = randomUUID();
    const { error } = await insertCliente(db, { id, nombre, slug, activo: true, config: { origen: 'empresa' } });
    if (error) throw new DbError('No se pudo crear la empresa', 500);
  }
  await ponerEmpresa(ctx, elegidos, id);
  await ponerEmpresa(ctx, salen, null);
  await registrar(ctx, 'unir_en_empresa', 'cliente', id, { creada: !existente, clientes: elegidos, separados: salen });
  return id!;
}

export async function confirmarMapa(ctx: DbCtx, clienteId: string): Promise<void> {
  const a = await cuentaDe(ctx, clienteId);
  await guardarConfirmacionMapa(ctx, a.datos.cliente_id);
  await registrar(ctx, 'confirmar_mapa', 'cuenta', a.datos.cliente_id, {});
}

export interface DatosPagador {
  nombre: string;
  ruc: string | null;
  dia_tope: number | null;
  plazo_dias: number | null;
  plazo_desde: PlazoDesde;
  entrega_retencion: boolean;
  factura_mensual: boolean;
  activo: boolean;
}
/** Crea (id null) o cambia una razón social y sus reglas de cobro. */
export async function guardarPagador(ctx: DbCtx, clienteId: string, id: string | null, d: DatosPagador, hoy = hoyLocal()): Promise<string> {
  if (d.plazo_desde === 'tope' && d.plazo_dias !== null && !d.dia_tope)
    throw new DbError('Para contar el plazo desde la fecha tope hay que poner el día tope', 422);
  const a = await cuentaDe(ctx, clienteId);
  const cliente_id = a.datos.cliente_id;
  // Al activar «se factura todos los meses» empieza este mes solo si todavía se puede entregar a tiempo; si no, el siguiente.
  const enciende = d.factura_mensual && !a.datos.pagadores.find((p) => p.id === id)?.factura_mensual;
  const mes = `${hoy.slice(0, 7)}-01`;
  const tope = topeDeFactura({ periodo: mes, emitida_el: null, creada_el: hoy } as Factura, { ...d, id: '' });
  const empieza = !tope || hoy <= tope ? mes : `${sumarDias(mes, 32).slice(0, 7)}-01`;
  const fila = { ...d, ...(enciende ? { mensual_desde: empieza } : {}) };
  let real: string;
  if (id === null) real = await insertarPagador(ctx, { ...fila, cliente_id });
  else {
    real = await resolverPagador(ctx, a, id);
    await actualizarPagador(ctx, a.cuenta.ids, real, fila);
  }
  await registrar(ctx, 'guardar_reglas_cobro', 'cuenta_pagador', real, { cliente_id, ...d, ruc: undefined });
  if (enciende && d.activo && empieza === mes && !yaTieneLaDelMes(a.datos.facturas, real, mes))
    await insertarFactura(ctx, facturaDelMes(cliente_id, real, hoy));
  return real;
}

const facturaDelMes = (cliente_id: string, pagador_id: string, hoy: string) => ({
  cliente_id,
  pagador_id,
  periodo: `${hoy.slice(0, 7)}-01`,
  concepto: `Fee ${mesLegible(hoy.slice(0, 7))}`,
});
/** También cuenta la anulada: si alguien la anuló, no se vuelve a abrir sola. */
const yaTieneLaDelMes = (fs: Factura[], pagadorId: string, periodo: string) =>
  fs.some((f) => f.pagador_id === pagadorId && f.periodo === periodo && !f.proyecto_id);

/** Abre la factura pendiente del mes para cada razón social que se factura todos los meses. Un error en una no frena a las demás. */
export async function abrirFacturasDelMes(ctx: DbCtx, hoy = hoyLocal()): Promise<{ abiertas: number; con_error: number }> {
  const r = { abiertas: 0, con_error: 0 };
  for (const { cuenta, datos, mensual_desde } of await armarCuentas(ctx, { hoy })) {
    // De un cliente dado de baja se cobra lo pendiente; no se le abre nada nuevo.
    if (!cuenta.activa) continue;
    for (const p of datos.pagadores.filter((x) => x.factura_mensual && x.activo)) {
      const f = facturaDelMes(datos.cliente_id, p.id, hoy);
      if (f.periodo < (mensual_desde.get(p.id) ?? '') || yaTieneLaDelMes(datos.facturas, p.id, f.periodo)) continue;
      try {
        if (await insertarFactura(ctx, f)) r.abiertas += 1;
      } catch (err) {
        r.con_error += 1;
        log.error('[cuentas] no se pudo abrir la factura del mes', err instanceof Error ? err.message : String(err));
      }
    }
  }
  return r;
}

export async function definirCobro(
  ctx: DbCtx,
  clienteId: string,
  ids: string[],
  d: { modo: ModoCobro; motivo?: string | null; proforma_numero?: string | null; proforma_aprobada_el?: string | null },
): Promise<void> {
  const a = await cuentaDe(ctx, clienteId);
  if (d.modo === 'sin_cobro' && !d.motivo?.trim()) throw new DbError('Escribe por qué no se cobra', 422);
  if (ids.some((id) => !a.datos.proyectos.some((p) => p.id === id))) throw new DbError('Proyecto no encontrado en esta cuenta', 404);
  const aparte = d.modo === 'aparte';
  const desde = aparte && d.proforma_aprobada_el ? await proformasAprobadas(ctx, ids) : new Map<string, string>();
  await guardarCobros(
    ctx,
    ids.map((proyecto_id) => ({
      proyecto_id,
      modo: d.modo,
      motivo: d.modo === 'sin_cobro' ? (d.motivo ?? null) : null,
      proforma_numero: aparte ? (d.proforma_numero ?? null) : null,
      proforma_aprobada_el: aparte && d.proforma_aprobada_el ? (desde.get(proyecto_id) ?? d.proforma_aprobada_el) : null,
    })),
  );
  await registrar(ctx, 'definir_cobro', 'cuenta', a.datos.cliente_id, { proyectos: ids, modo: d.modo });
}

/** Gerencia y admin, cualquier monto; la ejecutiva, solo en sus cuentas. Es la misma regla de la RLS de facturas_montos. */
function exigirMonto(ctx: DbCtx, a: CuentaArmada, gerencia: boolean): void {
  if (!gerencia && !(ctx.usuarioId && a.cuenta.ejecutivas.includes(ctx.usuarioId)))
    throw new DbError('El monto lo registra la ejecutiva de la cuenta o gerencia', 403);
}

export async function crearFactura(
  ctx: DbCtx,
  clienteId: string,
  d: { pagador_id: string; proyecto_id?: string | null; periodo?: string | null; concepto: string; monto?: number | null },
  gerencia: boolean,
): Promise<string> {
  const a = await cuentaDe(ctx, clienteId);
  if (d.monto != null) exigirMonto(ctx, a, gerencia);
  if (d.proyecto_id && !a.datos.proyectos.some((p) => p.id === d.proyecto_id))
    throw new DbError('Proyecto no encontrado en esta cuenta', 404);
  const pagador_id = await resolverPagador(ctx, a, d.pagador_id);
  const id = await insertarFactura(ctx, {
    cliente_id: a.datos.cliente_id,
    pagador_id,
    proyecto_id: d.proyecto_id ?? null,
    periodo: d.proyecto_id ? null : (d.periodo ?? null),
    concepto: d.concepto,
  });
  if (!id) throw new DbError('Ya hay una factura de ese mes para esa razón social', 409);
  if (d.monto != null) await guardarMonto(ctx, id, d.monto);
  await registrar(ctx, 'crear_factura', 'factura', id, { cliente_id: a.datos.cliente_id, proyecto_id: d.proyecto_id ?? null });
  return id;
}

export async function facturaDe(
  ctx: DbCtx,
  id: string,
): Promise<{ f: Factura & { cliente_id: string }; a: CuentaArmada; p: Pagador | undefined }> {
  const f = await getFactura(ctx, id);
  if (!f) throw new DbError('Factura no encontrada', 404);
  const a = await cuentaDe(ctx, f.cliente_id);
  return { f, a, p: a.datos.pagadores.find((x) => x.id === f.pagador_id) };
}

export async function editarFactura(
  ctx: DbCtx,
  id: string,
  d: { concepto?: string; numero?: string; emitida_el?: string; monto?: number | null },
  gerencia: boolean,
): Promise<string> {
  const { f, a } = await facturaDe(ctx, id);
  if (f.anulada_at) throw new DbError('La factura está anulada', 409);
  const { monto, ...campos } = d;
  if (monto !== undefined) exigirMonto(ctx, a, gerencia);
  if (campos.emitida_el && f.enviada_el && campos.emitida_el > f.enviada_el)
    throw new DbError('La fecha de emisión no puede ser posterior al envío', 422);
  if (Object.keys(campos).length) await actualizarFactura(ctx, id, campos);
  // El correo anterior hablaba de otro número: su enlace ya no confirma esta.
  if (campos.numero && campos.numero !== f.numero) await cerrarEnlaces(ctx, { factura_id: id });
  if (monto !== undefined) await guardarMonto(ctx, id, monto);
  await registrar(ctx, 'editar_factura', 'factura', id, { cliente_id: f.cliente_id, campos: Object.keys(d) });
  return f.cliente_id;
}

export type Paso =
  | { paso: 'enviada'; numero: string; emitida_el: string; enviada_el: string; enviada_a?: string | null }
  | { paso: 'recibida'; recibida_el: string; medio: Exclude<MedioRecibida, 'correo_backio'>; confirmo?: string | null }
  | { paso: 'pagada'; pagada_el: string }
  | { paso: 'anulada'; motivo: string };

/** Avanza una factura un paso, con las reglas de cada uno. */
export async function avanzarFactura(ctx: DbCtx, id: string, d: Paso, hoy = hoyLocal()): Promise<string> {
  const { f, a, p } = await facturaDe(ctx, id);
  const estado = estadoFactura(f);
  if (estado === 'anulada') throw new DbError('La factura está anulada', 409);
  const noFutura = (dia: string) => {
    if (dia > hoy) throw new DbError('La fecha no puede ser futura', 422);
  };
  if (d.paso === 'enviada') {
    noFutura(d.enviada_el);
    if (d.emitida_el > d.enviada_el) throw new DbError('La fecha de emisión no puede ser posterior al envío', 422);
    if (estado === 'pagada' || estado === 'recibida') throw new DbError('La factura ya fue recibida', 409);
    if (d.enviada_a && !a.datos.contactos.some((c) => c.id === d.enviada_a)) throw new DbError('Persona no encontrada', 404);
    // Volver a enviarla (a otra persona) borra el rebote o el «ya no me corresponde» anterior.
    await actualizarFactura(ctx, id, {
      numero: d.numero,
      emitida_el: d.emitida_el,
      enviada_el: d.enviada_el,
      enviada_a: d.enviada_a ?? null,
      no_corresponde_at: null,
      rebotado_at: null,
    });
    await cerrarEnlaces(ctx, { factura_id: id });
  } else if (d.paso === 'recibida') {
    noFutura(d.recibida_el);
    if (!f.enviada_el) throw new DbError('Primero regístrala como enviada', 409);
    if (f.recibida_el) throw new DbError('Ya consta como recibida', 409);
    if (d.recibida_el < f.enviada_el) throw new DbError('No pudo recibirse antes de enviarse', 422);
    if (d.medio === 'retencion' && p && !p.entrega_retencion)
      throw new DbError('Este cliente no entrega retención: confirma la recepción por otro medio', 422);
    if (d.medio !== 'retencion' && !d.confirmo?.trim()) throw new DbError('Escribe quién confirmó que la recibió', 422);
    await actualizarFactura(ctx, id, {
      recibida_el: d.recibida_el,
      recibida_medio: d.medio,
      recibida_confirmo: d.confirmo?.trim() || null,
    });
  } else if (d.paso === 'pagada') {
    noFutura(d.pagada_el);
    if (!f.enviada_el) throw new DbError('Primero regístrala como enviada', 409);
    if (d.pagada_el < (f.emitida_el ?? f.enviada_el)) throw new DbError('No pudo pagarse antes de emitirse', 422);
    await actualizarFactura(ctx, id, { pagada_el: d.pagada_el });
  } else await actualizarFactura(ctx, id, { anulada_at: new Date().toISOString(), anulada_motivo: d.motivo });
  await registrar(ctx, `factura_${d.paso}`, 'factura', id, {
    cliente_id: f.cliente_id,
    desde: estado,
    ...(d.paso === 'recibida' ? { medio: d.medio, dia: d.recibida_el } : {}),
  });
  return f.cliente_id;
}

/** Deshace el último paso, por si se registró por error. `desde`: el paso que la persona vio; si ya cambió, no se toca. */
export async function deshacerPaso(ctx: DbCtx, id: string, desde?: EstadoFactura): Promise<string> {
  const { f } = await facturaDe(ctx, id);
  const estado = estadoFactura(f);
  if (desde && desde !== estado) throw new DbError('La factura cambió mientras la mirabas. Recarga la página.', 409);
  if (estado === 'por_facturar') throw new DbError('No hay nada que deshacer', 409);
  await actualizarFactura(
    ctx,
    id,
    estado === 'anulada'
      ? { anulada_at: null, anulada_motivo: null }
      : estado === 'pagada'
        ? { pagada_el: null }
        : estado === 'recibida'
          ? { recibida_el: null, recibida_medio: null, recibida_confirmo: null }
          : { enviada_el: null, enviada_a: null, no_corresponde_at: null, rebotado_at: null },
  );
  if (estado === 'enviada') await cerrarEnlaces(ctx, { factura_id: id });
  await registrar(ctx, 'factura_deshacer', 'factura', id, { cliente_id: f.cliente_id, desde: estado });
  return f.cliente_id;
}

/** Anota qué se hizo con una alerta y, si se quiere, la pospone. No la cierra: solo se va al corregir la causa. */
export async function anotarAlerta(
  ctx: DbCtx,
  clienteId: string,
  clave: string,
  d: { nota: string | null; pospuesta_hasta: string | null },
  hoy = hoyLocal(),
): Promise<void> {
  const a = await cuentaDe(ctx, clienteId);
  const feriados = await leerFeriados(ctx.tenantId);
  const alerta = alertasDeCuenta(a.datos, hoy, feriados).find((x) => x.clave === clave);
  if (!alerta) throw new DbError('Esa alerta ya no está activa', 404);
  if (d.pospuesta_hasta && (d.pospuesta_hasta < hoy || d.pospuesta_hasta > sumarHabiles(hoy, HABILES_POSPONER, feriados)))
    throw new DbError(`Se puede posponer hasta ${HABILES_POSPONER} días hábiles`, 422);
  await guardarNotaAlerta(ctx, { clave, cliente_id: a.datos.cliente_id, nivel: alerta.nivel, ...d });
  await registrar(ctx, 'anotar_alerta', 'cuenta', a.datos.cliente_id, { tipo: clave.split(':')[0], pospuesta_hasta: d.pospuesta_hasta });
}
