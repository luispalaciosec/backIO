import { enCache } from './cache';
import { serviceClient, throwIf } from './client';

/** Feriados del tenant (YYYY-MM-DD). Viven en `tenants.config.feriados` y se editan en Admin → Feriados. */
export async function leerFeriados(tenantId: string): Promise<string[]> {
  return enCache(tenantId, 'feriados', ['tenants'], async () => {
    const { data, error } = await serviceClient().from('tenants').select('config').eq('id', tenantId).single();
    throwIf(error);
    const f = ((data as { config: Record<string, unknown> | null }).config ?? {}).feriados;
    return Array.isArray(f) ? f.filter((d): d is string => typeof d === 'string') : [];
  });
}

/** Guarda solo la clave `feriados` de la configuración (lo demás, como credenciales, no se toca). */
export async function guardarFeriados(tenantId: string, dias: string[]): Promise<void> {
  const db = serviceClient();
  const { data, error } = await db.from('tenants').select('config').eq('id', tenantId).single();
  throwIf(error);
  const config = { ...((data as { config: Record<string, unknown> | null }).config ?? {}), feriados: dias };
  const r = await db.from('tenants').update({ config }).eq('id', tenantId);
  throwIf(r.error);
}
