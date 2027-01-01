/**
 * Aprobar y enviar las novedades (docs/26). ZONA DE REVISIÓN: junto con pagina.ts es la salida hacia el cliente. Lo que se
 * envía sale de contenidoNovedad() y es exactamente lo que la persona vio: si algo cambió desde entonces, se vuelve a mostrar.
 */
import { createHash, randomBytes } from 'node:crypto';
import { hoyLocal, revisarTexto, type Contacto, type ContenidoNovedad, type PreviaNovedades, type Usuario } from '@backio/shared';
import { frontendOrigins } from '../../config/env';
import { audit } from '../db/audit';
import { DbError, type DbCtx } from '../db/client';
import { actualizarContacto } from '../db/cuentas';
import {
  actualizarBorrador,
  actualizarEnvio,
  crearEnvio,
  envioParaRebote,
  getNovedad,
  insertarEnlaceNovedades,
  insertarEnvios,
  leerConfigs,
  proyectosDe,
  tareasPorId,
  tomarEnvio,
} from '../db/novedades';
import { listUsuarios } from '../db/usuarios';
import { log } from '../logger';
import { notificar } from '../notificaciones';
import { emailHabilitado, sendEmail } from '../notificaciones/email';
import { contenidoNovedad } from '../visibility';
import { asuntoPorDefecto, htmlNovedades, textoNovedades, type CorreoNovedades } from './correo';
import {
  MINUTOS_REINTENTO,
  abrirBorrador,
  conServicio,
  cuentaNovedades,
  exigirAprobador,
  nombreVisible,
  recibe,
  revisarNota,
  vocabulario,
  type CuentaNovedades,
} from './service';

export const DIAS_ENLACE = 90;
/** Viaja con el correo y vuelve en el aviso de rebote. */
export const ETIQUETA_NOVEDAD = 'novedad_envio';
export const huellaToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function baseWeb(): string {
  const base = frontendOrigins()[0];
  if (!base) throw new DbError('Falta configurar la dirección de BackIO', 500);
  return base;
}
/** Quien firma y recibe las respuestas: la ejecutiva de la cuenta; si no tiene, quien aprueba. */
export function quienFirma(usuarios: Usuario[], ejecutivas: string[], aprueba: string | null): Usuario | undefined {
  const suyas = usuarios.filter((u) => u.activo && ejecutivas.includes(u.id));
  return suyas.find((u) => u.id === aprueba) ?? suyas[0] ?? usuarios.find((u) => u.id === aprueba);
}
const primerNombre = (n: string) => n.trim().split(/\s+/)[0]!;

function armarCorreo(x: CuentaNovedades, d: { asunto: string; contenido: ContenidoNovedad; firma: string }, c: Contacto): CorreoNovedades {
  return {
    asunto: d.asunto,
    saludo: `Hola, ${primerNombre(c.nombre)}:`,
    contenido: d.contenido,
    empresa: { nombre: nombreVisible(x.cuenta.duena), logo_url: x.cuenta.duena.logo_url },
    firma: d.firma,
    base: baseWeb(),
  };
}

async function preparar(ctx: DbCtx, clienteId: string, id: string, puedeTodas: boolean) {
  const x = await abrirBorrador(ctx, clienteId, id, puedeTodas);
  const [[config], proyectos, usuarios] = await Promise.all([
    leerConfigs(ctx, x.cuenta.duena.id),
    proyectosDe(ctx, x.cuenta.ids),
    listUsuarios(ctx),
  ]);
  if (!config?.activa || !x.cuenta.activa) throw new DbError('Las novedades de este cliente están apagadas', 409);
  const hoy = hoyLocal();
  const contenido = contenidoNovedad(x.n, {
    tareas: await tareasPorId(
      ctx,
      x.n.lineas.filter((l) => l.incluida).flatMap((l) => l.requerimiento_ids),
    ),
    proyectos: new Map(proyectos.map((p) => [p.id, p.nombre])),
    hoy,
  });
  const firma = quienFirma(usuarios, x.cuenta.ejecutivas, ctx.usuarioId);
  if (!firma) throw new DbError('La cuenta no tiene ejecutiva que reciba la respuesta', 422);
  const para = x.contactos.filter((c) => recibe(c, hoy) && !!c.correo);
  const asunto = x.n.asunto || asuntoPorDefecto(contenido);
  const voc = await vocabulario(ctx, x.cuenta, proyectos);
  const problemas = [
    ...(contenido.lineas.length ? [] : ['No hay ninguna línea para enviar']),
    ...(para.length ? [] : ['Nadie tiene marcado que recibe novedades']),
    ...revisarTexto(asunto, voc).map((p) => `Asunto: ${p}`),
    ...revisarNota(contenido.nota, voc).map((p) => `Mensaje: ${p}`),
    ...contenido.lineas.flatMap((l) => revisarTexto(l.frase, voc).map((p) => `«${l.frase}»: ${p}`)),
  ];
  const huella = createHash('sha256')
    .update(JSON.stringify([asunto, contenido, para.map((c) => [c.id, c.correo]), firma.id]))
    .digest('hex');
  return { x, contenido, asunto, firma, para, problemas, huella };
}

/** Lo que la ejecutiva revisa antes de enviar: el correo tal como llegará a la primera persona. */
export async function previaNovedades(ctxPedido: DbCtx, clienteId: string, id: string, puedeTodas: boolean): Promise<PreviaNovedades> {
  const p = await preparar(conServicio(ctxPedido), clienteId, id, puedeTodas);
  const [c] = p.para;
  return {
    asunto: p.asunto,
    para: p.para.map((y) => ({ nombre: y.nombre, correo: y.correo! })),
    responde_a: p.firma.nombre,
    problemas: p.problemas,
    huella: p.huella,
    html: c ? htmlNovedades(armarCorreo(p.x, { asunto: p.asunto, contenido: p.contenido, firma: p.firma.nombre }, c), '#') : null,
  };
}

async function nuevoEnlace(ctx: DbCtx, clienteId: string, contactoId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await insertarEnlaceNovedades(ctx, {
    cliente_id: clienteId,
    contacto_id: contactoId,
    token_hash: huellaToken(token),
    expira_at: new Date(Date.now() + DIAS_ENLACE * 86_400_000).toISOString(),
  });
  return `${baseWeb()}/n/${token}`;
}

/** Un correo a una persona. Nunca lanza: el resultado queda en su envío y se puede reintentar. */
async function enviarA(
  ctx: DbCtx,
  envioId: string,
  c: Contacto,
  x: CuentaNovedades,
  d: { asunto: string; contenido: ContenidoNovedad; firma: Usuario },
): Promise<boolean> {
  let correoId: string;
  try {
    const url = await nuevoEnlace(ctx, x.cuenta.duena.id, c.id);
    const correo = armarCorreo(x, { ...d, firma: d.firma.nombre }, c);
    ({ id: correoId } = await sendEmail({
      to: c.correo!,
      subject: d.asunto,
      html: htmlNovedades(correo, url),
      text: textoNovedades(correo, url),
      replyTo: d.firma.email,
      remitente: `${d.firma.nombre} · Geeks`,
      etiquetas: { [ETIQUETA_NOVEDAD]: envioId },
      baja: `${url}?baja=1`,
    }));
  } catch (err) {
    log.error('[novedades] correo sin enviar', envioId, err instanceof Error ? err.message : String(err));
    // El enlace no se borra: si se cortó la conexión, el correo pudo haber salido. Si no salió, nadie tiene ese enlace.
    await actualizarEnvio(envioId, { estado: 'fallo' }, 'enviando').catch(() => undefined);
    return false;
  }
  // Ya salió: que falle anotarlo no lo convierte en un correo sin enviar. Un rebote puede llegar antes que esto y no se pisa.
  const anotar = () => actualizarEnvio(envioId, { estado: 'enviado', correo_id: correoId }, 'enviando');
  await anotar()
    .catch(anotar)
    .catch((err: unknown) => log.error('[novedades] enviado sin anotar', envioId, err instanceof Error ? err.message : String(err)));
  return true;
}

/** Aprobar es publicar: la página cambia y sale un correo por persona. */
export async function aprobarYEnviar(
  ctxPedido: DbCtx,
  clienteId: string,
  id: string,
  puedeTodas: boolean,
  huellaVista: string,
): Promise<{ enviados: number; fallidos: number }> {
  if (!emailHabilitado()) throw new DbError('El envío de correos no está configurado', 503);
  const ctx = conServicio(ctxPedido);
  const { x, contenido, asunto, firma, para, problemas, huella } = await preparar(ctx, clienteId, id, puedeTodas);
  if (huella !== huellaVista) throw new DbError('Algo cambió desde que lo revisaste. Mira el correo otra vez.', 409);
  if (problemas.length) throw new DbError(problemas[0]!, 422);
  const cierre = {
    estado: 'enviada',
    asunto,
    contenido,
    destinatarios: para.map((c) => c.id),
    cerrada_por: ctx.usuarioId,
    cerrada_at: new Date().toISOString(),
  };
  if (!(await actualizarBorrador(ctx, id, cierre, x.n.updated_at)))
    throw new DbError('Alguien más cambió o envió estas novedades. Vuelve a abrirlas.', 409);
  await audit(ctx, {
    accion: 'enviar_novedades',
    entidad: 'cliente',
    entidad_id: x.cuenta.duena.id,
    detalle: { novedad_id: id, contactos: para.map((c) => c.id), lineas: contenido.lineas.length },
  });
  const envios = await insertarEnvios(
    ctx,
    id,
    para.map((c) => c.id),
  ).catch((err: unknown) => {
    // Ya está aprobado: quedan como «no salió» y se reintentan persona por persona.
    log.error('[novedades] envíos sin anotar', id, err instanceof Error ? err.message : String(err));
    return [];
  });
  let enviados = 0;
  for (const c of para) {
    const e = envios.find((y) => y.contacto_id === c.id);
    if (e && (await enviarA(ctx, e.id, c, x, { asunto, contenido, firma }))) enviados += 1;
  }
  return { enviados, fallidos: para.length - enviados };
}

/** Reenvía a una persona lo mismo que se aprobó. */
export async function reintentar(ctxPedido: DbCtx, clienteId: string, id: string, contactoId: string, puedeTodas: boolean): Promise<void> {
  if (!emailHabilitado()) throw new DbError('El envío de correos no está configurado', 503);
  const ctx = conServicio(ctxPedido);
  const x = await cuentaNovedades(ctx, clienteId);
  exigirAprobador(ctx, x.cuenta, puedeTodas);
  const n = await getNovedad(ctx, id);
  if (!n || n.cliente_id !== x.cuenta.duena.id || n.estado !== 'enviada' || !n.contenido)
    throw new DbError('Novedades no encontradas', 404);
  const [[config], proyectos, usuarios] = await Promise.all([
    leerConfigs(ctx, x.cuenta.duena.id),
    proyectosDe(ctx, x.cuenta.ids),
    listUsuarios(ctx),
  ]);
  if (!config?.activa || !x.cuenta.activa) throw new DbError('Las novedades de este cliente están apagadas', 409);
  const suyos = new Set(proyectos.map((p) => p.id));
  if (n.contenido.lineas.some((l) => !suyos.has(l.proyecto_id)))
    throw new DbError('Un proyecto de ese correo ya no está en esta empresa. Cuéntale lo demás en las próximas novedades.', 409);
  const c = x.contactos.find((y) => y.id === contactoId);
  if (!c || !recibe(c) || !c.correo) throw new DbError('Esta persona ya no recibe novedades. Márcala otra vez para enviárselas.', 422);
  const firma = quienFirma(usuarios, x.cuenta.ejecutivas, ctx.usuarioId);
  if (!firma) throw new DbError('La cuenta no tiene ejecutiva que reciba la respuesta', 422);
  const antesDe = Date.now() - MINUTOS_REINTENTO * 60_000;
  const sinAnotar = n.destinatarios.includes(contactoId) && Date.parse(n.cerrada_at ?? '') < antesDe;
  const envio =
    (await tomarEnvio(ctx, id, contactoId, new Date(antesDe).toISOString())) ?? (sinAnotar ? await crearEnvio(ctx, id, contactoId) : null);
  if (!envio) throw new DbError('Ya se le envió, o el envío está en curso. Espera unos minutos.', 409);
  if (!(await enviarA(ctx, envio, c, x, { asunto: n.asunto, contenido: n.contenido, firma })))
    throw new DbError('No se pudo enviar el correo. Intenta de nuevo en unos minutos.', 502);
}

/** Un enlace nuevo para mandárselo por otro medio. Los anteriores siguen sirviendo hasta caducar. */
export async function copiarEnlace(ctxPedido: DbCtx, clienteId: string, contactoId: string, puedeTodas: boolean): Promise<string> {
  const ctx = conServicio(ctxPedido);
  const x = await cuentaNovedades(ctx, clienteId);
  exigirAprobador(ctx, x.cuenta, puedeTodas);
  const [config] = await leerConfigs(ctx, x.cuenta.duena.id);
  if (!config?.activa || !x.cuenta.activa) throw new DbError('Las novedades de este cliente están apagadas', 409);
  const c = x.contactos.find((y) => y.id === contactoId);
  if (!c || !recibe(c)) throw new DbError('Marca primero que esta persona recibe novedades', 422);
  const url = await nuevoEnlace(ctx, x.cuenta.duena.id, c.id);
  await audit(ctx, {
    accion: 'copiar_enlace_novedades',
    entidad: 'cuenta_contacto',
    entidad_id: c.id,
    detalle: { cliente_id: x.cuenta.duena.id },
  });
  return url;
}

/** Rebotó: no se le vuelve a escribir hasta que alguien corrija el correo y la marque de nuevo. */
export async function registrarReboteNovedad(correoId: string, envioId?: string): Promise<boolean> {
  const e = (envioId && (await envioParaRebote({ id: envioId, correoId }))) || (await envioParaRebote({ correoId }));
  // Otro id: es el aviso repetido de un correo anterior, no de este envío.
  if (!e || e.estado === 'rebotado' || (e.correo_id && e.correo_id !== correoId)) return false;
  const ctx = conServicio({ tenantId: e.tenant_id, usuarioId: null, origen: 'portal' } as DbCtx);
  const listo = async () => {
    await actualizarEnvio(e.id, { estado: 'rebotado' });
    return true;
  };
  const n = await getNovedad(ctx, e.novedad_id);
  if (!n) return listo();
  const x = await cuentaNovedades(ctx, n.cliente_id);
  const c = x.contactos.find((y) => y.id === e.contacto_id);
  if (!c) return listo();
  await actualizarContacto(ctx, x.cuenta.ids, c.id, { recibe_novedades: false });
  await notificar(
    ctx,
    {
      tipo: 'novedades_rebote',
      titulo: `Las novedades no le llegaron a ${c.nombre}`,
      cuerpo: `Su correo rebotó. Corrígelo en ${nombreVisible(x.cuenta.duena)} y vuelve a marcar que las recibe.`,
      ruta: `/clientes/${n.cliente_id}?ver=novedades`,
    },
    { usuarioIds: x.cuenta.ejecutivas },
    { soloCampana: true },
  );
  // Al final: si algo falla antes, Resend repite el aviso y se completa.
  return listo();
}
