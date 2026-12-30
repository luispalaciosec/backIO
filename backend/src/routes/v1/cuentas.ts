/**
 * Cuentas al día (docs/25). Solo personas de gestión con sesión de BackIO: ni colaboradores, ni llaves de API, ni agentes.
 */
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { ctxOf } from '../../lib/auth/middleware';
import { esGerenciaOAdmin, esGestionHumana } from '../../lib/auth/roles';
import { avisarTrasCambio } from '../../lib/cuentas/avisos';
import { enviarConfirmacion, previaConfirmacion } from '../../lib/cuentas/confirmacion';
import {
  anotarAlerta,
  asignarPapeles,
  avanzarFactura,
  confirmarMapa,
  crearContacto,
  crearFactura,
  definirCobro,
  deshacerPaso,
  detalleCuenta,
  editarContacto,
  editarFactura,
  guardarPagador,
  resumenCuentas,
  unirEnEmpresa,
} from '../../lib/cuentas/service';
import { ipCliente } from '../../lib/ip';
import { limitar } from '../../lib/limite';
import { unaLinea, zValidator } from '../../lib/validacion';

export const cuentas = new Hono();

cuentas.use('*', async (c, next) => {
  if (!esGestionHumana(c.get('auth'))) return c.json({ error: 'Cuentas al día es para personas de gestión' }, 403);
  await next();
});

const gerencia = (c: Context) => esGerenciaOAdmin(c.get('auth'));
const puedeEscribirle = (c: Context) => gerencia(c) || c.get('auth').rol === 'operaciones';
const id = z.string().uuid();
const dia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d, 'Fecha inválida')
  .refine((d) => d >= '2020-01-01' && d <= '2100-01-01', 'Fecha fuera de rango');
/** Texto opcional: vacío es lo mismo que nada. */
const opcional = (max: number) =>
  unaLinea(0, max)
    .nullish()
    .transform((t) => t || null);
const correo = z
  .union([z.literal(''), z.string().trim().toLowerCase().email().max(200)])
  .nullish()
  .transform((t) => t || null);
const monto = z.number().min(0).max(9_999_999_999).multipleOf(0.01).nullable();
const parametros = (...xs: string[]) => zValidator('param', z.object(Object.fromEntries(xs.map((x) => [x, id]))));

/** Después de guardar: avisa lo urgente y devuelve la cuenta como quedó. */
async function responder(c: Context, clienteId: string, status: 200 | 201 = 200) {
  const ctx = ctxOf(c);
  avisarTrasCambio(ctx, clienteId);
  const d = await detalleCuenta(ctx, clienteId, gerencia(c));
  return d ? c.json(d, status) : c.json({ error: 'No encontrado' }, 404);
}

cuentas.get('/', async (c) => c.json({ items: await resumenCuentas(ctxOf(c)) }));

cuentas.get('/:clienteId', parametros('clienteId'), async (c) => {
  const d = await detalleCuenta(ctxOf(c), c.req.param('clienteId'), gerencia(c));
  return d ? c.json(d) : c.json({ error: 'No encontrado' }, 404);
});

/** De qué empresa es este cliente y qué otros le pertenecen. */
cuentas.put(
  '/:clienteId/empresa',
  parametros('clienteId'),
  zValidator(
    'json',
    z.object({
      empresa: z.union([z.object({ id }).strict(), z.object({ nombre: unaLinea(2, 120) }).strict()]),
      clientes: z.array(id).max(100),
    }),
  ),
  async (c) => responder(c, await unirEnEmpresa(ctxOf(c), c.req.valid('json'), puedeEscribirle(c))),
);

// ---------- Mapa ----------

const contacto = z.object({ nombre: unaLinea(1, 120), cargo: opcional(120), correo, telefono: opcional(40) });
cuentas.post('/:clienteId/contactos', parametros('clienteId'), zValidator('json', contacto), async (c) => {
  const cl = c.req.param('clienteId');
  await crearContacto(ctxOf(c), cl, c.req.valid('json'));
  return responder(c, cl, 201);
});
cuentas.put('/:clienteId/contactos/:id', parametros('clienteId', 'id'), zValidator('json', contacto), async (c) => {
  const cl = c.req.param('clienteId');
  await editarContacto(ctxOf(c), cl, c.req.param('id'), c.req.valid('json'));
  return responder(c, cl);
});
/** «Ya no trabaja ahí» (con fecha) o, si fue un error, null para que vuelva. */
cuentas.put(
  '/:clienteId/contactos/:id/salida',
  parametros('clienteId', 'id'),
  zValidator('json', z.object({ salio_el: dia.nullable() })),
  async (c) => {
    const cl = c.req.param('clienteId');
    await editarContacto(ctxOf(c), cl, c.req.param('id'), c.req.valid('json'));
    return responder(c, cl);
  },
);

const papel = z.enum(['decide', 'aprueba', 'recibe', 'paga']);
cuentas.put(
  '/:clienteId/papeles',
  parametros('clienteId'),
  zValidator(
    'json',
    z
      .object({
        /** Uno solo (como lo mandaban las pantallas hasta el 30/12/2026) o varios. */
        papel: papel.optional(),
        papeles: z.array(papel).max(4).default([]),
        /** Los que esta persona deja y quedan sin nadie. */
        soltar: z.array(papel).max(4).default([]),
        pagador_id: z.union([id, z.literal('principal')]).nullish(),
        contacto_id: id.nullable(),
        reemplazo_id: id.nullable(),
      })
      .transform(({ papel: uno, ...x }) => ({ ...x, papeles: [...new Set(uno ? [uno, ...x.papeles] : x.papeles)] }))
      .refine((x) => x.papeles.length + x.soltar.length > 0 && !x.soltar.some((p) => x.papeles.includes(p)), 'Papeles inválidos'),
  ),
  async (c) => {
    const cl = c.req.param('clienteId');
    await asignarPapeles(ctxOf(c), cl, c.req.valid('json'));
    return responder(c, cl);
  },
);
cuentas.post('/:clienteId/confirmar-mapa', parametros('clienteId'), async (c) => {
  const cl = c.req.param('clienteId');
  await confirmarMapa(ctxOf(c), cl);
  return responder(c, cl);
});

const pagador = z.object({
  nombre: unaLinea(1, 160),
  ruc: z
    .string()
    .trim()
    .nullish()
    .transform((t) => t || null)
    .refine((t) => t === null || /^[0-9A-Za-z.-]{5,20}$/.test(t), 'RUC inválido'),
  dia_tope: z.number().int().min(1).max(31).nullable(),
  plazo_dias: z.number().int().min(0).max(365).nullable(),
  plazo_desde: z.enum(['emision', 'recepcion', 'tope']),
  entrega_retencion: z.boolean(),
  factura_mensual: z.boolean(),
  activo: z.boolean().default(true),
});
cuentas.post('/:clienteId/pagadores', parametros('clienteId'), zValidator('json', pagador), async (c) => {
  const cl = c.req.param('clienteId');
  await guardarPagador(ctxOf(c), cl, null, c.req.valid('json'));
  return responder(c, cl, 201);
});
cuentas.put(
  '/:clienteId/pagadores/:id',
  zValidator('param', z.object({ clienteId: id, id: z.union([id, z.literal('principal')]) })),
  zValidator('json', pagador),
  async (c) => {
    const cl = c.req.param('clienteId');
    await guardarPagador(ctxOf(c), cl, c.req.param('id'), c.req.valid('json'));
    return responder(c, cl);
  },
);

// ---------- Proyectos fuera de fee ----------

cuentas.put(
  '/:clienteId/cobro',
  parametros('clienteId'),
  zValidator(
    'json',
    z.object({
      proyecto_ids: z.array(id).min(1).max(200),
      modo: z.enum(['fee', 'aparte', 'sin_cobro']),
      motivo: opcional(300),
      proforma_numero: opcional(60),
      proforma_aprobada_el: dia.nullish(),
    }),
  ),
  async (c) => {
    const cl = c.req.param('clienteId');
    const { proyecto_ids, ...d } = c.req.valid('json');
    await definirCobro(ctxOf(c), cl, [...new Set(proyecto_ids)], d);
    return responder(c, cl);
  },
);

// ---------- Facturas ----------

cuentas.post(
  '/:clienteId/facturas',
  parametros('clienteId'),
  zValidator(
    'json',
    z.object({
      pagador_id: z.union([id, z.literal('principal')]),
      proyecto_id: id.nullish(),
      periodo: z
        .string()
        .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
        .nullish()
        .transform((m) => (m ? `${m}-01` : null)),
      concepto: unaLinea(1, 200),
      monto: monto.optional(),
    }),
  ),
  async (c) => {
    const cl = c.req.param('clienteId');
    await crearFactura(ctxOf(c), cl, c.req.valid('json'), gerencia(c));
    return responder(c, cl, 201);
  },
);

cuentas.patch(
  '/facturas/:id',
  parametros('id'),
  zValidator(
    'json',
    z
      .object({ concepto: unaLinea(1, 200), numero: unaLinea(1, 60), emitida_el: dia, monto })
      .partial()
      .refine((d) => Object.keys(d).length > 0, 'Nada que cambiar'),
  ),
  async (c) => responder(c, await editarFactura(ctxOf(c), c.req.param('id'), c.req.valid('json'), gerencia(c))),
);

const paso = z.discriminatedUnion('paso', [
  z.object({ paso: z.literal('enviada'), numero: unaLinea(1, 60), emitida_el: dia, enviada_el: dia, enviada_a: id.nullish() }),
  z.object({
    paso: z.literal('recibida'),
    recibida_el: dia,
    medio: z.enum(['llamada', 'whatsapp', 'correo', 'retencion', 'otro']),
    confirmo: opcional(160),
  }),
  z.object({ paso: z.literal('pagada'), pagada_el: dia }),
  z.object({ paso: z.literal('anulada'), motivo: unaLinea(1, 300) }),
]);
cuentas.post('/facturas/:id/paso', parametros('id'), zValidator('json', paso), async (c) =>
  responder(c, await avanzarFactura(ctxOf(c), c.req.param('id'), c.req.valid('json'))),
);
/** `desde`: el paso que la persona está viendo. Sin él, deshace el último. */
const deshacer = z.object({ desde: z.enum(['por_facturar', 'enviada', 'recibida', 'pagada', 'anulada']).optional() });
cuentas.post('/facturas/:id/deshacer', parametros('id'), async (c) => {
  const d = deshacer.safeParse(await c.req.json().catch(() => ({})));
  if (!d.success) return c.json({ error: 'Paso inválido' }, 400);
  return responder(c, await deshacerPaso(ctxOf(c), c.req.param('id'), d.data.desde));
});

/** El correo tal como saldrá: se revisa antes de enviarlo. */
cuentas.get('/facturas/:id/correo', parametros('id'), async (c) =>
  c.json(await previaConfirmacion(ctxOf(c), c.req.param('id'), puedeEscribirle(c))),
);
cuentas.post(
  '/facturas/:id/correo',
  limitar('correo_cliente', 40, 3600, (c) => c.get('auth').ctx.usuarioId ?? ipCliente(c)),
  parametros('id'),
  zValidator('json', z.object({ correo: z.string().max(200) })),
  async (c) => responder(c, await enviarConfirmacion(ctxOf(c), c.req.param('id'), puedeEscribirle(c), c.req.valid('json').correo)),
);

// ---------- Alertas ----------

cuentas.put(
  '/:clienteId/alertas',
  parametros('clienteId'),
  zValidator('json', z.object({ clave: z.string().min(1).max(200), nota: opcional(500), pospuesta_hasta: dia.nullable() })),
  async (c) => {
    const cl = c.req.param('clienteId');
    const { clave, ...d } = c.req.valid('json');
    await anotarAlerta(ctxOf(c), cl, clave, d);
    return responder(c, cl);
  },
);
