# Vista del cliente · Plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Construcción en la misma sesión, con una revisión final.

**Goal:** que cada semana el cliente reciba un correo con sus novedades, aprobado por su ejecutiva, y tenga una sola página por
empresa con todos sus proyectos, encabezada por su logo y el de Geeks.

**Architecture:** las reglas eligen qué tareas entran; la IA solo redacta; la ejecutiva aprueba. Lo aprobado se guarda en tablas
propias y una sola función de `shared/src/visibility` arma lo que sale, sin recibir nunca el título interno. Usa la cuenta (empresa
dueña y sus proyectos) y los contactos de Cuentas al día.

**Tech Stack:** Supabase (Postgres, RLS y Storage), Hono, Next 15 / React 19, Resend, Claude, vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-31-vista-cliente-design.md`

## Global Constraints

- Rama `vista-cliente`. Nada va a `main` sin aprobación. La migración 62 la aplica gerencia **antes** del despliegue.
- **Zona de revisión:** migración, `shared/src/visibility`, `backend/src/lib/visibility` y página pública. Sin commit hasta el visto bueno.
- `visible_cliente` y `etiqueta_cliente` no se leen ni se escriben aquí. `sanitizeForClient` no cambia.
- Solo personas de gestión con sesión (`esGestionHumana`). Aprueban y envían la ejecutiva de la cuenta, operaciones, gerencia y admin.
- La IA no recibe responsables, horas, montos, atrasos, reprocesos ni contactos. Los datos de contacto no van a logs ni a Sentry.
- Ningún correo de prueba a un cliente real. Todo nace apagado.
- Hora de Guayaquil y feriados de BackIO. Sin `any`. Consultas solo en `lib/db/`. Sin nombres de clientes ni del equipo en el repo.

## Decisiones de construcción

- **Tablas:** `novedades_cuenta` (activa, frecuencia), `novedades` (periodo, estado, asunto, nota, quién aprobó), `novedades_lineas`
  (sección, frase, fecha, tareas que cubre, incluida, revisar), `novedades_envios` (a quién, correo, rebote) y `novedades_enlaces`
  (solo la huella; nadie la lee con su sesión). En `cuenta_contactos`: `recibe_novedades` y `novedades_baja_at`.
- **Estados:** `borrador → enviando → enviada`, u `omitida`. Pasar a `enviando` es una actualización condicionada: dos clics, un correo.
- **El título interno no se copia** a `novedades_lineas`; la pantalla de revisión lo lee de la tarea.
- **Una línea puede cubrir varias tareas:** está terminada cuando lo están todas; sale de «Necesitamos de ti» cuando ninguna espera
  al cliente.
- **Logos:** hoy el logo del cliente es una dirección escrita a mano. Se agrega subir el archivo (PNG, JPG o WebP, hasta 1 MB) desde la
  ficha, a un espacio público `logos` de Supabase; escribe solo el servidor, que revisa el contenido real del archivo. SVG no: puede
  llevar código y los correos no lo muestran. El de Geeks va como PNG en `frontend/public`.
- **PIN:** la verificación del portal se mueve a un módulo común, sin cambiar su comportamiento.
- **Un correo por persona.** Si falla uno, los demás salen y la pantalla dice a quién reintentar.

## Review Focus

1. Una tarea reabierta después de «Terminado»: la página vuelve a «En proceso», sin texto nuevo.
2. Un proyecto que cambia de empresa entre el borrador y el envío: su línea no sale.
3. Un título con instrucciones para la IA o con el nombre de alguien del equipo: no llega al cliente.
4. Viernes feriado: el borrador sale el último día hábil, y una sola vez.
5. Contacto dado de baja, que se fue o cuyo correo rebota: no recibe el siguiente y la ejecutiva lo ve.

## Tareas

Cada una: prueba en rojo, código, prueba en verde. Commit solo de lo que no es zona de revisión.

### 1. Migración 62 · zona de revisión

- **Archivo:** `backend/supabase/migrations/20261231000062_novedades_cliente.sql`; luego `database.types.ts`.
- Lectura para gestión del tenant; escritura solo del servidor; `novedades_enlaces` sin lectura. Único borrador por empresa y periodo.
- **Prueba:** Postgres local con dos empresas y cinco roles. La migración termina con sus controles en `true`.

### 2. Reglas puras

- **Archivos:** `shared/src/novedades.ts`, `shared/src/__tests__/novedades.test.ts`.
- `elegirNovedades(tareas, { desde, hasta, hoy }): LineaPropuesta[]` · `diaDeNovedades(hoy, feriados): boolean` ·
  `revisarFrase(frase, prohibidas): string[]` (qué bloquea el envío) · `estadoDeLinea(tareas): 'en_proceso' | 'terminado' | 'espera' | 'resuelta'`.
- **Pruebas:** 6 líneas por sección; quieta 14 días no entra; cancelada nunca; fecha vencida sin fecha; viernes feriado; quincenal.

### 3. La salida al cliente · zona de revisión

- **Archivos:** `shared/src/visibility/novedades.ts` y su prueba; se exporta en `backend/src/lib/visibility/index.ts`.
- `paginaCliente(entrada): PaginaCliente`. La entrada no tiene campo para el título interno. Solo novedades `enviada`.
- **Pruebas:** sin aprobar no sale; título interno ausente del JSON; proyecto de otra empresa no sale; pasa `assertClientSafe`.

### 4. Borrador con IA y servicio

- **Archivos:** `backend/src/lib/db/novedades.ts`, `backend/src/lib/novedades/{service,redactar}.ts`.
- `prepararBorrador(ctx, clienteId)`, `guardarBorrador`, `omitir`, `activar`. `redactar(lineas)` devuelve frase y `revisar` por línea; lo que
  la IA no devuelve o inventa se descarta. Reutiliza la frase ya aprobada de la misma tarea.
- **Pruebas:** contenido exacto que recibe la IA; IA caída deja cantidades; título con instrucciones sale como «Revisar».

### 5. Envío, enlaces y página pública · zona de revisión

- **Archivos:** `lib/novedades/enviar.ts`, `routes/novedades_publico.ts`, `lib/portal/acceso_pin.ts`, `routes/webhooks/resend.ts`, `lib/log.ts`.
- `previa`, `aprobarYEnviar`, `reintentar`, `copiarEnlace`, `verPagina(token, pin?)`, `darseDeBaja(token)`. La baja pide un clic en la página.
- El visto se registra desde la página ya abierta, no al pedir el enlace.
- **Pruebas:** dos aprobaciones, un correo; enlace caducado, revocado o ajeno da el mismo 404; PIN y sus bloqueos; el token no va a logs.

### 6. Rutas, logos, avisos y tareas programadas

- **Archivos:** `routes/v1/novedades.ts`, `lib/logos.ts`, `lib/jobs.ts`, `lib/mi_dia.ts`, `docs:api`.
- Tarea `novedades` a las 08:00 y recordatorio a las 15:00, solo si es el último día hábil de la semana.
- **Pruebas:** permisos por rol; archivo que dice ser PNG y no lo es; correr dos veces no duplica ni repite avisos.

### 7. Pantallas

- **Archivos:** `components/novedades/{Revision,Correo,Activar}.tsx`, `components/cuentas/Mapa.tsx` (casilla «Recibe novedades»), subir logo en la
  ficha, `app/n/[token]` (página del cliente), Mi día.
- Con `impeccable` y `modern-web-guidance`. La página del cliente sigue la maqueta aprobada: logo del cliente, logo de Geeks, lo que
  necesitamos, mensaje de la ejecutiva, proyectos y semanas anteriores.
- **Prueba:** navegador a 1280 y 390 px con datos inventados: activar, revisar, enviar, abrir, darse de baja. Correo sin imágenes.

### 8. Documentación y revisión final

- `docs/26-novedades-cliente.md`, `06-portal-cliente.md`, `02-visibilidad.md`, `21-clientes.md`, `15-ia.md`, `decisiones.md`, `operacion.md`.
- Suites, tipos, lint, `next build` y documentación. Revisión independiente de la rama con foco en fugas de texto interno.
- Correo y textos pasan por `critico`. Gerencia revisa las zonas marcadas, aplica la 62 y autoriza subir.

**Después de publicar:** comprobar Basecamp en Admin → Servicios, probar en Acme y arrancar el piloto con 2 o 3 clientes.
