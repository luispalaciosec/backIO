# Cuentas al día, etapa 1 · Plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Construcción en la misma sesión, con una revisión final.

**Goal:** que cada ejecutiva vea en BackIO quién decide, aprueba, recibe y paga en cada cuenta, y qué cobros están en riesgo
antes de la fecha tope, incluidos los proyectos fuera de fee.

**Architecture:** las reglas son funciones puras en `shared/src/cuentas.ts`: reciben los datos de una cuenta y devuelven mapa,
fechas y alertas. Las alertas no se guardan: se calculan, y por eso desaparecen solo al corregir la causa. Lo que se guarda es
qué se avisó, la nota y hasta cuándo se pospuso. Todo entra por rutas propias (`/api/v1/cuentas`), sin tocar las existentes.

**Tech Stack:** Supabase (Postgres + RLS), Hono, Next 15 / React 19, vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-30-cuentas-al-dia-design.md`

## Global Constraints

- Rama `cuentas-al-dia`. Nada va a `main` sin aprobación. La migración 61 la aplica gerencia **antes** del despliegue.
- RLS y página pública: zona de revisión. La migración queda sin commit hasta el visto bueno.
- Solo personas de gestión con sesión de BackIO (`esGestionHumana`): ni colaboradores, ni llaves de API, ni agentes.
- El monto solo lo ven gerencia, admin y la ejecutiva de la cuenta. Lo decide la RLS y se repite en la ruta.
- No se tocan `lib/visibility/`, `lib/basecamp/write.ts` ni `lib/mcp/tools/*write*`.
- Días en hora de Guayaquil; días hábiles con los feriados de BackIO. Sin `any`. Consultas solo en `lib/db/`.
- `docs/` y commits sin nombres de clientes ni del equipo.

## Decisiones de construcción

- **Dueño de la cuenta:** `cliente.empresa_id ?? cliente.id`. Mapa y facturas viven ahí.
- **Tablas aparte** para montos y para cómo se cobra un proyecto: `proyectos` la leen colaboradores y agentes.
- **Solo el servidor escribe.** Las sesiones solo leen: la RLS queda en políticas de lectura, más fácil de revisar.
- **Sin avalancha el primer día:** un mapa sin llenar se ve en gris y no avisa. «Sin definir cobro» solo aplica a proyectos
  creados desde el 30/12/2026. Los avisos van juntos en un correo por persona, no uno por alerta.
- **Weekly:** los cobros en riesgo se ven en la pantalla, pero no son señales guardadas: esas van al acta de Basecamp, a la IA
  y a los agentes.
- **Empezó:** el proyecto tiene al menos una tarea en ejecución, en revisión o completada. **Entregado:** todas sus tareas
  terminadas, o el proyecto marcado como completado.
- **Vencida sin pago (etapa 1):** primero la ejecutiva, para que confirme con administración; a los 2 días hábiles, también
  operaciones y gerencia.

## Review Focus

1. Día tope 29, 30 o 31 en un mes corto: usa el último día del mes.
2. Un antivirus abre el enlace del correo: no confirma nada; solo el botón.
3. La persona que recibe y su reemplazo se van a la vez: sigue en rojo, y no sugiere llamar a ninguno de los dos.
4. Dos corridas de la tarea diaria no duplican la factura del mes ni repiten avisos.
5. Una ejecutiva no ve ni cambia el monto de una cuenta ajena, ni pidiendo la factura por su id.

## Tareas

| # | Entrega | Archivos | Prueba |
|---|---|---|---|
| 1 | Migración 61: tablas, permisos, RLS | `backend/supabase/migrations/20261230000061_cuentas_al_dia.sql`, `database.types.ts` | Postgres local: dos empresas, cinco roles |
| 2 | Reglas puras | `shared/src/cuentas.ts` | `shared/src/__tests__/cuentas.test.ts` |
| 3 | Datos y servicio | `backend/src/lib/db/cuentas.ts`, `backend/src/lib/cuentas/service.ts` | `cuentas_servicio.test.ts` |
| 4 | Rutas | `backend/src/routes/v1/cuentas.ts` | `cuentas_rutas.test.ts` (permisos y montos) |
| 5 | Correo, página pública y rebotes | `lib/cuentas/confirmacion.ts`, `routes/confirmar.ts`, `routes/webhooks/resend.ts`, `lib/log.ts` | `cuentas_confirmacion.test.ts` |
| 6 | Avisos y tarea diaria | `lib/cuentas/avisos.ts`, `lib/jobs.ts`, `lib/push.ts` | `cuentas_avisos.test.ts` |
| 7 | Pantallas | `frontend/app/(app)/cuentas`, `components/cuentas`, ficha, dashboard, weekly, Mi día, proyecto, `/factura/[token]` | navegador a 1280 y 390 px |
| 8 | Documentación y revisión final | `docs/25-cuentas-al-dia.md`, `decisiones.md`, `operacion.md` | `docs:build`, suite completa |
