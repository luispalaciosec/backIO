import { z } from 'zod';
import { log } from '../lib/logger';

// Carga backend/.env en desarrollo (Node >= 21). En producción las variables vienen de la plataforma.
try {
  if (!process.env.SUPABASE_URL) process.loadEnvFile?.(new URL('../../.env', import.meta.url).pathname);
} catch {
  /* sin .env: se validará abajo */
}

const schema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_JWT_SECRET: z.string().optional(), // plan B ante el reloj desfasado de Supabase (lib/auth/reloj.ts)
  BACKEND_PORT: z.coerce.number().default(4000),
  FRONTEND_URL: z.string().default('http://localhost:3000'), // una o varias URLs separadas por coma
  ANTHROPIC_API_KEY: z.string().optional(),
  BASECAMP_CLIENT_ID: z.string().optional(),
  BASECAMP_CLIENT_SECRET: z.string().optional(),
  BASECAMP_ACCOUNT_ID: z.string().optional(),
  BASECAMP_REDIRECT_URI: z.string().optional(),
  BASECAMP_USER_AGENT: z.string().default('BackIO Geeks (luis@geeks.ec)'),
  BASECAMP_WEBHOOK_SECRET: z.string().optional(),
  PROMETIO_WEBHOOK_SECRET: z.string().optional(),
  // Avisos de Resend cuando rebota un correo de confirmación (docs/25). Sin él, la ruta rechaza todo.
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  // Google Calendar de cada persona (reuniones, fase 2, docs/23). Sin estas tres, «Mi Google Calendar» no se ofrece.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),
  // Avisos push (Web Push, docs/24). Sin las dos claves no se ofrece activar avisos. Se generan con
  // `npx web-push generate-vapid-keys`; la privada solo vive en el servidor.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  SENTRY_DSN: z.string().url().optional(), // sin DSN no se envía nada a Sentry
  // Guardia de la base (lib/guardia_base.ts). Token personal de Supabase (Account → Access Tokens) para reiniciar el
  // proyecto solo si la base no responde; sin él, solo avisa. ALERTA_CORREOS: a quién avisar aunque la base no conteste
  // (separados por coma); se suman a las personas admin que la guardia recuerda mientras la base responde.
  SUPABASE_ACCESS_TOKEN: z.string().optional(),
  ALERTA_CORREOS: z.string().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function frontendOrigins(): string[] {
  return env()
    .FRONTEND_URL.split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const faltan = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${faltan}`);
  }
  cached = parsed.data;
  revisarHttps(cached);
  return cached;
}

/**
 * En producción las URLs públicas deben ser https (punto 19 del checklist): con ellas se arman los enlaces de los
 * correos, el issuer de OAuth y la URL de los webhooks. Se avisa en el log en vez de impedir el arranque.
 */
function revisarHttps(e: Env): void {
  if (e.NODE_ENV !== 'production') return;
  const publicas = [e.FRONTEND_URL.split(',')[0]?.trim() ?? '', process.env.BACKEND_PUBLIC_URL ?? ''].filter(Boolean);
  for (const u of publicas) if (!u.startsWith('https://')) log.error(`[env] URL pública sin https en producción: ${u}`);
  const locales = e.FRONTEND_URL.split(',')
    .map((s) => s.trim())
    .filter((s) => /^http:\/\/(localhost|127\.0\.0\.1)/.test(s));
  if (locales.length) log.warn(`[env] FRONTEND_URL incluye orígenes locales en producción (CORS): ${locales.join(', ')}`);
}
