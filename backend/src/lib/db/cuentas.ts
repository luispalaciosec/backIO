/**
 * Cuentas al día (migración 61, docs/25). Se lee con la sesión de quien pide, así la RLS decide qué ve (los montos, por
 * ejemplo). Se escribe siempre con service role y filtrando por tenant: la base no deja escribir a ninguna sesión.
 */
import type { Contacto, Factura, ModoCobro, Pagador, PapelAsignado } from '@backio/shared';
import { diaLocal } from '@backio/shared';
import { DbError, serviceClient, throwIf, type DbCtx, type FilaInsert, type FilaUpdate } from './client';
import { enLotes, paginar } from './paginar';

/** La migración 61 todavía no está aplicada. */
export class CuentasSinMigrar extends DbError {
  readonly codigo = 'cuentas_sin_migrar';
  constructor(readonly migracion = 61) {
    super(`Cuentas al día todavía no está activo: falta aplicar la migración ${migracion}.`, 503);
  }
}
type ErrorPg = { message: string; code?: string; details?: string } | null;
function revisar(error: ErrorPg): void {
  if (error?.code === 'PGRST205' || error?.code === '42P01') throw new CuentasSinMigrar();
  // Una columna que no existe: las de novedades en cuenta_contactos.
  if (error?.code === '42703') throw new CuentasSinMigrar(62);
  throwIf(error);
}

const CONTACTO = 'id, cliente_id, nombre, cargo, correo, telefono, salio_el, recibe_novedades, novedades_baja_at';
const PAGADOR =
  'id, cliente_id, nombre, ruc, dia_tope, plazo_dias, plazo_desde, entrega_retencion, factura_mensual, mensual_desde, activo, created_at';
const FACTURA =
  'id, cliente_id, pagador_id, proyecto_id, periodo, concepto, numero, emitida_el, enviada_el, enviada_a, recibida_el, recibida_medio, recibida_confirmo, pagada_el, no_corresponde_at, rebotado_at, anulada_at, created_at';

export type ConCliente<T> = T & { cliente_id: string };
export type FilaPagador = ConCliente<Pagador> & { mensual_desde: string | null };
export interface FilaCobro {
  proyecto_id: string;
  modo: ModoCobro;
  motivo: string | null;
  proforma_numero: string | null;
  proforma_aprobada_el: string | null;
}
export interface FilaAlerta {
  clave: string;
  cliente_id: string;
  nivel_avisado: number;
  /** A quién ya le llegó un aviso que quedó a medias: «nivel:usuario». */
  avisados: string[];
  nota: string | null;
  pospuesta_hasta: string | null;
  pospuesta_nivel: number | null;
}
export interface TablasCuentas {
  contactos: ConCliente<Contacto>[];
  pagadores: FilaPagador[];
  papeles: ConCliente<PapelAsignado>[];
  mapas: { cliente_id: string; confirmado_el: string }[];
  facturas: ConCliente<Factura>[];
  cobros: FilaCobro[];
  alertas: FilaAlerta[];
}

const aFactura = ({ created_at, ...f }: ConCliente<Omit<Factura, 'creada_el'>> & { created_at: string }): ConCliente<Factura> => ({
  ...f,
  creada_el: diaLocal(created_at),
});

/** Todo lo guardado de una cuenta (los ids de la empresa y sus fees), o de todas las del tenant. */
export async function leerTablasCuentas(ctx: DbCtx, clienteIds?: string[]): Promise<TablasCuentas> {
  const T = ctx.tenantId;
  const leer = async <R>(
    tabla: 'cuenta_contactos' | 'cuenta_pagadores' | 'cuenta_papeles' | 'cuenta_mapa' | 'facturas' | 'cuenta_alertas',
    cols: string,
    orden: string,
  ): Promise<R[]> =>
    paginar<R>(async (a, b) => {
      let q = ctx.db.from(tabla).select(cols).eq('tenant_id', T);
      if (clienteIds) q = q.in('cliente_id', clienteIds);
      const r = await q.order(orden).range(a, b);
      revisar(r.error);
      return r;
    });
  const [contactos, pagadores, papeles, mapas, facturas, alertas, cobros] = await Promise.all([
    leer<ConCliente<Contacto>>('cuenta_contactos', CONTACTO, 'id'),
    leer<FilaPagador & { created_at: string }>('cuenta_pagadores', PAGADOR, 'id'),
    leer<ConCliente<PapelAsignado>>('cuenta_papeles', 'cliente_id, papel, pagador_id, contacto_id, reemplazo_id', 'id'),
    leer<{ cliente_id: string; confirmado_at: string }>('cuenta_mapa', 'cliente_id, confirmado_at', 'cliente_id'),
    leer<ConCliente<Omit<Factura, 'creada_el'>> & { created_at: string }>('facturas', FACTURA, 'id'),
    leer<FilaAlerta>('cuenta_alertas', 'clave, cliente_id, nivel_avisado, avisados, nota, pospuesta_hasta, pospuesta_nivel', 'clave'),
    paginar<FilaCobro>(async (a, b) => {
      const r = await ctx.db
        .from('proyectos_cobro')
        .select('proyecto_id, modo, motivo, proforma_numero, proforma_aprobada_el')
        .eq('tenant_id', T)
        .order('proyecto_id')
        .range(a, b);
      revisar(r.error);
      return r;
    }),
  ]);
  return {
    contactos: contactos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    pagadores: pagadores.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(({ created_at: _, ...p }) => p),
    papeles,
    mapas: mapas.map((m) => ({ cliente_id: m.cliente_id, confirmado_el: diaLocal(m.confirmado_at) })),
    facturas: facturas.map(aFactura),
    cobros,
    alertas,
  };
}

/** Montos que la RLS deja ver a quien consulta: gerencia y admin, todos; la ejecutiva, los de sus cuentas. */
export async function leerMontos(ctx: DbCtx, facturaIds: string[]): Promise<Map<string, number>> {
  const filas = await enLotes(facturaIds, async (ids) => {
    const { data, error } = await ctx.db
      .from('facturas_montos')
      .select('factura_id, monto')
      .eq('tenant_id', ctx.tenantId)
      .in('factura_id', ids);
    revisar(error);
    return data ?? [];
  });
  return new Map(filas.map((f) => [f.factura_id, Number(f.monto)]));
}

export interface FilaProyectoCobro {
  id: string;
  cliente_id: string;
  nombre: string;
  estado: string;
  fecha_inicio: string | null;
  recurrencia_id: string | null;
  prometio_cotizacion_id: string | null;
  created_at: string;
}
/** Proyectos vivos que no vienen de un fee, más los que tienen el cobro escrito a mano. */
export async function proyectosParaCobro(ctx: DbCtx, clienteIds: string[], conCobro: string[]): Promise<FilaProyectoCobro[]> {
  const cols = 'id, cliente_id, nombre, estado, fecha_inicio, recurrencia_id, prometio_cotizacion_id, created_at';
  const base = () => ctx.db.from('proyectos').select(cols).eq('tenant_id', ctx.tenantId).is('deleted_at', null).neq('estado', 'cancelado');
  const [sinFee, escritos] = await Promise.all([
    enLotes(clienteIds, (ids) =>
      paginar<FilaProyectoCobro>((a, b) => base().in('cliente_id', ids).is('recurrencia_id', null).order('id').range(a, b)),
    ),
    enLotes(conCobro, async (ids) => {
      const { data, error } = await base().in('id', ids);
      throwIf(error);
      return (data ?? []) as FilaProyectoCobro[];
    }),
  ]);
  const de = new Set(clienteIds);
  return [...new Map([...sinFee, ...escritos.filter((p) => de.has(p.cliente_id))].map((p) => [p.id, p])).values()];
}

export interface TareaDeCobro {
  proyecto_id: string;
  estado_operativo: string;
  completado_at: string | null;
}
export async function tareasDeProyectos(ctx: DbCtx, proyectoIds: string[]): Promise<TareaDeCobro[]> {
  return enLotes(proyectoIds, (ids) =>
    paginar<TareaDeCobro>((a, b) =>
      ctx.db
        .from('requerimientos')
        .select('proyecto_id, estado_operativo, completado_at')
        .eq('tenant_id', ctx.tenantId)
        .is('deleted_at', null)
        .in('proyecto_id', ids)
        .order('id')
        .range(a, b),
    ),
  );
}

/** Último correo de confirmación por factura. Lee con service role: ninguna sesión puede ver esta tabla. */
export async function ultimosEnlaces(
  ctx: DbCtx,
  facturaIds: string[],
): Promise<Map<string, { enviado_at: string; respuesta: 'recibida' | 'no_corresponde' | null }>> {
  const filas = await enLotes(facturaIds, async (ids) => {
    const { data, error } = await serviceClient()
      .from('facturas_enlaces')
      .select('factura_id, enviado_at, respuesta')
      .eq('tenant_id', ctx.tenantId)
      .in('factura_id', ids);
    revisar(error);
    return data ?? [];
  });
  const out = new Map<string, { enviado_at: string; respuesta: 'recibida' | 'no_corresponde' | null }>();
  for (const f of filas.sort((a, b) => a.enviado_at.localeCompare(b.enviado_at)))
    out.set(f.factura_id, { enviado_at: f.enviado_at, respuesta: f.respuesta as 'recibida' | 'no_corresponde' | null });
  return out;
}

// ---------- Escrituras (service role, siempre con el tenant) ----------

export async function insertarContacto(ctx: DbCtx, fila: Omit<FilaInsert<'cuenta_contactos'>, 'tenant_id'>): Promise<string> {
  const { data, error } = await serviceClient()
    .from('cuenta_contactos')
    .insert({ ...fila, tenant_id: ctx.tenantId, created_by: ctx.usuarioId, updated_by: ctx.usuarioId })
    .select('id')
    .single();
  revisar(error);
  return data!.id;
}
export async function actualizarContacto(
  ctx: DbCtx,
  clienteIds: string[],
  id: string,
  patch: FilaUpdate<'cuenta_contactos'>,
): Promise<void> {
  const { data, error } = await serviceClient()
    .from('cuenta_contactos')
    .update({ ...patch, updated_by: ctx.usuarioId })
    .eq('tenant_id', ctx.tenantId)
    .in('cliente_id', clienteIds)
    .eq('id', id)
    .select('id');
  revisar(error);
  if (!data?.length) throw new DbError('Persona no encontrada', 404);
}

export async function insertarPagador(ctx: DbCtx, fila: Omit<FilaInsert<'cuenta_pagadores'>, 'tenant_id'>): Promise<string> {
  const { data, error } = await serviceClient()
    .from('cuenta_pagadores')
    .insert({ ...fila, tenant_id: ctx.tenantId, created_by: ctx.usuarioId, updated_by: ctx.usuarioId })
    .select('id')
    .single();
  // Otra persona guardó a la vez y ya creó la principal: se usa esa.
  if (error?.code === '23505' && fila.principal) {
    const previa = await serviceClient()
      .from('cuenta_pagadores')
      .select('id')
      .eq('tenant_id', ctx.tenantId)
      .eq('cliente_id', fila.cliente_id)
      .eq('principal', true)
      .single();
    revisar(previa.error);
    return previa.data!.id;
  }
  revisar(error);
  return data!.id;
}
export async function actualizarPagador(
  ctx: DbCtx,
  clienteIds: string[],
  id: string,
  patch: FilaUpdate<'cuenta_pagadores'>,
): Promise<void> {
  const { data, error } = await serviceClient()
    .from('cuenta_pagadores')
    .update({ ...patch, updated_by: ctx.usuarioId })
    .eq('tenant_id', ctx.tenantId)
    .in('cliente_id', clienteIds)
    .eq('id', id)
    .select('id');
  revisar(error);
  if (!data?.length) throw new DbError('Razón social no encontrada', 404);
}

export async function guardarPapel(ctx: DbCtx, clienteId: string, p: PapelAsignado): Promise<void> {
  const { error } = await serviceClient()
    .from('cuenta_papeles')
    .upsert(
      { ...p, tenant_id: ctx.tenantId, cliente_id: clienteId, updated_by: ctx.usuarioId },
      { onConflict: 'tenant_id,cliente_id,pagador_id,papel' },
    );
  revisar(error);
}

export async function guardarConfirmacionMapa(ctx: DbCtx, clienteId: string): Promise<void> {
  const { error } = await serviceClient()
    .from('cuenta_mapa')
    .upsert(
      { cliente_id: clienteId, tenant_id: ctx.tenantId, confirmado_at: new Date().toISOString(), confirmado_por: ctx.usuarioId },
      { onConflict: 'cliente_id' },
    );
  revisar(error);
}

export async function guardarCobros(ctx: DbCtx, filas: FilaCobro[]): Promise<void> {
  const { error } = await serviceClient()
    .from('proyectos_cobro')
    .upsert(
      filas.map((f) => ({ ...f, tenant_id: ctx.tenantId, updated_by: ctx.usuarioId })),
      { onConflict: 'proyecto_id' },
    );
  revisar(error);
}

/** Devuelve null si ya existe la factura mensual de esa razón social y ese mes. */
export async function insertarFactura(ctx: DbCtx, fila: Omit<FilaInsert<'facturas'>, 'tenant_id'>): Promise<string | null> {
  const { data, error } = await serviceClient()
    .from('facturas')
    .insert({ ...fila, tenant_id: ctx.tenantId, created_by: ctx.usuarioId, updated_by: ctx.usuarioId })
    .select('id')
    .single();
  if (error?.code === '23505') return null;
  revisar(error);
  return data!.id;
}

export async function getFactura(ctx: DbCtx, id: string): Promise<ConCliente<Factura> | null> {
  const { data, error } = await serviceClient().from('facturas').select(FACTURA).eq('tenant_id', ctx.tenantId).eq('id', id).maybeSingle();
  revisar(error);
  return data ? aFactura(data as ConCliente<Omit<Factura, 'creada_el'>> & { created_at: string }) : null;
}
export async function actualizarFactura(ctx: DbCtx, id: string, patch: FilaUpdate<'facturas'>): Promise<void> {
  const { data, error } = await serviceClient()
    .from('facturas')
    .update({ ...patch, updated_by: ctx.usuarioId })
    .eq('tenant_id', ctx.tenantId)
    .eq('id', id)
    .select('id');
  if (error?.code === '23505') throw new DbError('Ya hay una factura de ese mes para esa razón social', 409);
  revisar(error);
  if (!data?.length) throw new DbError('Factura no encontrada', 404);
}
export async function guardarMonto(ctx: DbCtx, facturaId: string, monto: number | null): Promise<void> {
  const t = serviceClient().from('facturas_montos');
  const { error } =
    monto === null
      ? await t.delete().eq('tenant_id', ctx.tenantId).eq('factura_id', facturaId)
      : await t.upsert({ factura_id: facturaId, tenant_id: ctx.tenantId, monto, updated_by: ctx.usuarioId }, { onConflict: 'factura_id' });
  revisar(error);
}

// ---------- Enlaces de confirmación ----------

export async function nombreDeContacto(ctx: DbCtx, id: string): Promise<string | null> {
  const { data, error } = await serviceClient()
    .from('cuenta_contactos')
    .select('nombre')
    .eq('tenant_id', ctx.tenantId)
    .eq('id', id)
    .maybeSingle();
  revisar(error);
  return data?.nombre ?? null;
}

export interface EnlaceFactura {
  id: string;
  tenant_id: string;
  factura_id: string;
  contacto_id: string | null;
  enviado_por: string | null;
  enviado_at: string;
  expira_at: string;
  usado_at: string | null;
  respuesta: string | null;
}
const ENLACE = 'id, tenant_id, factura_id, contacto_id, enviado_por, enviado_at, expira_at, usado_at, respuesta';

export async function insertarEnlace(ctx: DbCtx, fila: Omit<FilaInsert<'facturas_enlaces'>, 'tenant_id'>): Promise<string> {
  const { data, error } = await serviceClient()
    .from('facturas_enlaces')
    .insert({ ...fila, tenant_id: ctx.tenantId, enviado_por: ctx.usuarioId })
    .select('id')
    .single();
  revisar(error);
  return data!.id;
}
export async function ponerCorreoAlEnlace(id: string, correoId: string): Promise<void> {
  const { error } = await serviceClient().from('facturas_enlaces').update({ correo_id: correoId }).eq('id', id);
  revisar(error);
}
export async function borrarEnlace(id: string): Promise<void> {
  const { error } = await serviceClient().from('facturas_enlaces').delete().eq('id', id);
  revisar(error);
}
/** Sin sesión: la huella del enlace dice de qué factura y de qué empresa es. */
export async function enlacePorHuella(hash: string): Promise<EnlaceFactura | null> {
  const { data, error } = await serviceClient().from('facturas_enlaces').select(ENLACE).eq('token_hash', hash).maybeSingle();
  revisar(error);
  return data;
}
export async function enlacePorId(id: string): Promise<EnlaceFactura | null> {
  const { data, error } = await serviceClient().from('facturas_enlaces').select(ENLACE).eq('id', id).maybeSingle();
  revisar(error);
  return data;
}
export async function enlacePorCorreo(correoId: string): Promise<EnlaceFactura | null> {
  const { data, error } = await serviceClient().from('facturas_enlaces').select(ENLACE).eq('correo_id', correoId).maybeSingle();
  revisar(error);
  return data;
}
/** Usa el enlace una sola vez: de dos clics a la vez, solo uno lo consigue. */
export async function usarEnlace(id: string, respuesta: 'recibida' | 'no_corresponde'): Promise<boolean> {
  const { data, error } = await serviceClient()
    .from('facturas_enlaces')
    .update({ usado_at: new Date().toISOString(), respuesta })
    .eq('id', id)
    .is('usado_at', null)
    .select('id');
  revisar(error);
  return !!data?.length;
}

/** Los enlaces sin usar dejan de servir: los de una factura (menos el recién enviado) o los que tiene una persona. */
export async function cerrarEnlaces(ctx: DbCtx, de: { factura_id: string; menos?: string } | { contacto_id: string }): Promise<void> {
  const q = serviceClient()
    .from('facturas_enlaces')
    .update({ expira_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenantId)
    .is('usado_at', null);
  const { error } =
    'contacto_id' in de
      ? await q.eq('contacto_id', de.contacto_id)
      : await (de.menos ? q.eq('factura_id', de.factura_id).neq('id', de.menos) : q.eq('factura_id', de.factura_id));
  revisar(error);
}

/** No se pudo guardar la respuesta: el enlace vuelve a servir. */
export async function liberarEnlace(id: string): Promise<void> {
  const { error } = await serviceClient().from('facturas_enlaces').update({ usado_at: null, respuesta: null }).eq('id', id);
  revisar(error);
}

// ---------- Avisos ----------

/** Guarda la nota. Si además se pone en espera, al terminar vuelve a avisar. */
export async function guardarNotaAlerta(
  ctx: DbCtx,
  a: { clave: string; cliente_id: string; nota: string | null; pospuesta_hasta: string | null; nivel: number },
): Promise<void> {
  const { nivel, ...fila } = a;
  const espera = a.pospuesta_hasta ? { pospuesta_nivel: nivel, nivel_avisado: 0, avisados: [] } : { pospuesta_nivel: null };
  const { error } = await serviceClient()
    .from('cuenta_alertas')
    .upsert(
      { ...fila, ...espera, tenant_id: ctx.tenantId, anotado_por: ctx.usuarioId, updated_at: new Date().toISOString() },
      { onConflict: 'tenant_id,clave' },
    );
  revisar(error);
}

const MINUTOS_RESERVA = 15;
/**
 * Aparta el aviso de una alerta mientras se envía. De dos procesos a la vez, solo uno lo consigue; si ese se cae antes de
 * terminar, la reserva vence y la próxima revisión lo intenta otra vez.
 */
export async function reservarAviso(ctx: DbCtx, a: { clave: string; cliente_id: string; nivel: number }): Promise<boolean> {
  const t = () => serviceClient().from('cuenta_alertas');
  const alta = await t().upsert(
    { tenant_id: ctx.tenantId, clave: a.clave, cliente_id: a.cliente_id },
    { onConflict: 'tenant_id,clave', ignoreDuplicates: true },
  );
  revisar(alta.error);
  const vencida = new Date(Date.now() - MINUTOS_RESERVA * 60_000).toISOString();
  const { data, error } = await t()
    .update({ reservado_at: new Date().toISOString() })
    .eq('tenant_id', ctx.tenantId)
    .eq('clave', a.clave)
    .lt('nivel_avisado', a.nivel)
    .or(`reservado_at.is.null,reservado_at.lt.${vencida}`)
    .select('clave');
  revisar(error);
  return !!data?.length;
}
/** Cierra el aviso apartado. Si faltó alguien, anota a quién sí le llegó y queda pendiente para la próxima revisión. */
export async function cerrarAviso(ctx: DbCtx, clave: string, nivel: number, x: { completo: boolean; avisados: string[] }): Promise<void> {
  const { error } = await serviceClient()
    .from('cuenta_alertas')
    .update({
      reservado_at: null,
      ...(x.completo ? { nivel_avisado: nivel, avisado_at: new Date().toISOString(), avisados: [] } : { avisados: x.avisados }),
    })
    .eq('tenant_id', ctx.tenantId)
    .eq('clave', clave);
  revisar(error);
}
/** La causa se corrigió: si vuelve a pasar, se avisa de nuevo. */
export async function olvidarAlertas(ctx: DbCtx, claves: string[]): Promise<void> {
  await enLotes(
    claves,
    async (lote) => {
      const { error } = await serviceClient().from('cuenta_alertas').delete().eq('tenant_id', ctx.tenantId).in('clave', lote);
      revisar(error);
      return [];
    },
    50,
  );
}

/** Desde cuándo está aprobada la proforma de cada proyecto, para no cambiar esa fecha al editar otra cosa. */
export async function proformasAprobadas(ctx: DbCtx, proyectoIds: string[]): Promise<Map<string, string>> {
  const { data, error } = await serviceClient()
    .from('proyectos_cobro')
    .select('proyecto_id, proforma_aprobada_el')
    .eq('tenant_id', ctx.tenantId)
    .in('proyecto_id', proyectoIds);
  revisar(error);
  return new Map((data ?? []).flatMap((x) => (x.proforma_aprobada_el ? [[x.proyecto_id, x.proforma_aprobada_el] as const] : [])));
}
