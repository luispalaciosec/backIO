/** Espacio público `logos` de Supabase Storage y la dirección del logo en el cliente. Solo el servidor escribe. */
import { DbError, serviceClient, throwIf, type DbCtx } from './client';

export async function subirLogo(ruta: string, archivo: Buffer, mime: string): Promise<string> {
  const espacio = serviceClient().storage.from('logos');
  const { error } = await espacio.upload(ruta, archivo, { contentType: mime, cacheControl: '31536000' });
  if (error) throw new DbError('No se pudo guardar la imagen. Intenta de nuevo.', 502, error.message);
  return espacio.getPublicUrl(ruta).data.publicUrl;
}
export async function ponerLogo(ctx: DbCtx, clienteId: string, url: string): Promise<void> {
  const { error } = await serviceClient().from('clientes').update({ logo_url: url }).eq('tenant_id', ctx.tenantId).eq('id', clienteId);
  throwIf(error);
}
