/**
 * Webhooks salientes de PrometIO (docs/08). Formato real del emisor (app/core/webhook_saliente.py):
 *   body:    { "evento": "...", "timestamp": ISO, "data": {...} }
 *   headers: X-Prometio-Signature: sha256=<hmac_sha256_hex(secreto, body)>  ·  X-Prometio-Timestamp
 * Eventos consumidos:
 *   cotizacion.aprobada  → borrador de proyecto (nunca ejecutable solo) + aviso a ejecutivas/operaciones
 *   empresa.creada / empresa.actualizada → upsert de cliente con el MISMO id
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';
import { serviceClient, upsertClienteDesdePrometio, audit, getCliente } from '../../lib/db';
import { notificar } from '../../lib/notificaciones';
import type { DbCtx } from '../../lib/db/client';
import { tenantPorDefecto } from '../../lib/db/tenants';
import { ponerLogoSiFalta } from '../../lib/db/clientes';
import { guardarRuc } from '../../lib/db/datos_fiscales';
import { log } from '../../lib/logger';
import { guardarBorradorPrometio, plantillaParaServicio } from '../../lib/db/proyectos';

const formatoUsd = new Intl.NumberFormat('es-EC', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
/** «USD 3.500,00»: PrometIO manda el valor con decimales de coma flotante («3499.9996199999996», 31/10/2026). */
export const montoUsd = (valor: number) => `USD ${formatoUsd.format(Number(valor)).replace(/[^\d.,]/g, '')}`;
import { urlHttps } from '../../lib/validacion';

export const prometioWebhook = new Hono();

const empresa = z.object({
  id: z.string().uuid(),
  nombre: z.string(),
  activo: z.boolean().default(true),
  // Sin espacios. Vacío o con algo que no parece un RUC, se descarta (no se rechaza el evento) y queda el que ya estaba.
  ruc: z
    .string()
    .nullable()
    .optional()
    .transform((r) => {
      const limpio = (r ?? '').replace(/\s/g, '');
      return /^[0-9A-Za-z.-]{5,20}$/.test(limpio) ? limpio : null;
    }),
  // Un logo que no sea https se descarta (no se rechaza el evento): termina en un <img> del portal del cliente.
  logo_url: z
    .string()
    .nullable()
    .optional()
    .transform((u) => (u && urlHttps().safeParse(u).success ? u.trim() : null)),
});

const envelope = z.object({
  evento: z.string(),
  timestamp: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
});

const cotizacionAprobada = z.object({
  cotizacion_id: z.string().uuid(),
  numero: z.string().nullable().optional(),
  oportunidad_id: z.string().uuid().nullable().optional(),
  empresa,
  valor: z.number().nullable().optional(),
  valido_hasta: z.string().nullable().optional(),
  lineas: z.array(z.object({ servicio: z.string(), cantidad: z.number(), descripcion: z.string().nullable().optional() })).default([]),
});

function verify(raw: string, sig: string | undefined): boolean {
  const secret = env().PROMETIO_WEBHOOK_SECRET;
  if (!secret) return env().NODE_ENV !== 'production';
  if (!sig) return false;
  const hex = sig.replace(/^sha256=/, '');
  const esperado = createHmac('sha256', secret).update(raw).digest('hex');
  return hex.length === esperado.length && timingSafeEqual(Buffer.from(hex), Buffer.from(esperado));
}

const tenantDefault = tenantPorDefecto;

/** El RUC es un dato de apoyo: si no se puede guardar, queda en el log y el evento sigue. */
async function guardarRucSiViene(ctx: DbCtx, clienteId: string, ruc: string | null): Promise<void> {
  if (!ruc) return;
  try {
    await guardarRuc(ctx, clienteId, ruc);
  } catch (err) {
    log.error('[prometio] no se pudo guardar el RUC', err);
  }
}

const vistos = new Map<string, number>();

prometioWebhook.post('/', async (c) => {
  const raw = await c.req.text();
  const sig = c.req.header('x-prometio-signature') ?? c.req.header('x-signature');
  if (!verify(raw, sig)) {
    // Rastro diagnosticable sin exponer el cuerpo: solo evento y si venía firma.
    let evento = 'desconocido';
    try {
      evento = String((JSON.parse(raw) as { evento?: string }).evento ?? 'desconocido');
    } catch {
      /* ignore */
    }
    const tenantId = await tenantDefault().catch(() => null);
    if (tenantId)
      await audit(
        { db: serviceClient(), tenantId, usuarioId: null, origen: 'webhook:prometio' },
        {
          accion: 'webhook_rechazado',
          entidad: 'webhook',
          detalle: { evento, con_firma: !!sig, motivo: env().PROMETIO_WEBHOOK_SECRET ? 'firma inválida' : 'secreto no configurado' },
        },
      );
    return c.text('unauthorized', 401);
  }
  // Anti-replay: si viene X-Prometio-Timestamp debe estar dentro de ±5 min, y un mismo cuerpo no se procesa dos veces en 10 min.
  const ts = Number(c.req.header('x-prometio-timestamp'));
  if (Number.isFinite(ts) && ts > 0 && Math.abs(Date.now() / 1000 - (ts > 1e12 ? ts / 1000 : ts)) > 300)
    return c.json({ error: 'timestamp fuera de ventana' }, 401);
  const huella = createHash('sha256').update(raw).digest('hex');
  const ahora = Date.now();
  for (const [k, v] of vistos) if (v < ahora - 10 * 60_000) vistos.delete(k);
  if (vistos.has(huella)) return c.json({ ok: true, duplicado: true });
  vistos.set(huella, ahora);
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(raw);
  } catch {
    return c.json({ error: 'bad json' }, 400);
  }
  const env1 = envelope.safeParse(parsedRaw);
  // Anti-replay con el timestamp FIRMADO del cuerpo (PrometIO siempre lo envía): el header es opcional y no va en
  // la firma, y el caché de duplicados vive solo 10 min en memoria, así que un envío capturado se podía repetir
  // más tarde (auditoría run-1). Ventana de 5 min: los reintentos de PrometIO llegan dentro de ~35 s.
  const enviado = env1.success && env1.data.timestamp ? Date.parse(env1.data.timestamp) : NaN;
  if (!Number.isFinite(enviado) || Math.abs(Date.now() - enviado) > 5 * 60_000)
    return c.json({ error: 'timestamp ausente o fuera de ventana' }, 401);
  const tenantId = await tenantDefault();
  const ctx = { db: serviceClient(), tenantId, usuarioId: null, origen: 'webhook:prometio' as const };
  const invalido = async (evento: string, issues: unknown) => {
    await audit(ctx, { accion: 'webhook_payload_invalido', entidad: 'webhook', detalle: { evento, issues } });
    return c.json({ error: 'payload inválido', detalle: issues }, 400);
  };
  if (!env1.success) return invalido(String((parsedRaw as { evento?: unknown })?.evento ?? 'desconocido'), env1.error.issues);
  const { evento, data } = env1.data;

  if (evento === 'empresa.creada' || evento === 'empresa.actualizada') {
    const e = empresa.safeParse(data);
    if (!e.success) return invalido(evento, e.error.issues);
    const cl = await upsertClienteDesdePrometio(ctx, { id: e.data.id, nombre: e.data.nombre, activo: e.data.activo });
    if (e.data.logo_url) await ponerLogoSiFalta(ctx, cl.id, e.data.logo_url);
    await guardarRucSiViene(ctx, cl.id, e.data.ruc);
    await audit(ctx, { accion: evento, entidad: 'cliente', entidad_id: cl.id });
    return c.json({ ok: true, cliente_id: cl.id });
  }

  if (evento === 'cotizacion.aprobada') {
    const p = cotizacionAprobada.safeParse(data);
    if (!p.success) return invalido(evento, p.error.issues);
    const cot = p.data;
    // Garantiza que el cliente exista (mismo id que PrometIO).
    const cliente =
      (await getCliente(ctx, cot.empresa.id)) ??
      (await upsertClienteDesdePrometio(ctx, { id: cot.empresa.id, nombre: cot.empresa.nombre, activo: cot.empresa.activo }));
    await guardarRucSiViene(ctx, cliente.id, cot.empresa.ruc);
    // El RUC no va en el borrador: lo ven más personas y agentes que los de gestión.
    const { ruc: _ruc, ...empresaSinRuc } = cot.empresa;
    const principal = cot.lineas[0]?.servicio;
    const borrador = await guardarBorradorPrometio(ctx, {
      cliente_id: cliente.id,
      prometio_cotizacion_id: cot.cotizacion_id,
      plantilla_sugerida_id: principal ? await plantillaParaServicio(ctx, principal) : null,
      payload: { ...cot, empresa: empresaSinRuc },
    });
    await audit(ctx, {
      accion: 'cotizacion_ganada',
      entidad: 'proyecto_borrador',
      entidad_id: borrador.id,
      detalle: { cliente_id: cliente.id, cotizacion: cot.numero ?? cot.cotizacion_id },
    });
    await notificar(
      ctx,
      {
        tipo: 'borrador_proyecto',
        titulo: `Cotización ganada: ${cliente.nombre}${cot.numero ? ` (${cot.numero})` : ''}`,
        cuerpo: `PrometIO reporta una cotización aprobada${cot.valor ? ` por ${montoUsd(cot.valor)}` : ''}.\nLíneas: ${cot.lineas.map((l) => `${l.servicio} ×${l.cantidad}`).join(', ') || 'sin detalle'}.\nHay un borrador de proyecto listo para revisar y confirmar en el Builder.`,
        ruta: '/proyectos/nuevo',
        entidad_tipo: 'proyecto_borrador',
        entidad_id: borrador.id,
        correo: {
          intro: `PrometIO reporta una cotización aprobada${cot.valor ? ` por ${montoUsd(cot.valor)}` : ''}. Hay un borrador de proyecto listo para revisar y confirmar en el Builder.`,
          secciones: cot.lineas.length
            ? [
                {
                  titulo: 'Lo que se vendió',
                  tono: 'azul',
                  total: cot.lineas.length,
                  filas: cot.lineas.slice(0, 10).map((l) => ({ texto: l.servicio, detalle: `Cantidad: ${l.cantidad}` })),
                },
              ]
            : [],
        },
      },
      // A la ejecutiva de la cuenta (y a operaciones, que arma proyectos). Sin ejecutiva asignada, a todas: antes iba
      // siempre a todas y a Grace le llegaban las cotizaciones de las cuentas de Carolina (revisión del 31/10/2026).
      cliente.ejecutiva_id ? { usuarioIds: [cliente.ejecutiva_id], roles: ['operaciones'] } : { roles: ['ejecutiva', 'operaciones'] },
    );
    return c.json({ ok: true, borrador_id: borrador.id });
  }

  // Eventos que no nos interesan (p. ej. contacto.creado_formulario): 200 para que PrometIO no reintente.
  return c.json({ ok: true, ignorado: evento });
});
