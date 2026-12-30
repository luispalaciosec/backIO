/** Cuentas al día (docs/25): rutas, servicio, correo al cliente y avisos, contra una base en memoria. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { hoyLocal, sumarDias, type CuentaDetalle } from '@backio/shared';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  process.env.FRONTEND_URL = 'https://backio.test';
  process.env.RESEND_API_KEY = 'x';
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_c2VjcmV0by1kZS1wcnVlYmE=';
  return {
    notificar: vi.fn(),
    fetch: vi.fn(),
    correos: [] as Record<string, unknown>[],
    falla: false,
    fallaInsert: false,
    alEnviar: null as null | (() => Promise<unknown>),
  };
});
vi.mock('../lib/notificaciones', () => ({ notificar: m.notificar }));

import { ID, postgrestFalso, tablasBase, type Fila, type Tablas } from './apoyo/postgrest_falso';
import { olvidarCache } from '../lib/db/cache';
import { serviceClient } from '../lib/db/client';
import { avisarCuentas, revisarCuentas } from '../lib/cuentas/avisos';
import { abrirFacturasDelMes, agruparCuentas, anotarAlerta, avanceDeCobro, guardarPagador, resumenCuentas } from '../lib/cuentas/service';
import { redactarRuta } from '../lib/log';
import { confirmar } from '../routes/confirmar';
import { cuentas } from '../routes/v1/cuentas';
import { resendWebhook } from '../routes/webhooks/resend';

let t: Tablas;
let base: typeof fetch;
vi.stubGlobal('fetch', async (u: string | URL | Request, i?: RequestInit) => {
  const url = typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;
  if (url.includes('api.resend.com')) {
    if (m.falla) return new Response('no', { status: 500 });
    m.correos.push(JSON.parse(String(i?.body)) as Fila);
    await m.alEnviar?.();
    return Response.json({ id: `correo-${m.correos.length}` });
  }
  if (m.fallaInsert && url.includes('/rest/v1/facturas?') && i?.method === 'POST') {
    m.fallaInsert = false;
    return Response.json({ code: 'XX000', message: 'falla' }, { status: 500 });
  }
  return base(u, i);
});

const HOY = hoyLocal();
const ctx = (usuarioId: string | null, tenantId: string = ID.A) => ({ db: serviceClient(), tenantId, usuarioId, origen: 'ui' as const });
type Quien = { id: string; rol: string; tipo?: string; perfil?: string; tenant?: string };
const EJE: Quien = { id: ID.eje, rol: 'ejecutiva' };
const OTRA: Quien = { id: ID.otra, rol: 'ejecutiva' };
const OPE: Quien = { id: ID.ope, rol: 'operaciones' };
const GER: Quien = { id: ID.ger, rol: 'gerencia' };
let quien: Quien;
const app = new Hono()
  .use('/v1/*', async (c, next) => {
    c.set('auth', {
      tipo: quien.tipo ?? 'usuario',
      rol: quien.rol,
      perfil: quien.perfil,
      scopes: [],
      nombre: '',
      ctx: ctx(quien.id, quien.tenant),
    } as never);
    await next();
  })
  .route('/v1/cuentas', cuentas)
  .route('/confirmar', confirmar)
  .route('/resend', resendWebhook);
app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400));

async function pedir<T = CuentaDetalle>(
  como: Quien,
  metodo: string,
  ruta: string,
  json?: unknown,
): Promise<{ status: number; d: T & { error?: string } }> {
  quien = como;
  const r = await app.request(`/v1/cuentas${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: r.status, d: (await r.json()) as T & { error?: string } };
}
const calma = () => new Promise((r) => setTimeout(r, 20));

/** Deja la cuenta con quien recibe y su reemplazo, y una factura enviada. Devuelve sus ids. */
async function preparar(opts: { correo?: string; enviada?: string } = {}) {
  const c = `/${ID.c1}`;
  await pedir(EJE, 'POST', `${c}/contactos`, { nombre: 'Ana Recibe', correo: opts.correo ?? 'ana@cliente.test' });
  const { d: d2 } = await pedir(EJE, 'POST', `${c}/contactos`, { nombre: 'Beto Reemplazo', correo: 'beto@cliente.test' });
  const [ana, beto] = d2.contactos.map((x) => x.id) as [string, string];
  await pedir(EJE, 'PUT', `${c}/papeles`, { papel: 'recibe', pagador_id: 'principal', contacto_id: ana, reemplazo_id: beto });
  const { d } = await pedir(EJE, 'POST', `${c}/facturas`, {
    pagador_id: 'principal',
    periodo: HOY.slice(0, 7),
    concepto: 'Fee',
    monto: 1200.5,
  });
  const f = d.facturas[0]!.id;
  const enviada = opts.enviada ?? HOY;
  await pedir(EJE, 'POST', `/facturas/${f}/paso`, {
    paso: 'enviada',
    numero: '001-1',
    emitida_el: enviada,
    enviada_el: enviada,
    enviada_a: ana,
  });
  return { ana, beto, f };
}
async function mandarCorreo(f: string) {
  const { status } = await pedir(EJE, 'POST', `/facturas/${f}/correo`, { correo: 'ana@cliente.test' });
  expect(status).toBe(200);
  return /\/factura\/([A-Za-z0-9_-]+)/.exec(String(m.correos.at(-1)!.text))![1]!;
}
const responderCliente = (token: string, respuesta: string) =>
  app.request(`/confirmar/${token}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ respuesta }),
  });

beforeEach(() => {
  t = tablasBase();
  base = postgrestFalso(t);
  olvidarCache();
  m.notificar.mockReset().mockResolvedValue(1);
  m.correos.length = 0;
  m.falla = false;
  m.fallaInsert = false;
  m.alEnviar = null;
});

describe('quién entra', () => {
  it('ni colaboradores, ni llaves de API, ni agentes', async () => {
    for (const x of [
      { ...EJE, rol: 'colaborador' },
      { ...EJE, tipo: 'api_key' },
      { ...EJE, perfil: 'oauth' },
    ])
      expect((await pedir(x, 'GET', '')).status).toBe(403);
    expect((await pedir(OPE, 'GET', '')).status).toBe(200);
  });
  it('no se llega a la cuenta ni a la factura de otra empresa', async () => {
    const { f } = await preparar();
    expect((await pedir(EJE, 'GET', `/${ID.ajeno}`)).status).toBe(404);
    const deB = { ...GER, tenant: ID.B };
    expect((await pedir(deB, 'POST', `/facturas/${f}/paso`, { paso: 'pagada', pagada_el: HOY })).status).toBe(404);
    expect((await pedir(deB, 'PUT', `/${ID.c1}/papeles`, { papel: 'decide', contacto_id: null, reemplazo_id: null })).status).toBe(404);
  });
});

describe('cuentas', () => {
  it('el fee y su empresa son una sola cuenta, con la ejecutiva del fee', async () => {
    const { d } = await pedir<{ items: { cliente_id: string; mia: boolean }[] }>(EJE, 'GET', '');
    expect(d.items).toHaveLength(1);
    expect(d.items[0]).toMatchObject({ cliente_id: ID.c1, mia: true });
    expect((await pedir(EJE, 'GET', `/${ID.c2}`)).d.cliente_id).toBe(ID.c1);
  });
  it('los de prueba no entran; el fee sigue con su empresa aunque esté inactiva, para no perder su mapa', () => {
    const c = (id: string, x: Fila = {}) => ({ id, activo: true, es_prueba: false, ...x }) as never;
    const g = agruparCuentas([c('a', { es_prueba: true }), c('b', { activo: false }), c('d', { empresa_id: 'b' })]);
    expect(g.map((x) => [x.duena.id, x.activa, x.ids])).toEqual([['b', true, ['b', 'd']]]);
  });
  it('un cliente dado de baja con facturas abiertas sigue a la vista hasta que pague', async () => {
    const { f } = await preparar({ enviada: '2026-12-01' });
    for (const c of t.clientes!.slice(0, 2)) c.activo = false;
    olvidarCache();
    const [c] = await resumenCuentas(ctx(ID.eje), '2026-12-30');
    expect(c).toMatchObject({ cliente_id: ID.c1, mia: true });
    expect(c!.alertas.map((a) => a.tipo)).toContain('sin_confirmar');
    const r = await pedir(EJE, 'POST', `/facturas/${f}/paso`, { paso: 'pagada', pagada_el: HOY });
    expect(r).toMatchObject({ status: 200, d: { facturas: [{ estado: 'pagada' }] } });
    expect(await resumenCuentas(ctx(ID.eje))).toEqual([]);
  });
  it('si a un cliente se le pone empresa después, su mapa y sus facturas no quedan huérfanos', async () => {
    const { f, ana } = await preparar();
    t.clientes![0]!.empresa_id = ID.p1;
    t.clientes![1]!.empresa_id = ID.p1;
    t.clientes!.push({ ...t.clientes![0]!, id: ID.p1, nombre: 'Grupo', empresa_id: null });
    olvidarCache();
    const { d } = await pedir(EJE, 'GET', `/${ID.c1}`);
    expect(d.cliente_id).toBe(ID.p1);
    expect(d.facturas.map((x) => x.id)).toEqual([f]);
    expect(d.mapa.pagadores[0]!.papeles[0]!.persona!.id).toBe(ana);
    expect((await pedir(EJE, 'PUT', `/${ID.p1}/contactos/${ana}/salida`, { salio_el: HOY })).status).toBe(200);
  });
  it('sin la migración 61 lo dice con claridad y la tarea diaria no falla', async () => {
    delete t.cuenta_contactos;
    const r = await pedir(EJE, 'GET', '');
    expect(r.status).toBe(503);
    expect(r.d.error).toContain('migración 61');
    expect(await revisarCuentas(ctx(null))).toBe('falta la migración 61');
  });
});

describe('unir proyectos en una empresa', () => {
  const nuevo = (id: string, nombre: string, x: Fila = {}) => t.clientes!.push({ ...t.clientes![0]!, id, nombre, empresa_id: null, ...x });
  const N = (n: number) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`;
  const unir = (q: Quien, cliente: string, empresa: object, clientes: string[]) =>
    pedir(q, 'PUT', `/${cliente}/empresa`, { empresa, clientes });
  const tres = () => [1, 2, 3].forEach((n) => nuevo(N(n), `Dibujos || ${n}`, { ejecutiva_id: ID.eje }));

  it('crea la empresa y los tres proyectos pasan a ser una sola cuenta', async () => {
    tres();
    const { status, d } = await unir(EJE, N(1), { nombre: 'Dibujos SA' }, [N(1), N(2), N(3)]);
    expect(status).toBe(200);
    expect(d).toMatchObject({ cliente: 'Dibujos SA', mia: true });
    expect(d.clientes.map((x) => x.id)).toEqual([N(1), N(2), N(3)]);
    const lista = (await pedir<{ items: CuentaDetalle[] }>(EJE, 'GET', '')).d.items;
    expect(lista.map((x) => x.cliente).sort()).toEqual(['Cuenta Uno', 'Dibujos SA']);
    for (const n of [1, 2, 3]) expect((await pedir(EJE, 'GET', `/${N(n)}`)).d.cliente_id).toBe(d.cliente_id);
  });
  it('lo ya cargado en un proyecto no se pierde al unirlo, y quitarlo del grupo lo vuelve a separar', async () => {
    tres();
    await pedir(EJE, 'POST', `/${N(1)}/contactos`, { nombre: 'Ana' });
    const { d } = await unir(EJE, N(1), { id: N(2) }, [N(1), N(3)]);
    expect([d.cliente_id, d.contactos.map((x) => x.nombre)]).toEqual([N(2), ['Ana']]);
    await unir(EJE, N(2), { id: N(2) }, [N(3)]);
    expect((await pedir(EJE, 'GET', `/${N(1)}`)).d).toMatchObject({ cliente_id: N(1), clientes: [] });
  });
  it('una ejecutiva no puede meter en su empresa el cliente de otra; operaciones y gerencia sí', async () => {
    tres();
    nuevo(N(4), 'De otra ejecutiva', { ejecutiva_id: ID.otra });
    expect((await unir(EJE, N(1), { id: N(1) }, [N(2), N(4)])).status).toBe(403);
    expect((await unir(OTRA, N(1), { id: N(4) }, [N(1)])).status).toBe(403);
    expect(t.clientes!.every((c) => c.id === ID.c2 || !c.empresa_id)).toBe(true);
    expect((await unir(OPE, N(1), { id: N(1) }, [N(2), N(4)])).status).toBe(200);
  });
  it('no acepta clientes de otro tenant, una empresa que ya es de otra, ni separar a medias un grupo', async () => {
    tres();
    expect((await unir(GER, N(1), { id: N(1) }, [ID.ajeno])).status).toBe(404);
    expect((await unir(GER, N(1), { id: ID.c2 }, [N(1)])).status).toBe(422);
    expect((await unir(GER, N(1), { id: N(1) }, [ID.c1])).status).toBe(422);
    t.clientes![0]!.slug = 'cuenta-uno';
    expect((await unir(GER, N(1), { nombre: 'Cuenta Uno' }, [N(1)])).status).toBe(409);
  });
  it('un contacto del CRM sin trabajo no aparece en la lista', async () => {
    nuevo(N(5), 'Solo contacto');
    const { d } = await pedir<{ items: CuentaDetalle[] }>(GER, 'GET', '');
    expect(d.items.map((x) => x.cliente)).toEqual(['Cuenta Uno']);
    await pedir(GER, 'POST', `/${N(5)}/contactos`, { nombre: 'Ana' });
    expect((await pedir<{ items: CuentaDetalle[] }>(GER, 'GET', '')).d.items).toHaveLength(2);
  });
});

describe('varios papeles a la vez', () => {
  it('una persona toma dos papeles de una, y puede soltar otro', async () => {
    const { ana, beto } = await preparar();
    const poner = (x: object) =>
      pedir(EJE, 'PUT', `/${ID.c1}/papeles`, { pagador_id: t.cuenta_pagadores![0]!.id, reemplazo_id: null, ...x });
    const { d } = await poner({ papeles: ['decide', 'paga'], contacto_id: beto });
    expect(d.papeles.map((p) => `${p.papel}:${p.contacto_id === ana ? 'ana' : 'beto'}`).sort()).toEqual([
      'decide:beto',
      'paga:beto',
      'recibe:ana',
    ]);
    const r = await poner({ papeles: ['paga'], soltar: ['decide'], contacto_id: beto });
    expect(r.d.mapa.cliente).toEqual([]);
    expect((await poner({ papeles: ['paga'], soltar: ['paga'], contacto_id: beto })).status).toBe(400);
  });
});

describe('montos', () => {
  it('los ven gerencia y la ejecutiva de la cuenta; operaciones y otra ejecutiva, no', async () => {
    await preparar();
    const ver = async (q: Quien) => (await pedir(q, 'GET', `/${ID.c1}`)).d;
    expect((await ver(EJE)).facturas[0]!.monto).toBe(1200.5);
    expect((await ver(GER)).facturas[0]!.monto).toBe(1200.5);
    for (const q of [OPE, OTRA]) {
      const d = await ver(q);
      expect(d.ve_montos).toBe(false);
      expect(d.facturas[0]!.monto).toBeNull();
    }
  });
  it('tampoco los cambian, ni pidiendo la factura por su id', async () => {
    const { f } = await preparar();
    expect((await pedir(OTRA, 'PATCH', `/facturas/${f}`, { monto: 1 })).status).toBe(403);
    expect((await pedir(OPE, 'POST', `/${ID.c1}/facturas`, { pagador_id: 'principal', concepto: 'x', monto: 1 })).status).toBe(403);
    expect(t.facturas_montos![0]!.monto).toBe(1200.5);
    expect(t.facturas).toHaveLength(1);
  });
});

describe('mapa', () => {
  it('la primera escritura crea la razón social una sola vez y arranca la vigencia', async () => {
    await preparar();
    expect(t.cuenta_pagadores).toHaveLength(1);
    expect(t.cuenta_mapa).toHaveLength(1);
    const antes = t.cuenta_mapa![0]!.confirmado_at;
    t.cuenta_mapa![0]!.confirmado_at = '2026-01-01T12:00:00Z';
    await pedir(EJE, 'PUT', `/${ID.c1}/papeles`, { papel: 'decide', contacto_id: null, reemplazo_id: null });
    expect(t.cuenta_mapa![0]!.confirmado_at).toBe('2026-01-01T12:00:00Z');
    await pedir(EJE, 'POST', `/${ID.c1}/confirmar-mapa`);
    expect(String(t.cuenta_mapa![0]!.confirmado_at) >= String(antes)).toBe(true);
  });
  it('se va quien recibe: rojo, aviso al instante a los tres y una sola vez', async () => {
    const { ana, beto } = await preparar();
    await calma();
    m.notificar.mockClear();
    const { d } = await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${ana}/salida`, { salio_el: HOY });
    expect(d.mapa.color).toBe('rojo');
    expect(d.alertas[0]).toMatchObject({ tipo: 'persona_salio', llamar: { id: beto } });
    await calma();
    expect(m.notificar.mock.calls.map((x) => (x[2] as { usuarioIds: string[] }).usuarioIds[0]).sort()).toEqual(
      [ID.eje, ID.ope, ID.ger].sort(),
    );
    await avisarCuentas(ctx(null));
    expect(m.notificar).toHaveBeenCalledTimes(3);
    // El reemplazo toma el papel: se apaga y, si vuelve a pasar, avisa de nuevo.
    const r = await pedir(EJE, 'PUT', `/${ID.c1}/papeles`, {
      papel: 'recibe',
      pagador_id: d.pagadores[0]!.id,
      contacto_id: beto,
      reemplazo_id: null,
    });
    expect(r.d.alertas.filter((a) => a.tipo === 'persona_salio')).toEqual([]);
    await calma();
    expect(t.cuenta_alertas!.filter((a) => String(a.clave).startsWith('persona_salio'))).toEqual([]);
  });
  it('el papel de quien se fue no se puede dejar vacío: el rojo se quita cuando otra persona lo toma', async () => {
    const { ana } = await preparar();
    const pagador_id = t.cuenta_pagadores![0]!.id;
    const vaciar = () => pedir(EJE, 'PUT', `/${ID.c1}/papeles`, { papel: 'recibe', pagador_id, contacto_id: null, reemplazo_id: null });
    await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${ana}/salida`, { salio_el: HOY });
    expect((await vaciar()).status).toBe(422);
    await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${ana}/salida`, { salio_el: null });
    expect((await vaciar()).status).toBe(200);
    expect((await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${ana}/salida`, { salio_el: sumarDias(HOY, 3) })).status).toBe(422);
  });
  it('dos primeros guardados a la vez crean una sola razón social y una sola factura del mes', async () => {
    const nueva = () => pedir(EJE, 'POST', `/${ID.c1}/facturas`, { pagador_id: 'principal', periodo: HOY.slice(0, 7), concepto: 'Fee' });
    const rs = await Promise.all([nueva(), nueva()]);
    expect(rs.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(t.cuenta_pagadores).toHaveLength(1);
    expect(t.facturas).toHaveLength(1);
  });
  it('nadie que ya se fue entra a un papel, ni alguien de otra cuenta', async () => {
    const { ana, beto } = await preparar();
    await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${beto}/salida`, { salio_el: HOY });
    const poner = (contacto_id: string, reemplazo_id: string | null = null) =>
      pedir(EJE, 'PUT', `/${ID.c1}/papeles`, { papel: 'paga', pagador_id: 'principal', contacto_id, reemplazo_id });
    expect((await poner(beto)).status).toBe(422);
    expect((await poner(ID.p1)).status).toBe(404);
    expect((await poner(ana, ana)).status).toBe(422);
  });
  it('la auditoría no guarda datos personales', async () => {
    await preparar();
    await calma();
    expect(JSON.stringify(t.audit_log)).not.toMatch(/Ana|cliente\.test/);
    expect(t.audit_log!.length).toBeGreaterThan(3);
  });
});

describe('recorrido de la factura', () => {
  const paso = (f: string, d: object) => pedir(EJE, 'POST', `/facturas/${f}/paso`, d);
  it('recibida exige quién confirmó; retención solo si el cliente la entrega', async () => {
    const { f } = await preparar();
    expect((await paso(f, { paso: 'recibida', recibida_el: HOY, medio: 'llamada' })).status).toBe(422);
    t.cuenta_pagadores![0]!.entrega_retencion = false;
    expect((await paso(f, { paso: 'recibida', recibida_el: HOY, medio: 'retencion' })).status).toBe(422);
    expect((await paso(f, { paso: 'recibida', recibida_el: sumarDias(HOY, 1), medio: 'llamada', confirmo: 'Ana' })).status).toBe(422);
    // Por la API nadie puede fingir que confirmó el cliente.
    expect((await paso(f, { paso: 'recibida', recibida_el: HOY, medio: 'correo_backio', confirmo: 'Ana' })).status).toBe(400);
    const { d } = await paso(f, { paso: 'recibida', recibida_el: HOY, medio: 'llamada', confirmo: 'Ana' });
    expect(d.facturas[0]!.estado).toBe('recibida');
  });
  it('no se salta pasos y cada uno se puede deshacer', async () => {
    const { d } = await pedir(EJE, 'POST', `/${ID.c1}/facturas`, { pagador_id: 'principal', concepto: 'Fee' });
    const f = d.facturas[0]!.id;
    expect((await paso(f, { paso: 'pagada', pagada_el: HOY })).status).toBe(409);
    expect((await pedir(EJE, 'POST', `/facturas/${f}/deshacer`)).status).toBe(409);
    await paso(f, { paso: 'enviada', numero: '9', emitida_el: HOY, enviada_el: HOY });
    await paso(f, { paso: 'pagada', pagada_el: HOY });
    expect((await pedir(EJE, 'POST', `/facturas/${f}/deshacer`)).d.facturas[0]!.estado).toBe('enviada');
    expect((await pedir(EJE, 'POST', `/facturas/${f}/deshacer`)).d.facturas[0]!.estado).toBe('por_facturar');
  });
  it('deshacer desde dos pantallas: la segunda no borra un paso más', async () => {
    const { f } = await preparar();
    await paso(f, { paso: 'pagada', pagada_el: HOY });
    expect((await pedir(EJE, 'POST', `/facturas/${f}/deshacer`, { desde: 'pagada' })).status).toBe(200);
    expect((await pedir(EJE, 'POST', `/facturas/${f}/deshacer`, { desde: 'pagada' })).status).toBe(409);
    expect(t.facturas![0]!.enviada_el).toBe(HOY);
  });
  it('dos facturas del mismo mes y razón social: la segunda se rechaza', async () => {
    await preparar();
    const r = await pedir(EJE, 'POST', `/${ID.c1}/facturas`, { pagador_id: 'principal', periodo: HOY.slice(0, 7), concepto: 'Fee' });
    expect(r.status).toBe(409);
  });
  it('«todos los meses» abre la del mes una sola vez, y la anulada no se vuelve a abrir', async () => {
    const reglas = {
      nombre: 'Uno SA',
      ruc: '',
      dia_tope: 31,
      plazo_dias: 30,
      plazo_desde: 'emision',
      entrega_retencion: false,
      factura_mensual: true,
    };
    const { d } = await pedir(EJE, 'PUT', `/${ID.c1}/pagadores/principal`, reglas);
    expect(d.facturas).toHaveLength(1);
    await Promise.all([revisarCuentas(ctx(null)), revisarCuentas(ctx(null))]);
    expect(t.facturas).toHaveLength(1);
    await paso(d.facturas[0]!.id, { paso: 'anulada', motivo: 'Este mes no hay fee' });
    await revisarCuentas(ctx(null));
    expect(t.facturas).toHaveLength(1);
  });
});

describe('cuándo se empieza a facturar cada mes', () => {
  const reglas = (x: object) => ({
    nombre: 'Uno SA',
    ruc: null,
    dia_tope: 10,
    plazo_dias: 30,
    plazo_desde: 'emision' as const,
    entrega_retencion: false,
    factura_mensual: true,
    activo: true,
    ...x,
  });
  const meses = () => t.facturas!.map((f) => f.periodo);
  it('activado después del tope: la primera es la del mes siguiente, no nace vencida', async () => {
    await guardarPagador(ctx(ID.eje), ID.c1, 'principal', reglas({}), '2027-01-15');
    expect(await abrirFacturasDelMes(ctx(null), '2027-01-18')).toMatchObject({ abiertas: 0 });
    expect(await abrirFacturasDelMes(ctx(null), '2027-02-01')).toMatchObject({ abiertas: 1 });
    // Volver a guardar las reglas no mueve el mes de arranque.
    await guardarPagador(ctx(ID.eje), ID.c1, String(t.cuenta_pagadores![0]!.id), reglas({ plazo_dias: 15 }), '2027-02-20');
    await abrirFacturasDelMes(ctx(null), '2027-02-22');
    expect(meses()).toEqual(['2027-02-01']);
  });
  it('un error en una cuenta no deja a las demás sin factura ni sin avisos', async () => {
    t.clientes!.push({ ...t.clientes![0]!, id: ID.p1, nombre: 'Otra cuenta' });
    olvidarCache();
    await guardarPagador(ctx(ID.eje), ID.c1, null, reglas({ dia_tope: 31 }), '2027-01-02');
    await guardarPagador(ctx(ID.eje), ID.p1, null, reglas({ dia_tope: 31 }), '2027-01-02');
    t.facturas!.length = 0;
    m.fallaInsert = true;
    expect(await abrirFacturasDelMes(ctx(null), '2027-01-03')).toEqual({ abiertas: 1, con_error: 1 });
    expect(await abrirFacturasDelMes(ctx(null), '2027-01-04')).toEqual({ abiertas: 1, con_error: 0 });
  });
});

describe('proyectos fuera de fee', () => {
  const pr = '00000000-0000-4000-8000-0000000000f1';
  beforeEach(() => {
    t.proyectos!.push({
      id: pr, tenant_id: ID.A, cliente_id: ID.c2, nombre: 'Landing', estado: 'en_ejecucion', fecha_inicio: '2027-01-04',
      recurrencia_id: null, prometio_cotizacion_id: null, created_at: '2027-01-04T15:00:00Z', deleted_at: null,
    }); // prettier-ignore
    t.requerimientos!.push({
      id: 'r1',
      tenant_id: ID.A,
      proyecto_id: pr,
      estado_operativo: 'en_ejecucion',
      completado_at: null,
      deleted_at: null,
    });
  });
  it('en marcha sin decir cómo se cobra: avisa hasta que se define', async () => {
    const [c] = await resumenCuentas(ctx(ID.eje), '2027-01-06');
    expect(c!.alertas.map((a) => a.tipo)).toEqual(['sin_definir_cobro']);
    expect((await pedir(EJE, 'PUT', `/${ID.c1}/cobro`, { proyecto_ids: [pr], modo: 'sin_cobro' })).status).toBe(422);
    await pedir(EJE, 'PUT', `/${ID.c1}/cobro`, { proyecto_ids: [pr], modo: 'sin_cobro', motivo: 'Cortesía' });
    expect((await resumenCuentas(ctx(ID.eje), '2027-01-06'))[0]!.alertas).toEqual([]);
    expect((await pedir(EJE, 'PUT', `/${ID.c1}/cobro`, { proyecto_ids: [ID.p1], modo: 'fee' })).status).toBe(404);
  });
  it('arranque y entrega salen de las tareas; una cancelada no cuenta', () => {
    const p = { fecha_inicio: '2027-01-02', created_at: '2027-01-04T15:00:00Z' };
    const x = (estado_operativo: string, completado_at: string | null = null) => ({ proyecto_id: pr, estado_operativo, completado_at });
    expect(avanceDeCobro(p, [x('backlog')], '2027-02-01')).toEqual({ empezo_el: null, entregado_el: null });
    expect(avanceDeCobro(p, [x('completado', '2027-01-09T01:00:00Z'), x('backlog')], '2027-02-01')).toEqual({
      empezo_el: '2027-01-04',
      entregado_el: null,
    });
    expect(avanceDeCobro(p, [x('completado', '2027-01-09T01:00:00Z'), x('cancelado')], '2027-02-01').entregado_el).toBe('2027-01-08');
  });
});

describe('correo al cliente', () => {
  it('la ejecutiva ve antes lo que se envía; sin monto, y la respuesta le llega a ella', async () => {
    const { f } = await preparar();
    const { d } = await pedir<{ asunto: string; para: { correo: string }; parrafos: string[] }>(EJE, 'GET', `/facturas/${f}/correo`);
    expect(d.para.correo).toBe('ana@cliente.test');
    expect(m.correos).toHaveLength(0);
    await mandarCorreo(f);
    const [c] = m.correos;
    expect(c).toMatchObject({ to: ['ana@cliente.test'], subject: d.asunto, reply_to: '1@geeks.test' });
    expect(String(c!.html)).toContain(d.parrafos[1]!.split('¿')[0]!.trim());
    expect(`${String(c!.html)}${String(c!.text)}`).not.toMatch(/1200|1\.200/);
    // En la base queda solo la huella.
    const token = /\/factura\/([A-Za-z0-9_-]+)/.exec(String(c!.text))![1]!;
    expect(JSON.stringify(t.facturas_enlaces)).not.toContain(token);
    expect(redactarRuta(`/api/confirmar/${token}`)).toBe('/api/confirmar/[redactado]');
  });
  it('no lo envía otra ejecutiva, ni a una dirección distinta de la que se aprobó, ni dos veces seguidas', async () => {
    const { f } = await preparar();
    const enviar = (q: Quien, correo = 'ana@cliente.test') => pedir(q, 'POST', `/facturas/${f}/correo`, { correo });
    expect((await enviar(OTRA)).status).toBe(403);
    expect((await enviar(EJE, 'otro@cliente.test')).status).toBe(409);
    expect((await enviar(EJE)).status).toBe(200);
    expect((await enviar(EJE)).status).toBe(409);
    expect(m.correos).toHaveLength(1);
  });
  it('si el correo falla no queda un enlace enviado', async () => {
    const { f } = await preparar();
    m.falla = true;
    expect((await pedir(EJE, 'POST', `/facturas/${f}/correo`, { correo: 'ana@cliente.test' })).status).toBe(502);
    expect(t.facturas_enlaces).toHaveLength(0);
  });
  it('abrir el enlace no confirma; el botón sí, y una sola vez', async () => {
    const { f } = await preparar();
    const token = await mandarCorreo(f);
    for (let i = 0; i < 3; i++) {
      const v = (await (await app.request(`/confirmar/${token}`)).json()) as Fila;
      expect(v).toEqual({ numero: '001-1', enviada_el: HOY, estado: 'pendiente' });
    }
    expect(t.facturas![0]!.recibida_el).toBeNull();
    const rs = await Promise.all([responderCliente(token, 'recibida'), responderCliente(token, 'no_corresponde')]);
    const estados = await Promise.all(rs.map(async (r) => ((await r.json()) as Fila).estado));
    expect(new Set(estados).size).toBe(1);
    expect(t.facturas![0]).toMatchObject({
      recibida_el: HOY,
      recibida_medio: 'correo_backio',
      recibida_confirmo: 'Ana Recibe',
      no_corresponde_at: null,
    });
  });
  it('enlace inventado o caducado: 404', async () => {
    const { f } = await preparar();
    const token = await mandarCorreo(f);
    expect((await app.request(`/confirmar/${'x'.repeat(43)}`)).status).toBe(404);
    t.facturas_enlaces![0]!.expira_at = '2020-01-01T00:00:00Z';
    expect((await responderCliente(token, 'recibida')).status).toBe(404);
    expect(t.facturas![0]!.recibida_el).toBeNull();
  });
  it('«ya no me corresponde»: avisa al instante y propone al reemplazo, no a la misma persona', async () => {
    const { f, beto } = await preparar();
    const token = await mandarCorreo(f);
    await calma();
    m.notificar.mockClear();
    await responderCliente(token, 'no_corresponde');
    await calma();
    expect(m.notificar).toHaveBeenCalledTimes(2); // ejecutiva y operaciones
    const { d } = await pedir<{ para: { correo: string } }>(EJE, 'GET', `/facturas/${f}/correo`);
    expect(d.para.correo).toBe('beto@cliente.test');
    // Ya reenviada a otra persona, la respuesta de la anterior no la vuelve a poner en rojo.
    await pedir(EJE, 'POST', `/facturas/${f}/correo`, { correo: 'beto@cliente.test' });
    expect(t.facturas![0]).toMatchObject({ enviada_a: beto, no_corresponde_at: null });
  });
  it('un enlace viejo deja de servir al reenviar, al irse la persona, al deshacer o al cambiar el número', async () => {
    const { f, ana } = await preparar();
    const paso = (d: object) => pedir(EJE, 'POST', `/facturas/${f}/paso`, d);
    const otraVez = () => (t.facturas_enlaces!.forEach((e) => (e.enviado_at = '2026-01-01T00:00:00Z')), mandarCorreo(f));
    const muerto = async (token: string) => {
      expect((await responderCliente(token, 'recibida')).status).toBe(404);
      expect(t.facturas![0]!.recibida_el).toBeNull();
    };
    const uno = await mandarCorreo(f);
    const dos = await otraVez();
    await muerto(uno);
    await pedir(EJE, 'PATCH', `/facturas/${f}`, { numero: '001-2' });
    await muerto(dos);
    const tres = await otraVez();
    await pedir(EJE, 'POST', `/facturas/${f}/deshacer`);
    await paso({ paso: 'enviada', numero: '001-3', emitida_el: HOY, enviada_el: HOY, enviada_a: ana });
    await muerto(tres);
    const cuatro = await otraVez();
    await pedir(EJE, 'PUT', `/${ID.c1}/contactos/${ana}/salida`, { salio_el: HOY });
    await muerto(cuatro);
  });
  const mandar = (email_id: string, o: { tipo?: string; firma?: string; ts?: number; tags?: object } = {}) => {
    const body = JSON.stringify({ type: o.tipo ?? 'email.bounced', data: { email_id, tags: o.tags } });
    const ts = String(o.ts ?? Math.floor(Date.now() / 1000));
    const firma = createHmac('sha256', Buffer.from('c2VjcmV0by1kZS1wcnVlYmE=', 'base64')).update(`m1.${ts}.${body}`).digest('base64');
    return app.request('/resend', {
      method: 'POST',
      body,
      headers: { 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': o.firma ?? `v1,${firma}` },
    });
  };
  it('un rebote que llega antes de terminar de enviar no se pierde', async () => {
    const { f } = await preparar();
    m.alEnviar = async () => {
      const tags = Object.fromEntries((m.correos.at(-1)!.tags as { name: string; value: string }[]).map((x) => [x.name, x.value]));
      return mandar('todavia-sin-guardar', { tags });
    };
    await mandarCorreo(f);
    expect(t.facturas![0]!.rebotado_at).not.toBeNull();
  });
  it('si el correo no sale, la factura conserva el rebote o el «ya no me corresponde» que tenía', async () => {
    const { f } = await preparar();
    t.facturas![0]!.rebotado_at = '2026-12-30T12:00:00Z';
    m.falla = true;
    expect((await pedir(EJE, 'POST', `/facturas/${f}/correo`, { correo: 'ana@cliente.test' })).status).toBe(502);
    expect(t.facturas![0]!.rebotado_at).toBe('2026-12-30T12:00:00Z');
  });
  it('rebote de Resend: solo con firma válida, y solo si es de una confirmación', async () => {
    const { f } = await preparar();
    await mandarCorreo(f);
    expect((await mandar('correo-1', { firma: 'v1,AAAA' })).status).toBe(401);
    expect((await mandar('correo-1', { ts: Math.floor(Date.now() / 1000) - 900 })).status).toBe(401);
    await mandar('correo-1', { tipo: 'email.delivered' });
    await mandar('correo-de-otra-cosa');
    expect(t.facturas![0]!.rebotado_at).toBeNull();
    expect(((await (await mandar('correo-1')).json()) as Fila).registrado).toBe(true);
    expect(t.facturas![0]!.rebotado_at).not.toBeNull();
  });
});

describe('avisos', () => {
  it('uno por nivel; al subir, otro; y todo junto en un correo por persona', async () => {
    await preparar({ enviada: '2026-12-01' });
    await calma();
    m.notificar.mockClear();
    const correr = (hoy: string) => avisarCuentas(ctx(null), { hoy });
    await correr('2026-12-03');
    await correr('2026-12-04');
    expect(m.notificar).toHaveBeenCalledTimes(1); // nivel 1: solo la ejecutiva
    await correr('2026-12-08');
    await correr('2026-12-09');
    expect(m.notificar).toHaveBeenCalledTimes(4); // nivel 2: los tres
  });
  it('dos corridas a la vez no repiten', async () => {
    await preparar({ enviada: '2026-12-01' });
    await calma();
    m.notificar.mockClear();
    await Promise.all([avisarCuentas(ctx(null), { hoy: '2026-12-03' }), avisarCuentas(ctx(null), { hoy: '2026-12-03' })]);
    expect(m.notificar).toHaveBeenCalledTimes(1);
  });
  it('si no se pudo guardar el aviso, la próxima vez lo intenta', async () => {
    await preparar({ enviada: '2026-12-01' });
    await calma();
    m.notificar.mockReset().mockRejectedValueOnce(new Error('base')).mockResolvedValue(1);
    await avisarCuentas(ctx(null), { hoy: '2026-12-03' });
    await avisarCuentas(ctx(null), { hoy: '2026-12-03' });
    expect(m.notificar).toHaveBeenCalledTimes(2);
  });
  it('si falla una persona, al reintentar solo se le avisa a ella', async () => {
    await preparar({ enviada: '2026-12-01' });
    await calma();
    const aQuien = () => m.notificar.mock.calls.map((x) => (x[2] as { usuarioIds: string[] }).usuarioIds[0]);
    m.notificar.mockReset().mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('base')).mockResolvedValue(1);
    await avisarCuentas(ctx(null), { hoy: '2026-12-09' });
    expect(aQuien()).toHaveLength(3);
    const falto = aQuien()[1];
    m.notificar.mockClear();
    await avisarCuentas(ctx(null), { hoy: '2026-12-10' });
    expect(aQuien()).toEqual([falto]);
    await avisarCuentas(ctx(null), { hoy: '2026-12-11' });
    expect(aQuien()).toEqual([falto]);
  });
  it('si el proceso se cayó después de apartar el aviso, se vuelve a intentar', async () => {
    const { f } = await preparar({ enviada: '2026-12-01' });
    await calma();
    m.notificar.mockClear();
    const apartada = (hace: number) => {
      t.cuenta_alertas = [
        { tenant_id: ID.A, clave: `sin_confirmar:${f}`, cliente_id: ID.c1, nivel_avisado: 0, avisados: [], nota: null, pospuesta_hasta: null, pospuesta_nivel: null, reservado_at: new Date(Date.now() - hace).toISOString() },
      ]; // prettier-ignore
      return avisarCuentas(ctx(null), { hoy: '2026-12-03' });
    };
    await apartada(60_000);
    expect(m.notificar).not.toHaveBeenCalled();
    await apartada(3_600_000);
    expect(m.notificar).toHaveBeenCalledTimes(1);
  });
  it('en espera: vuelve a avisar al terminar, y la espera no frena la subida a gerencia', async () => {
    const { f } = await preparar({ enviada: '2026-12-01' });
    await calma();
    const correr = (hoy: string) => (m.notificar.mockClear(), avisarCuentas(ctx(null), { hoy }));
    await correr('2026-12-03');
    expect(m.notificar).toHaveBeenCalledTimes(1);
    await anotarAlerta(ctx(ID.eje), ID.c1, `sin_confirmar:${f}`, { nota: 'Llamé', pospuesta_hasta: '2026-12-04' }, '2026-12-03');
    await correr('2026-12-04');
    expect(m.notificar).not.toHaveBeenCalled();
    await correr('2026-12-05');
    expect(m.notificar).toHaveBeenCalledTimes(1);
    await correr('2026-12-06');
    expect(m.notificar).not.toHaveBeenCalled();
    await anotarAlerta(ctx(ID.eje), ID.c1, `sin_confirmar:${f}`, { nota: 'Otra vez', pospuesta_hasta: '2026-12-09' }, '2026-12-07');
    await correr('2026-12-08'); // sube a nivel 2 aunque siga en espera
    expect(m.notificar).toHaveBeenCalledTimes(3);
  });
  it('sin ejecutiva activa, la toma operaciones', async () => {
    await preparar({ enviada: '2026-12-01' });
    await calma();
    t.usuarios![0]!.activo = false;
    olvidarCache();
    m.notificar.mockClear();
    await avisarCuentas(ctx(null), { hoy: '2026-12-03' });
    expect(m.notificar.mock.calls[0]![2]).toEqual({ usuarioIds: [ID.ope] });
  });
  it('se pospone hasta 2 días hábiles, con nota, y no cierra la alerta', async () => {
    const { f } = await preparar({ enviada: '2026-12-01' });
    const clave = `sin_confirmar:${f}`;
    const poner = (pospuesta_hasta: string) =>
      pedir(EJE, 'PUT', `/${ID.c1}/alertas`, { clave, nota: 'Llamé, me devuelven la llamada', pospuesta_hasta });
    expect((await poner(sumarDias(HOY, 10))).status).toBe(422);
    const { d, status } = await poner(HOY);
    expect(status).toBe(200);
    expect(d.alertas.find((a) => a.clave === clave)).toMatchObject({ pospuesta_hasta: HOY, nota: 'Llamé, me devuelven la llamada' });
    m.notificar.mockClear();
    await avisarCuentas(ctx(null));
    expect(m.notificar).not.toHaveBeenCalled();
    await avisarCuentas(ctx(null), { hoy: sumarDias(HOY, 1) });
    expect(m.notificar).toHaveBeenCalled();
  });
});
