/**
 * Novedades para el cliente (docs/26): prepara el borrador de una empresa, guarda lo que corrige su ejecutiva y arma la vista
 * de trabajo. Enviar y todo lo que ve el cliente está en enviar.ts y pagina.ts.
 */
import {
  MAX_LINEAS,
  SECCIONES,
  diaDeNovedades,
  elegirNovedades,
  fechaDeGrupo,
  hoyLocal,
  inicioDiaLocal,
  lunesDe,
  revisarTexto,
  seFue,
  sumarDias,
  tituloDudoso,
  tocaNovedades,
  type Contacto,
  type FrecuenciaNovedades,
  type NovedadPendiente,
  type NovedadesVista,
  type SeccionNovedad,
} from '@backio/shared';
import { agruparCuentas, type Cuenta } from '../cuentas/service';
import { audit } from '../db/audit';
import { DbError, serviceClient, type DbCtx } from '../db/client';
import { listClientes } from '../db/clientes';
import { actualizarContacto, leerTablasCuentas } from '../db/cuentas';
import { leerFeriados } from '../db/feriados';
import {
  NovedadesSinMigrar,
  actualizarBorrador,
  actualizarLinea,
  borrarBorradores,
  guardarConfig,
  insertarBorrador,
  leerBorradores,
  leerConfigs,
  leerEnvios,
  leerNovedades,
  proyectosDe,
  tareasParaBorrador,
  titulosPorId,
  vistasDe,
  type FilaConfig,
  type FilaEnvio,
  type FilaLinea,
  type FilaNovedad,
  type TareaConTitulo,
} from '../db/novedades';
import { listUsuarios } from '../db/usuarios';
import { iaDisponible } from '../ia';
import { log } from '../logger';
import { notificar } from '../notificaciones';
import { redactar, type Redaccion } from './redactar';

/** Sin envío previo, una semana; y nunca más de cinco, aunque lleve meses sin enviar. */
const DIAS_PRIMERA = 7;
const DIAS_MAXIMO = 35;
const MAX_POR_SECCION = 20;
/** Basecamp puede avisar tarde que algo se terminó: se mira un poco antes del borrador anterior, sin repetir lo ya contado. */
const DIAS_MARGEN = 3;
/** Pasado este rato, un envío que no se cerró se da por caído y se puede reintentar. */
export const MINUTOS_REINTENTO = 5;

/** Con service role: las rutas y la tarea programada ya validaron quién pide. */
export const conServicio = (ctx: DbCtx): DbCtx => ({ ...ctx, db: serviceClient() });

export interface CuentaNovedades {
  cuenta: Cuenta;
  contactos: Contacto[];
  /** Quien decide o aprueba: a quien BackIO sugiere enviarle. */
  sugeridos: Set<string>;
}
export async function cuentaNovedades(ctx: DbCtx, clienteId: string): Promise<CuentaNovedades> {
  const cuenta = agruparCuentas(await listClientes(ctx, { incluirInactivos: true })).find((c) => c.ids.includes(clienteId));
  if (!cuenta) throw new DbError('Cliente no encontrado', 404);
  const t = await leerTablasCuentas(ctx, cuenta.ids);
  const sugeridos = t.papeles.filter((p) => p.papel === 'decide' || p.papel === 'aprueba').flatMap((p) => p.contacto_id ?? []);
  return { cuenta, contactos: t.contactos, sugeridos: new Set(sugeridos) };
}
/** Aprueban la ejecutiva de la cuenta, operaciones, gerencia y admin. */
export function exigirAprobador(ctx: DbCtx, cuenta: Cuenta, puedeTodas: boolean): void {
  if (!puedeTodas && !(ctx.usuarioId && cuenta.ejecutivas.includes(ctx.usuarioId)))
    throw new DbError('Las novedades las manejan la ejecutiva de la cuenta, operaciones o gerencia', 403);
}
/** «Marca || Fee 2026» → «Marca»: lo que sigue es para el equipo. */
export const nombreVisible = (c: { nombre: string }) => c.nombre.split('||')[0]!.trim() || c.nombre;

export const recibe = (c: Contacto, hoy = hoyLocal()): boolean => !!c.recibe_novedades && !c.novedades_baja_at && !seFue(c, hoy);

/** Contra qué se revisa un texto antes de dejarlo salir. */
export async function vocabulario(ctx: DbCtx, cuenta: Cuenta, proyectos: { nombre: string }[]) {
  return {
    equipo: (await listUsuarios(ctx)).filter((u) => u.activo).map((u) => u.nombre),
    propios: [...cuenta.clientes, ...proyectos].map((x) => x.nombre),
  };
}

const llano = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
/** Otro cliente, o alguien que ya salió del equipo: no frena el envío, pero la ejecutiva decide si va. */
async function nombresAjenos(ctx: DbCtx, cuenta: Cuenta, propios: string[]): Promise<(frase: string) => string | null> {
  const [usuarios, clientes] = await Promise.all([
    listUsuarios(ctx, { incluirInactivos: true }),
    listClientes(ctx, { incluirInactivos: true }),
  ]);
  const salieron = usuarios.filter((u) => !u.activo).map((u) => u.nombre);
  const suyos = ` ${propios.map(llano).join(' ')} `;
  const otros = clientes
    .filter((c) => !cuenta.ids.includes(c.id))
    .map((c) => llano(nombreVisible(c)))
    .filter((n) => n.length > 2 && !suyos.includes(` ${n} `));
  return (frase) => {
    const f = ` ${llano(frase)} `;
    if (otros.some((n) => f.includes(` ${n} `))) return 'Nombra a otro cliente';
    return revisarTexto(frase, { equipo: salieron, propios })[0] ?? null;
  };
}

// ---------- Borrador ----------

const clase = (s: SeccionNovedad) => (s === 'necesitamos' ? 'necesitamos' : 'pieza');
interface Armada {
  seccion: SeccionNovedad;
  proyecto_id: string;
  requerimiento_ids: string[];
  frase: string;
  fecha: string | null;
  revisar: string | null;
}

/** Arma el borrador de la semana. Si ya hay novedades de esa semana y no se pide rehacer, no toca nada. */
export async function prepararBorrador(
  ctxPedido: DbCtx,
  clienteId: string,
  opts: { rehacer?: boolean; hoy?: string } = {},
): Promise<{ id: string; lineas: number } | null> {
  const ctx = conServicio(ctxPedido);
  const hoy = opts.hoy ?? hoyLocal();
  const { cuenta } = await cuentaNovedades(ctx, clienteId);
  const duena = cuenta.duena.id;
  const previas = await leerNovedades(ctx, duena);
  const periodo = lunesDe(hoy);
  const actual = previas.find((n) => n.periodo === periodo);
  if (actual && actual.estado !== 'borrador') throw new DbError('Las novedades de esta semana ya se cerraron', 409);
  if (actual && !opts.rehacer) return null;

  const enviadas = previas.filter((n) => n.estado === 'enviada');
  // Desde que se escribió el último enviado, no desde que se aprobó: lo terminado en el medio no estaba en él.
  const ultima = enviadas[0]
    ? new Date(Date.parse(enviadas[0].created_at) - DIAS_MARGEN * 86_400_000).toISOString()
    : inicioDiaLocal(sumarDias(hoy, -DIAS_PRIMERA));
  const tope = inicioDiaLocal(sumarDias(hoy, -DIAS_MAXIMO));
  const desde = Date.parse(ultima) < Date.parse(tope) ? tope : ultima;
  const proyectos = await proyectosDe(ctx, cuenta.ids);
  const nombres = new Map(proyectos.map((p) => [p.id, p.nombre]));
  const yaContada = (t: TareaConTitulo) =>
    t.estado_operativo === 'completado' &&
    enviadas.some(
      (n) =>
        Date.parse(t.completado_at ?? '') <= Date.parse(n.created_at) &&
        n.lineas.some((l) => l.seccion === 'entregamos' && l.requerimiento_ids.includes(t.id)),
    );
  const tareas = new Map((await tareasParaBorrador(ctx, [...nombres.keys()], desde)).filter((t) => !yaContada(t)).map((t) => [t.id, t]));
  const elegidas = elegirNovedades([...tareas.values()], { desde, hoy });
  const quedan = new Map(
    SECCIONES.flatMap((s) => elegidas.filter((l) => l.seccion === s).slice(0, MAX_POR_SECCION)).map((l) => [l.requerimiento_id, l]),
  );

  const armadas: Armada[] = [];
  const agregar = (ids: string[], frase: string, revisar: string | null) => {
    const ls = ids.map((id) => quedan.get(id)!);
    ids.forEach((id) => quedan.delete(id));
    const { seccion, proyecto_id } = ls[0]!;
    armadas.push({
      seccion,
      proyecto_id,
      requerimiento_ids: ids,
      frase,
      revisar,
      fecha: fechaDeGrupo(
        seccion,
        ls.map((l) => l.fecha),
      ),
    });
  };
  // Lo que ya se aprobó no se vuelve a redactar: vale si cubre las mismas tareas y sigue siendo del mismo tipo de línea.
  for (const l of enviadas.flatMap((n) => n.lineas)) {
    const ls = l.requerimiento_ids.map((id) => quedan.get(id));
    if (
      !l.incluida ||
      !ls.every((x) => x && clase(x.seccion) === clase(l.seccion) && x.seccion === ls[0]!.seccion && x.proyecto_id === l.proyecto_id)
    )
      continue;
    agregar(l.requerimiento_ids, l.frase, null);
  }
  let asunto = '';
  let redactada = true;
  if (quedan.size) {
    const r = await redactarNuevas(
      ctx,
      duena,
      [...quedan.keys()].map((id) => tareas.get(id)!),
      quedan,
      nombres,
    );
    if (r) {
      asunto = r.asunto;
      for (const l of r.lineas) agregar(l.ids, l.frase, l.revisar);
    } else {
      redactada = false;
      const grupos = new Map<string, string[]>();
      for (const l of quedan.values()) {
        const k = `${l.proyecto_id}:${l.seccion}`;
        grupos.set(k, [...(grupos.get(k) ?? []), l.requerimiento_id]);
      }
      for (const ids of grupos.values())
        agregar(ids, '', `Falta escribir la frase: son ${ids.length === 1 ? '1 tarea' : `${ids.length} tareas`}`);
    }
  }
  const voc = await vocabulario(ctx, cuenta, proyectos);
  const ajeno = await nombresAjenos(ctx, cuenta, voc.propios);
  const cuantas = { entregamos: 0, estamos: 0, necesitamos: 0 };
  const lineas = armadas
    .sort((a, b) => SECCIONES.indexOf(a.seccion) - SECCIONES.indexOf(b.seccion))
    .map((l, orden) => {
      const dudoso =
        l.frase && !yaAprobada(enviadas, l)
          ? l.requerimiento_ids.map((id) => tituloDudoso(tareas.get(id)!.titulo_interno)).find(Boolean)
          : null;
      const revisar = revisarTexto(l.frase, voc)[0] ?? ajeno(l.frase) ?? l.revisar ?? dudoso ?? null;
      const incluida = !!l.frase && !revisar && cuantas[l.seccion]++ < MAX_LINEAS;
      return { ...l, orden, revisar, incluida };
    });
  if (revisarTexto(asunto, voc).length) asunto = '';
  // Lo de otra semana que no se envió se descarta aquí, no antes: si algo falla arriba, se conserva.
  // Solo los que estaban al empezar: si alguien creó uno mientras tanto, manda el suyo.
  await borrarBorradores(
    ctx,
    previas.filter((n) => n.estado === 'borrador').map((n) => n.id),
  );
  const id = await insertarBorrador(ctx, { cliente_id: duena, periodo, asunto, redactada }, lineas);
  if (!id) return null;
  await audit(ctx, {
    accion: 'preparar_novedades',
    entidad: 'cliente',
    entidad_id: duena,
    detalle: { novedad_id: id, lineas: lineas.length, redactada },
  });
  return { id, lineas: lineas.length };
}
const yaAprobada = (enviadas: { lineas: FilaLinea[] }[], l: Armada) =>
  enviadas.some((n) =>
    n.lineas.some((x) => x.incluida && x.frase === l.frase && x.requerimiento_ids.join() === l.requerimiento_ids.join()),
  );

async function redactarNuevas(
  ctx: DbCtx,
  clienteId: string,
  tareas: TareaConTitulo[],
  elegidas: ReadonlyMap<string, { seccion: SeccionNovedad }>,
  nombres: ReadonlyMap<string, string>,
): Promise<Redaccion | null> {
  if (!iaDisponible()) return null;
  try {
    return await redactar(
      ctx,
      clienteId,
      tareas.map((t) => ({
        id: t.id,
        proyecto_id: t.proyecto_id,
        proyecto: nombres.get(t.proyecto_id) ?? '',
        seccion: elegidas.get(t.id)!.seccion,
        titulo: t.titulo_interno,
        tipo: t.tipos_pieza?.nombre ?? null,
        piezas: t.piezas,
      })),
    );
  } catch (err) {
    log.error('[novedades] la IA no redactó', err instanceof Error ? err.message : String(err));
    return null;
  }
}

// ---------- Cambios de la ejecutiva ----------

/** La novedad en borrador, con su cuenta, si quien pide puede manejarla. */
export async function abrirBorrador(ctx: DbCtx, clienteId: string, id: string, puedeTodas: boolean) {
  const x = await cuentaNovedades(ctx, clienteId);
  exigirAprobador(ctx, x.cuenta, puedeTodas);
  const n = (await leerNovedades(ctx, x.cuenta.duena.id)).find((y) => y.id === id);
  if (!n) throw new DbError('Novedades no encontradas', 404);
  if (n.estado !== 'borrador')
    throw new DbError(n.estado === 'enviada' ? 'Estas novedades ya se enviaron' : 'Estas novedades ya se cerraron', 409);
  return { ...x, n };
}

export interface CambiosBorrador {
  asunto: string;
  nota: string;
  lineas: { id: string; frase: string; incluida: boolean; sin_fecha?: boolean }[];
}
export async function guardarBorrador(
  ctxPedido: DbCtx,
  clienteId: string,
  id: string,
  d: CambiosBorrador,
  puedeTodas: boolean,
): Promise<void> {
  const ctx = conServicio(ctxPedido);
  const { n } = await abrirBorrador(ctx, clienteId, id, puedeTodas);
  if (d.lineas.some((l) => l.incluida && !l.frase)) throw new DbError('Hay una línea marcada sin frase', 422);
  if (!(await actualizarBorrador(ctx, id, { asunto: d.asunto, nota: d.nota }))) throw new DbError('Estas novedades ya se cerraron', 409);
  const antes = new Map(n.lineas.map((l) => [l.id, l]));
  await Promise.all(
    d.lineas.map(async (l) => {
      const a = antes.get(l.id);
      if (!a || (a.frase === l.frase && a.incluida === l.incluida && !(l.sin_fecha && a.fecha))) return;
      // Marcarla o corregirla es haberla mirado.
      await actualizarLinea(ctx, id, l.id, {
        frase: l.frase,
        incluida: l.incluida,
        revisar: null,
        ...(l.sin_fecha ? { fecha: null } : {}),
      });
    }),
  );
}

export async function omitir(ctxPedido: DbCtx, clienteId: string, id: string, motivo: string, puedeTodas: boolean): Promise<void> {
  const ctx = conServicio(ctxPedido);
  const { cuenta } = await abrirBorrador(ctx, clienteId, id, puedeTodas);
  const cierre = { estado: 'omitida', motivo_omision: motivo, cerrada_por: ctx.usuarioId, cerrada_at: new Date().toISOString() };
  if (!(await actualizarBorrador(ctx, id, cierre))) throw new DbError('Estas novedades ya se cerraron', 409);
  await audit(ctx, { accion: 'omitir_novedades', entidad: 'cliente', entidad_id: cuenta.duena.id, detalle: { novedad_id: id, motivo } });
}

/** Activa o apaga, y guarda quién las recibe. Volver a marcar a quien pidió no recibirlas es decisión del equipo. */
export async function configurar(
  ctxPedido: DbCtx,
  clienteId: string,
  d: { activa: boolean; frecuencia: FrecuenciaNovedades; reciben: string[] },
  puedeTodas: boolean,
): Promise<void> {
  const ctx = conServicio(ctxPedido);
  const { cuenta, contactos } = await cuentaNovedades(ctx, clienteId);
  exigirAprobador(ctx, cuenta, puedeTodas);
  const hoy = hoyLocal();
  const elegidos = contactos.filter((c) => d.reciben.includes(c.id));
  if (elegidos.length !== new Set(d.reciben).size) throw new DbError('Persona no encontrada', 404);
  const mal = elegidos.find((c) => seFue(c, hoy) || !c.correo);
  if (mal) throw new DbError(seFue(mal, hoy) ? `${mal.nombre} ya no trabaja ahí` : `Falta el correo de ${mal.nombre}`, 422);
  if (d.activa && !elegidos.length) throw new DbError('Elige al menos una persona que las reciba', 422);
  for (const c of contactos) {
    const quiere = d.reciben.includes(c.id);
    if (quiere !== recibe(c, hoy) && (quiere || c.recibe_novedades))
      await actualizarContacto(ctx, cuenta.ids, c.id, { recibe_novedades: quiere, ...(quiere ? { novedades_baja_at: null } : {}) });
  }
  await guardarConfig(ctx, { cliente_id: cuenta.duena.id, activa: d.activa, frecuencia: d.frecuencia });
  await audit(ctx, {
    accion: 'configurar_novedades',
    entidad: 'cliente',
    entidad_id: cuenta.duena.id,
    detalle: { activa: d.activa, frecuencia: d.frecuencia, reciben: d.reciben },
  });
}

// ---------- Vista de trabajo ----------

export async function verNovedades(ctxPedido: DbCtx, clienteId: string, puedeTodas: boolean): Promise<NovedadesVista> {
  const ctx = conServicio(ctxPedido);
  const { cuenta, contactos, sugeridos } = await cuentaNovedades(ctx, clienteId);
  const duena = cuenta.duena.id;
  const [[config], novedades, proyectos, vistas] = await Promise.all([
    leerConfigs(ctx, duena),
    leerNovedades(ctx, duena),
    proyectosDe(ctx, cuenta.ids),
    vistasDe(ctx, duena),
  ]);
  const b = novedades.find((n) => n.estado === 'borrador');
  const [titulos, voc, envios] = await Promise.all([
    b
      ? titulosPorId(
          ctx,
          b.lineas.flatMap((l) => l.requerimiento_ids),
        )
      : new Map<string, string>(),
    vocabulario(ctx, cuenta, proyectos),
    leerEnvios(
      ctx,
      novedades.map((n) => n.id),
    ),
  ]);
  const nombres = new Map(proyectos.map((p) => [p.id, p.nombre]));
  const hoy = hoyLocal();
  return {
    cliente_id: duena,
    cliente: nombreVisible(cuenta.duena),
    activa: config?.activa ?? false,
    frecuencia: config?.frecuencia ?? 'semanal',
    puede: puedeTodas || (!!ctx.usuarioId && cuenta.ejecutivas.includes(ctx.usuarioId)),
    falta_logo: !cuenta.duena.logo_url,
    personas: contactos
      .filter((c) => !seFue(c, hoy))
      .map((c) => ({
        id: c.id,
        nombre: c.nombre,
        cargo: c.cargo,
        correo: c.correo,
        recibe: recibe(c, hoy),
        baja: !!c.novedades_baja_at,
        sugerida: sugeridos.has(c.id),
        visto_at: vistas.get(c.id) ?? null,
      })),
    borrador: b
      ? {
          id: b.id,
          periodo: b.periodo,
          asunto: b.asunto,
          nota: b.nota,
          redactada: b.redactada,
          problemas: [...revisarTexto(b.asunto, voc), ...revisarNota(b.nota, voc)],
          lineas: b.lineas
            .filter((l) => nombres.has(l.proyecto_id))
            .map(({ novedad_id: _, ...l }) => ({
              ...l,
              proyecto: nombres.get(l.proyecto_id)!,
              titulos: l.requerimiento_ids.flatMap((id) => titulos.get(id) ?? []),
              problemas: revisarTexto(l.frase, voc),
            })),
        }
      : null,
    anteriores: novedades.flatMap((n) =>
      n.estado === 'borrador'
        ? []
        : [
            {
              id: n.id,
              periodo: n.periodo,
              asunto: n.asunto,
              motivo_omision: n.motivo_omision,
              cerrada_at: n.cerrada_at,
              estado: n.estado,
              envios: enviosDe(n, envios).map((e) => ({
                contacto_id: e.contacto_id,
                nombre: contactos.find((c) => c.id === e.contacto_id)?.nombre ?? 'Persona que ya no está',
                estado: e.estado,
              })),
            },
          ],
    ),
  };
}
/** Los anotados y, si al aprobar no se alcanzó a anotar alguno, también ese: así se puede reintentar. */
function enviosDe(n: FilaNovedad, envios: FilaEnvio[]): Pick<FilaEnvio, 'contacto_id' | 'estado'>[] {
  const suyos = envios.filter((e) => e.novedad_id === n.id);
  const enCurso = Date.now() - Date.parse(n.cerrada_at ?? '') < MINUTOS_REINTENTO * 60_000;
  const faltan = n.destinatarios.filter((id) => !suyos.some((e) => e.contacto_id === id));
  return [...suyos, ...faltan.map((contacto_id) => ({ contacto_id, estado: enCurso ? ('enviando' as const) : ('fallo' as const) }))];
}
/** La nota es personal: puede nombrar a quien la ejecutiva quiera, pero no llevar montos, palabras internas ni enlaces. */
export const revisarNota = (nota: string, voc: { propios: string[] }): string[] => revisarTexto(nota, { equipo: [], propios: voc.propios });

/** Borradores por aprobar de las empresas activas: Mi día y Cuentas al día. */
export async function pendientes(ctxPedido: DbCtx): Promise<(NovedadPendiente & { ejecutivas: string[] })[]> {
  const ctx = conServicio(ctxPedido);
  const borradores = await leerBorradores(ctx);
  if (!borradores.length) return [];
  const activas = new Set((await leerConfigs(ctx)).filter((c) => c.activa).map((c) => c.cliente_id));
  const cuentas = new Map(agruparCuentas(await listClientes(ctx, { incluirInactivos: true })).map((c) => [c.duena.id, c]));
  return borradores.flatMap((b) => {
    const c = cuentas.get(b.cliente_id);
    if (!c?.activa || !activas.has(b.cliente_id)) return [];
    const mia = !!ctxPedido.usuarioId && c.ejecutivas.includes(ctxPedido.usuarioId);
    return [{ cliente_id: b.cliente_id, cliente: nombreVisible(c.duena), periodo: b.periodo, mia, ejecutivas: c.ejecutivas }];
  });
}

// ---------- Tarea de los viernes ----------

export async function avisarPendientes(ctx: DbCtx, recordatorio: boolean): Promise<number> {
  const porPersona = new Map<string, NovedadPendiente[]>();
  for (const p of await pendientes(ctx)) for (const e of p.ejecutivas) porPersona.set(e, [...(porPersona.get(e) ?? []), p]);
  for (const [id, xs] of porPersona)
    await notificar(
      ctx,
      {
        tipo: 'novedades_listas',
        titulo: `${recordatorio ? 'Faltan por enviar' : 'Listas para revisar'}: novedades de ${xs.length === 1 ? xs[0]!.cliente : `${xs.length} clientes`}`,
        cuerpo: `${xs.map((x) => x.cliente).join(', ')}. Nada sale hasta que lo apruebes.`,
        ruta: xs.length === 1 ? `/clientes/${xs[0]!.cliente_id}?ver=novedades` : '/mi-dia',
      },
      { usuarioIds: [id] },
      { soloCampana: true },
    );
  return porPersona.size;
}

const siMigrada = async <T>(f: () => Promise<T>): Promise<T | string> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof NovedadesSinMigrar) return 'falta la migración 62';
    throw err;
  }
};

/** El último día hábil de la semana: un borrador por empresa activa a la que le toque. */
export const prepararSemana = (ctx: DbCtx, hoy = hoyLocal()): Promise<unknown> =>
  siMigrada(async () => {
    if (!diaDeNovedades(hoy, await leerFeriados(ctx.tenantId))) return 'hoy no toca';
    const vivas = new Set(
      agruparCuentas(await listClientes(ctx, { incluirInactivos: true }))
        .filter((c) => c.activa)
        .map((c) => c.duena.id),
    );
    const activas = (await leerConfigs(ctx)).filter((c) => c.activa && vivas.has(c.cliente_id));
    let listas = 0;
    let con_error = 0;
    for (const c of activas)
      try {
        if (await leToca(ctx, c, hoy)) listas += (await prepararBorrador(ctx, c.cliente_id, { hoy })) ? 1 : 0;
      } catch (err) {
        // Una empresa que falla no deja sin borrador a las demás.
        con_error += 1;
        log.error('[novedades] borrador', c.cliente_id, err instanceof Error ? err.message : String(err));
      }
    if (listas) await avisarPendientes(ctx, false);
    return { listas, ...(con_error ? { error: `${con_error} sin preparar` } : {}) };
  });
async function leToca(ctx: DbCtx, c: FilaConfig, hoy: string): Promise<boolean> {
  const ultimo = (await leerNovedades(ctx, c.cliente_id, 5)).find((n) => n.estado !== 'borrador')?.periodo ?? null;
  return tocaNovedades(c.frecuencia, ultimo, lunesDe(hoy));
}
export const recordarSemana = (ctx: DbCtx, hoy = hoyLocal()): Promise<unknown> =>
  siMigrada(async () => {
    if (!diaDeNovedades(hoy, await leerFeriados(ctx.tenantId))) return 'hoy no toca';
    return { avisadas: await avisarPendientes(ctx, true) };
  });
