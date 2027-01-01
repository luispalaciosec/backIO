import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';

const PUBLICAS = [
  /^\/login/,
  /^\/auth\//,
  /^\/oauth\//,
  /^\/p\//,
  /^\/factura\//,
  /^\/n\//,
  /^\/robots\.txt/,
  /^\/_next\//,
  /^\/favicon/,
  /^\/sw\.js$/, // service worker de los avisos push (docs/24): el navegador no lo acepta si redirige al login
  /\.(svg|png|jpg|jpeg|ico|webp|txt|xml|webmanifest)$/,
];

/**
 * CSP con nonce (auditoría 10/10, M2). La sesión de Supabase es legible desde JS, así que la CSP es la defensa
 * principal frente a un XSS: solo se ejecutan los scripts de BackIO con el nonce de esta respuesta (y los que esos
 * cargan, 'strict-dynamic'), y solo se conecta al backend y a Supabase. Turnstile (captcha) desde Cloudflare.
 */
function politicaCsp(nonce: string): string {
  const prod = process.env.NODE_ENV === 'production';
  const backend = process.env.NEXT_PUBLIC_BACKEND_URL ?? '';
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  // Sentry recibe los errores en su host de ingesta (solo si hay DSN).
  let sentry = '';
  try {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) sentry = ` https://${new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).host}`;
  } catch {
    // DSN mal escrito: sin Sentry, la CSP no lo admite.
  }
  const turnstile = 'https://challenges.cloudflare.com';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${turnstile}${prod ? '' : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${backend} ${supabase} ${supabase.replace(/^https:/, 'wss:')}${sentry}${prod ? '' : ' ws: http://localhost:*'}`,
    `frame-src ${turnstile}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(prod ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

/**
 * Documentación pública (backio.vercel.app/docs): archivos estáticos de VitePress, sin sesión. CSP propia y más
 * estricta que la de la app: sin scripts en línea (copiar-docs.mjs los pasa a archivos) ni conexiones a otros
 * dominios, porque comparte origen con la sesión de BackIO.
 */
const CSP_DOCS = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export async function middleware(req: NextRequest) {
  // La documentación (/docs) solo con sesión iniciada (pedido de Luis, 3/12/2026). Sin sesión, al login, y de vuelta aquí.
  if (req.nextUrl.pathname === '/docs' || req.nextUrl.pathname.startsWith('/docs/')) return documentacion(req);
  const nonce = btoa(crypto.randomUUID());
  const csp = politicaCsp(nonce);
  // Next lee el nonce de la cabecera CSP de la petición y lo pone en sus propios scripts.
  const seguir = () => {
    const h = new Headers(req.headers);
    h.set('x-nonce', nonce);
    h.set('content-security-policy', csp);
    return NextResponse.next({ request: { headers: h } });
  };
  const conCsp = (r: NextResponse) => {
    r.headers.set('Content-Security-Policy', csp);
    return r;
  };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return new NextResponse(
      'BackIO: faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY en las variables de entorno del despliegue. Cárgalas y redeploya.',
      { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } },
    );
  }
  let res = seguir();
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list: { name: string; value: string; options: CookieOptions }[]) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = seguir();
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const esPublica = PUBLICAS.some((re) => re.test(req.nextUrl.pathname));
  if (!data.user && !esPublica) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', req.nextUrl.pathname);
    return conCsp(NextResponse.redirect(url));
  }
  if (data.user && req.nextUrl.pathname === '/login') {
    return conCsp(NextResponse.redirect(new URL('/backlog', req.url)));
  }
  return conCsp(res);
}

async function documentacion(req: NextRequest): Promise<NextResponse> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let res = NextResponse.next();
  if (url && anon) {
    const supabase = createServerClient(url, anon, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list: { name: string; value: string; options: CookieOptions }[]) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: { headers: req.headers } });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    });
    const { data } = await supabase.auth.getUser();
    if (data.user) {
      res.headers.set('Content-Security-Policy', CSP_DOCS);
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    }
  }
  const login = req.nextUrl.clone();
  login.pathname = '/login';
  login.search = '';
  login.searchParams.set('next', req.nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'] };
