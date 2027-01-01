/**
 * Novedades para el cliente (migración 62, docs/26). Se lee y se escribe con service role filtrando siempre por tenant: las
 * rutas ya comprobaron quién pide, y la página del cliente no tiene sesión.
 */
import type { ContenidoNovedad, EstadoEnvio, FrecuenciaNovedades, LineaNovedad, TareaNovedad } from '@backio/shared';
import { DbError, serviceClient, throwIf, type DbCtx, type FilaInsert, type FilaUpdate } from './client';
import { enLotes, paginar } from './paginar';

/** La migración 62 todavía no está aplicada. */
export class NovedadesSinMigrar extends DbError {
  readonly codigo = 'novedades_sin_migrar';
  constructor() {
    super('Las novedades para el cliente todavía no están activas: falta aplicar la migración 62.', 503);
  }
}
type ErrorPg = { message: string; code?: string; details?: string } | null;
function revisar(error: ErrorPg): void {
  if (error?.code === 'PGRST205' || error?.code === '42P01') throw new NovedadesSinMigrar();
  throwIf(error);
}

export interface FilaConfig {
  cliente_id: string;
  activa: boolean;
  frecuencia: FrecuenciaNovedades;
}
export interface FilaLinea extends LineaNovedad {
  id: string;
  novedad_id: string;
  revisar: string | null;
  orden: number;
}
export interface FilaNovedad {
  id: string;
  tenant_id: string;
  cliente_id: string;
  periodo: string;
  estado: 'borrador' | 'enviada' | 'omitida';
  asunto: string;
  nota: string;
  redactada: boolean;
  motivo_omision: string | null;
  contenido: ContenidoNovedad | null;
  /** A quiénes se aprobó enviarlo. */
  destinatarios: string[];
  cerrada_por: string | null;
  cerrada_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface FilaEnvio {
  id: string;
  novedad_id: string;
  contacto_id: string;
  estado: EstadoEnvio;
  tomado_at: string;
}
const NOVEDAD =
  'id, tenant_id, cliente_id, periodo, estado, asunto, nota, redactada, motivo_omision, contenido, destinatarios, cerrada_por, cerrada_at, created_at, updated_at';
const LINEA = 'id, novedad_id, proyecto_id, seccion, requerimiento_ids, frase, fecha, incluida, revisar, orden';
const ENVIO = 'id, novedad_id, contacto_id, estado, tomado_at';
const TAREA = 'id, proyecto_id, estado_operativo, estado_aprobacion, fecha_entrega, completado_at, entregado_el, ultima_actualizacion';

// ---------- Configuración ----------

export async function leerConfigs(ctx: DbCtx, clienteId?: string): Promise<FilaConfig[]> {
  let q = serviceClient().from('novedades_cuenta').select('cliente_id, activa, frecuencia').eq('tenant_id', ctx.tenantId);
  if (clienteId) q = q.eq('cliente_id', clienteId);
  const { data, error } = await q;
  revisar(error);
  return (data ?? []) as FilaConfig[];
}
export async function guardarConfig(ctx: DbCtx, c: FilaConfig): Promise<void> {
  const { error } = await serviceClient()
    .from('novedades_cuenta')
    .upsert({ ...c, tenant_id: ctx.tenantId, updated_by: ctx.usuarioId }, { onConflict: 'cliente_id' });
  revisar(error);
}

// ---------- Novedades ----------

/** Las más recientes de una empresa, con sus líneas. */
export async function leerNovedades(ctx: DbCtx, clienteId: string, max = 12): Promise<(FilaNovedad & { lineas: FilaLinea[] })[]> {
  const { data, error } = await serviceClient()
    .from('novedades')
    .select(NOVEDAD)
    .eq('tenant_id', ctx.tenantId)
    .eq('cliente_id', clienteId)
    .order('periodo', { ascending: false })
    .limit(max);
  revisar(error);
  const filas = (data ?? []) as FilaNovedad[];
  const lineas = await enLotes(
    filas.map((n) => n.id),
    (ids) =>
      paginar<FilaLinea>(async (a, b) => {
        const r = await serviceClient()
          .from('novedades_lineas')
          .select(LINEA)
          .eq('tenant_id', ctx.tenantId)
          .in('novedad_id', ids)
          .order('orden')
          .order('id')
          .range(a, b);
        revisar(r.error);
        return r as { data: FilaLinea[] | null; error: null };
      }),
  );
  return filas.map((n) => ({ ...n, lineas: lineas.filter((l) => l.novedad_id === n.id) }));
}
export async function getNovedad(ctx: DbCtx, id: string): Promise<FilaNovedad | null> {
  const { data, error } = await serviceClient().from('novedades').select(NOVEDAD).eq('tenant_id', ctx.tenantId).eq('id', id).maybeSingle();
  revisar(error);
  return data as FilaNovedad | null;
}
/** Borradores sin enviar, de todas las empresas. */
export async function leerBorradores(ctx: DbCtx): Promise<Pick<FilaNovedad, 'id' | 'cliente_id' | 'periodo'>[]> {
  const { data, error } = await serviceClient()
    .from('novedades')
    .select('id, cliente_id, periodo')
    .eq('tenant_id', ctx.tenantId)
    .eq('estado', 'borrador');
  revisar(error);
  return data ?? [];
}

/** null si ya hay novedades de esa semana (dos personas, o la tarea programada y una persona, a la vez). */
export async function insertarBorrador(
  ctx: DbCtx,
  n: Pick<FilaInsert<'novedades'>, 'cliente_id' | 'periodo' | 'asunto' | 'redactada'>,
  lineas: Omit<FilaInsert<'novedades_lineas'>, 'tenant_id' | 'novedad_id'>[],
): Promise<string | null> {
  const db = serviceClient();
  const { data, error } = await db
    .from('novedades')
    .insert({ ...n, tenant_id: ctx.tenantId, created_by: ctx.usuarioId })
    .select('id')
    .single();
  if (error?.code === '23505') return null;
  revisar(error);
  const id = data!.id;
  if (lineas.length) {
    const r = await db.from('novedades_lineas').insert(lineas.map((l) => ({ ...l, tenant_id: ctx.tenantId, novedad_id: id })));
    if (r.error) {
      await db.from('novedades').delete().eq('tenant_id', ctx.tenantId).eq('id', id);
      revisar(r.error);
    }
  }
  return id;
}
/** Un borrador que nunca se envió se descarta al llegar el de otra semana, o al rehacerlo. */
export async function borrarBorradores(ctx: DbCtx, ids: string[]): Promise<void> {
  const { error } = await serviceClient().from('novedades').delete().eq('tenant_id', ctx.tenantId).in('id', ids).eq('estado', 'borrador');
  revisar(error);
}
/**
 * Solo mientras siga en borrador: de dos aprobaciones a la vez, una sola lo consigue. Con `visto`, solo si nadie cambió nada
 * desde esa hora (la base la mueve también cuando cambia una línea).
 */
export async function actualizarBorrador(ctx: DbCtx, id: string, patch: FilaUpdate<'novedades'>, visto?: string): Promise<boolean> {
  let q = serviceClient().from('novedades').update(patch).eq('tenant_id', ctx.tenantId).eq('id', id).eq('estado', 'borrador');
  if (visto) q = q.eq('updated_at', visto);
  const { data, error } = await q.select('id');
  revisar(error);
  return !!data?.length;
}
export async function actualizarLinea(ctx: DbCtx, novedadId: string, id: string, patch: FilaUpdate<'novedades_lineas'>): Promise<void> {
  const { error } = await serviceClient()
    .from('novedades_lineas')
    .update(patch)
    .eq('tenant_id', ctx.tenantId)
    .eq('novedad_id', novedadId)
    .eq('id', id);
  if (error?.code === '23514') throw new DbError('Estas novedades ya se cerraron', 409);
  revisar(error);
}

// ---------- Tareas y proyectos ----------

/** Proyectos vigentes de la empresa. */
export async function proyectosDe(ctx: DbCtx, clienteIds: string[]): Promise<{ id: string; nombre: string }[]> {
  return enLotes(clienteIds, (ids) =>
    paginar<{ id: string; nombre: string }>(async (a, b) => {
      const r = await serviceClient()
        .from('proyectos')
        .select('id, nombre')
        .eq('tenant_id', ctx.tenantId)
        .in('cliente_id', ids)
        .is('deleted_at', null)
        .order('id')
        .range(a, b);
      throwIf(r.error);
      return r;
    }),
  );
}
export type TareaConTitulo = TareaNovedad & {
  titulo_interno: string;
  piezas: number;
  tipos_pieza?: { nombre: string } | null;
};
/** Para el borrador: lo abierto y lo terminado desde el último envío. Con título: no sale de gestión ni de la IA. */
export async function tareasParaBorrador(ctx: DbCtx, proyectoIds: string[], desde: string): Promise<TareaConTitulo[]> {
  const base = (ids: string[]) =>
    serviceClient()
      .from('requerimientos')
      .select(`${TAREA}, titulo_interno, piezas, tipos_pieza(nombre)`)
      .eq('tenant_id', ctx.tenantId)
      .in('proyecto_id', ids)
      .is('deleted_at', null);
  const leer = (filtro: (ids: string[]) => ReturnType<typeof base>) =>
    enLotes(proyectoIds, (ids) =>
      paginar<TareaConTitulo>(async (a, b) => {
        const r = await filtro(ids).order('id').range(a, b);
        throwIf(r.error);
        return r as { data: TareaConTitulo[] | null; error: null };
      }),
    );
  const [abiertas, hechas] = await Promise.all([
    leer((ids) => base(ids).in('estado_operativo', ['backlog', 'priorizado', 'en_ejecucion', 'en_revision', 'reprogramado', 'bloqueado'])),
    leer((ids) => base(ids).eq('estado_operativo', 'completado').gte('completado_at', desde)),
  ]);
  return [...abiertas, ...hechas];
}
/** Para lo que sale al cliente: cómo van hoy, sin título. */
export async function tareasPorId(ctx: DbCtx, ids: string[]): Promise<TareaNovedad[]> {
  return enLotes([...new Set(ids)], async (xs) => {
    const { data, error } = await serviceClient()
      .from('requerimientos')
      .select(TAREA)
      .eq('tenant_id', ctx.tenantId)
      .in('id', xs)
      .is('deleted_at', null);
    throwIf(error);
    return (data ?? []) as TareaNovedad[];
  });
}
export async function titulosPorId(ctx: DbCtx, ids: string[]): Promise<Map<string, string>> {
  const filas = await enLotes([...new Set(ids)], async (xs) => {
    const { data, error } = await serviceClient()
      .from('requerimientos')
      .select('id, titulo_interno')
      .eq('tenant_id', ctx.tenantId)
      .in('id', xs);
    throwIf(error);
    return data ?? [];
  });
  return new Map(filas.map((f) => [f.id, f.titulo_interno]));
}

// ---------- Envíos ----------

export async function insertarEnvios(ctx: DbCtx, novedadId: string, contactoIds: string[]): Promise<FilaEnvio[]> {
  const { data, error } = await serviceClient()
    .from('novedades_envios')
    .insert(contactoIds.map((contacto_id) => ({ tenant_id: ctx.tenantId, novedad_id: novedadId, contacto_id })))
    .select(ENVIO);
  revisar(error);
  return (data ?? []) as FilaEnvio[];
}
/** Un envío que no se alcanzó a anotar al aprobar. null si ya existe. */
export async function crearEnvio(ctx: DbCtx, novedadId: string, contactoId: string): Promise<string | null> {
  const { data, error } = await serviceClient()
    .from('novedades_envios')
    .insert({ tenant_id: ctx.tenantId, novedad_id: novedadId, contacto_id: contactoId })
    .select('id')
    .single();
  if (error?.code === '23505') return null;
  revisar(error);
  return data!.id;
}
export async function leerEnvios(ctx: DbCtx, novedadIds: string[]): Promise<FilaEnvio[]> {
  return enLotes(novedadIds, async (ids) => {
    const { data, error } = await serviceClient()
      .from('novedades_envios')
      .select(ENVIO)
      .eq('tenant_id', ctx.tenantId)
      .in('novedad_id', ids);
    revisar(error);
    return (data ?? []) as FilaEnvio[];
  });
}
/** Con `si`, solo cuando sigue en ese estado. */
export async function actualizarEnvio(id: string, patch: FilaUpdate<'novedades_envios'>, si?: EstadoEnvio): Promise<void> {
  const q = serviceClient().from('novedades_envios').update(patch).eq('id', id);
  const { error } = await (si ? q.eq('estado', si) : q);
  revisar(error);
}
/** Toma un envío que falló, o que quedó a medias hace rato. Dos reintentos a la vez: uno solo lo consigue. */
export async function tomarEnvio(ctx: DbCtx, novedadId: string, contactoId: string, antesDe: string): Promise<string | null> {
  const { data, error } = await serviceClient()
    .from('novedades_envios')
    .update({ estado: 'enviando', tomado_at: new Date().toISOString(), correo_id: null })
    .eq('tenant_id', ctx.tenantId)
    .eq('novedad_id', novedadId)
    .eq('contacto_id', contactoId)
    .lt('tomado_at', antesDe)
    .in('estado', ['fallo', 'enviando', 'rebotado'])
    .select('id');
  revisar(error);
  return data?.[0]?.id ?? null;
}
export interface EnvioRebotado {
  id: string;
  tenant_id: string;
  novedad_id: string;
  contacto_id: string;
  estado: string;
  correo_id: string | null;
}
export async function envioParaRebote(x: { id?: string; correoId: string }): Promise<EnvioRebotado | null> {
  const q = serviceClient().from('novedades_envios').select('id, tenant_id, novedad_id, contacto_id, estado, correo_id');
  const { data, error } = await (x.id ? q.eq('id', x.id) : q.eq('correo_id', x.correoId)).maybeSingle();
  revisar(error);
  return data;
}

// ---------- Enlaces personales ----------

export interface EnlaceNovedades {
  id: string;
  tenant_id: string;
  cliente_id: string;
  contacto_id: string;
  expira_at: string;
}
export async function insertarEnlaceNovedades(
  ctx: DbCtx,
  e: { cliente_id: string; contacto_id: string; token_hash: string; expira_at: string },
): Promise<void> {
  const { error } = await serviceClient()
    .from('novedades_enlaces')
    .insert({ ...e, tenant_id: ctx.tenantId, created_by: ctx.usuarioId });
  revisar(error);
}
/** Sin sesión: la huella dice de qué empresa y de qué persona es. */
export async function enlaceNovedadesPorHuella(hash: string): Promise<EnlaceNovedades | null> {
  const { data, error } = await serviceClient()
    .from('novedades_enlaces')
    .select('id, tenant_id, cliente_id, contacto_id, expira_at')
    .eq('token_hash', hash)
    .maybeSingle();
  revisar(error);
  return data;
}
export async function marcarVisto(id: string): Promise<void> {
  const { error } = await serviceClient().from('novedades_enlaces').update({ visto_at: new Date().toISOString() }).eq('id', id);
  revisar(error);
}
/** Última vez que cada persona abrió la página. */
export async function vistasDe(ctx: DbCtx, clienteId: string): Promise<Map<string, string>> {
  const { data, error } = await serviceClient()
    .from('novedades_enlaces')
    .select('contacto_id, visto_at')
    .eq('tenant_id', ctx.tenantId)
    .eq('cliente_id', clienteId)
    .not('visto_at', 'is', null);
  revisar(error);
  const out = new Map<string, string>();
  for (const f of data ?? []) if (f.visto_at && f.visto_at > (out.get(f.contacto_id) ?? '')) out.set(f.contacto_id, f.visto_at);
  return out;
}
