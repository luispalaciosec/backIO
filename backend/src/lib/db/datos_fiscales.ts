/**
 * RUC de los clientes (migración 60). Vive en su propia tabla y no en `clientes`, que lee todo el equipo: así ninguna
 * consulta que traiga las columnas del cliente lo puede sacar. Lo leen solo personas de gestión.
 */
import { type DbCtx, throwIf } from './client';

/** Reemplaza el RUC del cliente. Solo el servidor puede escribir (webhook de PrometIO). */
export async function guardarRuc(ctx: DbCtx, clienteId: string, ruc: string): Promise<void> {
  const { error } = await ctx.db
    .from('clientes_datos_fiscales')
    .upsert({ cliente_id: clienteId, tenant_id: ctx.tenantId, ruc }, { onConflict: 'cliente_id' });
  throwIf(error);
}

export async function rucDeCliente(ctx: DbCtx, clienteId: string): Promise<string | null> {
  const { data, error } = await ctx.db
    .from('clientes_datos_fiscales')
    .select('ruc')
    .eq('tenant_id', ctx.tenantId)
    .eq('cliente_id', clienteId)
    .maybeSingle();
  // La tabla todavía no existe (migración 60 sin aplicar): la ficha abre sin RUC.
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null;
  throwIf(error);
  return data?.ruc ?? null;
}
