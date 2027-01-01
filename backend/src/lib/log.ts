/**
 * Log de peticiones sin credenciales (auditoría 10/10, S1). El logger() de Hono escribía la ruta completa, y dos
 * rutas llevan un secreto en el propio path: el webhook de Basecamp (el secreto de la URL registrada) y el portal
 * (el token del cliente). Las query strings tampoco se registran (p. ej. ?code=&state= del callback OAuth).
 */
import type { MiddlewareHandler } from 'hono';
import { log } from './logger';
import { conMedicion, resumenTablas } from './db/medicion';

const SECRETOS_EN_RUTA: [RegExp, string][] = [
  [/^(\/api\/webhooks\/basecamp\/)[^/]+/, '$1[redactado]'],
  [/^(\/api\/portal\/)[^/]+/, '$1[redactado]'],
  [/^(\/api\/confirmar\/)[^/]+/, '$1[redactado]'],
  [/^(\/api\/novedades\/)[^/]+/, '$1[redactado]'],
];

export function redactarRuta(path: string): string {
  const sinQuery = path.split('?')[0] ?? '';
  return SECRETOS_EN_RUTA.reduce((p, [re, rep]) => p.replace(re, rep), sinQuery);
}

export const logPeticiones: MiddlewareHandler = async (c, next) => {
  const inicio = Date.now();
  const { medicion: m } = await conMedicion(() => next());
  const ms = Date.now() - inicio;
  const base = Math.round(m.msBase);
  // Server-Timing: se ve en las herramientas del navegador (consultas y tiempo en la base de cada petición).
  try {
    if (m.consultas) c.res.headers.append('Server-Timing', `db;dur=${base};desc="${m.consultas} consultas"`);
  } catch {
    /* respuesta con cabeceras inmutables: solo queda el log */
  }
  const repetidas = m.consultas >= 8 ? resumenTablas(m) : '';
  log.info(
    `${c.req.method} ${redactarRuta(c.req.path)} ${c.res.status} ${ms}ms · ${m.consultas} consultas (${base}ms en base)${repetidas ? ` [${repetidas}]` : ''}`,
  );
};
