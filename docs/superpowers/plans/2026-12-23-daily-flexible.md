# Daily flexible · Plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** preparar la apertura del siguiente día hábil, publicarla con un clic o dejarla programada, y cerrar un día hasta el
final del siguiente día hábil, midiendo cada día completo.

**Architecture:** la selección pasa a `daily_seleccion` (una fila por tarea y día). La capa `lib/db` devuelve cada tarea
«vista desde un día»: `daily_fecha` = ese día si está elegida, o su último día anterior. Así las reglas que hoy comparan
`r.daily_fecha === dia` no cambian. Publicar sale de la ruta a una función que usan el botón y la tarea programada.

**Tech Stack:** Supabase (Postgres + RLS), Hono, Next 15 / React 19, vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-23-daily-flexible-design.md`

## Global Constraints

- Rama `daily-flexible`; nada va a `main` hasta la Tarea 9. Las migraciones las aplica gerencia, antes del despliegue.
- RLS es zona de revisión: tras la Tarea 1 **se detiene** hasta tener el visto bueno.
- No se tocan `lib/visibility/`, `lib/basecamp/write.ts` ni `lib/mcp/tools/*write*`.
- El texto de Basecamp no entra a BackIO. Pruebas de publicación: solo en el proyecto sandbox.
- Días en hora de Guayaquil (`shared/src/fechas.ts`). TypeScript estricto, sin `any`. Consultas solo en `lib/db/`.
- Apertura: hoy o el siguiente día hábil. Cierre: hoy o el día hábil anterior. Fuera de eso, 422.
- Tiempos: revisión cada 5 min, límite 60 min, foto 00:10, recordatorio de cierre 09:30, de apertura 11:30.
- `docs/` y commits sin nombres de clientes ni del equipo, ni secretos: el repo es público.
- Antes de cada commit: `pnpm typecheck && pnpm lint && pnpm test`. Los commits llevan la atribución de la sesión.

## Review Focus

1. **Cancelar o cambiar la hora justo cuando sale:** gana una sola acción; nunca «cancelada» con el mensaje publicado (Tarea 6).
2. **Pantalla abierta desde ayer:** publicar envía el día que se veía. Un cierre va a ese día; una apertura de ayer da 422 y no sale como de hoy (Tarea 5).
3. **Quien programó ya no está activo:** no se publica a su nombre; se avisa al líder (Tarea 6).
4. **Programar una hora que ya pasó hoy:** 422 al guardar, no una salida inmediata (Tarea 6).
5. **El servicio se reinicia a media publicación:** no se repite; queda «por revisar» y se avisa (Tarea 6).

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `backend/supabase/migrations/20261223000058_daily_seleccion.sql` | Tabla, copia, puente, RLS |
| `backend/supabase/migrations/20261223000059_daily_programacion.sql` | Aperturas programadas, RLS, feriados iniciales |
| `shared/src/fechas.ts` | Días hábiles y feriados |
| `backend/src/lib/db/daily_seleccion.ts` | Leer, agregar y quitar selección; vista desde un día |
| `backend/src/lib/db/daily_programacion.ts` | Leer, guardar, reservar y cerrar programaciones |
| `backend/src/lib/db/feriados.ts` | Leer y guardar `tenants.config.feriados` |
| `backend/src/lib/evolutivo.ts` | Medición del día completo |
| `backend/src/lib/ia/daily.ts`, `rituals/daily.ts`, `mcp/publish.ts` | Mensaje de un día dado |
| `backend/src/lib/rituals/publicar_daily.ts` | Publicar (botón y tarea programada) |
| `backend/src/lib/rituals/daily_programado.ts` | Qué hacer con cada programación |
| `frontend/app/(app)/daily/DiaPaso.tsx`, `ProgramarApertura.tsx` | Selector de día y programación |
| `frontend/app/(app)/admin/feriados/page.tsx` | Lista de feriados |

---

### Task 1: Migraciones 58 y 59 (zona de revisión)

**Files:** Create las dos migraciones; Modify `backend/src/lib/db/database.types.ts` (con `db:types`, o a mano si aún no están aplicadas).

**Interfaces — Produces:**
- `daily_seleccion(id, tenant_id, requerimiento_id, fecha date, elegida_por uuid null, created_at)`, único `(tenant_id, requerimiento_id, fecha)`, índice `(tenant_id, fecha)`.
- `daily_programacion(id, tenant_id, mesa_id, fecha date, hora time, programada_por uuid, estado text, avisada_at, detalle text, created_at, updated_at)`, único `(tenant_id, mesa_id, fecha)`; `estado in ('programada','publicando','publicada','cancelada','vencida','revisar')`, por defecto `programada`.

- [ ] **Step 1: Migración 58.** Crea la tabla y copia cada `requerimientos.daily_fecha` no nulo de tareas no borradas.
  - Trigger puente en `requerimientos`: si el código anterior escribe `daily_fecha`, agrega ese día; si la pasa de hoy a otro valor, quita hoy. Evita perder lo elegido entre la migración y el despliegue.
  - Trigger al cancelar o poner `deleted_at`: borra sus filas con `fecha >=` hoy en Guayaquil. Ambos `security definer set search_path = public`.
- [ ] **Step 2: RLS de `daily_seleccion`.**
  - `select`: `tenant_id = auth_tenant_id()` (igual que `requerimientos`).
  - `insert` y `delete`: mismo tenant, `fecha >=` hoy en Guayaquil, la tarea es del mismo tenant, y `auth_es_gestion()` o `auth.uid()` está en su `owner_agencia`. Sin `update`.
- [ ] **Step 3: Migración 59.** Tabla, trigger `set_updated_at` y RLS: `select`, `insert` y `update` para `auth_es_gestion()` del mismo tenant, con la mesa del mismo tenant y `programada_por = auth.uid()` en `with check`. Sin `delete`: cancelar es un estado.
  - Si `tenants.config` no tiene `feriados`, pone `["2026-12-25","2027-01-01"]`. Los demás de 2027 los carga gerencia.
- [ ] **Step 4: Consulta de control** al final de cada archivo: RLS activa, número de políticas y, en la 58, filas copiadas = tareas con `daily_fecha`.
- [ ] **Step 5: Commit en la rama solo después del visto bueno. DETENERSE:** entregar ambos archivos a gerencia para revisar y aplicar. Verificar luego el resultado de control que devuelva.

### Task 2: Días hábiles y feriados

**Files:** Modify `shared/src/fechas.ts`, `backend/src/routes/v1/push.ts` (ahí vive `/admin/push`; seguir su patrón), `frontend/app/(app)/admin/layout.tsx`; Create `backend/src/lib/db/feriados.ts`, `frontend/app/(app)/admin/feriados/page.tsx`; Test `shared/src/__tests__/fechas.test.ts`.

**Interfaces — Produces:**
- `esHabil(dia: string, feriados?: readonly string[]): boolean` (la de `evolutivo.ts` pasa a reexportar esta)
- `siguienteHabil(dia, feriados?): string`, `anteriorHabil(dia, feriados?): string`
- `diaQueCuenta(dia, feriados?): string`: el mismo día si es hábil; si no, el siguiente hábil
- `leerFeriados(tenantId: string): Promise<string[]>`, `guardarFeriados(tenantId: string, dias: string[]): Promise<void>`
- `GET` y `PUT /api/v1/admin/feriados` `{ feriados: string[] }`, solo admin

- [ ] **Step 1: Tests que fallan**

```ts
const F = ['2026-12-25', '2027-01-01'];
expect(siguienteHabil('2026-12-18')).toBe('2026-12-21'); // viernes → lunes
expect(siguienteHabil('2026-12-24', F)).toBe('2026-12-28'); // salta el feriado y el fin de semana
expect(anteriorHabil('2026-12-28', F)).toBe('2026-12-24');
expect(diaQueCuenta('2026-12-19')).toBe('2026-12-21');
expect(diaQueCuenta('2026-12-25', F)).toBe('2026-12-28');
expect(diaQueCuenta('2026-12-22')).toBe('2026-12-22');
```

- [ ] **Step 2:** `pnpm --filter @backio/shared test` → FAIL.
- [ ] **Step 3:** Implementar las funciones, `feriados.ts` (cambia solo esa clave, como `guardarConfigPush`) y las rutas: fechas `YYYY-MM-DD`, sin repetidas, ordenadas, máximo 60, con auditoría `actualizar_feriados`.
- [ ] **Step 4:** Pantalla Admin → Feriados: lista, agregar con selector de fecha, quitar, guardar. Mismos componentes que Admin → Avisos push.
- [ ] **Step 5:** Tests → PASS. Commit `Feriados y días hábiles`.

### Task 3: Selección por día

**Files:** Create `backend/src/lib/db/daily_seleccion.ts`; Modify `lib/db/requerimientos.ts`, `lib/requerimientos/actualizar.ts`, `routes/v1/requerimientos.ts`, `lib/basecamp/importar.ts:246,286`, `lib/basecamp/sync.ts:177`, `lib/db/salida.ts`, `lib/salida.ts:114`, `lib/db/evolutivo.ts:16`; Test `backend/src/__tests__/daily_seleccion.test.ts`.

**Interfaces — Produces:**
- `vistaDesde<R extends { id: string }>(filas: R[], sel: { requerimiento_id: string; fecha: string }[], dia: string): (R & { daily_fecha: string | null })[]`
- `listSeleccion(ctx, desde: string, hasta: string): Promise<{ requerimiento_id: string; fecha: string; created_at: string }[]>`, en caché e invalidada al escribir `daily_seleccion` (comprobar en `lib/db/cache.ts` cómo se registra la tabla)
- `agregarSeleccion(ctx, ids: string[], dia: string)`, `quitarSeleccion(ctx, ids: string[], dia: string)`: `Promise<void>`, repetibles sin error
- `FiltroBacklog.dia?: string` (por defecto `hoyLocal()`); `listBacklog`, `getRequerimiento` y el resultado de `updateRequerimiento` salen pasados por `vistaDesde`, con selección de los últimos 90 días

- [ ] **Step 1: Tests que fallan**

```ts
const sel = [
  { requerimiento_id: 'a', fecha: '2026-12-22' },
  { requerimiento_id: 'a', fecha: '2026-12-23' },
  { requerimiento_id: 'b', fecha: '2026-12-22' },
];
const filas = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const ver = (dia: string) => vistaDesde(filas, sel, dia).map((r) => r.daily_fecha);
expect(ver('2026-12-22')).toEqual(['2026-12-22', '2026-12-22', null]); // elegir a para mañana no la saca de hoy
expect(ver('2026-12-23')).toEqual(['2026-12-23', '2026-12-22', null]);
expect(ver('2026-12-21')).toEqual([null, null, null]); // un día futuro no se filtra hacia atrás
```

  Y en rutas: `PATCH daily_fecha` con fecha agrega y con `null` quita solo hoy; una tarea sin responsable da 422; un colaborador no elige tareas ajenas (403); un día que no es hoy ni el siguiente hábil da 422.
- [ ] **Step 2:** `pnpm --filter @backio/backend test daily_seleccion` → FAIL.
- [ ] **Step 3:** Implementar. La columna `daily_fecha` ya no se escribe ni se lee: `actualizarRequerimiento` la separa del patch y llama a agregar o quitar. La auditoría conserva `detalle.daily_fecha` y, al quitar, agrega `detalle.daily_quita` con el día. Las tres escrituras `daily_fecha: null` de Basecamp se eliminan: lo hace el trigger.
- [ ] **Step 4:** `GET /requerimientos` acepta `dia`. `POST /requerimientos/daily-seleccion` acepta `{ ids, fecha, quitar?: boolean }`; `fecha: null` sigue quitando hoy.
- [ ] **Step 5:** Toda la batería → PASS, sin cambiar lo que esperan `armar_dia`, `escenarios`, `daily_reglas` ni `carga`. Commit `La selección del daily guarda varios días`.

### Task 4: Medición del día completo

**Files:** Modify `backend/src/lib/evolutivo.ts`, `lib/db/evolutivo.ts`, `lib/jobs.ts` (`foto_daily`), los demás usos de `metricasDia` (`grep -rn metricasDia backend/src`), `frontend/app/(app)/evolutivo/page.tsx`; Test `backend/src/__tests__/evolutivo.test.ts`, `jobs.test.ts`.

**Interfaces — Consumes:** `diaQueCuenta`, `leerFeriados`, `listSeleccion`. **Produces:**
- `fechaEntregaAl(t: Pick<TareaEvo, 'id' | 'fecha_entrega'>, corte: string, reprogramaciones: { requerimiento_id: string; fecha_anterior: string | null; created_at: string }[]): string | null`: la `fecha_anterior` de la primera reprogramación posterior al corte; sin ninguna, la actual
- `metricasDia` recibe además `corte: string` y `feriados: readonly string[]`; una tarea cierra el día `diaQueCuenta(diaLocal(completado_at))`
- `fotoDeDia(d: DatosMesa, dia: string, opts?: { seleccion?: string[] })`
- `fotoDaily(ctx, mesa, dia, origen)`: si el día ya tiene cierre publicado, reutiliza la selección guardada
- `sumarCierreSemana(ctx, mesaId: string, dia: string): Promise<void>`: corrige solo `metricas.dailies_cierre` de la foto semanal, si existe
- Publicaciones con `dia`: `detalle.fecha`, o `diaLocal(created_at)` en las antiguas

- [ ] **Step 1: Tests que fallan**, con tareas elegidas y para entregar el martes 22/12:

| Caso | Se espera |
|---|---|
| Cierre publicado 18:00; tarea terminada 20:15 | cuenta el 22; la foto de 00:10 sube `cerradas_planificadas` |
| Marcada el 23 a las 08:30 | no cuenta el 22; el 23 está en `cerradas_fuera` si no se eligió |
| 2 de 3 cerradas; la tercera se reprograma el 23 a las 09:00 | el 22 sigue en 67 % |
| Quitada de la selección tras el cierre de las 18:00 | sigue en `planificadas` |
| Elegida y para entregar el viernes 18, terminada el sábado 19 | viernes no cumplida; lunes 21 en `cerradas_fuera` |
| Cerrada el 22 y reabierta el 23 | cuenta como cerrada el 22 |
| Cierre del viernes 18 publicado el lunes 21 | semana del 14: `dailies_cierre` +1; las demás cifras, iguales |

- [ ] **Step 2:** Tests → FAIL.
- [ ] **Step 3:** Implementar. Corte = hora del cierre si se publicó ese mismo día; si no, `finDia(dia)`. La selección sale de `daily_seleccion` desde la fecha de la migración 58 y de la auditoría antes. `recalcularDesde` usa el mismo corte.
- [ ] **Step 4:** `foto_daily` pasa a `aLas(0, 10)`, mide `sumarDias(m.clave, -1)` y no hace nada si ese día no fue hábil. El vigía debe seguir reconociendo su ventana.
- [ ] **Step 5:** En el evolutivo, un día con cierre publicado antes de su última tarea cerrada muestra «incluye lo terminado después del cierre».
- [ ] **Step 6:** Tests → PASS. Commit `El evolutivo mide el día completo`.

### Task 5: Mensaje y publicación de un día dado

**Files:** Create `backend/src/lib/rituals/publicar_daily.ts`; Modify `rituals/daily.ts`, `rituals/daily_compartido.ts`, `rituals/escenarios.ts` (`escenariosDelDia` recibe el día), `ia/daily.ts`, `mcp/publish.ts`, `basecamp/client.ts`, `horas.ts`, `routes/v1/semanas.ts`, `routes/v1/ia.ts`; Test `daily_dia.test.ts`, `daily_publish.test.ts`, `daily_compartido.test.ts`.

**Interfaces — Produces:**
- `validarDia(tipo: TipoDaily, dia: string, hoy: string, feriados: readonly string[]): string | null` (motivo o `null`)
- `seccionesDaily(ctx, activos, opts: { dia: string; ahora?: Date })`
- `armarDailyMensaje(ctx, mesa, tipo, notas, responsable, dia)`; `DailyMensaje` suma `marcadas_despues?: DailyItem[]` y `pendientes_al?: string`; `DailyItem` suma `reabierta?: boolean`
- `publicarDaily(ctx, mesa, p: { tipo; dia: string; quien: string; notas?: string[]; responsable?: string; narrativa?: string; agregar?: boolean; repetir?: boolean }): Promise<ResultadoPublicar>`, con `ResultadoPublicar = { ok: true; id; url; resumen; agregado?: boolean } | { ok: false; motivo: 'ya_publicado' | 'sin_responsable' | 'sin_mensaje' | 'nada_nuevo' | 'basecamp' | 'incierto'; error: string; hora?: string; tareas?: string[] }`
- `class BasecampIncierto extends Error`; `createMessage(..., { sinReintentos?: boolean })`: ante 5xx o corte de red en el POST la lanza sin repetir; 429 sí se reintenta
- `dia` opcional (por defecto hoy) en `/semanas/daily`, `/carga`, `/escenarios`, `/preparacion`, `/vista-previa`, `/publicar`, `/ia/daily` y `/ia/daily-escenario`

- [ ] **Step 1: Tests que fallan**
  - `validarDia`: miércoles 23, apertura del 24 → `null`; del 28 → motivo; del 22 → motivo. Cierre del 22 → `null`; del 21 → motivo; del 24 → motivo. Con feriado el 25, lunes 28: cierre del 24 → `null`.
  - Cierre del 22 armado el 23: título con 22/12; una tarea elegida el 22 y marcada el 23 sale solo en «🕘 Marcadas después del día»; el cuerpo dice «Pendientes al miércoles 23, 09:20»; una reabierta dice «se reabrió»; no aparece la palabra «hoy» en los títulos de sección.
  - Apertura del 24 armada el 23: usa la selección del 24, y «vence» se calcula desde el 24.
  - El mensaje de hoy es idéntico al anterior al cambio (comparación de HTML con la hora fija).
  - `createMessage` con `sinReintentos` y respuesta 502: una sola llamada a `fetch` y `BasecampIncierto`.
  - Dos `publicarDaily` simultáneos: un `createMessage`; el otro devuelve `ya_publicado`.
- [ ] **Step 2:** Tests → FAIL.
- [ ] **Step 3:** Implementar. Día de referencia para «vence» y «atrasado»: el mayor entre `dia` y hoy. Cambios de fecha: los del día si es un cierre anterior; si no, 24 h. En un cierre anterior se sincronizan horas con `{ dias: 2 }`, aunque ya se hayan traído las de hoy.
- [ ] **Step 4:** Mover el cuerpo de `/daily/publicar` a `publicarDaily`, con el mismo candado más el día en la clave. La ruta solo valida y traduce el resultado a 200, 409 o 422. La auditoría guarda `detalle.fecha = dia`. No se publica una apertura antes de su día. Tras un cierre anterior: `fotoDaily` y `sumarCierreSemana`.
- [ ] **Step 5:** Sumar la clave `despues` a `SECCIONES_DAILY.cierre` después de `fuera`, y pasar a la IA el día y esas tareas, indicando que no son incumplimiento ni cuentan como cerradas ese día.
- [ ] **Step 6:** Tests → PASS. Commit `El daily se arma y se publica para un día dado`.

### Task 6: Apertura programada y recordatorios

**Files:** Create `backend/src/lib/db/daily_programacion.ts`, `backend/src/lib/rituals/daily_programado.ts`; Modify `routes/v1/semanas.ts`, `lib/jobs.ts`, `rituals/daily_compartido.ts` (`recordarDaily`, `EstadoDaily`); Test `daily_programado.test.ts`, `jobs.test.ts`.

**Interfaces — Consumes:** `publicarDaily`, `validarDia`. **Produces:**
- `queHacer(p: Programacion, ahora: Date, e: { publicada: boolean; elegidas: number; sinResponsable: number; activa: boolean; conectada: boolean }): 'esperar' | 'publicar' | 'dar_por_hecha' | 'avisar_y_esperar' | 'vencer' | 'revisar'`
- `reservar(ctx, id: string): Promise<boolean>`: `update` condicionado a `estado = 'programada'` y a que `hora` no cambió desde que se leyó
- `publicarProgramadas(ctx, ahora?: Date): Promise<Record<string, string>>`
- `PUT /semanas/daily/programacion` `{ mesa_id, dia, hora }` y `DELETE` `{ mesa_id, dia }`; `GET /daily/preparacion` suma `programacion: { hora, por, estado, detalle } | null`

- [ ] **Step 1: Tests que fallan** de `queHacer`, programada a las 09:00:

| Situación | Resultado |
|---|---|
| 08:59 | `esperar` |
| 09:00, todo listo | `publicar` |
| 09:05, ya publicada con el botón | `dar_por_hecha` (sin aviso) |
| 09:05, sin tareas, sin responsable o sin conexión | `avisar_y_esperar` (un aviso como máximo) |
| 09:20, ya corregido | `publicar` |
| 10:01, sin publicar | `vencer`, y avisa |
| Persona inactiva | `vencer`, y avisa al líder |
| `publicando` desde hace más de 10 min | `revisar`, y avisa |

  Además: con `reservar` en `false` no se llama a Basecamp; `BasecampIncierto` deja `revisar`; cancelar algo ya `publicando` da 409; programar una hora pasada de hoy da 422; reprogramar cambia `programada_por`; sin mesa propia ni rol de gestión de la agencia, 403.
- [ ] **Step 2:** Tests → FAIL.
- [ ] **Step 3:** Implementar. La publicación usa `usuarioId = programada_por`, `origen: 'cron'` y no lleva narrativa. Los avisos van por la campana a quien programó y al líder, con enlace a `/daily?mesa=…&dia=…`. Un rechazo claro de Basecamp devuelve la fila a `programada` y avisa.
- [ ] **Step 4:** Job `daily_programado` con `cada(5)`. `daily_recordatorio_cierre` pasa a las 09:30 y pregunta por `anteriorHabil(hoy)`. El de apertura omite la mesa con programación pendiente posterior a las 11:30. Ambos se omiten si hoy es feriado.
- [ ] **Step 5:** Tests → PASS. Commit `La apertura puede quedar programada`.

### Task 7: Pantalla

**Files:** Create `DiaPaso.tsx`, `ProgramarApertura.tsx`; Modify `page.tsx`, `ArmarDia.tsx`, `Recomendaciones.tsx`, `DailyPublicar.tsx`, `PendientesCierre.tsx`, `MesaPaso.tsx` (todos en `frontend/app/(app)/daily/`), `components/backlog/BacklogTable.tsx` si hace falta.

**Interfaces — Consumes:** `dia` en las rutas de la Tarea 5 y la programación de la Tarea 6. `GET /semanas/daily/dias?mesa=` → `{ anterior: string | null; hoy: string; siguiente: string }` (`anterior` es `null` si su cierre ya salió); se crea aquí en `semanas.ts`.

- [ ] **Step 1:** Cargar `impeccable` y `modern-web-guidance` antes de tocar la interfaz.
- [ ] **Step 2:** `DiaPaso`: tres opciones, «Ayer · falta el cierre» (o el nombre del día), «Hoy» y «Mañana» (o el nombre del día). El día va en `?dia=`; uno no válido vuelve a hoy. Cambiar de mesa conserva el día.
- [ ] **Step 3:** Pasar `dia` a todas las llamadas y a la `key` de cada componente. En ayer solo hay cierre y no se arma el día; en mañana solo hay apertura. Los textos nombran el día elegido, no «hoy».
- [ ] **Step 4:** `ProgramarApertura`: «La publico yo» o «Que salga sola a las» con hora (09:00 por defecto) y «Dejar programada». Si existe, dice «Sale sola a las 09:00 · la programó …» con «Cambiar» y «Cancelar», también desde Hoy. Aclara que saldrá con las tareas y notas de ese momento, sin el texto de IA.
- [ ] **Step 5:** Verificar en el navegador a 390 y 1280 px con datos de prueba: los tres días, programar, cambiar, cancelar y los errores. Con «Hoy» la pantalla no gana pasos. Sin errores en consola.
- [ ] **Step 6:** Revisión de `impeccable`, tests y commit `Pantalla: elegir el día y programar la apertura`.

### Task 8: Documentación

**Files:** Modify `docs/05-rituales.md`, `01-modelo-datos.md`, `15-ia.md`, `operacion.md`, `decisiones.md`, `HARDENING-CHANGELOG.md`; regenerar `esquema.md` y `referencia-api.md`.

- [ ] **Step 1:** Actualizar lo que cambió: días, programación, medición de 00:10, horarios de los avisos, feriados y tablas. En `decisiones.md`: un cierre temprano ya no congela las cifras, que cambia la decisión del 28/10/2026.
- [ ] **Step 2:** `pnpm --filter @backio/backend docs:api` y `db:types`; compilar la documentación. Commit `Documentación del daily flexible`.

### Task 9: Revisión, salida y prueba real

- [ ] **Step 1:** Revisión independiente de toda la rama contra la spec y corrección de lo que encuentre.
- [ ] **Step 2:** Confirmar que las migraciones 58 y 59 están aplicadas y que su control dio lo esperado; verificar la RLS con un usuario de otro tenant.
- [ ] **Step 3:** Abrir el PR. Con CI en verde y el visto bueno de gerencia, unir fuera del horario de aperturas y cierres (después de las 20:00).
- [ ] **Step 4:** En el sandbox: programar una apertura, verla salir, y cerrar el día anterior. Nunca en una mesa real.
- [ ] **Step 5:** A la mañana siguiente, revisar en los registros la foto de las 00:10, el recordatorio de las 09:30 y que las cifras de ayer cuadren.

**Vuelta atrás:** si falla después de salir, se revierte el PR. La columna `daily_fecha` sigue, pero no tiene lo elegido con el código nuevo: antes de revertir se copia en ella la selección de hoy.
