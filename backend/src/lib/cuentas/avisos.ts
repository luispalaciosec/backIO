/**
 * Avisos de cobros en riesgo (docs/25). Cada alerta avisa una vez por nivel, y lo de una misma persona sale junto en un solo
 * correo. Lo urgente (se fue quien recibe o paga, rebotó el correo) sale al instante; lo demás, en la revisión de las 8:15.
 */
import type { AlertaCuenta, Audiencia, Rol, TipoAlerta, Usuario } from '@backio/shared';
import { alertasDeCuenta, audiencia, hoyLocal } from '@backio/shared';
import { serviceClient, type DbCtx } from '../db/client';
import { CuentasSinMigrar, cerrarAviso, olvidarAlertas, reservarAviso } from '../db/cuentas';
import { leerFeriados } from '../db/feriados';
import { listUsuarios } from '../db/usuarios';
import { log } from '../logger';
import { notificar } from '../notificaciones';
import type { CorreoRico } from '../notificaciones/email';
import { abrirFacturasDelMes, armarCuentas } from './service';

const AL_INSTANTE: readonly TipoAlerta[] = ['persona_salio', 'correo_fallido'];
const ROLES: Record<Exclude<Audiencia, 'ejecutiva'>, Rol[]> = { operaciones: ['operaciones'], gerencia: ['gerencia', 'admin'] };

export interface AvisoCuenta {
  alerta: AlertaCuenta;
  cliente: string;
  ejecutivas: string[];
}

/** Personas a las que va una alerta. Sin ejecutiva activa, la toma operaciones. */
export function destinatarios(a: AvisoCuenta, usuarios: Pick<Usuario, 'id' | 'rol' | 'activo'>[]): string[] {
  // Quien pasó a colaborador deja de ver cobros, aunque siga anotado en el cliente.
  const activos = usuarios.filter((u) => u.activo && u.rol !== 'colaborador');
  const ejecutivas = activos.filter((u) => a.ejecutivas.includes(u.id));
  const ids = new Set<string>();
  for (const quien of audiencia(a.alerta.tipo, a.alerta.nivel)) {
    if (quien === 'ejecutiva' && ejecutivas.length) ejecutivas.forEach((u) => ids.add(u.id));
    else {
      const roles = ROLES[quien === 'ejecutiva' ? 'operaciones' : quien];
      activos.filter((u) => roles.includes(u.rol)).forEach((u) => ids.add(u.id));
    }
  }
  return [...ids];
}

export function textoAviso(xs: AvisoCuenta[]): { titulo: string; cuerpo: string; ruta: string; correo: CorreoRico } {
  const clientes = new Set(xs.map((x) => x.alerta.cliente_id));
  const fila = (x: AvisoCuenta) => ({ texto: `${x.cliente} · ${x.alerta.titulo}`, detalle: x.alerta.accion });
  const seccion = (titulo: string, tono: 'rojo' | 'ambar', ys: AvisoCuenta[]) =>
    ys.length ? [{ titulo, tono, total: ys.length, filas: ys.slice(0, 15).map(fila) }] : [];
  const rojos = xs.filter((x) => x.alerta.color === 'rojo');
  return {
    titulo: clientes.size === 1 ? `Cobro en riesgo: ${xs[0]!.cliente}` : `Cobros en riesgo en ${clientes.size} cuentas`,
    cuerpo: xs
      .slice(0, 10)
      .map((x) => `• ${x.cliente}: ${x.alerta.titulo}`)
      .concat(xs.length > 10 ? [`… y ${xs.length - 10} más.`] : [])
      .join('\n'),
    ruta: clientes.size === 1 ? `/clientes/${xs[0]!.alerta.cliente_id}?ver=cobro` : '/cuentas',
    correo: {
      intro: 'Cada punto se va solo cuando se corrige. Si necesitas tiempo, anota qué hiciste y ponlo en espera.',
      secciones: [
        ...seccion('Para hoy', 'rojo', rojos),
        ...seccion(
          'Por atender',
          'ambar',
          xs.filter((x) => x.alerta.color !== 'rojo'),
        ),
      ],
    },
  };
}

/** Calcula las alertas, avisa las nuevas (o las que subieron de nivel) y olvida las que ya se corrigieron. */
export async function avisarCuentas(
  ctxPedido: DbCtx,
  opts: { clienteId?: string; soloInstante?: boolean; hoy?: string } = {},
): Promise<{ avisadas: number }> {
  const ctx: DbCtx = { ...ctxPedido, db: serviceClient() };
  const hoy = opts.hoy ?? hoyLocal();
  const [cuentas, feriados, usuarios] = await Promise.all([
    armarCuentas(ctx, { clienteId: opts.clienteId, hoy }),
    leerFeriados(ctx.tenantId),
    listUsuarios(ctx),
  ]);
  const nuevas: (AvisoCuenta & { ya: string[] })[] = [];
  const resueltas: string[] = [];
  for (const c of cuentas) {
    const alertas = alertasDeCuenta(c.datos, hoy, feriados);
    const activas = new Set(alertas.map((a) => a.clave));
    resueltas.push(...[...c.anotadas.keys()].filter((k) => !activas.has(k)));
    for (const alerta of alertas) {
      const previa = c.anotadas.get(alerta.clave);
      if (opts.soloInstante && !AL_INSTANTE.includes(alerta.tipo)) continue;
      if ((previa?.nivel_avisado ?? 0) >= alerta.nivel) continue;
      // La espera frena el aviso del nivel en que se pidió; si la alerta sube, avisa igual.
      if (previa?.pospuesta_hasta && previa.pospuesta_hasta >= hoy && alerta.nivel <= (previa.pospuesta_nivel ?? 2)) continue;
      if (await reservarAviso(ctx, { clave: alerta.clave, cliente_id: alerta.cliente_id, nivel: alerta.nivel }))
        nuevas.push({ alerta, cliente: c.cuenta.duena.nombre, ejecutivas: c.cuenta.ejecutivas, ya: previa?.avisados ?? [] });
    }
  }
  if (resueltas.length) await olvidarAlertas(ctx, resueltas);
  // Por persona, sin repetirle lo que ya le llegó en un intento anterior.
  const marca = (n: AvisoCuenta, id: string) => `${n.alerta.nivel}:${id}`;
  const porPersona = new Map<string, AvisoCuenta[]>();
  for (const n of nuevas)
    for (const id of destinatarios(n, usuarios)) if (!n.ya.includes(marca(n, id))) porPersona.set(id, [...(porPersona.get(id) ?? []), n]);
  const fallaron = new Set<string>();
  for (const [id, xs] of porPersona) {
    try {
      const { titulo, cuerpo, ruta, correo } = textoAviso(xs);
      await notificar(ctx, { tipo: 'cobro_en_riesgo', titulo, cuerpo, ruta, correo }, { usuarioIds: [id] }, { push: 'cobro_en_riesgo' });
    } catch (err) {
      log.error('[cuentas] aviso sin guardar', err instanceof Error ? err.message : String(err));
      fallaron.add(id);
    }
  }
  let avisadas = 0;
  for (const n of nuevas) {
    const ids = destinatarios(n, usuarios);
    const completo = !ids.some((id) => fallaron.has(id) && !n.ya.includes(marca(n, id)));
    if (completo) avisadas += 1;
    const avisados = [...new Set([...n.ya, ...ids.filter((id) => !fallaron.has(id)).map((id) => marca(n, id))])];
    try {
      await cerrarAviso(ctx, n.alerta.clave, n.alerta.nivel, { completo, avisados });
    } catch (err) {
      // La reserva vence sola y la próxima revisión lo intenta otra vez.
      log.error('[cuentas] aviso sin cerrar', err instanceof Error ? err.message : String(err));
    }
  }
  return { avisadas };
}

/** Después de un cambio: solo lo urgente, sin hacer esperar a quien lo guardó. */
export function avisarTrasCambio(ctx: DbCtx, clienteId: string): void {
  void avisarCuentas(ctx, { clienteId, soloInstante: true }).catch((err: unknown) =>
    log.error('[cuentas] no se pudo avisar', err instanceof Error ? err.message : String(err)),
  );
}

/** Tarea diaria. */
export async function revisarCuentas(ctx: DbCtx): Promise<unknown> {
  try {
    const abiertas = await abrirFacturasDelMes(ctx);
    return { ...abiertas, ...(await avisarCuentas(ctx)) };
  } catch (err) {
    if (err instanceof CuentasSinMigrar) return `falta la migración ${err.migracion}`;
    throw err;
  }
}
