/**
 * ============================================================================
 *  ZONA DE REVISIÓN HUMANA OBLIGATORIA  (CLAUDE.md · docs/02-visibilidad.md)
 * ============================================================================
 *
 * ÚNICO punto de salida de las novedades hacia el cliente (docs/26): el correo y la página se arman aquí.
 *
 * - Sale solo la frase que una persona aprobó, en unas novedades ya enviadas. Lo demás no sale ni como cantidad.
 * - De la tarea se toma únicamente cómo va hoy. Ninguna salida copia un objeto entero: cada campo se escribe a mano, así
 *   que un título interno que llegue por error en la entrada no pasa.
 * - Un proyecto que ya no es de la empresa no sale, ni en las semanas anteriores: `proyectos` trae solo los de hoy.
 */
import { diaTerminada, estadoDeLinea, fechaDeGrupo, type SeccionNovedad, type TareaNovedad } from '../novedades';
import { assertClientSafe } from './sanitize';

export interface LineaNovedad {
  seccion: SeccionNovedad;
  proyecto_id: string;
  requerimiento_ids: string[];
  frase: string;
  fecha: string | null;
  incluida: boolean;
}
export interface LineaContenido {
  seccion: SeccionNovedad;
  proyecto_id: string;
  proyecto: string;
  frase: string;
  fecha: string | null;
}
/** Lo que va en un correo. Se guarda tal cual al enviarlo; `proyecto_id` queda dentro de BackIO. */
export interface ContenidoNovedad {
  nota: string;
  lineas: LineaContenido[];
}
export interface NovedadGuardada {
  estado: 'borrador' | 'enviada' | 'omitida';
  /** Lunes de su semana. */
  periodo: string;
  enviada_el: string | null;
  nota: string;
  lineas: LineaNovedad[];
  contenido: ContenidoNovedad | null;
}

export interface PaginaCliente {
  empresa: { nombre: string; logo_url: string | null };
  ejecutiva: { nombre: string; correo: string } | null;
  actualizado_el: string | null;
  nota: string;
  necesitamos: { frase: string; desde: string | null }[];
  proyectos: { nombre: string; lineas: { frase: string; estado: 'en_proceso' | 'terminado'; fecha: string | null }[] }[];
  anteriores: { enviada_el: string; lineas: { seccion: SeccionNovedad; proyecto: string; frase: string }[] }[];
}

interface Hoy {
  tareas: readonly TareaNovedad[];
  /** Nombre de cada proyecto que hoy es de la empresa. */
  proyectos: ReadonlyMap<string, string>;
  hoy: string;
}

/** La línea como está hoy, o null si ya no corresponde mostrarla. La sección sale del estado, no de lo que decía al aprobarse. */
function vigente(l: LineaNovedad, porId: ReadonlyMap<string, TareaNovedad>, x: Hoy): LineaContenido | null {
  const proyecto = x.proyectos.get(l.proyecto_id);
  if (l.incluida !== true || !l.frase.trim() || proyecto === undefined) return null;
  const tareas = l.requerimiento_ids.flatMap((id) => porId.get(id) ?? []).filter((t) => t.proyecto_id === l.proyecto_id);
  const estado = estadoDeLinea(tareas);
  if (estado === 'fuera') return null;
  const base = { proyecto_id: l.proyecto_id, proyecto, frase: l.frase.trim() };
  // «Aprobar el guion» deja de tener sentido cuando ya respondió: no pasa a otra sección.
  if (l.seccion === 'necesitamos') return estado === 'espera' ? { ...base, seccion: 'necesitamos', fecha: l.fecha } : null;
  const vivas = tareas.filter((t) => t.estado_operativo !== 'cancelado');
  if (estado === 'terminado') return { ...base, seccion: 'entregamos', fecha: fechaDeGrupo('entregamos', vivas.map(diaTerminada)) };
  // Solo la fecha que se aprobó, y solo mientras siga siendo cierta.
  const actual = fechaDeGrupo(
    'estamos',
    vivas.filter((t) => t.estado_operativo !== 'completado').map((t) => t.fecha_entrega),
  );
  return { ...base, seccion: 'estamos', fecha: l.fecha && l.fecha === actual && l.fecha >= x.hoy ? l.fecha : null };
}

const ORDEN: Record<SeccionNovedad, number> = { entregamos: 0, estamos: 1, necesitamos: 2 };

/** Contenido del correo, como saldría ahora. */
export function contenidoNovedad(n: Pick<NovedadGuardada, 'nota' | 'lineas'>, x: Hoy): ContenidoNovedad {
  const porId = new Map(x.tareas.map((t) => [t.id, t]));
  const lineas = n.lineas.flatMap((l) => vigente(l, porId, x) ?? []).sort((a, b) => ORDEN[a.seccion] - ORDEN[b.seccion]);
  const out = { nota: n.nota.trim(), lineas };
  assertClientSafe(out);
  return out;
}

/** La página de la empresa. Lo vigente son las últimas novedades enviadas; las demás quedan como se enviaron. */
export function paginaCliente(
  e: Hoy & {
    empresa: { nombre: string; logo_url: string | null };
    ejecutiva: { nombre: string; correo: string } | null;
    novedades: readonly NovedadGuardada[];
  },
): PaginaCliente {
  const enviadas = e.novedades
    .filter((n): n is NovedadGuardada & { enviada_el: string } => n.estado === 'enviada' && !!n.enviada_el)
    .sort((a, b) => b.periodo.localeCompare(a.periodo));
  const [ultima, ...resto] = enviadas;
  const c = ultima ? contenidoNovedad(ultima, e) : { nota: '', lineas: [] };
  const grupos = new Map<string, PaginaCliente['proyectos'][number]>();
  for (const l of [...c.lineas.filter((x) => x.seccion === 'estamos'), ...c.lineas.filter((x) => x.seccion === 'entregamos')]) {
    const g = grupos.get(l.proyecto_id) ?? { nombre: l.proyecto, lineas: [] };
    g.lineas.push({ frase: l.frase, estado: l.seccion === 'entregamos' ? 'terminado' : 'en_proceso', fecha: l.fecha });
    grupos.set(l.proyecto_id, g);
  }
  const out: PaginaCliente = {
    empresa: { nombre: e.empresa.nombre, logo_url: e.empresa.logo_url },
    ejecutiva: e.ejecutiva && { nombre: e.ejecutiva.nombre, correo: e.ejecutiva.correo },
    actualizado_el: ultima?.enviada_el ?? null,
    nota: c.nota,
    necesitamos: c.lineas.filter((l) => l.seccion === 'necesitamos').map((l) => ({ frase: l.frase, desde: l.fecha })),
    proyectos: [...grupos.values()],
    anteriores: resto.flatMap((n) => {
      const lineas = (n.contenido?.lineas ?? [])
        .filter((l) => e.proyectos.has(l.proyecto_id) && l.seccion !== 'necesitamos')
        .map((l) => ({ seccion: l.seccion, proyecto: l.proyecto, frase: l.frase }));
      return lineas.length ? [{ enviada_el: n.enviada_el, lineas }] : [];
    }),
  };
  assertClientSafe(out);
  return out;
}
