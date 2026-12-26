/**
 * ZONA DE REVISIÓN HUMANA (CLAUDE.md · lib/mcp/tools/*write*). Altas de una tarea y de un acuerdo del weekly: estas
 * tools devuelven un plan y no crean nada; confirm_plan lo ejecuta (regla 4). El plan es de un solo uso, así que un
 * reintento del agente no duplica el alta.
 */
import { z } from 'zod';
import { hoyLocal } from '@backio/shared';
import { getProyecto } from '../../db/proyectos';
import { getCliente } from '../../db/clientes';
import { resolverMesa } from '../../db/mesas';
import { ensureSemana, getSemana, type insertAcuerdo } from '../../db/semanas';
import { listUsuarios } from '../../db/usuarios';
import { getRequerimiento, type InsertRequerimiento } from '../../db/requerimientos';
import { audit } from '../../db/audit';
import { BasecampClient } from '../../basecamp/client';
import { vaABasecamp } from '../../requerimientos/crear';
import { unaLinea } from '../../validacion';
import { guardarPlan } from '../plans';
import { type Herramientas, ok, fail, esScopeCliente, resolverClienteUnico, resolverPersona } from '../comun';

const fecha = z.string().date();
const SIGUIENTE = 'Mostrar el plan a la persona y, si lo aprueba, llamar confirm_plan con este plan_id.';

/** Lo que queda guardado en el plan y ejecuta confirm_plan. */
export type AltaAcuerdo = Parameters<typeof insertAcuerdo>[1];

export function registrarAltas({ server, auth, ctx, guard }: Herramientas): void {
  server.registerTool(
    'plan_requirement_create',
    {
      description:
        'Prepara UNA tarea nueva. NO la crea: devuelve un plan que se ejecuta con confirm_plan. Si el proyecto está sincronizado y hay fecha, al confirmar también se crea el to-do en Basecamp. La tarea nace oculta al cliente y no se puede abrir después: si el cliente debe verla, la crea una persona en la app. Para muchas tareas, plan_project_from_template. Nivel 2 (con plan). Ejemplo: titulo "Post de Navidad", cliente "Café Andino", owners ["Ana"].',
      inputSchema: {
        titulo: unaLinea(2, 300),
        cliente: z.string().describe('id, slug o nombre del cliente'),
        proyecto_id: z.string().uuid().optional(),
        owners: z.array(z.string()).default([]).describe('nombres o ids de las personas responsables'),
        fecha_entrega: fecha.optional().describe('YYYY-MM-DD'),
        prioridad: z.enum(['alta', 'media', 'baja']).default('media'),
        tipo_trabajo: z.enum(['fee', 'proyecto']).default('fee'),
        piezas: z.number().int().min(0).default(0),
      },
    },
    (args) =>
      guard(['write:requerimientos'], async () => {
        if (esScopeCliente(auth)) return fail('Esta tool no está disponible con scope cliente');
        const cliente = await resolverClienteUnico(ctx, args.cliente);
        if ('error' in cliente) return fail(cliente.error);
        const proyecto = args.proyecto_id ? await getProyecto(ctx, args.proyecto_id) : null;
        if (args.proyecto_id && !proyecto) return fail('Proyecto no encontrado');
        if (proyecto && proyecto.cliente_id !== cliente.id) return fail(`El proyecto «${proyecto.nombre}» es de otro cliente`);
        const usuarios = await listUsuarios(ctx);
        const personas = args.owners.map((o) => resolverPersona(usuarios, o));
        const errores = personas.flatMap((p) => ('error' in p ? [p.error] : []));
        if (errores.length) return fail(errores.join(' · '));
        const owner_agencia = [...new Set(personas.flatMap((p) => ('id' in p ? [p.id] : [])))];
        const responsables = owner_agencia.flatMap((id) => usuarios.filter((u) => u.id === id));

        const sincroniza = vaABasecamp(proyecto, args.fecha_entrega);
        // La misma exigencia que la pantalla, ya en el plan: sin la cuenta conectada, confirmar fallaría.
        if (sincroniza) await BasecampClient.forActor(ctx);
        const en_basecamp = sincroniza && !!(await getCliente(ctx, cliente.id))?.basecamp_project_id;
        const advertencias: string[] = [];
        if (en_basecamp) {
          advertencias.push(
            'Al confirmar también se crea el to-do en Basecamp, a nombre de quien confirma (con una llave de API, de quien la creó).',
          );
          const sin = responsables.filter((u) => !u.basecamp_user_id).map((u) => u.nombre);
          if (sin.length) advertencias.push(`${sin.join(', ')} no tiene cuenta de Basecamp vinculada: el to-do sale sin asignarle.`);
        } else if (proyecto?.basecamp_todolist_id && !args.fecha_entrega) {
          advertencias.push('El proyecto está en Basecamp, pero una tarea sin fecha queda solo en BackIO.');
        }
        if (args.fecha_entrega && args.fecha_entrega < hoyLocal())
          advertencias.push('La fecha de entrega ya pasó: la tarea nacería atrasada.');

        const pedido: InsertRequerimiento = {
          cliente_id: cliente.id,
          proyecto_id: proyecto?.id ?? null,
          titulo_interno: args.titulo,
          owner_agencia,
          fecha_entrega: args.fecha_entrega ?? null,
          prioridad: args.prioridad,
          tipo_trabajo: args.tipo_trabajo,
          peso: 1,
          piezas: args.piezas,
          visible_cliente: false,
        };
        const plan = {
          accion: 'crear_tarea',
          titulo: args.titulo,
          cliente: cliente.nombre,
          proyecto: proyecto?.nombre ?? null,
          owners: responsables.map((u) => u.nombre),
          fecha_entrega: args.fecha_entrega ?? null,
          prioridad: args.prioridad,
          tipo_trabajo: args.tipo_trabajo,
          piezas: args.piezas,
          visible_cliente: false,
          en_basecamp,
        };
        const { plan_id, expira_en } = await guardarPlan(ctx, 'plan_requirement_create', pedido, plan);
        await audit(ctx, { accion: 'mcp_plan', entidad: 'requerimiento', detalle: { tool: 'plan_requirement_create', plan_id } });
        return ok({ plan_id, expira_en, plan, advertencias, siguiente_paso: SIGUIENTE });
      })(),
  );

  server.registerTool(
    'plan_agreement_create',
    {
      description:
        'Prepara un acuerdo del weekly: qué, quién y para cuándo. NO lo crea: devuelve un plan que se ejecuta con confirm_plan. La fecha es real y posterior a hoy. Indica la mesa en cuyo weekly se acordó; sin mesa queda en el de toda la agencia. Nivel 2 (con plan). Ejemplo: descripcion "Enviar el arte final", responsable "Ana", mesa "Norte".',
      inputSchema: {
        descripcion: unaLinea(3, 1000),
        responsable: z.string().describe('nombre o id de la persona'),
        fecha_compromiso: fecha.describe('YYYY-MM-DD, posterior a hoy'),
        mesa: z.string().optional().describe('nombre o slug de la mesa'),
        requerimiento_id: z.string().uuid().optional().describe('tarea sobre la que se acordó'),
        semana_id: z.string().uuid().optional().describe('por defecto, la semana actual'),
      },
    },
    (args) =>
      guard(['write:actas'], async () => {
        if (esScopeCliente(auth)) return fail('Esta tool no está disponible con scope cliente');
        if (args.fecha_compromiso <= hoyLocal()) return fail('La fecha comprometida tiene que ser posterior a hoy');
        const usuarios = await listUsuarios(ctx);
        const persona = resolverPersona(usuarios, args.responsable);
        if ('error' in persona) return fail(persona.error);
        const mesa = args.mesa ? await resolverMesa(ctx, args.mesa) : null;
        if (args.mesa && !mesa) return fail(`Mesa "${args.mesa}" no encontrada`);
        const tarea = args.requerimiento_id ? await getRequerimiento(ctx, args.requerimiento_id) : null;
        if (args.requerimiento_id && !tarea) return fail('La tarea no existe');
        const semana = args.semana_id ? await getSemana(ctx, args.semana_id) : await ensureSemana(ctx, hoyLocal());
        if (!semana) return fail('Semana no encontrada');
        const alta: AltaAcuerdo = {
          semana_id: semana.id,
          descripcion: args.descripcion,
          responsable_id: persona.id,
          fecha_compromiso: args.fecha_compromiso,
          mesa_id: mesa?.id ?? null,
          requerimiento_id: tarea?.id ?? null,
        };
        const plan = {
          accion: 'crear_acuerdo',
          descripcion: args.descripcion,
          responsable: usuarios.find((u) => u.id === persona.id)?.nombre ?? persona.id,
          fecha_compromiso: args.fecha_compromiso,
          mesa: mesa?.nombre ?? 'Toda la agencia',
          tarea: tarea?.titulo_interno ?? null,
          semana: semana.numero_iso,
        };
        const { plan_id, expira_en } = await guardarPlan(ctx, 'plan_agreement_create', alta, plan);
        await audit(ctx, { accion: 'mcp_plan', entidad: 'acuerdo', detalle: { tool: 'plan_agreement_create', plan_id } });
        return ok({ plan_id, expira_en, plan, siguiente_paso: SIGUIENTE });
      })(),
  );
}
