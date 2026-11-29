import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enCache, fetchQueInvalida, olvidarCache, tamanoCache } from './cache';

describe('caché de tablas chicas', () => {
  beforeEach(() => olvidarCache());

  it('la segunda lectura no va a la base; cada tenant tiene la suya', async () => {
    const fn = vi.fn(async () => [{ id: 'a' }]);
    await enCache('t1', 'usuarios', ['usuarios'], fn);
    await enCache('t1', 'usuarios', ['usuarios'], fn);
    expect(fn).toHaveBeenCalledTimes(1);
    await enCache('t2', 'usuarios', ['usuarios'], fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('dos pedidos simultáneos comparten la consulta, y cada uno recibe su copia', async () => {
    const fn = vi.fn(async () => [{ id: 'a' }]);
    const [x, y] = await Promise.all([enCache('t1', 'c', ['clientes'], fn), enCache('t1', 'c', ['clientes'], fn)]);
    expect(fn).toHaveBeenCalledTimes(1);
    x[0]!.id = 'cambiado';
    expect(y[0]!.id).toBe('a');
    expect((await enCache('t1', 'c', ['clientes'], fn))[0]!.id).toBe('a');
  });

  it('un error no queda guardado', async () => {
    await expect(enCache('t1', 'm', ['mesas'], async () => Promise.reject(new Error('caída')))).rejects.toThrow('caída');
    expect(await enCache('t1', 'm', ['mesas'], async () => 'ok')).toBe('ok');
  });

  it('escribir en una tabla borra lo que depende de ella; leer no', async () => {
    await enCache('t1', 'usuarios', ['usuarios'], async () => 1);
    await enCache('t1', 'alcance', ['clientes', 'proyectos'], async () => 2);
    const f = fetchQueInvalida(async () => new Response('[]'));
    await f('https://x.supabase.co/rest/v1/proyectos?select=id', { method: 'GET' });
    expect(tamanoCache()).toBe(2);
    await f('https://x.supabase.co/rest/v1/proyectos?id=eq.1', { method: 'PATCH' });
    expect(tamanoCache()).toBe(1);
    await f('https://x.supabase.co/rest/v1/rpc/salida_colaborador', { method: 'POST' });
    expect(tamanoCache()).toBe(0);
  });
});
