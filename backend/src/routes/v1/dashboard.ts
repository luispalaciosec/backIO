import { Hono } from 'hono';
import { requireScope, ctxOf } from '../../lib/auth/middleware';
import { buildDashboard } from '../../lib/dashboard';

export const dashboard = new Hono();
/** `?dias=7|30|90`: ventana de las entregas, horas, reuniones, reprogramaciones y reprocesos (por defecto 30). */
dashboard.get('/', requireScope('read:backlog', 'read:proyectos'), async (c) =>
  c.json(await buildDashboard(ctxOf(c), c.req.query('mesa') || null, Number(c.req.query('dias')) || 30)),
);
