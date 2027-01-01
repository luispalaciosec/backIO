# BackIO — Sistema Operativo de Backlog · Geeks Ecuador

## Qué es esto

BackIO es la capa de gestión de cuenta y backlog operativo de Geeks. Reemplaza Monday.com
como interfaz de cara al cliente y como tablero de requerimientos, apoyándose en Basecamp
como sistema de ejecución.

## La suite Geeks

| Sistema | Dominio | Relación con BackIO |
|---|---|---|
| **PrometIO** | CRM comercial | Integrado. `cliente_id` compartido |
| **BackIO** | Operación y backlog | Este repo |
| **DatIO** | Reporting de performance al cliente | Independiente. Ver `00-arquitectura.md` |
| **Basecamp** | Ejecución de producción | Integrado. Fuente de `completed` |
| **CoreIO** | Identidad, clientes, roles, servicios, UI | Ver `10-core.md` |

## Stack

| Capa | Tecnología |
|---|---|
| Base de datos + Auth | Supabase (Postgres + RLS) |
| Frontend | Next.js 15 (App Router) + React 19 en Vercel |
| Estilos | Tailwind CSS |
| Integración ejecución | Basecamp 3 API (OAuth2 + webhooks) |
| Capa agentes | MCP Server + API REST |
| LLM | Claude (Anthropic API): resumen del portal, daily, weekly, brief, recordatorios e informe mensual (`lib/ia/`) |

## Las cinco reglas que NUNCA se rompen

### 1. El texto de Basecamp jamás entra a BackIO
BackIO sincroniza desde Basecamp únicamente: `completed (bool)`, `completed_at`, `due_on`,
`assignee_ids`. **Nunca** el cuerpo de comentarios, nunca descripciones, nunca adjuntos de
discusión. El canal de producción vive y muere en Basecamp. Excepciones acotadas y aprobadas: el título del to-do
entra como `titulo_interno`, nunca visible al cliente (D1, 04/09/2026); el nombre de la lista entra como nombre del
proyecto y **sí** lo ve el cliente en el portal (D1b, 13/10/2026); las horas del timesheet (sin descripción); y de los eventos del schedule de Basecamp y del Google Calendar, solo
horario, participantes y dominios de invitados, nunca títulos ni textos (reuniones, 27/11/2026); y el asunto de los
mensajes del proyecto de la mesa, solo para elegir dónde publicar el acumulado y sin guardarse (D1c, 08/12/2026).

Razón: es la única garantía estructural de que un comentario interno ("esto está horrible")
no pueda llegar al cliente. Si el texto nunca entra, no hay bug posible que lo saque.

### 2. La visibilidad se hereda, no se decide
`visible_cliente` viene de la plantilla. Un usuario puede **restringir** (visible → oculto),
nunca **abrir** (oculto → visible). Enforced a nivel de trigger de base de datos, no de UI.

### 3. Los estados no se sincronizan bidireccionalmente
Basecamp manda sobre `completed`. BackIO manda sobre todo lo demás (estado operativo,
estado de aprobación, prioridad, peso). No hay merge de estados. No se negocia.

### 4. Toda escritura desde un agente requiere preview + confirmación
Las tools MCP de escritura devuelven un plan de cambios. No ejecutan. La ejecución es una
segunda llamada con el `plan_id` confirmado.

### 5. `tenant_id` en toda tabla, RLS en toda tabla
Aunque hoy solo exista un tenant (Geeks). No es sobre-ingeniería: es lo que hace que BackIO
sea portable mañana sin reescribir.

## Convenciones de código

- TypeScript estricto. `any` está prohibido salvo en boundaries de API externa.
- Nombres de tablas y columnas en `snake_case` español (`fecha_entrega`, `owner_agencia`).
- Nombres de código en inglés (`getWeeklySignals`, `RequirementCard`).
- Toda query a Supabase pasa por `lib/db/` — sin llamadas directas desde componentes.
- Fechas en UTC en la base, se renderizan en `America/Guayaquil`.
- Sin `localStorage` para datos de negocio. Todo en Supabase.

## Zonas de revisión humana obligatoria

Claude Code puede operar en modo autónomo en todo el proyecto EXCEPTO:

| Zona | Por qué |
|---|---|
| `lib/visibility/` y sus tests | Un error quema una cuenta |
| `lib/basecamp/write.ts` | Escribe en producción real de la agencia |
| `lib/mcp/tools/*write*` | Un agente puede crear 40 tareas por malinterpretar |
| Políticas RLS | Un error expone datos entre tenants |

En estas zonas: generar, detener, pedir revisión. No hacer commit automático.

## Orden de lectura de las specs

1. `docs/00-arquitectura.md` — el modelo mental completo
2. `docs/01-modelo-datos.md` — esquema y RLS
3. `docs/02-visibilidad.md` — la frontera cliente/interno
4. `docs/03-builder.md` — creación de proyectos
5. `docs/04-basecamp.md` — integración de ejecución
6. `docs/05-rituales.md` — weekly, daily, motor de señales
7. `docs/06-portal-cliente.md` — lo que ve el cliente
8. `docs/07-api-mcp.md` — API REST y conectores de agentes
9. `docs/08-prometio.md` — interconexión con el CRM
10. `docs/09-fases.md` — plan de ejecución
11. `docs/10-core.md` — CoreIO, capa compartida de la suite
12. `docs/15-ia.md` — capa de IA: qué redacta, con qué datos, quién publica
13. `docs/16-cumplimiento.md` — reprogramaciones y reprocesos: fecha original, causas, indicadores
14. `docs/17-arquitectura-tecnica.md` — cómo está armado el código: rutas, auth, db, crons, deuda técnica
15. `docs/18-seguridad.md` — revisiones de seguridad (23/09, run-1 del 30/09 y auditoría externa del 10/10): hallazgos y estado
16. `docs/19-kpis.md` — KPIs por persona y equipo: cálculos, datos que los alimentan, permisos
17. `docs/20-salida.md` — cuando alguien se va: reparto de lo abierto, Basecamp, tareas heredadas, historia
18. `docs/25-cuentas-al-dia.md` — quién recibe y paga cada factura, su recorrido y los cobros en riesgo
19. `docs/26-novedades-cliente.md` — el correo semanal y la página del cliente: qué entra, quién aprueba, la frontera
20. `docs/operacion.md` — tareas programadas, qué hacer cuando algo falla, rutinas (migraciones, altas, bajas)
21. `docs/decisiones.md` — registro de decisiones con su porqué
22. `docs/esquema.md` y `docs/referencia-api.md` — generados desde el código (`db:types`, `docs:api`); no se editan a mano

La documentación es un sitio VitePress publicado en `backio.vercel.app/docs`, que se compila con el frontend (local:
`pnpm --filter @backio/docs dev`). Solo se abre con sesión iniciada en BackIO (desde el 03/12/2026), pero igual no escribir en `docs/` secretos, credenciales, vulnerabilidades abiertas, nombres de clientes ni nombres de personas del equipo (se usa el rol: gerencia, operaciones, ejecutiva). Si cambias un comportamiento
documentado, corrige la página en el mismo commit. `HARDENING-CHANGELOG.md` registra el trabajo posterior a la
auditoría del 10/10/2026.

## Definition of Done por fase

Ninguna fase se cierra sin:
- Tests de la frontera de visibilidad pasando (ver `02-visibilidad.md`)
- Migración de Supabase versionada y aplicada
- RLS verificada con usuario de prueba de otro tenant
