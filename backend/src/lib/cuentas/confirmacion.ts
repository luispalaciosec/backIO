/**
 * Confirmación de recibida por correo (docs/25). BackIO le escribe a quien recibe las facturas del cliente, siempre porque
 * alguien del equipo lo aprobó con un clic. El enlace es aleatorio, sirve una vez y caduca; en la base queda solo su huella.
 * Abrirlo no confirma nada: hay que pulsar el botón, porque los antivirus abren los enlaces de los correos.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Contacto, Factura } from '@backio/shared';
import { diaLocal, fechaDMA, hoyLocal, seFue, sumarDias } from '@backio/shared';
import { frontendOrigins } from '../../config/env';
import { audit } from '../db/audit';
import { DbError, serviceClient, type DbCtx } from '../db/client';
import {
  actualizarFactura,
  borrarEnlace,
  cerrarEnlaces,
  enlacePorCorreo,
  enlacePorHuella,
  enlacePorId,
  getFactura,
  insertarEnlace,
  liberarEnlace,
  nombreDeContacto,
  ponerCorreoAlEnlace,
  ultimosEnlaces,
  usarEnlace,
  type EnlaceFactura,
} from '../db/cuentas';
import { listUsuarios } from '../db/usuarios';
import { emailHabilitado, esc, sendEmail } from '../notificaciones/email';
import { avisarTrasCambio } from './avisos';
import { facturaDe } from './service';

const DIAS_ENLACE = 60;
const MINUTOS_ENTRE_ENVIOS = 10;
const huella = (token: string) => createHash('sha256').update(token).digest('hex');
/** Viaja con el correo y vuelve en el aviso de rebote: dice de qué enlace es, aunque todavía no se haya guardado su id. */
export const ETIQUETA_ENLACE = 'enlace_factura';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface CorreoConfirmacion {
  asunto: string;
  /** Lo que muestra la bandeja de entrada junto al asunto. */
  vista_previa: string;
  parrafos: string[];
  firma: string;
  pie: string;
}

/** El texto del correo. La ejecutiva ve exactamente esto antes de enviarlo. Nunca lleva el monto. */
export function textoConfirmacion(
  f: Pick<Factura, 'numero' | 'enviada_el'>,
  x: { contacto: string; razonSocial: string; firma: string; hoy: string },
): CorreoConfirmacion {
  return {
    asunto: `Factura ${f.numero} de Geeks Ecuador: ¿la recibió?`,
    vista_previa: 'Confírmenos que le llegó, o avísenos si ya no le corresponde.',
    parrafos: [
      `Hola, ${x.contacto}:`,
      `Soy ${x.firma}, de Geeks Ecuador. El ${fechaDMA(f.enviada_el!)} enviamos la factura ${f.numero} a nombre de ${x.razonSocial.replace(/\.$/, '')}. ¿Nos confirma que la recibió?`,
      'Al pulsar un botón se abre una página donde confirma su respuesta. No le pediremos claves ni datos. «Ya no me corresponde» es para avisarnos que usted ya no recibe estas facturas.',
      'Si no le llegó, responda a este correo y se la volvemos a enviar. Si sabe quién las recibe ahora, cuéntenos también por aquí.',
    ],
    firma: x.firma,
    pie: `Este enlace es personal, sirve una sola vez y caduca el ${fechaDMA(sumarDias(x.hoy, DIAS_ENLACE))}.`,
  };
}

export function htmlConfirmacion(c: CorreoConfirmacion, url: string): string {
  const p = (t: string) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#1D2939">${esc(t)}</p>`;
  const [saludo, pregunta, ...resto] = c.parrafos;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${esc(c.vista_previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td>
${p(saludo ?? '')}${p(pregunta ?? '')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px"><tr>
<td style="border-radius:6px;background:#0073EA"><a href="${esc(url)}" style="display:inline-block;padding:13px 22px;font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none">La recibí</a></td>
<td style="width:10px"></td>
<td style="border-radius:6px;border:1px solid #98A2B3"><a href="${esc(url)}?no=1" style="display:inline-block;padding:12px 18px;font-size:16px;color:#344054;text-decoration:none">Ya no me corresponde</a></td>
</tr></table>
${resto.map(p).join('')}<p style="margin:0 0 24px;font-size:16px;line-height:1.5;color:#1D2939">Saludos,<br>${esc(c.firma)}<br>Geeks Ecuador</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#667085">${esc(c.pie)}</p>
</td></tr></table></td></tr></table></body></html>`;
}

const textoPlanoConfirmacion = (c: CorreoConfirmacion, url: string) =>
  [
    ...c.parrafos.slice(0, 2),
    `La recibí: ${url}`,
    `Ya no me corresponde: ${url}?no=1`,
    ...c.parrafos.slice(2),
    `Saludos,\n${c.firma}\nGeeks Ecuador`,
    c.pie,
  ].join('\n\n');

async function preparar(ctx: DbCtx, facturaId: string, puedeTodas: boolean) {
  const { f, a } = await facturaDe(ctx, facturaId);
  const hoy = hoyLocal();
  if (!puedeTodas && !(ctx.usuarioId && a.cuenta.ejecutivas.includes(ctx.usuarioId)))
    throw new DbError('El correo al cliente lo envía la ejecutiva de la cuenta, operaciones o gerencia', 403);
  if (f.anulada_at || f.recibida_el || f.pagada_el || !f.enviada_el || !f.numero)
    throw new DbError('Solo se pide confirmación de una factura enviada y todavía sin confirmar', 409);
  const vivo = (id: string | null | undefined): Contacto | undefined => a.datos.contactos.find((c) => c.id === id && !seFue(c, hoy));
  const papel = a.datos.papeles.find((p) => p.papel === 'recibe' && p.pagador_id === f.pagador_id);
  // Si dijo que ya no le corresponde, no se le vuelve a escribir: se usa a quien recibe hoy.
  const contacto =
    (f.no_corresponde_at ? undefined : vivo(f.enviada_a)) ??
    [vivo(papel?.contacto_id), vivo(papel?.reemplazo_id)].find((c) => c && !(f.no_corresponde_at && c.id === f.enviada_a));
  if (!contacto) throw new DbError('Falta en el mapa quién recibe las facturas', 422);
  if (!contacto.correo) throw new DbError(`Falta el correo de ${contacto.nombre}`, 422);
  const usuarios = await listUsuarios(ctx);
  const ejecutiva =
    usuarios.find((u) => u.id === ctx.usuarioId && a.cuenta.ejecutivas.includes(u.id)) ??
    usuarios.find((u) => a.cuenta.ejecutivas.includes(u.id)) ??
    usuarios.find((u) => u.id === ctx.usuarioId);
  if (!ejecutiva) throw new DbError('La cuenta no tiene ejecutiva que reciba la respuesta', 422);
  const razonSocial = a.datos.pagadores.find((p) => p.id === f.pagador_id)?.nombre ?? a.cuenta.duena.nombre;
  return { f, contacto, ejecutiva, correo: textoConfirmacion(f, { contacto: contacto.nombre, razonSocial, firma: ejecutiva.nombre, hoy }) };
}

/** Lo que la ejecutiva revisa antes de enviar. */
export async function previaConfirmacion(ctx: DbCtx, facturaId: string, puedeTodas: boolean) {
  const { contacto, ejecutiva, correo } = await preparar(ctx, facturaId, puedeTodas);
  return { para: { nombre: contacto.nombre, correo: contacto.correo }, responde_a: ejecutiva.nombre, ...correo };
}

export async function enviarConfirmacion(ctx: DbCtx, facturaId: string, puedeTodas: boolean, correoVisto: string): Promise<string> {
  if (!emailHabilitado()) throw new DbError('El envío de correos no está configurado', 503);
  const { f, contacto, ejecutiva, correo } = await preparar(ctx, facturaId, puedeTodas);
  // Se envía solo a la dirección que la persona vio al aprobar.
  if (contacto.correo !== correoVisto) throw new DbError('El destinatario cambió. Revisa el correo otra vez.', 409);
  const ultimo = (await ultimosEnlaces(ctx, [f.id])).get(f.id);
  if (ultimo && !f.rebotado_at && !f.no_corresponde_at && Date.now() - Date.parse(ultimo.enviado_at) < MINUTOS_ENTRE_ENVIOS * 60_000)
    throw new DbError('Ya se envió hace unos minutos', 409);
  const base = frontendOrigins()[0];
  if (!base) throw new DbError('Falta configurar la dirección de BackIO', 500);
  const token = randomBytes(32).toString('base64url');
  const enlace = await insertarEnlace(ctx, {
    factura_id: f.id,
    contacto_id: contacto.id,
    token_hash: huella(token),
    expira_at: new Date(Date.now() + DIAS_ENLACE * 86_400_000).toISOString(),
  });
  const url = `${base}/factura/${token}`;
  // Antes de enviar: un rebote puede llegar enseguida, y limpiarlo después lo borraría.
  await actualizarFactura(ctx, f.id, { enviada_a: contacto.id, rebotado_at: null, no_corresponde_at: null });
  let id: string;
  try {
    ({ id } = await sendEmail({
      to: contacto.correo!,
      subject: correo.asunto,
      html: htmlConfirmacion(correo, url),
      text: textoPlanoConfirmacion(correo, url),
      replyTo: ejecutiva.email,
      remitente: `${ejecutiva.nombre} · Geeks`,
      etiquetas: { [ETIQUETA_ENLACE]: enlace },
    }));
  } catch (err) {
    await borrarEnlace(enlace).catch(() => undefined);
    const antes = { enviada_a: f.enviada_a, rebotado_at: f.rebotado_at, no_corresponde_at: f.no_corresponde_at };
    await actualizarFactura(ctx, f.id, antes).catch(() => undefined);
    throw new DbError('No se pudo enviar el correo. Intenta de nuevo.', 502, err instanceof Error ? err.message : undefined);
  }
  await ponerCorreoAlEnlace(enlace, id);
  // Desde ahora solo vale este: el de un correo anterior ya no confirma.
  await cerrarEnlaces(ctx, { factura_id: f.id, menos: enlace });
  await audit(ctx, {
    accion: 'enviar_confirmacion_factura',
    entidad: 'factura',
    entidad_id: f.id,
    detalle: { cliente_id: f.cliente_id, contacto_id: contacto.id },
  });
  return f.cliente_id;
}

// ---------- Página pública ----------

export interface VistaConfirmacion {
  numero: string;
  enviada_el: string;
  estado: 'pendiente' | 'recibida' | 'no_corresponde' | 'cerrada';
}
const ctxDe = (e: EnlaceFactura): DbCtx => ({ db: serviceClient(), tenantId: e.tenant_id, usuarioId: null, origen: 'portal' });

async function abrir(token: string): Promise<{ e: EnlaceFactura; f: Factura & { cliente_id: string } } | null> {
  if (!TOKEN.test(token)) return null;
  const e = await enlacePorHuella(huella(token));
  if (!e || Date.parse(e.expira_at) <= Date.now()) return null;
  const f = await getFactura(ctxDe(e), e.factura_id);
  return f?.numero && f.enviada_el ? { e, f } : null;
}

/** Solo número y fecha de envío: ni monto, ni nombre del cliente, ni datos de la persona. */
export async function verConfirmacion(token: string): Promise<VistaConfirmacion | null> {
  const x = await abrir(token);
  if (!x) return null;
  const { e, f } = x;
  const estado = e.respuesta
    ? (e.respuesta as 'recibida' | 'no_corresponde')
    : f.anulada_at
      ? 'cerrada'
      : f.recibida_el || f.pagada_el
        ? 'recibida'
        : 'pendiente';
  return { numero: f.numero!, enviada_el: diaLocal(f.enviada_el!), estado };
}

export async function responderConfirmacion(token: string, respuesta: 'recibida' | 'no_corresponde'): Promise<VistaConfirmacion | null> {
  const vista = await verConfirmacion(token);
  const x = vista && (await abrir(token));
  if (!x || vista.estado !== 'pendiente') return vista;
  const { e, f } = x;
  // Dos clics a la vez: el segundo ve la respuesta del primero.
  if (!(await usarEnlace(e.id, respuesta))) return verConfirmacion(token);
  const ctx = ctxDe(e);
  try {
    if (respuesta === 'recibida') {
      await actualizarFactura(ctx, f.id, {
        recibida_el: hoyLocal(),
        recibida_medio: 'correo_backio',
        recibida_confirmo: e.contacto_id ? await nombreDeContacto(ctx, e.contacto_id) : null,
        no_corresponde_at: null,
        rebotado_at: null,
      });
      // Si después se reenvió a otra persona, el «ya no me corresponde» de la anterior no cambia nada.
    } else if (!f.enviada_a || f.enviada_a === e.contacto_id)
      await actualizarFactura(ctx, f.id, { no_corresponde_at: new Date().toISOString() });
  } catch (err) {
    await liberarEnlace(e.id).catch(() => undefined);
    throw err;
  }
  await audit(ctx, {
    accion: `cliente_factura_${respuesta}`,
    entidad: 'factura',
    entidad_id: f.id,
    detalle: { cliente_id: f.cliente_id, contacto_id: e.contacto_id },
  });
  avisarTrasCambio(ctx, f.cliente_id);
  return { ...vista, estado: respuesta };
}

/** Rebotó el correo de confirmación. Los demás correos de BackIO no tienen enlace y se ignoran. */
export async function registrarRebote(correoId: string, enlaceId?: string): Promise<boolean> {
  const e = (enlaceId && (await enlacePorId(enlaceId))) || (await enlacePorCorreo(correoId));
  if (!e || e.usado_at) return false;
  const ctx = ctxDe(e);
  const f = await getFactura(ctx, e.factura_id);
  if (!f || f.recibida_el || f.pagada_el || f.anulada_at || f.rebotado_at || (f.enviada_a && f.enviada_a !== e.contacto_id)) return false;
  await actualizarFactura(ctx, f.id, { rebotado_at: new Date().toISOString() });
  await audit(ctx, {
    accion: 'confirmacion_rebotada',
    entidad: 'factura',
    entidad_id: f.id,
    detalle: { cliente_id: f.cliente_id, contacto_id: e.contacto_id },
  });
  avisarTrasCambio(ctx, f.cliente_id);
  return true;
}
