/** Novedades para el cliente (docs/26): borrador, aprobación, correo, página pública y logos, contra una base en memoria. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { hoyLocal, lunesDe, sumarDias, type NovedadesVista, type PaginaCliente } from '@backio/shared';

const m = vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  process.env.FRONTEND_URL = 'https://backio.test';
  process.env.RESEND_API_KEY = 'x';
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_c2VjcmV0by1kZS1wcnVlYmE=';
  return {
    notificar: vi.fn(async () => 1),
    ia: vi.fn(),
    correos: [] as Record<string, unknown>[],
    subidas: [] as string[],
    fallaA: null as string | null,
    /** El correo sale, pero la respuesta de Resend se pierde. */
    seCorta: false,
  };
});
vi.mock('../lib/notificaciones', () => ({ notificar: m.notificar }));
vi.mock('../lib/ia', () => ({ generarJson: m.ia, iaDisponible: () => true }));

import { ID, postgrestFalso, tablasBase, type Fila, type Tablas } from './apoyo/postgrest_falso';
import { olvidarCache } from '../lib/db/cache';
import { serviceClient } from '../lib/db/client';
import { leerTablasCuentas } from '../lib/db/cuentas';
import { detalleCuenta, resumenCuentas } from '../lib/cuentas/service';
import { hashPin } from '../lib/portal/pin';
import { prepararSemana, recordarSemana } from '../lib/novedades/service';
import { limpiarLimite } from '../lib/limite';
import { asuntoPorDefecto } from '../lib/novedades/correo';
import { redactarRuta } from '../lib/log';
import { novedadesPublico } from '../routes/novedades_publico';
import { novedades } from '../routes/v1/novedades';
import { resendWebhook } from '../routes/webhooks/resend';

let t: Tablas;
let base: typeof fetch;
vi.stubGlobal('fetch', async (u: string | URL | Request, i?: RequestInit) => {
  const url = typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;
  if (url.includes('api.resend.com')) {
    const c = JSON.parse(String(i?.body)) as Fila;
    if (m.fallaA && (c.to as string[])[0] === m.fallaA) return new Response('no', { status: 500 });
    m.correos.push(c);
    if (m.seCorta) throw new TypeError('fetch failed');
    return Response.json({ id: `correo-${m.correos.length}` });
  }
  if (url.includes('/storage/v1/')) {
    m.subidas.push(url);
    return Response.json({ Key: 'x', Id: 'x' });
  }
  return base(u, i);
});

const HOY = hoyLocal();
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P2 = uid(902);
const ANA = uid(801);
const BETO = uid(802);
const hace = (d: number) => `${sumarDias(HOY, -d)}T15:00:00.000Z`;
type Quien = { id: string; rol: string; tipo?: string; tenant?: string };
const EJE: Quien = { id: ID.eje, rol: 'ejecutiva' };
const OTRA: Quien = { id: ID.otra, rol: 'ejecutiva' };
const OPE: Quien = { id: ID.ope, rol: 'operaciones' };
const ctx = (usuarioId: string | null, tenantId: string = ID.A) => ({ db: serviceClient(), tenantId, usuarioId, origen: 'ui' as const });
let quien: Quien;
const app = new Hono()
  .use('/v1/*', async (c, next) => {
    c.set('auth', { tipo: quien.tipo ?? 'usuario', rol: quien.rol, scopes: [], nombre: '', ctx: ctx(quien.id, quien.tenant) } as never);
    await next();
  })
  .route('/v1/novedades', novedades)
  .route('/api/novedades', novedadesPublico)
  .route('/resend', resendWebhook);
app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400));

async function pedir<T = NovedadesVista>(como: Quien, metodo: string, ruta: string, json?: unknown) {
  quien = como;
  const r = await app.request(`/v1/novedades${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: r.status, d: (await r.json()) as T & { error?: string } };
}
const tarea = (n: number, titulo: string, x: Fila = {}): Fila => ({
  id: uid(n),
  tenant_id: ID.A,
  cliente_id: ID.c2,
  proyecto_id: ID.p1,
  titulo_interno: titulo,
  estado_operativo: 'en_ejecucion',
  estado_aprobacion: 'no_aplica',
  fecha_entrega: null,
  completado_at: null,
  entregado_el: null,
  ultima_actualizacion: hace(1),
  piezas: 1,
  owner_agencia: [ID.eje],
  veces_reproceso: 7,
  visible_cliente: false,
  etiqueta_cliente: null,
  deleted_at: null,
  ...x,
});
const HECHA = { estado_operativo: 'completado', completado_at: hace(1) };
const ESPERA = { estado_aprobacion: 'pendiente_cliente' };
type Pedido = { payload: { tareas: { id: string; titulo: string; seccion: string; proyecto: string }[] } };
/** La IA de mentira: una línea por tarea, salvo lo que diga la prueba. */
const frases = (f: (titulo: string) => { frase: string; revisar?: string | null }) =>
  m.ia.mockImplementation(async (_: unknown, o: Pedido) => ({
    asunto: 'Ya está listo el video',
    lineas: o.payload.tareas.map((x) => ({ tareas: [x.id], ...f(x.titulo) })),
  }));

const c = `/${ID.c2}`;
async function activar(reciben = [ANA]) {
  const r = await pedir(EJE, 'PUT', `${c}/config`, { activa: true, frecuencia: 'semanal', reciben });
  expect(r.status).toBe(200);
}
async function borrador() {
  const { d } = await pedir(EJE, 'POST', `${c}/borrador`, {});
  return d.borrador!;
}
async function enviar(como = EJE) {
  const b = (await pedir(EJE, 'GET', c)).d.borrador!;
  const { d: previa } = await pedir<{ huella: string; html: string }>(como, 'GET', `${c}/borrador/${b.id}/correo`);
  const r = await pedir<{ enviados: number; fallidos: number; vista: NovedadesVista }>(como, 'POST', `${c}/borrador/${b.id}/enviar`, {
    huella: previa.huella,
  });
  return { ...r, id: b.id, previa };
}
const tokenDe = (i = -1) => /\/n\/([A-Za-z0-9_-]+)/.exec(String(m.correos.at(i)!.text))![1]!;
const abrir = (token: string, pin?: string) =>
  app.request(`/api/novedades/${token}`, { headers: pin ? { 'x-portal-pin': pin, 'x-forwarded-for': '1.1.1.1' } : {} });

/** La base rechaza lo que cumpla la condición, las veces que se diga. */
function fallarBase(si: (metodo: string, url: string, cuerpo: string) => boolean, veces = Infinity) {
  const real = base;
  base = (async (u: string | URL | Request, i?: RequestInit) =>
    si(i?.method ?? 'GET', String(u), String(i?.body ?? '')) && veces-- > 0
      ? Response.json({ code: '22000', message: 'falla de prueba' }, { status: 400 })
      : real(u, i)) as typeof fetch;
}
async function rebote(correoId: string, envioId: string) {
  const raw = JSON.stringify({ type: 'email.bounced', data: { email_id: correoId, tags: { novedad_envio: envioId } } });
  const ts = String(Math.floor(Date.now() / 1000));
  const firma = createHmac('sha256', Buffer.from('c2VjcmV0by1kZS1wcnVlYmE=', 'base64')).update(`a.${ts}.${raw}`).digest('base64');
  const headers = { 'svix-id': 'a', 'svix-timestamp': ts, 'svix-signature': `v1,${firma}` };
  const r = await app.request('/resend', { method: 'POST', body: raw, headers });
  return { status: r.status, d: (await r.json()) as { registrado?: boolean } };
}
const reintento = (id: string, contacto_id: string) => pedir(EJE, 'POST', `${c}/enviadas/${id}/reintentar`, { contacto_id });

beforeEach(async () => {
  t = tablasBase();
  t.proyectos!.push(
    { id: ID.p1, tenant_id: ID.A, cliente_id: ID.c2, nombre: 'Campaña', estado: 'en_ejecucion', deleted_at: null },
    { id: P2, tenant_id: ID.A, cliente_id: ID.c1, nombre: 'Redes', estado: 'en_ejecucion', deleted_at: null },
  );
  const persona = (id: string, nombre: string, correo: string) => ({
    id,
    tenant_id: ID.A,
    cliente_id: ID.c1,
    nombre,
    cargo: null,
    correo,
    telefono: null,
    salio_el: null,
    recibe_novedades: false,
    novedades_baja_at: null,
  });
  t.cuenta_contactos!.push(persona(ANA, 'Ana Cliente', 'ana@cliente.test'), persona(BETO, 'Beto Cliente', 'beto@cliente.test'));
  t.cuenta_papeles!.push({ tenant_id: ID.A, cliente_id: ID.c1, papel: 'aprueba', pagador_id: null, contacto_id: ANA, reemplazo_id: null });
  t.requerimientos!.push(
    tarea(1, 'VIDEO lanz FINAL', HECHA),
    tarea(2, 'artes dic', { proyecto_id: P2, cliente_id: ID.c1 }),
    tarea(3, 'guion', ESPERA),
  );
  base = postgrestFalso(t);
  olvidarCache();
  // Los límites por hora viven en memoria durante las pruebas.
  for (const q of [EJE, OPE, OTRA]) await limpiarLimite(`novedades_borrador:${q.id}`);
  m.correos.length = 0;
  m.subidas.length = 0;
  m.fallaA = null;
  m.seCorta = false;
  m.notificar.mockClear();
  m.ia.mockReset();
  frases((titulo) => ({
    frase: { 'VIDEO lanz FINAL': 'Video de lanzamiento', 'artes dic': '6 artes de diciembre', guion: 'Aprobar el guion' }[titulo] ?? titulo,
  }));
});

describe('quién entra', () => {
  it('ni colaboradores, ni llaves de API, ni agentes, ni otra empresa', async () => {
    expect((await pedir({ id: ID.eje, rol: 'colaborador' }, 'GET', c)).status).toBe(403);
    expect((await pedir({ ...OPE, tipo: 'api_key' }, 'GET', c)).status).toBe(403);
    expect((await pedir({ ...OPE, tenant: ID.B }, 'GET', c)).status).toBe(404);
  });
  it('otra ejecutiva mira, pero no cambia, no ve el correo ni envía', async () => {
    await activar();
    const b = await borrador();
    const { status, d } = await pedir(OTRA, 'GET', c);
    expect([status, d.puede]).toEqual([200, false]);
    const cambios = { asunto: '', nota: '', lineas: [] };
    for (const [met, ruta, json] of [
      ['PUT', '/config', { activa: false, frecuencia: 'semanal', reciben: [] }],
      ['POST', '/borrador', { rehacer: true }],
      ['PUT', `/borrador/${b.id}`, cambios],
      ['GET', `/borrador/${b.id}/correo`, undefined],
      ['POST', `/borrador/${b.id}/enviar`, { huella: 'a'.repeat(64) }],
      ['POST', `/borrador/${b.id}/omitir`, { motivo: 'porque sí' }],
      ['POST', '/enlace', { contacto_id: ANA }],
    ] as const)
      expect([ruta, (await pedir(OTRA, met, c + ruta, json)).status]).toEqual([ruta, 403]);
    expect(m.correos).toHaveLength(0);
  });
});

describe('activarlo', () => {
  it('nace apagado y pide alguien que las reciba, con correo y que siga ahí', async () => {
    const { d } = await pedir(EJE, 'GET', c);
    expect(d.activa).toBe(false);
    expect(d.personas.map((p) => [p.nombre, p.recibe, p.sugerida])).toEqual([
      ['Ana Cliente', false, true],
      ['Beto Cliente', false, false],
    ]);
    const poner = (reciben: string[]) => pedir(EJE, 'PUT', `${c}/config`, { activa: true, frecuencia: 'semanal', reciben });
    expect((await poner([])).status).toBe(422);
    t.cuenta_contactos![1]!.correo = null;
    expect((await poner([BETO])).status).toBe(422);
    t.cuenta_contactos![0]!.salio_el = HOY;
    expect((await poner([ANA])).status).toBe(422);
    expect(t.novedades_cuenta).toHaveLength(0);
  });
});

describe('borrador', () => {
  it('la IA recibe solo título, proyecto, tipo, piezas y sección', async () => {
    await activar();
    await borrador();
    const pedido = (m.ia.mock.calls[0]![1] as Pedido).payload.tareas;
    expect(pedido).toHaveLength(3);
    for (const x of pedido) expect(Object.keys(x).sort()).toEqual(['id', 'piezas', 'proyecto', 'seccion', 'tipo', 'titulo']);
    expect(JSON.stringify(pedido)).not.toContain(ID.eje);
    expect(JSON.stringify(pedido)).not.toContain(uid(1));
  });
  it('arma las tres secciones con los proyectos de toda la empresa', async () => {
    await activar();
    const b = await borrador();
    expect(b.lineas.map((l) => [l.seccion, l.proyecto, l.frase, l.incluida, l.titulos])).toEqual([
      ['entregamos', 'Campaña', 'Video de lanzamiento', true, ['VIDEO lanz FINAL']],
      ['estamos', 'Redes', '6 artes de diciembre', true, ['artes dic']],
      ['necesitamos', 'Campaña', 'Aprobar el guion', true, ['guion']],
    ]);
  });
  it('no toca las tareas: visible_cliente y etiqueta_cliente quedan igual', async () => {
    const antes = structuredClone(t.requerimientos);
    await activar();
    await borrador();
    await enviar();
    expect(t.requerimientos).toEqual(antes);
  });
  it('un título dudoso, lo que marca la IA y un nombre del equipo salen sin marcar', async () => {
    t.usuarios![1]!.nombre = 'Carla Mora';
    t.requerimientos = [tarea(1, 'cambios v3'), tarea(2, 'cosa'), tarea(3, 'arte')];
    base = postgrestFalso(t);
    frases((x) => (x === 'cosa' ? { frase: 'Cosa', revisar: 'Título confuso' } : { frase: x === 'arte' ? 'Arte de Carla' : 'Arte nuevo' }));
    await activar();
    const b = await borrador();
    expect(b.lineas.map((l) => l.incluida)).toEqual([false, false, false]);
    expect(b.lineas.find((l) => l.frase === 'Arte de Carla')!.problemas[0]).toContain('Carla');
  });
  it('lo que la IA inventa se descarta y lo que olvida queda por escribir', async () => {
    m.ia.mockResolvedValue({
      asunto: 'x',
      lineas: [{ tareas: ['t99'], frase: 'Inventada' }, { tareas: ['t1', 't2'], frase: 'Mezcla' }, 'basura'],
    });
    await activar();
    const b = await borrador();
    expect(b.lineas.map((l) => [l.frase, l.requerimiento_ids.length, l.incluida])).toEqual([
      ['Mezcla', 1, true],
      ['', 1, false],
      ['', 1, false],
    ]);
  });
  it('si la IA falla, llegan las cantidades por proyecto para que ella escriba', async () => {
    m.ia.mockRejectedValue(new Error('sin saldo'));
    t.requerimientos!.push(tarea(4, 'otro', HECHA));
    await activar();
    const b = await borrador();
    expect(b.redactada).toBe(false);
    expect(b.lineas[0]).toMatchObject({
      seccion: 'entregamos',
      frase: '',
      incluida: false,
      revisar: 'Falta escribir la frase: son 2 tareas',
    });
  });
  it('máximo 6 marcadas por sección; el resto queda a mano', async () => {
    t.requerimientos = Array.from({ length: 9 }, (_, i) => tarea(10 + i, `Arte ${i}`));
    base = postgrestFalso(t);
    await activar();
    const b = await borrador();
    expect([b.lineas.length, b.lineas.filter((l) => l.incluida).length]).toEqual([9, 6]);
  });
  it('la frase aprobada no se vuelve a redactar la semana siguiente, y se respeta la corrección', async () => {
    await activar();
    const b = await borrador();
    const l = b.lineas[1]!;
    await pedir(EJE, 'PUT', `${c}/borrador/${b.id}`, {
      asunto: '',
      nota: '',
      lineas: [{ id: l.id, frase: 'Artes de Navidad', incluida: true }],
    });
    await enviar();
    t.novedades![0]!.periodo = lunesDe(sumarDias(HOY, -7));
    t.novedades![0]!.cerrada_at = hace(7);
    t.novedades![0]!.created_at = hace(8);
    m.ia.mockClear();
    const b2 = await borrador();
    expect(b2.lineas.map((x) => x.frase)).toEqual(['Video de lanzamiento', 'Artes de Navidad', 'Aprobar el guion']);
    expect(m.ia).not.toHaveBeenCalled();
  });
  it('lo terminado entre el borrador y el envío sale en el siguiente, y lo ya contado no se repite', async () => {
    t.requerimientos![0]!.completado_at = hace(11);
    t.requerimientos!.push(tarea(4, 'banner', { completado_at: hace(9) }));
    await activar();
    await borrador();
    t.novedades_lineas!.push({
      id: uid(50),
      tenant_id: ID.A,
      novedad_id: t.novedades![0]!.id,
      proyecto_id: ID.p1,
      seccion: 'entregamos',
      requerimiento_ids: [uid(1)],
      frase: 'Video de lanzamiento',
      fecha: null,
      incluida: true,
      revisar: null,
      orden: 0,
    });
    await enviar();
    Object.assign(t.novedades![0]!, { periodo: lunesDe(sumarDias(HOY, -7)), created_at: hace(10), cerrada_at: hace(7) });
    t.requerimientos!.find((x) => x.id === uid(4))!.estado_operativo = 'completado';
    const b = await borrador();
    expect(b.lineas.filter((l) => l.seccion === 'entregamos').map((l) => l.requerimiento_ids)).toEqual([[uid(4)]]);
  });
  it('un borrador que alguien creó mientras la IA respondía no se borra', async () => {
    await activar();
    m.ia.mockImplementation(async () => {
      t.novedades!.push({
        id: uid(60),
        tenant_id: ID.A,
        cliente_id: ID.c1,
        periodo: lunesDe(HOY),
        estado: 'borrador',
        nota: 'Mía',
        asunto: '',
      });
      return { asunto: '', lineas: [] };
    });
    await borrador();
    expect(t.novedades!.map((n) => [n.id, n.nota])).toEqual([[uid(60), 'Mía']]);
  });
  it('el nombre de otro cliente o de quien ya salió del equipo queda por revisar', async () => {
    t.usuarios!.push({ id: uid(70), tenant_id: ID.A, nombre: 'Marcela Ex', email: 'x@geeks.test', rol: 'colaborador', activo: false });
    t.clientes!.push({ ...t.clientes![0]!, id: uid(71), nombre: 'Banco Rival || Fee', empresa_id: null });
    frases((x) => ({ frase: x === 'guion' ? 'Arte Marcela' : x === 'artes dic' ? 'Arte para Banco Rival' : 'Video' }));
    await activar();
    const b = await borrador();
    expect(b.lineas.map((l) => [l.frase, l.incluida, l.revisar])).toEqual([
      ['Video', true, null],
      ['Arte para Banco Rival', false, expect.stringContaining('otro cliente')],
      ['Arte Marcela', false, expect.stringContaining('Marcela')],
    ]);
  });
  it('la IA que trata de usted no pasa: el asunto se descarta y la frase queda por revisar', async () => {
    await activar();
    m.ia.mockImplementation(async (_: unknown, o: Pedido) => ({
      asunto: 'Guion listo para su revisión',
      lineas: o.payload.tareas.map((x) => ({
        tareas: [x.id],
        frase: x.titulo === 'guion' ? 'Enviar sus comentarios' : 'Suplemento de verano',
      })),
    }));
    const b = await borrador();
    expect(b.asunto).toBe('');
    expect(b.lineas.map((l) => [l.frase, l.incluida, l.revisar])).toEqual([
      ['Suplemento de verano', true, null],
      ['Suplemento de verano', true, null],
      ['Enviar sus comentarios', false, expect.stringContaining('usted')],
    ]);
  });
  it('sin movimiento queda vacío y no se puede enviar', async () => {
    t.requerimientos = [];
    base = postgrestFalso(t);
    await activar();
    const b = await borrador();
    expect(b.lineas).toEqual([]);
    expect((await enviar()).status).toBe(422);
    expect((await pedir(EJE, 'POST', `${c}/borrador/${b.id}/omitir`, { motivo: 'Sin movimiento' })).d.anteriores[0]!.estado).toBe(
      'omitida',
    );
  });
});

describe('aprobar y enviar', () => {
  it('sale a nombre de la ejecutiva, le responden a ella y lleva los dos logos', async () => {
    t.clientes![0]!.logo_url = 'https://x.test/logo.png';
    await activar();
    await borrador();
    const r = await enviar();
    expect([r.status, r.d.enviados, r.d.fallidos]).toEqual([200, 1, 0]);
    const k = m.correos[0]!;
    expect(k.to).toEqual(['ana@cliente.test']);
    expect(k.reply_to).toBe('1@geeks.test');
    expect(k.subject).toBe('Ya está listo el video');
    expect(k.html).toContain('src="https://x.test/logo.png" alt="Cuenta Uno"');
    expect(k.html).toContain('https://backio.test/geeks-logo.png" alt="Geeks"');
    // Puede firmar quien no es la ejecutiva.
    for (const x of [k.html, k.text]) {
      expect(x).toContain('Soy tu contacto en Geeks');
      expect(x).not.toContain('tu ejecutiva');
    }
    expect(k.html).toContain('Prefiero no recibirlo');
    expect(k.headers).toEqual({ 'List-Unsubscribe': expect.stringContaining('?baja=1') });
  });
  it('sin logo del cliente va su nombre', async () => {
    await activar();
    await borrador();
    expect((await enviar()).previa.html).toContain('>Cuenta Uno</span>');
  });
  it('ningún título interno sale en el correo, en la página ni en lo guardado como enviado', async () => {
    await activar();
    await borrador();
    const { previa } = await enviar();
    const pagina = await (await abrir(tokenDe())).text();
    for (const salida of [
      String(m.correos[0]!.html),
      String(m.correos[0]!.text),
      previa.html,
      pagina,
      JSON.stringify(t.novedades![0]!.contenido),
    ])
      for (const interno of ['VIDEO lanz FINAL', 'artes dic', ID.eje]) expect(salida).not.toContain(interno);
  });
  it('dos aprobaciones a la vez: un solo correo', async () => {
    await activar();
    const b = await borrador();
    const { d } = await pedir<{ huella: string }>(EJE, 'GET', `${c}/borrador/${b.id}/correo`);
    const ir = () => pedir(EJE, 'POST', `${c}/borrador/${b.id}/enviar`, { huella: d.huella });
    const rs = await Promise.all([ir(), ir()]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(m.correos).toHaveLength(1);
  });
  it('si algo cambió desde que lo vio, no sale', async () => {
    await activar();
    const b = await borrador();
    const { d } = await pedir<{ huella: string }>(EJE, 'GET', `${c}/borrador/${b.id}/correo`);
    const ir = () => pedir(EJE, 'POST', `${c}/borrador/${b.id}/enviar`, { huella: d.huella });
    await pedir(OPE, 'PUT', `${c}/borrador/${b.id}`, { asunto: '', nota: 'Otra nota', lineas: [] });
    expect((await ir()).status).toBe(409);
    expect(m.correos).toHaveLength(0);
  });
  it('si alguien cambia algo en el mismo instante del envío, no sale', async () => {
    await activar();
    await borrador();
    const real = base;
    base = (async (u: string | URL | Request, i?: RequestInit) => {
      if (i?.method === 'PATCH' && String(i.body).includes('"enviada"')) t.novedades![0]!.updated_at = '2020-01-01T00:00:00.000Z';
      return real(u, i);
    }) as typeof fetch;
    expect((await enviar()).status).toBe(409);
    expect(m.correos).toHaveLength(0);
  });
  it('una línea con monto, palabra interna o nombre del equipo frena el envío y dice cuál es', async () => {
    await activar();
    const b = await borrador();
    const [l] = b.lineas;
    await pedir(EJE, 'PUT', `${c}/borrador/${b.id}`, {
      asunto: '',
      nota: '',
      lineas: [{ id: l!.id, frase: 'Video atrasado', incluida: true }],
    });
    const r = await enviar();
    expect([r.status, r.d.error]).toEqual([422, expect.stringContaining('atrasado')]);
    expect(t.novedades![0]!.estado).toBe('borrador');
  });
  it('si a una persona no le sale, a la otra sí, y se reintenta solo a la que faltó', async () => {
    await activar([ANA, BETO]);
    await borrador();
    m.fallaA = 'beto@cliente.test';
    const r = await enviar();
    expect([r.d.enviados, r.d.fallidos]).toEqual([1, 1]);
    m.fallaA = null;
    const otra = (contacto_id: string) => pedir(EJE, 'POST', `${c}/enviadas/${r.id}/reintentar`, { contacto_id });
    expect((await otra(BETO)).status).toBe(409); // recién tomado
    t.novedades_envios!.forEach((e) => (e.tomado_at = hace(1)));
    expect((await otra(ANA)).status).toBe(409);
    expect((await otra(BETO)).status).toBe(200);
    expect(m.correos.map((x) => (x.to as string[])[0])).toEqual(['ana@cliente.test', 'beto@cliente.test']);
  });
  it('no se reenvía lo de un proyecto que pasó a otra empresa, ni con las novedades apagadas', async () => {
    await activar();
    await borrador();
    m.fallaA = 'ana@cliente.test';
    const { id } = await enviar();
    m.fallaA = null;
    t.novedades_envios![0]!.tomado_at = hace(1);
    const p = t.proyectos!.find((x) => x.id === P2)!;
    p.cliente_id = ID.ajeno;
    expect((await reintento(id, ANA)).status).toBe(409);
    p.cliente_id = ID.c1;
    t.novedades_cuenta![0]!.activa = false;
    expect((await reintento(id, ANA)).status).toBe(409);
    expect(m.correos).toHaveLength(0);
    t.novedades_cuenta![0]!.activa = true;
    expect((await reintento(id, ANA)).status).toBe(200);
  });
  it('si el correo salió y solo falló anotarlo, cuenta como enviado y su enlace abre', async () => {
    await activar();
    await borrador();
    fallarBase((metodo, url, cuerpo) => metodo === 'PATCH' && url.includes('novedades_envios') && cuerpo.includes('"enviado"'), 1);
    expect((await enviar()).d).toMatchObject({ enviados: 1, fallidos: 0 });
    expect(t.novedades_envios![0]).toMatchObject({ estado: 'enviado', correo_id: 'correo-1' });
    expect((await abrir(tokenDe())).status).toBe(200);
  });
  it('si se corta la conexión después de que Resend aceptó, el enlace que llegó abre', async () => {
    await activar();
    await borrador();
    m.seCorta = true;
    expect((await enviar()).d).toMatchObject({ enviados: 0, fallidos: 1 });
    expect((await abrir(tokenDe())).status).toBe(200);
  });
  it('si no se pudo anotar a quién enviar, queda a la vista y se puede reintentar', async () => {
    await activar();
    await borrador();
    fallarBase((metodo, url) => metodo === 'POST' && url.includes('novedades_envios'), 1);
    const r = await enviar();
    expect([r.status, r.d.enviados, r.d.fallidos]).toEqual([200, 0, 1]);
    expect((await reintento(r.id, ANA)).status).toBe(409); // puede seguir en curso
    t.novedades![0]!.cerrada_at = hace(1);
    const [n] = (await pedir(EJE, 'GET', c)).d.anteriores;
    expect(n!.envios).toEqual([{ contacto_id: ANA, nombre: 'Ana Cliente', estado: 'fallo' }]);
    expect((await reintento(r.id, ANA)).status).toBe(200);
    expect((await reintento(r.id, ANA)).status).toBe(409);
    expect(m.correos).toHaveLength(1);
  });
  it('lo enviado ya no se cambia ni se rehace', async () => {
    await activar();
    const b = await borrador();
    await enviar();
    expect((await pedir(EJE, 'PUT', `${c}/borrador/${b.id}`, { asunto: 'x', nota: '', lineas: [] })).status).toBe(409);
    expect((await pedir(EJE, 'POST', `${c}/borrador`, { rehacer: true })).status).toBe(409);
  });
});

it('el asunto por defecto dice la noticia, concuerda siempre y no corta palabras', () => {
  const con = (frase: string) =>
    asuntoPorDefecto({ nota: '', lineas: [{ seccion: 'entregamos', proyecto_id: 'p', proyecto: 'P', frase, fecha: null }] });
  expect(con('6 artes para Instagram')).toBe('Entregamos: 6 artes para Instagram');
  const largo = con('palabra '.repeat(20).trim());
  expect(largo.length).toBeLessThanOrEqual(120);
  expect(largo).toMatch(/ palabra…$/);
});

describe('la página del cliente', () => {
  const lista = async () => {
    await activar();
    await borrador();
    await enviar();
    return tokenDe();
  };
  it('muestra lo aprobado y se mueve sola', async () => {
    const token = await lista();
    const p = (await (await abrir(token)).json()) as PaginaCliente;
    expect(p.empresa.nombre).toBe('Cuenta Uno');
    expect(p.necesitamos.map((x) => x.frase)).toEqual(['Aprobar el guion']);
    expect(p.proyectos.map((x) => x.nombre).sort()).toEqual(['Campaña', 'Redes']);
    Object.assign(t.requerimientos![1]!, HECHA);
    t.requerimientos![2]!.estado_aprobacion = 'aprobado';
    const q = (await (await abrir(token)).json()) as PaginaCliente;
    expect(q.necesitamos).toEqual([]);
    expect(q.proyectos.find((x) => x.nombre === 'Redes')!.lineas[0]!.estado).toBe('terminado');
  });
  it('un borrador nuevo no cambia lo que ve', async () => {
    const token = await lista();
    t.novedades![0]!.periodo = lunesDe(sumarDias(HOY, -7));
    t.requerimientos!.push(tarea(5, 'nueva'));
    frases(() => ({ frase: 'Sin aprobar' }));
    await borrador();
    expect(await (await abrir(token)).text()).not.toContain('Sin aprobar');
  });
  it('no abre si la persona se fue, caducó, se apagó, cambió de empresa o no existe; todo responde igual', async () => {
    const token = await lista();
    const cuerpo = async () => {
      olvidarCache();
      const r = await abrir(token);
      return [r.status, await r.text()];
    };
    const no = [404, JSON.stringify({ error: 'Este enlace no sirve o ya caducó' })];
    const probar = async (f: Fila, x: Fila) => {
      const antes = { ...f };
      Object.assign(f, x);
      expect([Object.keys(x)[0], await cuerpo()]).toEqual([Object.keys(x)[0], no]);
      Object.assign(f, antes);
    };
    await probar(t.cuenta_contactos![0]!, { salio_el: HOY });
    await probar(t.novedades_enlaces![0]!, { expira_at: hace(1) });
    await probar(t.novedades_cuenta![0]!, { activa: false });
    await probar(t.cuenta_contactos![0]!, { cliente_id: ID.ajeno });
    expect((await cuerpo())[0]).toBe(200);
    expect((await abrir('x'.repeat(43))).status).toBe(404);
    expect((await abrir('../../etc')).status).toBe(404);
  });
  it('al separar un proyecto de la empresa deja de verse', async () => {
    const token = await lista();
    t.clientes![1]!.empresa_id = null;
    olvidarCache();
    const p = (await (await abrir(token)).json()) as PaginaCliente;
    expect(p.proyectos.map((x) => x.nombre)).toEqual(['Redes']);
  });
  it('si la empresa pasa a ser parte de otra, el enlace viejo no abre lo de la otra', async () => {
    const token = await lista();
    t.clientes!.push({ ...t.clientes![0]!, id: uid(700), nombre: 'Grupo Nuevo', empresa_id: null });
    t.clientes![0]!.empresa_id = uid(700);
    t.clientes![1]!.empresa_id = uid(700);
    olvidarCache();
    expect((await abrir(token)).status).toBe(404);
  });
  it('pide el PIN si algún cliente de la empresa lo tiene, y se bloquea', async () => {
    const token = await lista();
    t.portal_pines!.push({ cliente_id: ID.c2, tenant_id: ID.A, hash: hashPin('4321') });
    expect((await abrir(token)).status).toBe(401);
    expect((await abrir(token, '4321')).status).toBe(200);
    for (let i = 0; i < 9; i++) await abrir(token, '0000');
    expect((await abrir(token, '4321')).status).toBe(429);
  });
  it('abrir el enlace no cuenta como visita ni da de baja; la página sí', async () => {
    const token = await lista();
    await abrir(token);
    expect(t.novedades_enlaces![0]!.visto_at).toBeNull();
    expect(t.cuenta_contactos![0]!.recibe_novedades).toBe(true);
    await app.request(`/api/novedades/${token}/visto`, { method: 'POST' });
    expect(t.novedades_enlaces![0]!.visto_at).toBeTruthy();
    await app.request(`/api/novedades/${token}/baja`, { method: 'POST' });
    expect(t.cuenta_contactos![0]).toMatchObject({ recibe_novedades: false, novedades_baja_at: expect.any(String) });
    expect((await abrir(token)).status).toBe(200);
    expect((await pedir(EJE, 'GET', c)).d.personas[0]).toMatchObject({ recibe: false, baja: true });
  });
  it('el enlace no queda en los registros', () => {
    expect(redactarRuta('/api/novedades/abc123/baja')).toBe('/api/novedades/[redactado]/baja');
  });
  it('copiar enlace crea uno que abre, y en la base solo queda su huella', async () => {
    await activar();
    const { d } = await pedir<{ url: string }>(EJE, 'POST', `${c}/enlace`, { contacto_id: ANA });
    const token = d.url.split('/n/')[1]!;
    expect((await abrir(token)).status).toBe(200);
    expect(JSON.stringify(t)).not.toContain(token);
    expect((await pedir(EJE, 'POST', `${c}/enlace`, { contacto_id: BETO })).status).toBe(422);
  });
});

it('un rebote avisa a la ejecutiva y esa persona no recibe el siguiente', async () => {
  await activar();
  await borrador();
  await enviar();
  expect((await rebote('correo-1', t.novedades_envios![0]!.id as string)).d).toMatchObject({ registrado: true });
  expect(t.novedades_envios![0]!.estado).toBe('rebotado');
  expect(t.cuenta_contactos![0]!.recibe_novedades).toBe(false);
  expect(m.notificar).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ tipo: 'novedades_rebote' }),
    { usuarioIds: [ID.eje] },
    { soloCampana: true },
  );
});

it('un rebote que quedó a medias se completa cuando Resend lo repite', async () => {
  await activar();
  await borrador();
  await enviar();
  fallarBase((metodo, url) => metodo === 'PATCH' && url.includes('cuenta_contactos'), 1);
  const id = t.novedades_envios![0]!.id as string;
  expect((await rebote('correo-1', id)).status).toBeGreaterThanOrEqual(400);
  expect((await rebote('correo-1', id)).d.registrado).toBe(true);
  expect(t.cuenta_contactos![0]!.recibe_novedades).toBe(false);
  expect(m.notificar).toHaveBeenCalledTimes(1);
  expect((await rebote('correo-1', id)).d.registrado).toBe(false);
});
it('el rebote repetido de un correo anterior no toca el envío nuevo', async () => {
  await activar();
  await borrador();
  const { id } = await enviar();
  const envio = t.novedades_envios![0]!;
  await rebote('correo-1', envio.id as string);
  await activar();
  envio.tomado_at = hace(1);
  expect((await reintento(id, ANA)).status).toBe(200);
  expect((await rebote('correo-1', envio.id as string)).d.registrado).toBe(false);
  expect([envio.estado, t.cuenta_contactos![0]!.recibe_novedades]).toEqual(['enviado', true]);
});
it('Cuentas al día sin la migración 62 dice qué falta', async () => {
  const real = base;
  base = (async (u: string | URL | Request, i?: RequestInit) =>
    String(u).includes('cuenta_contactos')
      ? Response.json({ code: '42703', message: 'column cuenta_contactos.recibe_novedades does not exist' }, { status: 400 })
      : real(u, i)) as typeof fetch;
  await expect(leerTablasCuentas(ctx(ID.eje), [ID.c1])).rejects.toMatchObject({ status: 503, message: expect.stringContaining('62') });
});

describe('los viernes', () => {
  const VIERNES = '2027-01-08';
  it('prepara solo las activas, avisa a su ejecutiva una vez y no repite', async () => {
    expect(await prepararSemana(ctx(null), VIERNES)).toEqual({ listas: 0 });
    await activar();
    expect(await prepararSemana(ctx(null), '2027-01-07')).toBe('hoy no toca');
    expect(await prepararSemana(ctx(null), VIERNES)).toEqual({ listas: 1 });
    expect(await prepararSemana(ctx(null), VIERNES)).toEqual({ listas: 0 });
    expect(t.novedades).toHaveLength(1);
    expect(m.notificar).toHaveBeenCalledTimes(1);
    expect(m.correos).toHaveLength(0);
    expect(await recordarSemana(ctx(null), VIERNES)).toEqual({ avisadas: 1 });
  });
  it('un borrador viejo sin enviar se reemplaza, no se acumula', async () => {
    await activar();
    await prepararSemana(ctx(null), VIERNES);
    await prepararSemana(ctx(null), '2027-01-15');
    expect(t.novedades!.map((n) => n.periodo)).toEqual(['2027-01-11']);
  });
  it('sin la migración 62 lo dice y no falla', async () => {
    delete t.novedades_cuenta;
    expect(await prepararSemana(ctx(null), VIERNES)).toBe('falta la migración 62');
  });
});

it('un cliente de prueba se puede recorrer entero desde su ficha, sin salir en avisos ni en la tarea de los viernes', async () => {
  // El de prueba cuelga por error de una empresa real: no se mezclan.
  const acme = uid(75);
  t.clientes!.push({ ...t.clientes![0]!, id: acme, nombre: 'Prueba', es_prueba: true, empresa_id: ID.c1, ejecutiva_id: ID.eje });
  t.cuenta_contactos!.push({ ...t.cuenta_contactos![0]!, id: uid(76), cliente_id: acme, nombre: 'Luz Prueba' });
  const r = await pedir(EJE, 'PUT', `/${acme}/config`, { activa: true, frecuencia: 'semanal', reciben: [uid(76)] });
  expect([r.status, r.d.cliente, r.d.personas.map((p) => p.nombre)]).toEqual([200, 'Prueba', ['Luz Prueba']]);
  expect((await pedir(EJE, 'GET', c)).d.personas.map((p) => p.nombre)).toEqual(['Ana Cliente', 'Beto Cliente']);
  expect((await detalleCuenta(ctx(ID.eje), acme, true))?.cliente_id).toBe(acme);
  expect((await resumenCuentas(ctx(ID.eje))).some((x) => x.cliente_id === acme)).toBe(false);
  expect(await prepararSemana(ctx(null), '2027-01-08')).toEqual({ listas: 0 });
});

describe('logo', () => {
  it('la pantalla recibe la dirección guardada, para avisar si dejó de cargar', async () => {
    t.clientes![0]!.logo_url = 'https://x.test/caducado.png';
    expect((await pedir(EJE, 'GET', c)).d.logo_url).toBe('https://x.test/caducado.png');
  });
  const subir = async (cuerpo: Buffer, como = EJE) => {
    quien = como;
    return (
      await app.request(`/v1/novedades${c}/logo`, { method: 'PUT', body: new Uint8Array(cuerpo), headers: { 'content-type': 'image/png' } })
    ).status;
  };
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  it('guarda el de la empresa dueña', async () => {
    expect(await subir(PNG)).toBe(200);
    expect(String(t.clientes![0]!.logo_url)).toContain(`/logos/${ID.A}/${ID.c1}/`);
  });
  it('lo que dice ser PNG y no lo es, un SVG o uno enorme no entran; otra ejecutiva tampoco', async () => {
    expect(await subir(Buffer.from('<svg onload=alert(1)>'))).toBe(422);
    expect(await subir(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))).toBe(413);
    expect(await subir(PNG, OTRA)).toBe(403);
    expect(m.subidas).toHaveLength(0);
  });
});
