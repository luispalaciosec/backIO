import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.SUPABASE_URL = 'https://prueba.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  process.env.BASECAMP_ACCOUNT_ID = '1';
});
const { BasecampClient } = await import('../lib/basecamp/client');
const bc = () => new BasecampClient('t', { access_token: 'a', refresh_token: 'r', expires_at: '2099-01-01T00:00:00Z' });
const responde = (status: number, cuerpo: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(cuerpo, { status })),
  );
const error = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: Error) => e.message,
  );
afterEach(() => vi.unstubAllGlobals());

// 30/12/2026: Cloudflare bloqueó la IP del servidor y la pantalla mostró la página de error entera.
it('si Basecamp bloquea al servidor lo dice con palabras, al publicar y al leer', async () => {
  responde(403, `<!-- x --> <!DOCTYPE html><title>You've been blocked</title>${'x'.repeat(5000)}`);
  for (const p of [bc().createMessage(1, 2, { subject: 's', content: 'c' }, { sinReintentos: true }), bc().requestAll('/people.json')]) {
    const e = await error(p);
    expect(e).toContain('bloqueando la conexión de BackIO');
    expect(e).not.toContain('<');
  }
});
it('los demás errores conservan su código, sin páginas enteras', async () => {
  responde(404, `<!DOCTYPE html>${'x'.repeat(5000)}`);
  expect(await error(bc().request('GET', '/a.json'))).toBe('Basecamp 404 GET /a.json');
  responde(403, '{"error":"No access"}');
  expect(await error(bc().request('GET', '/a.json'))).toBe('Basecamp 403 GET /a.json: {"error":"No access"}');
});
