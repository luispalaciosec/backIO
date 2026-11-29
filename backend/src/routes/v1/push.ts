/** Avisos push (docs/24-avisos-push): cada persona los activa por dispositivo; administración configura tipos e ícono y ve quién los tiene. */
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '../../lib/validacion';
import { ctxOf } from '../../lib/auth/middleware';
import { audit, listUsuarios } from '../../lib/db';
import { borrarSuscripcion, guardarConfigPush, guardarSuscripcion, leerConfigPush, suscripcionesDe } from '../../lib/db/push';
import { clavePublicaPush, enviarPush, ICONO_POR_DEFECTO, pushConfigurado, TIPOS_PUSH, type TipoPush } from '../../lib/push';
import { nombrePersona } from '@backio/shared';

/**
 * Solo direcciones de los servicios de push de los navegadores: el servidor les hace un POST, y una dirección cualquiera
 * lo convertiría en un mensajero hacia la red interna (SSRF).
 */
const SERVICIOS_PUSH = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];
export function endpointPermitido(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && SERVICIOS_PUSH.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

const SUSCRIPCION = z.object({
  endpoint: z.string().url().max(1000).refine(endpointPermitido, 'Dirección de push no reconocida'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  dispositivo: z.string().max(80).optional(),
});

export const push = new Hono();

push.get('/mi-estado', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.usuarioId) return c.json({ error: 'Solo para personas (no API keys)' }, 403);
  const subs = pushConfigurado() ? await suscripcionesDe(ctx.tenantId, [ctx.usuarioId]) : [];
  return c.json({
    configurado: pushConfigurado(),
    clave_publica: clavePublicaPush(),
    horario: 'Lunes a viernes, de 8:00 a 19:00',
    dispositivos: subs.map(({ endpoint, dispositivo, created_at, ultimo_envio }) => ({ endpoint, dispositivo, created_at, ultimo_envio })),
  });
});

push.post('/suscripciones', zValidator('json', SUSCRIPCION), async (c) => {
  const ctx = ctxOf(c);
  const a = c.get('auth');
  if (!ctx.usuarioId || a.tipo !== 'usuario') return c.json({ error: 'Actívalo desde BackIO con tu sesión' }, 403);
  if (!pushConfigurado()) return c.json({ error: 'Los avisos todavía no están configurados en BackIO' }, 503);
  const b = c.req.valid('json');
  await guardarSuscripcion(ctx.tenantId, ctx.usuarioId, {
    endpoint: b.endpoint,
    p256dh: b.keys.p256dh,
    auth: b.keys.auth,
    dispositivo: b.dispositivo ?? null,
  });
  await audit(ctx, {
    accion: 'push_activado',
    entidad: 'usuario',
    entidad_id: ctx.usuarioId,
    detalle: { dispositivo: b.dispositivo ?? null },
  });
  return c.json({ ok: true });
});

push.delete('/suscripciones', zValidator('json', z.object({ endpoint: z.string().max(1000) })), async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.usuarioId) return c.json({ error: 'Solo para personas (no API keys)' }, 403);
  await borrarSuscripcion(ctx.tenantId, ctx.usuarioId, c.req.valid('json').endpoint);
  await audit(ctx, { accion: 'push_desactivado', entidad: 'usuario', entidad_id: ctx.usuarioId, detalle: {} });
  return c.body(null, 204);
});

/** Un aviso de prueba a mis dispositivos, a cualquier hora. */
push.post('/probar', async (c) => {
  const ctx = ctxOf(c);
  if (!ctx.usuarioId) return c.json({ error: 'Solo para personas (no API keys)' }, 403);
  const r = await enviarPush(
    ctx.tenantId,
    [ctx.usuarioId],
    'prueba',
    { titulo: 'BackIO: avisos activos', cuerpo: 'Así te llegarán los avisos de BackIO en este dispositivo.', ruta: '/mi-dia' },
    { forzar: true },
  );
  return c.json(r);
});

/** Admin → Avisos push (se monta en /admin/push, que ya exige rol admin). */
export const pushAdmin = new Hono();

pushAdmin.get('/', async (c) => {
  const ctx = ctxOf(c);
  const [config, usuarios, subs] = await Promise.all([
    leerConfigPush(ctx.tenantId),
    listUsuarios(ctx),
    pushConfigurado() ? suscripcionesDe(ctx.tenantId) : Promise.resolve([]),
  ]);
  const porPersona = new Map<string, typeof subs>();
  for (const s of subs) porPersona.set(s.usuario_id, [...(porPersona.get(s.usuario_id) ?? []), s]);
  return c.json({
    configurado: pushConfigurado(),
    horario: 'Lunes a viernes, de 8:00 a 19:00',
    tipos: (Object.keys(TIPOS_PUSH) as TipoPush[]).map((id) => ({ id, descripcion: TIPOS_PUSH[id], activo: config.tipos[id] !== false })),
    icono: config.icono,
    icono_por_defecto: ICONO_POR_DEFECTO,
    personas: usuarios
      .map((u) => {
        const d = porPersona.get(u.id) ?? [];
        return {
          usuario_id: u.id,
          nombre: nombrePersona(u),
          rol: u.rol,
          dispositivos: d.map((s) => ({ dispositivo: s.dispositivo, desde: s.created_at, ultimo_envio: s.ultimo_envio })),
        };
      })
      .sort((a, b) => b.dispositivos.length - a.dispositivos.length || a.nombre.localeCompare(b.nombre)),
  });
});

pushAdmin.put(
  '/',
  zValidator(
    'json',
    z.object({
      tipos: z.record(z.string(), z.boolean()),
      // Ícono de la notificación: una ruta de BackIO o una imagen https. Vacío = el de BackIO.
      icono: z
        .string()
        .max(500)
        .refine((v) => v === '' || v.startsWith('/') || /^https:\/\//.test(v), 'Usa una ruta de BackIO o una dirección https')
        .nullable(),
    }),
  ),
  async (c) => {
    const ctx = ctxOf(c);
    const b = c.req.valid('json');
    const tipos = Object.fromEntries(Object.keys(TIPOS_PUSH).map((id) => [id, b.tipos[id] !== false]));
    await guardarConfigPush(ctx.tenantId, { tipos, icono: b.icono?.trim() || null });
    await audit(ctx, { accion: 'push_configurado', entidad: 'tenant', entidad_id: ctx.tenantId, detalle: { tipos, icono: b.icono } });
    return c.json({ ok: true });
  },
);
