/**
 * PostgREST de mentira, en memoria: atiende lo que usa lib/db (filtros, orden, páginas, upsert, update condicional) para
 * probar rutas, servicio y consultas juntos, sin base. No aplica RLS: esa se prueba en Postgres.
 */
import { randomUUID } from 'node:crypto';

export type Fila = Record<string, unknown>;
export type Tablas = Record<string, Fila[]>;

/** Valores que pone la base al insertar. */
const DEFECTO: Record<string, () => Fila> = {
  cuenta_contactos: () => ({ cargo: null, correo: null, telefono: null, salio_el: null }),
  cuenta_pagadores: () => ({
    ruc: null,
    dia_tope: null,
    plazo_dias: null,
    plazo_desde: 'emision',
    entrega_retencion: true,
    factura_mensual: false,
    mensual_desde: null,
    principal: false,
    activo: true,
  }),
  facturas: () => ({
    proyecto_id: null,
    periodo: null,
    numero: null,
    emitida_el: null,
    enviada_el: null,
    enviada_a: null,
    recibida_el: null,
    recibida_medio: null,
    recibida_confirmo: null,
    pagada_el: null,
    no_corresponde_at: null,
    rebotado_at: null,
    anulada_at: null,
  }),
  facturas_enlaces: () => ({ correo_id: null, usado_at: null, respuesta: null, enviado_at: new Date().toISOString() }),
  cuenta_alertas: () => ({
    nivel_avisado: 0,
    avisados: [],
    reservado_at: null,
    nota: null,
    pospuesta_hasta: null,
    pospuesta_nivel: null,
  }),
};
let reloj = 0;
/** Hora distinta en cada cambio, como la de la base. */
const ahora = () => new Date(Date.now() + reloj++).toISOString();
Object.assign(DEFECTO, {
  cuenta_contactos: () => ({ cargo: null, correo: null, telefono: null, salio_el: null, recibe_novedades: false, novedades_baja_at: null }),
  novedades: () => ({
    estado: 'borrador',
    asunto: '',
    nota: '',
    redactada: true,
    motivo_omision: null,
    contenido: null,
    cerrada_por: null,
    cerrada_at: null,
    destinatarios: [],
    updated_at: ahora(),
  }),
  novedades_lineas: () => ({ frase: '', fecha: null, incluida: false, revisar: null, orden: 0 }),
  novedades_envios: () => ({ estado: 'enviando', correo_id: null, tomado_at: new Date().toISOString() }),
  novedades_enlaces: () => ({ visto_at: null }),
});
const mismaMensual = (a: Fila, b: Fila) =>
  !!a.periodo &&
  !a.proyecto_id &&
  !a.anulada_at &&
  !b.anulada_at &&
  !b.proyecto_id &&
  a.pagador_id === b.pagador_id &&
  a.periodo === b.periodo;

const comparar = (a: unknown, b: unknown) =>
  a === b ? 0 : a === null || a === undefined ? 1 : b === null || b === undefined ? -1 : a < b ? -1 : 1;

function cumple(f: Fila, col: string, expr: string): boolean {
  // or=(a.is.null,b.lt.x): alcanza con que se cumpla una.
  if (col === 'or')
    return expr
      .slice(1, -1)
      .split(',')
      .some((x) => cumple(f, x.slice(0, x.indexOf('.')), x.slice(x.indexOf('.') + 1)));
  const [, no, op, v] = /^(not\.)?([a-z]+)\.([\s\S]*)$/.exec(expr) ?? [];
  const x = f[col] ?? null;
  const r = ((): boolean => {
    switch (op) {
      case 'eq':
        return x !== null && String(x) === v;
      case 'neq':
        return x !== null && String(x) !== v;
      case 'is':
        return v === 'null' ? x === null : String(x) === v;
      case 'lt':
        return x !== null && (typeof x === 'number' ? x < Number(v) : String(x) < v!);
      case 'gte':
        return x !== null && (typeof x === 'number' ? x >= Number(v) : String(x) >= v!);
      case 'in':
        return v!
          .slice(1, -1)
          .split(',')
          .map((y) => y.replace(/^"|"$/g, ''))
          .includes(String(x));
      default:
        throw new Error(`postgrest_falso: operador ${expr}`);
    }
  })();
  return no ? !r : r;
}

export function postgrestFalso(tablas: Tablas): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const metodo = init?.method ?? 'GET';
    const tabla = url.pathname.split('/rest/v1/')[1] ?? '';
    const responder = (cuerpo: unknown, status = 200) =>
      new Response(status === 204 ? null : JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
    const filas = tablas[tabla];
    if (!filas) return responder({ code: 'PGRST205', message: `no existe ${tabla}` }, 404);
    const cab = new Headers(init?.headers);
    const una = (cab.get('accept') ?? '').includes('pgrst.object');
    const devolver = (cab.get('prefer') ?? '').includes('return=representation');
    const NO_FILTRO = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
    const filtros = [...url.searchParams].filter(([k]) => !NO_FILTRO.has(k));
    const elegidas = () => filas.filter((f) => filtros.every(([k, v]) => cumple(f, k, v)));
    const salida = (xs: Fila[], status = 200) => {
      if (!una) return responder(xs, status);
      return xs.length === 1 ? responder(xs[0], status) : responder({ code: 'PGRST116', message: 'no es una fila' }, 406);
    };
    if (metodo === 'GET') {
      const orden = (url.searchParams.get('order') ?? '').split(',').filter(Boolean);
      const xs = elegidas().sort((a, b) => {
        for (const o of orden) {
          const [col, dir] = o.split('.');
          const c = comparar(a[col!], b[col!]);
          if (c) return dir === 'desc' ? -c : c;
        }
        return 0;
      });
      const desde = Number(url.searchParams.get('offset') ?? 0);
      return salida(structuredClone(xs.slice(desde, desde + Number(url.searchParams.get('limit') ?? 1000))));
    }
    const cuerpo = init?.body ? (JSON.parse(String(init.body)) as Fila | Fila[]) : {};
    if (metodo === 'POST') {
      const claves = url.searchParams.get('on_conflict')?.split(',');
      const ignorar = (cab.get('prefer') ?? '').includes('ignore-duplicates');
      const out: Fila[] = [];
      for (const n of [cuerpo].flat()) {
        const previa = claves && filas.find((f) => claves.every((k) => (f[k] ?? null) === (n[k] ?? null)));
        if (previa) {
          if (!ignorar) out.push(Object.assign(previa, n));
          continue;
        }
        const nueva: Fila = { id: randomUUID(), created_at: new Date().toISOString(), ...DEFECTO[tabla]?.(), ...n };
        const repetida =
          (tabla === 'facturas' && filas.some((f) => mismaMensual(nueva, f))) ||
          (tabla === 'novedades' && filas.some((f) => f.cliente_id === nueva.cliente_id && f.periodo === nueva.periodo)) ||
          (tabla === 'novedades_envios' && filas.some((f) => f.novedad_id === nueva.novedad_id && f.contacto_id === nueva.contacto_id)) ||
          (tabla === 'cuenta_pagadores' && nueva.principal && filas.some((f) => f.principal && f.cliente_id === nueva.cliente_id));
        if (repetida) return responder({ code: '23505', message: 'duplicate key' }, 409);
        filas.push(nueva);
        out.push(nueva);
      }
      return devolver ? salida(structuredClone(out), 201) : responder(null, 201);
    }
    const xs = elegidas();
    if (metodo === 'PATCH' && tabla === 'novedades_lineas')
      // El disparador de la migración 62: solo en borrador, y mueve la hora de las novedades.
      for (const f of xs) {
        const n = tablas.novedades!.find((y) => y.id === f.novedad_id);
        if (n?.estado !== 'borrador') return responder({ code: '23514', message: 'Estas novedades ya se cerraron' }, 400);
        n.updated_at = ahora();
      }
    // Lo cerrado no cambia (migración 62).
    if (metodo === 'PATCH' && tabla === 'novedades' && xs.some((f) => f.estado !== 'borrador'))
      return responder({ code: '23514', message: 'Estas novedades ya se cerraron' }, 400);
    if (metodo === 'PATCH') xs.forEach((f) => Object.assign(f, cuerpo, tabla === 'novedades' ? { updated_at: ahora() } : {}));
    else if (metodo === 'DELETE') tablas[tabla] = filas.filter((f) => !xs.includes(f));
    return devolver ? salida(structuredClone(xs)) : responder(null, 204);
  };
}

/** Dos empresas con sus personas. La cuenta c1 es dueña del fee c2, cuya ejecutiva es `eje`. */
export const ID = {
  A: '00000000-0000-4000-8000-0000000000a1',
  B: '00000000-0000-4000-8000-0000000000b1',
  eje: '00000000-0000-4000-8000-000000000001',
  otra: '00000000-0000-4000-8000-000000000002',
  ope: '00000000-0000-4000-8000-000000000003',
  ger: '00000000-0000-4000-8000-000000000004',
  c1: '00000000-0000-4000-8000-0000000000c1',
  c2: '00000000-0000-4000-8000-0000000000c2',
  ajeno: '00000000-0000-4000-8000-0000000000c9',
  p1: '00000000-0000-4000-8000-0000000000d1',
} as const;

export function tablasBase(): Tablas {
  const usuario = (id: string, rol: string, tenant_id: string = ID.A) => ({
    id,
    tenant_id,
    nombre: `U-${rol}-${id.slice(-1)}`,
    email: `${id.slice(-1)}@geeks.test`,
    rol,
    activo: true,
  });
  const cliente = (id: string, nombre: string, x: Fila = {}) => ({
    id,
    tenant_id: ID.A,
    nombre,
    activo: true,
    es_prueba: false,
    empresa_id: null,
    ejecutiva_id: null,
    logo_url: null,
    config: {},
    deleted_at: null,
    ...x,
  });
  return {
    tenants: [{ id: ID.A, config: {} }],
    usuarios: [usuario(ID.eje, 'ejecutiva'), usuario(ID.otra, 'ejecutiva'), usuario(ID.ope, 'operaciones'), usuario(ID.ger, 'gerencia')],
    clientes: [
      cliente(ID.c1, 'Cuenta Uno'),
      cliente(ID.c2, 'Cuenta Uno || Fee', { empresa_id: ID.c1, ejecutiva_id: ID.eje }),
      cliente(ID.ajeno, 'De otra empresa', { tenant_id: ID.B }),
    ],
    proyectos: [],
    requerimientos: [],
    cliente_salud: [],
    clientes_datos_fiscales: [],
    notificaciones: [],
    audit_log: [],
    cuenta_contactos: [],
    cuenta_pagadores: [],
    cuenta_papeles: [],
    cuenta_mapa: [],
    proyectos_cobro: [],
    facturas: [],
    facturas_montos: [],
    facturas_enlaces: [],
    cuenta_alertas: [],
    novedades_cuenta: [],
    novedades: [],
    novedades_lineas: [],
    novedades_envios: [],
    novedades_enlaces: [],
    portal_pines: [],
  };
}
