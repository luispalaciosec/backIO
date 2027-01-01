/**
 * Logo de un cliente (docs/26): se sube al espacio público `logos` (migración 62). El tipo sale del contenido del archivo, no de
 * su nombre ni de lo que diga el navegador. SVG no: puede llevar código y los correos no lo muestran.
 */
import { randomUUID } from 'node:crypto';
import { DbError, type DbCtx } from './db/client';
import { ponerLogo, subirLogo } from './db/logos';
import { audit } from './db/audit';

export const MAX_LOGO = 1024 * 1024;
const TIPOS = [
  {
    ext: 'png',
    mime: 'image/png',
    es: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  { ext: 'jpg', mime: 'image/jpeg', es: (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'webp',
    mime: 'image/webp',
    es: (b: Buffer) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
] as const;

export async function guardarLogo(ctx: DbCtx, clienteId: string, archivo: Buffer): Promise<string> {
  if (archivo.length > MAX_LOGO) throw new DbError('La imagen es demasiado grande (máximo 1 MB)', 413);
  const tipo = TIPOS.find((t) => t.es(archivo));
  if (!tipo) throw new DbError('Sube el logo en PNG, JPG o WebP', 422);
  // Nombre nuevo cada vez: el anterior puede estar en correos ya enviados y no debe cambiar ahí.
  const url = await subirLogo(`${ctx.tenantId}/${clienteId}/${randomUUID()}.${tipo.ext}`, archivo, tipo.mime);
  await ponerLogo(ctx, clienteId, url);
  await audit(ctx, { accion: 'subir_logo', entidad: 'cliente', entidad_id: clienteId, detalle: { tipo: tipo.ext } });
  return url;
}
