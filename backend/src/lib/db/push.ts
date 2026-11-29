/**
 * Suscripciones a avisos push (`push_suscripciones`, migración 56) y su configuración en `tenants.config.push`.
 * La tabla no tiene políticas RLS: solo el backend la lee y escribe, con service role y filtrando por tenant.
 */
import { serviceClient, throwIf } from './client';

export interface SuscripcionPush {
  id: string;
  usuario_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  dispositivo: string | null;
  created_at: string;
  ultimo_envio: string | null;
}

export async function guardarSuscripcion(
  tenantId: string,
  usuarioId: string,
  s: { endpoint: string; p256dh: string; auth: string; dispositivo: string | null },
): Promise<void> {
  // Un dispositivo, una fila: si el mismo navegador se vuelve a suscribir (u otra persona en el mismo equipo), queda el último.
  const { error } = await serviceClient()
    .from('push_suscripciones')
    .upsert({ tenant_id: tenantId, usuario_id: usuarioId, ...s }, { onConflict: 'endpoint' });
  throwIf(error);
}

export async function borrarSuscripcion(tenantId: string, usuarioId: string, endpoint: string): Promise<void> {
  const { error } = await serviceClient()
    .from('push_suscripciones')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('usuario_id', usuarioId)
    .eq('endpoint', endpoint);
  throwIf(error);
}

/** Cuando el servicio de push dice que la dirección ya no existe (404/410): la persona desinstaló o quitó el permiso. */
export async function borrarSuscripcionVencida(id: string): Promise<void> {
  await serviceClient().from('push_suscripciones').delete().eq('id', id);
}

export async function marcarEnvio(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await serviceClient().from('push_suscripciones').update({ ultimo_envio: new Date().toISOString() }).in('id', ids);
}

export async function suscripcionesDe(tenantId: string, usuarioIds?: string[]): Promise<SuscripcionPush[]> {
  let q = serviceClient()
    .from('push_suscripciones')
    .select('id, usuario_id, endpoint, p256dh, auth, dispositivo, created_at, ultimo_envio')
    .eq('tenant_id', tenantId);
  if (usuarioIds) q = q.in('usuario_id', usuarioIds.length ? usuarioIds : ['00000000-0000-0000-0000-000000000000']);
  const { data, error } = await q;
  throwIf(error);
  return (data ?? []) as SuscripcionPush[];
}

/** Configuración de avisos del tenant: qué tipos están prendidos y el ícono de la notificación. */
export interface ConfigPush {
  tipos: Partial<Record<string, boolean>>;
  icono: string | null;
}

export async function leerConfigPush(tenantId: string): Promise<ConfigPush> {
  const { data, error } = await serviceClient().from('tenants').select('config').eq('id', tenantId).single();
  throwIf(error);
  const p = ((data as { config: Record<string, unknown> }).config?.push ?? {}) as Partial<ConfigPush>;
  return { tipos: p.tipos ?? {}, icono: p.icono ?? null };
}

/** Guarda solo la clave `push` de la configuración del tenant (lo demás, como credenciales, no se toca). */
export async function guardarConfigPush(tenantId: string, c: ConfigPush): Promise<void> {
  const db = serviceClient();
  const { data, error } = await db.from('tenants').select('config').eq('id', tenantId).single();
  throwIf(error);
  const config = { ...((data as { config: Record<string, unknown> }).config ?? {}), push: c };
  const r = await db.from('tenants').update({ config }).eq('id', tenantId);
  throwIf(r.error);
}
