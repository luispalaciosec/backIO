/** Admin → Feriados: los días que BackIO no cuenta como hábiles en el daily y sus recordatorios (docs/05). */
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '../../lib/validacion';
import { ctxOf } from '../../lib/auth/middleware';
import { audit } from '../../lib/db';
import { guardarFeriados, leerFeriados } from '../../lib/db/feriados';

const existe = (d: string) => {
  const f = new Date(`${d}T12:00:00Z`);
  return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === d;
};

export const FERIADOS = z.object({
  feriados: z
    .array(
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine(existe, 'Esa fecha no existe'),
    )
    .max(60)
    .transform((dias) => [...new Set(dias)].sort()),
});

/** Se monta en /admin/feriados, que ya exige rol admin. */
export const feriadosAdmin = new Hono();

feriadosAdmin.get('/', async (c) => c.json({ feriados: await leerFeriados(ctxOf(c).tenantId) }));

feriadosAdmin.put('/', zValidator('json', FERIADOS), async (c) => {
  const ctx = ctxOf(c);
  const { feriados } = c.req.valid('json');
  await guardarFeriados(ctx.tenantId, feriados);
  await audit(ctx, { accion: 'actualizar_feriados', entidad: 'tenant', entidad_id: ctx.tenantId, detalle: { feriados } });
  return c.json({ feriados });
});
