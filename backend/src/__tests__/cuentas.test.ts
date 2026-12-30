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
  return { notificar: vi.fn(), fetch: vi.fn(), correos: [] as Record<string, unknown>[], falla: false };
});
vi.mock('../lib/notificaciones', () => ({ notificar: m.notificar }));

import { ID, postgrestFalso, tablasBase, type Fila, type Tablas } from './apoyo/postgrest_falso';
import { olvidarCache } from '../lib/db/cache';
import { serviceClient } from '../lib/db/client';
import { avisarCuentas, revisarCuentas } from '../lib/cuentas/avisos';
import { agruparCuentas, avanceDeCobro, resumenCuentas } from '../lib/cuentas/service';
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
    return Response.json({ id: `correo-${m.correos.length}` });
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
  it('los de prueba y los inactivos no entran; un fee con la empresa inactiva queda solo', () => {
    const c = (id: string, x: Fila = {}) => ({ id, activo: true, es_prueba: false, ...x }) as never;
    const g = agruparCuentas([c('a', { es_prueba: true }), c('b', { activo: false }), c('d', { empresa_id: 'b' })]);
    expect(g.map((x) => x.duena.id)).toEqual(['d']);
  });
  it('sin la migración 61 lo dice con claridad y la tarea diaria no falla', async () => {
    delete t.cuenta_contactos;
    const r = await pedir(EJE, 'GET', '');
    expect(r.status).toBe(503);
    expect(r.d.error).toContain('migración 61');
    expect(await revisarCuentas(ctx(null))).toBe('falta la migración 61');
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
  it('rebote de Resend: solo con firma válida, y solo si es de una confirmación', async () => {
    const { f } = await preparar();
    await mandarCorreo(f);
    const mandar = (email_id: string, o: { tipo?: string; firma?: string; ts?: number } = {}) => {
      const body = JSON.stringify({ type: o.tipo ?? 'email.bounced', data: { email_id } });
      const ts = String(o.ts ?? Math.floor(Date.now() / 1000));
      const firma = createHmac('sha256', Buffer.from('c2VjcmV0by1kZS1wcnVlYmE=', 'base64')).update(`m1.${ts}.${body}`).digest('base64');
      return app.request('/resend', {
        method: 'POST',
        body,
        headers: { 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': o.firma ?? `v1,${firma}` },
      });
    };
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
