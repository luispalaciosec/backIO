/**
 * La página del cliente (docs/26). ZONA DE REVISIÓN: sin sesión; el enlace personal es la credencial. Todo lo que devuelve sale
 * de paginaCliente(). Un enlace caducado, de alguien que se fue, de una cuenta que cambió o apagada responde lo mismo: nada.
 */
import { diaLocal, hoyLocal, seFue, type Contacto, type NovedadGuardada, type PaginaCliente } from '@backio/shared';
import { audit } from '../db/audit';
import { DbError, serviceClient, type DbCtx } from '../db/client';
import { actualizarContacto } from '../db/cuentas';
import {
  enlaceNovedadesPorHuella,
  leerConfigs,
  leerNovedades,
  marcarVisto,
  proyectosDe,
  tareasPorId,
  type EnlaceNovedades,
} from '../db/novedades';
import { listUsuarios } from '../db/usuarios';
import { paginaCliente } from '../visibility';
import { huellaToken, quienFirma } from './enviar';
import { cuentaNovedades, nombreVisible, type CuentaNovedades } from './service';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export interface Visita {
  ctx: DbCtx;
  enlace: EnlaceNovedades;
  x: CuentaNovedades;
  contacto: Contacto;
}

export async function abrirEnlace(token: string): Promise<Visita | null> {
  if (!TOKEN.test(token)) return null;
  const enlace = await enlaceNovedadesPorHuella(huellaToken(token));
  if (!enlace || Date.parse(enlace.expira_at) <= Date.now()) return null;
  const ctx: DbCtx = { db: serviceClient(), tenantId: enlace.tenant_id, usuarioId: null, origen: 'portal' };
  let x: CuentaNovedades;
  try {
    x = await cuentaNovedades(ctx, enlace.cliente_id);
  } catch (err) {
    if (err instanceof DbError && err.status === 404) return null;
    throw err;
  }
  // El enlace es de esta empresa y de una persona que sigue siendo suya. Si la empresa pasó a otra cuenta, no abre.
  const contacto = x.contactos.find((c) => c.id === enlace.contacto_id);
  if (x.cuenta.duena.id !== enlace.cliente_id || !x.cuenta.activa || !contacto || seFue(contacto, hoyLocal())) return null;
  const [config] = await leerConfigs(ctx, enlace.cliente_id);
  return config?.activa ? { ctx, enlace, x, contacto } : null;
}

export async function verPagina({ ctx, x }: Visita): Promise<PaginaCliente> {
  const [filas, proyectos, usuarios] = await Promise.all([
    leerNovedades(ctx, x.cuenta.duena.id),
    proyectosDe(ctx, x.cuenta.ids),
    listUsuarios(ctx),
  ]);
  const novedades: NovedadGuardada[] = filas.map((n) => ({
    estado: n.estado,
    periodo: n.periodo,
    enviada_el: n.estado === 'enviada' ? diaLocal(n.cerrada_at) : null,
    nota: n.nota,
    lineas: n.lineas,
    contenido: n.contenido,
  }));
  const ultima = filas.find((n) => n.estado === 'enviada');
  const firma = quienFirma(usuarios, x.cuenta.ejecutivas, ultima?.cerrada_por ?? null);
  return paginaCliente({
    empresa: { nombre: nombreVisible(x.cuenta.duena), logo_url: x.cuenta.duena.logo_url },
    ejecutiva: firma ? { nombre: firma.nombre, correo: firma.email } : null,
    novedades,
    tareas: await tareasPorId(
      ctx,
      (ultima?.lineas ?? []).filter((l) => l.incluida).flatMap((l) => l.requerimiento_ids),
    ),
    proyectos: new Map(proyectos.map((p) => [p.id, p.nombre])),
    hoy: hoyLocal(),
  });
}

/** Lo llama la página ya abierta, no el enlace: así la mayoría de los antivirus no cuentan como visita. */
export const registrarVisto = (v: Visita): Promise<void> => marcarVisto(v.enlace.id);

/** Deja de recibir el correo. La página le sigue abriendo. */
export async function darseDeBaja({ ctx, x, contacto }: Visita): Promise<void> {
  if (contacto.novedades_baja_at) return;
  await actualizarContacto(ctx, x.cuenta.ids, contacto.id, { recibe_novedades: false, novedades_baja_at: new Date().toISOString() });
  await audit(ctx, {
    accion: 'cliente_baja_novedades',
    entidad: 'cuenta_contacto',
    entidad_id: contacto.id,
    detalle: { cliente_id: x.cuenta.duena.id },
  });
}
