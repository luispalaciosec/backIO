# 05 · Rituales: Weekly, Daily y motor de señales

> Revisado contra el código el 11/10/2026.

## Diagnóstico del proceso actual

Hoy en Geeks:

1. **Lunes** — alguien escribe a mano el Plan Operativo Semanal (21 tareas con responsable,
   prioridad y fecha) en un Doc de Basecamp.
2. **Durante la semana** — alguien mantiene a mano el Card Table "Backlog Priorizado".
3. **Viernes** — alguien escribe a mano el Acta de Cierre con **las mismas 21 tareas** más
   su estado final.

Los tres artefactos son **la misma data en tres formatos**, digitada tres veces.

Si BackIO tiene los requerimientos con fecha, owner, estado y peso, los tres se generan.

| Artefacto | Hoy | Con BackIO |
|---|---|---|
| Plan Operativo | Manual, lunes | `select * where fecha_entrega ∈ semana` |
| Acta de Cierre | Manual, viernes | Mismo filtro + estado al viernes |
| Backlog Priorizado | Card Table manual | Es la tabla `requerimientos` |

Ahorro estimado: 2-3 horas semanales de Operaciones.

---

## Motor de señales

**Principio: las reglas deciden, la IA solo redacta.** No se le pide a un modelo que
"sugiera temas". Se disparan condiciones deterministas y la IA las ordena y narra.

### Señales del Weekly

Se calculan el domingo a las 18:00 y se persisten en `senales`. Hay 11 reglas, todas en
`backend/src/lib/rituals/signals.ts`.

| Tipo | Condición | Severidad | Tema que entra a agenda |
|---|---|---|---|
| `arrastre_reincidente` | `veces_reprogramado >= 2` | Crítica | "Decidir: se hace, se reasigna o se mata" |
| `reproceso_reincidente` | `veces_reproceso >= 2` | Crítica | "Revisar brief y control de calidad antes de enviar" (ver `16-cumplimiento.md`) |
| `reprogramacion_sin_motivo` | reprogramación sin causa en 45 días | Media | "Completar la causa de la reprogramación" |
| `reproceso_sin_motivo` | reproceso sin causa en 45 días | Media | "Completar la causa del reproceso" |
| `tareas_sin_responsable` | tareas activas sin responsable con entrega esta semana o vencida, agrupadas por cliente (pasa sobre todo cuando alguien se va; ver [Cuando alguien se va](./20-salida.md)) | Alta | "Asignar responsable" |
| `concentracion_carga` | Un owner con >30% de las tareas de la semana (solo si la semana tiene al menos 3 tareas) | Crítica | "Redistribución de carga — riesgo de punto único" |
| `bloqueo_cliente` | `estado_aprobacion = 'pendiente_cliente'` y `dias_sin_movimiento > 5` | Alta | "Escalamiento a ejecutiva de cuenta" |
| `cuenta_silenciosa` | Cliente sin requerimientos completados en 14 días | Alta | "Revisión de estado de cuenta" |
| `compromiso_vencido` | `acuerdos.fecha_compromiso < hoy` y estado pendiente | Crítica | "Rendición de cuentas" |
| `sobrecarga_proyectada` | Las horas estimadas de lo que le queda a una persona esta semana superan las que tiene disponibles (ver [Riesgo de la semana](#riesgo-de-la-semana)) | Alta | "Recortar alcance de la semana" |
| `sin_movimiento` | `dias_sin_movimiento > 14` en requerimiento activo que no está en `pendiente_cliente` | Media | "Requerimiento huérfano" |
| `atraso_critico` | `dias_atraso > 30` | Crítica | "Atraso material — decisión de cuenta" |

### Implementación

Cada regla de `signals.ts` declara su `tipo`, su `severidad`, el `tema_agenda` que la acompaña y una
función `detectar(ctx, umbrales)`. Esa función es síncrona: recibe un contexto ya cargado (tareas activas,
completadas recientes, personas, clientes, acuerdos abiertos y reprogramaciones o reprocesos sin causa) y
devuelve las señales con su título ya armado. `calcularSenales` corre todas las reglas y las ordena por
severidad. La carga de datos y el guardado en `senales` están en `backend/src/lib/rituals/service.ts`
(`recalcularSenales`).

Los umbrales viven en `tenants.config.signal_thresholds` y se pueden cambiar sin deploy. Los valores por
defecto están en `UMBRALES_DEFAULT`. Las horas de `sobrecarga_proyectada` salen del timesheet (`lib/carga.ts`); sin
timesheet, la regla vuelve a asumir 4 h por tarea contra la capacidad declarada.

### Ejemplo real: semana del 03/08/2026

Aplicando el motor a los datos históricos de Geeks, la agenda del weekly del 10/08 habría
sido:

| Señal | Detalle |
|---|---|
| `concentracion_carga` | **Elías en 9 de 21 tareas (43%)** — señal más fuerte de la semana |
| `arrastre_reincidente` | 7 pendientes trasladados con fecha "Próxima Weekly" |
| `bloqueo_cliente` | 5 dependencias "Alto" sin responsable ni acción definida |
| `compromiso_vencido` | Un cliente: investigación comercial no entregada |
| `cuenta_silenciosa` | Otro cliente retrasado sin fecha definitiva |

Ninguna de estas fue tema explícito de agenda en el acta real. Todas estaban en la data.

---

## Weekly Operativo (lunes)

**Agenda generada automáticamente** el domingo a las 18:00. La tarea programada `senales`
(`backend/src/lib/jobs.ts`) recalcula las señales y avisa a las personas con rol `operaciones` y `admin`
con las 15 primeras señales y su tema de agenda.

Estructura:
1. Compromisos vencidos de la semana anterior (señales `compromiso_vencido`)
2. Señales críticas ordenadas por severidad
3. Capacidad y riesgo de la semana (calculada, no declarada)
4. Backlog candidato a priorizar
5. Riesgos y dependencias

**Captura durante la sesión: tres campos.** Acuerdo, responsable, fecha. Nada más — todo lo
demás lo tiene el sistema.

### La validación de fecha

En las actas actuales, 7 pendientes tienen fecha "Próxima Weekly". Eso no es una fecha; es
un aplazamiento con nombre de compromiso.

**BackIO no ofrece esa opción.** Date picker obligatorio. Si el responsable no sabe la
fecha, el acuerdo no se guarda. La fricción es intencional: obliga a la conversación que
hoy se evita.

---

## Daily (15 min)

Propósito distinto: **el daily no prioriza, desbloquea.**

Solo cuatro señales:

| Señal | Condición |
|---|---|
| Vence hoy o mañana sin iniciar | `fecha_entrega` es hoy o mañana y `estado = 'priorizado'` |
| Atrasado sin iniciar | `fecha_entrega` ya pasó y `estado = 'priorizado'`, de lo más viejo a lo más nuevo |
| Bloqueo nuevo | está `bloqueado` y pasó a ese estado en las últimas 24 h (según la auditoría; si no hay registro del paso, cuenta su último movimiento) |
| Fecha cambiada | su `fecha_entrega` cambió en las últimas 24 h (tabla `reprogramaciones`, que incluye los cambios hechos en Basecamp), con la fecha de antes, la nueva y el motivo |

**Lo que cambió tras la apertura de Omega del 30/10/2026.** Esa apertura se publicó a las 17:23, la publicó una
ejecutiva cuyas tareas del día eran de Orión (salió «Hoy se trabaja: Nada»), listaba unos 45 «vence hoy o mañana» con
hasta 63 días de atraso y mencionaba a la ejecutiva de la cuenta unas 40 veces. Desde el 31/10/2026:
- **Atrasado va aparte.** «Vence hoy o mañana» es solo eso; lo atrasado sin iniciar va en «⏳ Atrasado sin iniciar»,
  y el mensaje lista los 15 más viejos y cuenta el resto.
- **Por cliente.** Lo que vence, lo atrasado y los bloqueos se agrupan por cliente, y la ejecutiva se menciona una vez
  por cliente, no en cada tarea.
- **Fechas cambiadas con contexto:** «18/09/2026 → 30/11/2026 · Motivo: Insumos o aprobación del cliente».
- **Confirmar antes de avisar a todo el equipo** (`avisosAntesDePublicar`, la pantalla lo pregunta y reenvía):
  - la mesa no es tuya: no eres su líder, no tienes cuentas en ella y no la publicaste en los últimos 30 días
    (admin, gerencia y operaciones llevan todas);
  - una apertura desde las 14:00 (las de la mañana salen entre las 10:00 y las 13:30);
  - una apertura sin nada elegido para hoy, diciendo en qué otra mesa están las tareas que elegiste;
  - y, como antes, una apertura o cierre que ya se publicó hoy.
- **El selector de mesa** muestra a cada ejecutiva en qué mesa se producen sus cuentas.

**Ejecutiva de otra mesa (29/10/2026).** El daily es de la mesa que produce. Si la ejecutiva de una cuenta lidera otra
mesa (una cuenta que produce Omega y cuya ejecutiva lidera Orión), entra solo al bloque de su cuenta cuando algo vence o está
bloqueado, y el mensaje publicado la menciona en esas tareas («Cuenta: @Ejecutiva»). Para seguir sus cuentas de todas las
mesas usa «Mis cuentas» en el paso 1, que es solo de lectura. En el weekly, cada grupo de señales de un cliente
muestra a su ejecutiva y se puede filtrar por «Cuentas de…». Ver [Clientes](./21-clientes.md).

**Una sola regla (29/10/2026).** El tablero, el mensaje publicado y el borrador de la IA salen de la misma función,
`seccionesDaily` (`backend/src/lib/rituals/daily.ts`). Antes cada uno tenía la suya: el tablero no veía las fechas
cambiadas en Basecamp, el mensaje mostraba como «fecha cambiada» cualquier movimiento de una tarea reprogramada
alguna vez, y un bloqueo viejo salía como nuevo cuando alguien tocaba la tarea.

Si el daily muestra más que eso, se convierte en un weekly y muere en tres semanas. Los
rituales no fallan por falta de contenido, fallan por exceso.

Vista dedicada: `/daily`, armada como un flujo de cuatro pasos por mesa.

**Construcción secuencial por mesa (22/09/2026).** El daily es de una mesa, no de la agencia:

1. **Mesa.** Se elige primero (queda en la URL `?mesa=` y el navegador recuerda la última). Nada
   se muestra hasta elegirla; existe la opción «toda la agencia» solo para gerencia.
2. **Hoy.** «Armar el día» lista las tareas activas de la mesa (`GET /requerimientos?mesa=`) y marca `daily_fecha`. Ver
   [Armar el día](#armar-el-dia).
3. **Tablero.** Las cinco columnas salen de `GET /semanas/daily?mesa=`, acotadas a los clientes
   y proyectos de la mesa (`alcanceMesa`).
4. **Publicar.** Notas, borrador con IA y apertura/cierre van al board Daily de esa misma mesa.
   Cambiar la mesa rearma los cuatro pasos.

### Elegir el día

Desde el 23/12/2026 el daily se mira **por día** (`?dia=` en la URL; sin él, hoy). La pantalla ofrece hasta tres
(`GET /semanas/daily/dias`):

| Día | Cuándo aparece | Qué permite |
|---|---|---|
| **Cerrar el** *día hábil anterior* | Solo si a esa mesa le falta ese cierre | Publicar el cierre. No se arma el día |
| **Hoy** | Siempre; es lo que se abre | Todo, igual que antes |
| **Preparar el** *siguiente día hábil* | Siempre | Armar el día, dejar notas, ver el mensaje y [programarlo](#apertura-programada). No se publica antes de su día |

Los días hábiles son de lunes a viernes menos los **feriados** de Admin → Feriados (`tenants.config.feriados`). El servidor valida
el rango (`validarDia`) y responde 422 con el motivo.

**Una tarea puede estar en varios días.** La selección vive en la tabla `daily_seleccion` (migración 58), una fila por tarea y
día: elegir algo para mañana no lo saca de hoy. `daily_fecha` sigue en la API como «el día que se mira, o el último en que
se eligió»; escribir una fecha agrega ese día y `null` quita solo hoy. Cancelar o borrar una tarea la saca de hoy y de los días
siguientes; los pasados se conservan. La columna `requerimientos.daily_fecha` queda sin uso como respaldo por una versión.

### Apertura programada

La apertura de hoy o del siguiente día hábil se puede dejar para que **salga sola a una hora** (`PUT` y `DELETE
/semanas/daily/programacion`; tabla `daily_programacion`, migración 59). BackIO nunca publica una que nadie programó.

- La programa quien lleva la mesa: su líder, una ejecutiva con cuentas en ella, u operaciones, gerencia y administración. Hay una
  por mesa y día; quien la cambia pasa a ser quien la programó.
- Sale **a nombre de esa persona**, con las tareas y notas que haya a esa hora y sin el texto de la IA: uno redactado la víspera
  puede contradecir los datos, y nadie lo habría leído.
- La tarea `daily_programado` revisa cada 5 minutos, con el mismo candado y la misma verificación de duplicados que el botón.
- Si a la hora falta algo (tareas elegidas, un responsable o la conexión con Basecamp), avisa **una vez** por la campana a quien la
  programó y al líder de la mesa, e insiste durante 60 minutos: al corregirlo, sale sola. Después queda `vencida` y avisa.
- Si quien la programó y el líder ya no están activos, el aviso va a operaciones y gerencia.
- Si ya salió con el botón, se da por hecha sin avisar.
- Si Basecamp no confirma si el mensaje llegó, queda en `revisar` y **no se reintenta**: una persona mira el tablero antes de
  publicarla otra vez.

La decisión está en `queHacer` (`backend/src/lib/rituals/daily_programado.ts`), sin efectos y con su tabla de pruebas.

### Cierre del día anterior

El cierre se puede publicar hasta el final del siguiente día hábil. El mensaje lleva la fecha **del día que se cierra**:

- Las cifras, lo completado y los cambios de fecha son de ese día, de 00:00 a 24:00 de Guayaquil.
- Lo que vence, lo atrasado, los bloqueos y «Quedó abierto» se listan como están al publicar, y el mensaje dice a qué hora.
- Lo elegido que se marcó después de la medianoche va aparte, en «🕘 Marcadas después del día», y **no sube el
  cumplimiento** de ese día: cuenta el día en que se marcó.
- «Nueva fecha» para lo que venció sigue disponible y tampoco cambia el cumplimiento de ese día.

### Armar el día

Desde el 4/11/2026 reemplaza a la lista plana «Elegir tareas de hoy». El código está en `ArmarDia.tsx`.

- **Buscador:** por título, cliente, proyecto y persona, sin importar mayúsculas, tildes ni el orden de las palabras
  (`coincideBusqueda`, en `shared`).
- **Filtros en chips, con su conteo:** urgencia (atrasadas, vence hoy, vence mañana, esta semana), estado (sin iniciar, en
  ejecución, en revisión) y marcas (elegidas hoy, quedaron del último daily, urgentes, reprogramadas, mis cuentas). Además,
  cliente, proyecto, persona y ejecutiva. Quedan en la URL (`?armar=`) y se recuerdan en el navegador.
- **Agrupar** por persona, cliente, proyecto o fecha. Cada grupo se puede elegir entero.
- **Carga en vivo:** por persona, las horas elegidas de un día, sumando lo que ya tiene elegido en otras mesas
  (`GET /semanas/daily/carga`). Las horas salen de la misma estimación del [riesgo de la semana](#riesgo-de-la-semana), y
  un día es la quinta parte de su semana fuerte. Avisa, no bloquea.
- **Traer lo del último daily:** suma con un clic lo elegido ese día que sigue abierto.
- **En lote:** `POST /requerimientos/daily-seleccion` aplica las mismas reglas que una por una y devuelve el motivo de las
  que no entraron.

### Escenarios recomendados

Dentro de «Armar el día», BackIO propone hasta tres formas de elegir las tareas de hoy y recomienda una. Las reglas
deciden; la IA, si se le pide, solo explica el porqué en dos frases. Nada se marca sin un clic, se puede mirar antes de
aplicar y se puede deshacer. El código está en `backend/src/lib/rituals/escenarios.ts`.

| Escenario | Qué prioriza |
|---|---|
| Sin vencidos | Lo que vence hoy, lo atrasado que sigue vivo y lo que vence mañana |
| Cuentas en riesgo | Clientes en rojo y luego en amarillo, según la foto diaria de salud |
| Más entregas | Lo que está en curso o vence pronto, de lo más corto a lo más largo |

- **Se recomienda** «Sin vencidos» si algo vence hoy o hay atrasadas vivas; si no, «Cuentas en riesgo» si hay clientes en
  rojo; si no, «Más entregas».
- **Horas:** cada escenario se ajusta a las horas del día de cada persona, sumando lo que ya tiene elegido, también en
  otras mesas. La primera tarea de alguien entra aunque sola pase del día. Lo elegido antes se mantiene.
- **Cada tarjeta dice lo que logra y lo que deja afuera:** tareas, cuántas de las que vencen hoy cubre, cómo cambia el
  atraso vivo, qué queda afuera y si alguien se pasa de sus horas.
- **Nunca se sugiere** lo que espera al cliente, lo bloqueado, lo que no tiene responsable ni lo atrasado sin moverse hace
  más de 7 días. Eso último va en **«¿Siguen vivas?»**: un botón avisa a la campana de sus responsables, que responden en
  [Mi día](./22-avisos.md).
- **Solo mis cuentas:** limita lo sugerido, no las horas de las personas, que siguen siendo las de toda su carga.

Rutas: `GET /semanas/daily/escenarios`, `POST /semanas/daily/preguntar-vivas` y `POST /ia/daily-escenario`.

### Daily compartido

Una mesa puede tener varias ejecutivas (Omega tiene dos). Trabajan en la misma pantalla y **ninguna espera a otra**:

- **Notas de cada una.** Cada persona deja las suyas en el paso 3, se guardan solas y las demás las ven con su nombre. Al
  publicar, salen juntas en el mensaje, y como responsables salen quienes prepararon y quien publica («Ejecutiva A y Ejecutiva B»).
- **Quién falta.** La pantalla muestra cómo va cada ejecutiva: lista a tal hora, cuántas notas dejó, o cuántas cuentas y
  tareas tiene todavía sin marcar. Es solo información.
- **«Mi parte está lista».** Es opcional y avisa por la campana a las demás.
- **Publicar.** El botón abre el mensaje real, dice a cuántas personas avisará y lista lo que conviene saber: mesa que la
  persona no lleva, apertura desde las 14:00, nada elegido para hoy o alguien sin marcar su parte. Un clic publica. Estos
  avisos reemplazan a las confirmaciones en cadena del 31/10, que ya no detienen la publicación.
- **Agregar a la apertura o al cierre.** Si ya salió, el botón cambia y lo nuevo (tareas y notas que no estaban) va como
  **comentario en el mismo mensaje**, a nombre de quien agrega, y avisa a quienes lo siguen. Si no hay nada nuevo, lo dice y
  no comenta. Si dos personas publican a la vez, la segunda ve lo que falta agregar en vez de duplicar el mensaje.
- **Recordatorio.** Los días hábiles, si la mesa no ha publicado, la campana avisa a las ejecutivas de la mesa y a su líder: a
  las 11:30 por la apertura de hoy (salvo que esté programada para más tarde) y a las 09:30 por el cierre del día hábil
  anterior. No manda correo ni publica nada.

Rutas: `GET` y `PUT /semanas/daily/preparacion`, `POST /semanas/daily/vista-previa` y `POST /semanas/daily/publicar` con
`agregar`. El código está en `backend/src/lib/rituals/daily_compartido.ts`; la tabla es `daily_preparacion` (migración 42):
las personas de gestión del tenant la leen y cada persona escribe solo su fila.


**Regla: ninguna tarea entra al daily sin responsable (22/09/2026).** Marcar `daily_fecha` en una
tarea sin `owner_agencia` devuelve 422 (backlog ☀ y «Armar el día», donde se le puede asignar ahí mismo); el tablero muestra
una alerta con las tareas sin responsable de las cuatro columnas y la publicación (y el borrador con IA)
se bloquea con `DailySinResponsable` hasta que se asigne a alguien.

**Mensaje publicado (22/09/2026).** Dentro de «🎯 Hoy se trabaja» va primero el bloque *Por persona*
(persona → board → tareas, una tarea con varios responsables aparece bajo cada uno; lista anidada porque
Basecamp no admite tablas) y después la lista *Por tarea* de siempre. El resto del mensaje no cambia.

**Títulos fijos de las secciones (11/10/2026).** Cuando se usa el borrador con IA, los títulos de cada sección
los pone el código, no la IA. Están en `SECCIONES_DAILY` (`backend/src/lib/ia/daily.ts`): la apertura lleva
«🎯 Foco del día», «📋 En la mesa hoy», «⏰ Vence hoy o mañana», «⏳ Atrasado sin iniciar», «⛔ Bloqueos» y «📅 Cambios de fecha»; el
cierre lleva «🎯 Balance del día», «✅ Completado hoy», «➕ Completadas fuera del daily», «⏳ Quedó abierto»,
«⛔ Bloqueos» y «➡️ Para mañana». La IA solo escribe el contenido y marca dónde empieza cada sección con
`[[clave]]`; `armarDaily` pone los títulos en el orden de siempre y omite las secciones vacías. Si la IA no usa
ninguna marca, se publica su texto tal cual. Gerencia decidió el 11/10/2026 mantener los emojis en los títulos,
porque son el formato que el equipo ya usa en Basecamp.

**Cierre (22/09/2026).** Antes de lo que quedó abierto, el cierre lleva «✅ Completado hoy» (completadas con
`completado_at` desde las 00:00 de Guayaquil que estaban en el daily, por persona → board → tarea) y
«➕ Completadas fuera del daily» (completadas hoy sin `daily_fecha`). «Hoy se trabaja» pasa a llamarse
«Quedó abierto de lo de hoy». El borrador de IA sigue esa misma estructura.

**Métricas del cierre (22/09/2026).** Bloque «📊 Métricas del día» antes de lo completado: cumplimiento del plan
(cerradas / planificadas con `daily_fecha = hoy`, % en color), cerradas fuera del daily y total, nuevas de hoy
fuera de planificación (no planificadas + urgentes), reprocesos abiertos hoy, reprogramaciones 24 h, bloqueos
nuevos, vencidas que siguen abiertas, y detalle por persona (cerradas / planificadas · % · fuera del daily).
La IA recibe `kpis` para el balance del día. Desde el 29/10/2026 estos indicadores son los mismos que guarda la foto
del evolutivo (`fotoDeDia`): antes se calculaban aparte y el cierre publicado no coincidía con el evolutivo.

**Tareas de varios días: «en curso» (27/11/2026).** Elegir una tarea para hoy no es comprometer su entrega hoy: un guion o
una gráfica con revisiones internas se trabaja lunes, martes y miércoles y se entrega el miércoles. Por eso el cierre separa
lo elegido en dos:

| Grupo | Qué entra | Cuenta para el cumplimiento |
|---|---|---|
| **Para entregar hoy** | Fecha de entrega hoy o antes, o se cerró hoy aunque se entregara después | Sí: «2 de 3» |
| **En curso** | Se entrega otro día (o no tiene fecha) | No |

Una tarea en curso lleva **«con avance hoy»** si tuvo horas del timesheet ese día o cambió de estado (por ejemplo, a
revisión). Antes de armar el cierre, BackIO trae de Basecamp las horas del día. Las guarda el servicio, no
la sesión de quien publica: la tabla de horas es de solo lectura para las personas. Una tarea que se cerró ese día y después
se reabrió por ajustes sigue contando como cerrada ese día: el cierre queda en la auditoría (`basecamp_completado`).
En la vista previa del cierre aparece aparte lo elegido que **vencía hoy y no se cerró**, con «Nueva fecha»: si salió otra
prioridad, se reprograma ahí mismo con su motivo (queda como reprogramación, a nombre de quien lo hace) y el mensaje se vuelve
a armar antes de publicar. El detalle por persona queda, por ejemplo:
«2 / 3 · 67% · 7 en curso (5 con avance hoy) · +1 fuera del daily». La regla se aplicó también a toda la historia del
evolutivo (`recalcularDesde`), sobre la selección que guardó cada foto; los mensajes ya publicados en Basecamp no cambian.
Código: `metricasDia` en `backend/src/lib/evolutivo.ts`.

**Una publicación por mesa, día y tipo (29/10/2026).** Si la apertura (o el cierre) de la mesa ya salió hoy,
`POST /semanas/daily/publicar` responde 409 con la hora de la anterior, y la pantalla pregunta antes de publicarla
otra vez (`repetir: true`). Dos clics simultáneos, dos pestañas o un reintento ya no la duplican: las llamadas de la
misma mesa y tipo se atienden de una en una. El encabezado del mensaje lleva la hora real de la publicación (antes decía siempre
«9H00 AM» o «6H00 PM») y las @menciones marcan solo el nombre completo («Ana» ya no se marca dentro de «Mariana»).

---

## Generación de documentos

El Plan Operativo y el Acta de Cierre se generan a pedido, no por calendario. Alguien los dispara desde la
pantalla del weekly, que llama a `POST /semanas/:id/plan` y `POST /semanas/:id/acta`. Ambas rutas aceptan
`?mesa=` para acotar el documento a una mesa, y `?ia=1` para anteponer el resumen redactado por la IA.
La mesa es la elegida en las pestañas de la pantalla. Generar otra vez reemplaza el documento de la semana, tipo y
mesa que aún no se publicó; uno ya publicado no se toca y se crea otro (29/10/2026). Los títulos de tareas, acuerdos y
señales se escapan en el markdown, así que un `|` o un `_` en un título ya no rompe la tabla ni pone cursiva.

- `backend/src/lib/rituals/service.ts` reúne los datos (`generarPlanOperativo`, `generarActaCierre`): tareas
  de la semana, capacidad, señales de riesgo, acuerdos abiertos y, en el acta, las señales y acuerdos de la
  semana. Guarda el resultado en `actas`.
- `backend/src/lib/rituals/documents.ts` solo arma el texto (`renderPlanOperativo`, `renderActaCierre`) y
  calcula la capacidad por persona.
- **Con `?mesa=`, todo es de esa mesa** (19/10/2026): tareas, números, **señales** y **acuerdos**. Las señales se
  calculan con los clientes y proyectos de la mesa (`senalesDeMesa`), respetando las que ya se marcaron como atendidas;
  los acuerdos son los acordados en el weekly de esa mesa (`acuerdos.mesa_id`, migración 35; antes se adivinaba por las tareas del responsable y quien trabajaba en dos mesas veía su acuerdo en las dos actas). Antes las señales y los acuerdos eran los
  de toda la agencia: en el cierre de Omega de la semana 42 aparecieron cuentas de Orión y el cliente de prueba.
- En el acta, el **resultado** y el **arrastre** no cuentan las tareas canceladas (no pasan a la semana siguiente).
- Los **clientes de prueba** (`clientes.es_prueba`, migración 34; hoy Acme EC S.A.S, el del sandbox de Basecamp) no
  generan señales ni cuentan en actas, dashboard, personas ni KPIs. Siguen en el backlog para poder probar.

### Pantalla del weekly por mesa (21/10/2026)

- **Mesa arriba.** La pantalla del weekly se abre en una mesa (o «Toda la agencia»): señales, acuerdos y compromisos
  vencidos son los de esa mesa, y un acuerdo nuevo queda en ella.
- **Señales agrupadas por cliente** (lo que no es de un cliente va en «Equipo»), ordenadas por críticas pendientes. Los
  grupos con críticas se abren solos.
- **Botón «Atendida»** en cada señal: guarda quién y cuándo (`senales.atendida_por`, `atendida_at`, migración 35). Una
  señal atendida esta semana o la anterior sigue atendida mientras no empeore su severidad; si empeora, vuelve. Las
  atendidas se pueden ocultar y reabrir. Antes no había botón y las 457 señales generadas hasta el 20/10 seguían todas
  pendientes.
- La atención vale **14 días desde que se marcó** (`atendida_at`) y se mantiene mientras la señal no empeore; reabrirla
  la reabre en todas las semanas (revisión del 28/10/2026: antes no vencía nunca y «Reabrir» no se mantenía).
- **Arrastre y capacidad son de la mesa elegida** (antes salían de toda la agencia). El arrastre dice el total real y
  muestra los 15 más reprogramados.
- Las señales del domingo se guardan en la semana que empieza el lunes, y el correo trae solo las que faltan atender.

### El weekly se revisa por proyecto (4/11/2026)

El weekly decide y el daily ejecuta: la reunión recorre proyectos y baja a la tarea solo cuando hay algo que resolver. El orden
es compromisos vencidos, proyectos, equipo y acuerdos. La lista de proyectos reemplaza a las de señales y arrastre.

- **Por cliente y por estado.** El estado sale de las tareas, no de la fecha del proyecto, que suele quedar vencida con el
  proyecto en marcha. **Decidir:** hay tareas bloqueadas o atrasadas en marcha. **Confirmar:** espera al cliente, no tiene
  responsable o tiene atrasadas sin movimiento en más de 7 días. **En orden:** no se discute y queda oculto al abrir la pantalla.
- **Resumen primero.** Al abrir un proyecto se ve su avance, lo abierto, lo que sale esta semana, la próxima entrega, las horas
  del timesheet (todo el proyecto y esta semana), el mayor atraso y cuántas tareas tiene cada persona; debajo, sus tareas.
- **Una tarea, un grupo.** Al abrir un proyecto, cada tarea aparece una sola vez, en el grupo que más pide de la reunión, con sus
  señales. Las señales de personas, de cuentas o de tareas ya cerradas siguen en el bloque Equipo, así que ninguna se pierde.
- **Sobre el proyecto:** «Crear acuerdo» (`acuerdos.proyecto_id`, migración 46), que luego se ve en su fila, y preguntar si
  siguen vivas las tareas quietas.
- **Sobre varias tareas:** elegirlas y darles una nueva fecha, con motivo, o cancelarlas.
- **«Siguiente proyecto»** recorre la lista sin volver arriba.

Código: `backend/src/lib/rituals/proyectos_weekly.ts`, `GET /semanas/:id/proyectos`.

### El weekly se trabaja en el mismo lugar (4/11/2026)

- **Compromisos vencidos:** «Cumplido», «Nueva fecha» o «Cancelar».
- **Tareas:** dentro de su proyecto, «Actuar» da «Reprogramar» (pide motivo), «Reasignar» (cambia al primer responsable) y
  «Cancelar» (archiva también el to-do). Todo pasa por `actualizarRequerimiento` y sale en Basecamp a nombre de quien hace clic.
- **Otras señales:** en el bloque Equipo, con buscador, por cliente o por persona, y «Crear acuerdo» precargado.
- **Plan de la semana:** por cada tarea en riesgo propone a quién reasignarla o, si nadie puede, renegociar la fecha. Solo
  propone a quien ya tiene tareas de esa cuenta y horas libres: las horas sobrantes de alguien que no conoce la cuenta, o que
  no produce, no cuentan. Nada cambia sin un clic (`lib/rituals/reparto.ts`, `GET /semanas/:id/reparto`).
- **Modo reunión:** un bloque a la vez en el orden de la agenda, con el marcador de la semana y la anterior arriba. Se navega con
  los botones o con las flechas del teclado (`GET /semanas/:id/marcador`).
- **Del weekly al daily:** un acuerdo puede llevar su tarea (`acuerdos.requerimiento_id`, migración 43; opcional, y puesta sola
  si nace de una señal de esa tarea). Mientras esté abierto y venza en los próximos 7 días, esa tarea sale primero en los
  escenarios del daily con la etiqueta «Compromiso del weekly», aunque lleve días sin moverse. Si está bloqueada, espera al
  cliente o no tiene responsable, no se sugiere.
- **«Mis cuentas»:** las mismas secciones, solo con las cuentas de la ejecutiva en cualquier mesa. Los documentos se generan por
  mesa, y un acuerdo creado desde una señal queda en la mesa de ese cliente.
- **Causas pendientes:** con el título real, por mesa y por mis cuentas. Lo cerrado hace más de 15 días y lo cancelado dejan de
  pedirse; no se borra nada (`lib/causas.ts`).

### Weekly acumulado: otra vista, la misma medición (27/11/2026)

El weekly tiene dos vistas, que se eligen arriba: **Reunión** (por proyecto, para decidir la semana) y **Acumulado** (todo lo
que hizo la mesa en la semana, para el cierre). Cambia la forma, no el fondo: la regla es la del cierre del daily (entregas ÷
entregas comprometidas), contada por semana.

**Cumplimiento de la semana:** entregadas (✅ terminadas y 🔎 en revisión del cliente) ÷ todo lo que tocaba entregar (además,
⚠️ ajustes y ❌ no cumplidas). Cada tarea cuenta **una vez**; las nuevas y las en curso no entran. Al principio se sumaba el
cierre de cada día, y una tarea que se arrastraba varios días contaba varias veces como incumplida: un equipo con 7 entregadas
y 1 pendiente salía con 33 %. Desde el 28/11/2026 sale con 88 %. El cierre diario y el evolutivo siguen midiendo día por día.

**Tareas de la semana:** las de la mesa que se eligieron en algún daily, se cerraron, se pidieron o vencían esa semana. Las
canceladas no entran. Cada una lleva un estado; se asigna el primero que aplique:

| Ícono | Estado | Regla |
|---|---|---|
| ✅ | Terminada | Tuvo un cierre en la semana (aunque después se reabriera por ajustes) |
| 🔎 | Revisión del cliente | Abierta y pendiente del cliente |
| ⚠️ | Ajustes solicitados | Abierta, con reproceso abierto o rechazada |
| ❌ | No se cumplió | Abierta, vencía en la semana o antes, y no está en manos del cliente |
| 🎯 | Nueva | Se pidió en la semana, abierta, y vence después |
| 🛠️ | En curso | Abierta, vence después de la semana o no tiene fecha |

**Piezas realizadas:** las de las tareas terminadas y las entregadas al cliente (en revisión o con ajustes). Se ven por
tarea, por persona y por equipo, con la participación de cada equipo en el total.

**Equipos:** dentro de una mesa, cada cliente puede pertenecer a un equipo (Admin → Clientes, campo «Equipo»). Si un
cliente no tiene equipo, va en el de su ejecutiva de cuenta («Cuentas de …»), así una mesa sin equipos propios sale
agrupada por ejecutiva sin configurar nada; sin ejecutiva, va en «Sin equipo». El acumulado
sale por equipo → persona → tarea. Una tarea con dos responsables aparece en la lista de cada uno (la otra persona como «con
ayuda de»), pero cuenta una vez en los totales del equipo.

**Publicar:** se elige de una lista el mensaje de Basecamp del proyecto de la mesa donde va el comentario. La lista trae
los mensajes recientes de los tableros del proyecto (primero el del weekly o status), vistos con la cuenta de Basecamp de
quien publica, y viene elegido el Status Semanal de esa semana si existe. Si Basecamp no responde, se puede pegar el
enlace. Al elegir el mensaje se ve la vista previa y el acumulado se publica como **comentario** en ese mensaje, a nombre de quien lo publica. Si ya se
publicó esa semana, pide confirmar antes de publicarlo de nuevo. Se puede ver cualquier semana anterior y se puede imprimir.

**Límite conocido:** en una semana pasada, «revisión del cliente» y «ajustes» se leen del estado actual de la tarea, no del
que tenía al cerrar esa semana. «Terminada», «no se cumplió» y el cumplimiento sí son los de esa semana.

Código: `backend/src/lib/rituals/acumulado.ts` (`armarAcumulado`), `GET /semanas/acumulado`, `POST /semanas/acumulado/publicar`;
`frontend/app/(app)/weekly/AcumuladoWeekly.tsx`.

### Semáforo único (27/11/2026)

El cumplimiento se pinta igual en todo BackIO: **verde desde 90 %, amarillo desde 70 %, rojo por debajo** (`SEMAFORO` en
`shared`). Lo usan el cierre del daily, el evolutivo, el marcador (su meta pasó de 80 % a 90 %) y el weekly acumulado. La
salud del cliente es otra medición y conserva sus umbrales.

### Marcador (20/10/2026)

Arriba de los documentos de una mesa va un **marcador**, para que el weekly se sienta como avance de equipo sin perder
seriedad (decisión de gerencia). Todo sale de los datos: nada se escribe a mano, no lleva emojis ni frases de juego, y
nunca se nombra a quien no cumplió. Código: `backend/src/lib/rituals/marcador.ts`.

| Pieza | Cómo se calcula |
|---|---|
| Semana de cada tarea | La de su **fecha comprometida**: la original, salvo que el cliente la haya movido (motivo atribuible al cliente: insumos o aprobación, cambio de alcance); entonces, la última fecha que fijó un cambio del cliente. Reprogramar por causa del equipo, neutra o sin motivo no saca la tarea de su semana: sigue contando ahí como no cumplida (decisión de gerencia, 21/10/2026). Completar el motivo de una reprogramación del cliente la pasa a la semana nueva |
| Resultado | Tareas comprometidas para la semana completadas **dentro de la semana** (hasta el domingo) sobre las vigentes; las canceladas no cuentan. Cerrar tarde no la mejora, y lo que se completó después del domingo se dice aparte («1 se completó después del domingo»), para que cuadre con el arrastre. Una completada sin fecha de cierre (históricas) cuenta como completada. Si el acta se genera antes del domingo, lo que se cierre el fin de semana todavía sube el número que muestre el plan siguiente |
| Meta | 80 % para todas las mesas (`META_SEMANAL`) |
| Compromiso (plan) | Tareas con entrega en la semana y cuántas ya están completadas |
| Racha | Semanas seguidas en la meta o por encima, contando hacia atrás (hasta 16 semanas); una semana sin tareas no corta ni suma. La «mejor racha del trimestre» es la mejor que llegó al trimestre, aunque haya empezado antes: nunca es menor que la actual |
| Récord (cierre) | Si la semana iguala o supera la mejor del **trimestre calendario**. Solo aparece con al menos dos semanas previas en el trimestre |
| Reconocimiento (cierre) | Quien entregó a tiempo **todas** sus tareas de la semana, con al menos 4 (`RECONOCIMIENTO_MINIMO`). A tiempo = cerrada hasta la fecha comprometida: reprogramar por el equipo no cuenta como a tiempo. Una heredada cerrada tarde no cuenta para nadie. Si nadie llega, la sección no sale |

Ver la lista de rutas en la [referencia de la API](./referencia-api.md).

El markdown resultante **replica el formato actual de las actas de Geeks**, para que la
transición sea invisible para el equipo. La publicación es otro paso (`POST /semanas/actas/:actaId/publicar`,
lógica en `backend/src/lib/mcp/publish.ts`). Un documento de una mesa se publica como Message en el board
Weekly de esa mesa. Solo un documento sin mesa se publica como Doc en el proyecto de
`tenants.config.basecamp_docs_project_id`.

---

## Decisión pendiente que bloquea esta fase

**¿El Gerente General aparece en el backlog operativo?**

En el Plan Operativo del 03/08, el gerente general figura como responsable de 4 tareas de prioridad Alta.
Resultado: 2 no entregadas, 2 entregadas con retraso, 0 a tiempo.

Consecuencia técnica: si el GG está en el backlog, **el motor lo va a marcar cada semana**
con señales de `compromiso_vencido`. Eso es correcto y necesario, pero hay que decidirlo
antes de encender el motor:

| Opción | Implicación |
|---|---|
| **A. GG sale del backlog operativo** | Sus compromisos van a un tablero de dirección con ritual propio. Consistente con la estrategia de extracción |
| **B. GG permanece en el backlog** | Operaciones lo marca públicamente igual que a cualquiera. Es lo único que hace que WorkOS sobreviva por adopción |

**Lo que no funciona:** estar en el backlog y ser el único exento. Es precisamente lo que
hizo fracasar los intentos anteriores de implementar WorkOS.

**Decisión (03/09/2026): Opción A.** El weekly es de operaciones; el gerente general no participa ni aparece como responsable en el backlog operativo. No se implementa ninguna exención en el motor: simplemente no se le asignan requerimientos ni acuerdos.


## Cambios del 10/09/2026 (feedback de operaciones)

- **Reprogramar no cambia el estado.** Mover la fecha incrementa `veces_reprogramado` y queda en `reprogramaciones` con motivo, pero la tarea conserva su estado ("En proceso" sigue en proceso). El estado "Reprogramado" queda como estado manual.
- **Planificación.** `requerimientos.planificacion`: `planificado` (entró por el weekly), `no_planificado` (se creó durante la semana, con plan ya generado y fecha dentro de la semana; automático al crear) o `urgente` (manual). Columna en el backlog, filtro "Fuera del weekly", KPI en el dashboard.
- **Selección del daily.** Tabla `daily_seleccion`: la mesa elige qué se trabaja hoy o el siguiente día hábil («Armar el día» en Daily o ☀ en el backlog). Columna «Hoy se trabaja» en el Daily y sección 🎯 en la apertura/cierre publicados.
- **Motivo obligatorio.** Desde la pantalla no se puede cambiar la fecha de entrega sin elegir el motivo de la
  reprogramación: la API responde 422 si falta (`backend/src/lib/requerimientos/actualizar.ts`). Ver
  [16-cumplimiento.md](./16-cumplimiento.md).
- **Fecha a Basecamp.** Al reprogramar, `due_on` se envía de inmediato y la pantalla confirma «Fecha enviada a Basecamp ✓»; si falla, se avisa y la reconciliación (cada 30 min) la reenvía.

## Evolutivo (26/09/2026)

Antes, las métricas del cierre del daily se calculaban, iban a Basecamp y se perdían, y la selección del daily
se sobrescribía cada día. Ahora queda una **foto por mesa y día hábil** y una **por mesa y semana**
(migración 23: `daily_snapshots`, `weekly_snapshots`; lógica en `backend/src/lib/evolutivo.ts`).

- **Cuándo se toma**: al publicar el cierre (`origen = cierre`), a las 00:10 la del día que acaba de terminar (`cron`) y el
  domingo 17:55 la semana que cierra. Una foto en vivo nunca se reemplaza por una reconstruida.
- **Mide el día completo** (23/12/2026). Si el cierre se publicó a las 18:00 y alguien terminó a las 20:15, la foto de las 00:10 lo
  suma y el evolutivo dice «incluye 1 después del cierre»; el mensaje de Basecamp no cambia. La selección y las fechas de
  entrega quedan fijas a la hora del cierre publicado ese mismo día o, sin cierre, a la medianoche: reprogramar o quitar una tarea
  a la mañana siguiente no sube el cumplimiento.
- **Lo adelantado no resta**: si algo elegido para mañana se termina hoy, cuenta hoy y sale de lo planificado de mañana.
- **Fin de semana y feriados**: lo terminado en un día no hábil cuenta en el siguiente día hábil, como cerrado fuera del
  daily.
- Un cierre publicado al día siguiente marca la foto como publicada y suma al conteo de cierres de su semana, sin cambiar la
  medición.
- **Día**: plan del día (elegidas vs cerradas), cerradas fuera del daily, nuevas (por `fecha_pedido`, así una
  importación masiva no cuenta como trabajo nuevo) y cuántas fuera de planificación, reprocesos,
  reprogramaciones, bloqueos, vencidas abiertas (las completadas sin fecha de cierre son histórico y no
  cuentan), y detalle por persona.
- **Semana**: comprometidas, a tiempo original y vigente, % del plan operativo cumplido (si se generó),
  arrastre, cerradas, reprocesos, reprogramaciones por atribución, señales de la mesa, acuerdos (de toda la
  agencia: no tienen mesa) y dailies publicados.
- **Reconstrucción**: `POST /evolutivo/reconstruir` (admin; botón en la pantalla) rehace desde el 21/09 con la
  auditoría. La selección de cada día es el último `daily_fecha` de cada tarea antes del cierre publicado (o del
  fin del día). Verificado contra el cierre publicado del 22/09: coinciden cerradas fuera del daily y vencidas.
- **Semanas cerradas congeladas**: `POST /semanas/:id/senales/recalcular` devuelve 409 si la semana ya cerró.
- **Pantalla**: Rituales → Evolutivo (gestión): resumen del mes con comparación vs mes anterior, gráficas día a
  día, tabla con detalle por persona, tabla semanal y CSV.

## Riesgo de la semana

Desde el 30/10/2026, el weekly muestra cuántas horas le quedan a cada persona y qué tareas no le alcanzan, y el lunes a
las 07:35 la tarea `riesgo_semana` avisa (correo y campana) al líder de la mesa y a la ejecutiva de cada cuenta afectada,
para repartir, recortar o avisar al cliente a tiempo. El cálculo está en `backend/src/lib/carga.ts`.

**Qué entra en la carga.** Las tareas abiertas de la persona que vencen hasta el domingo y no esperan al cliente. Las
atrasadas cuentan solo si se movieron en los últimos 7 días; las quietas seguramente ya se entregaron y se preguntan en
[Mi día](./22-avisos.md). La carga de una persona incluye todas sus mesas.

**Horas por tarea.** Lo que de verdad se tarda, según el timesheet de Basecamp de las últimas 12 semanas (tareas
completadas, mínimo 5 para confiar en la mediana), en este orden:

1. la mediana del tipo de pieza;
2. el esfuerzo del tipo de pieza × la mediana general;
3. la mediana de la persona;
4. la mediana general;
5. sin datos, 4 h.

A cada tarea se le resta lo que la persona ya registró en ella (siempre queda al menos media hora). Hoy ninguna tarea
abierta tiene tipo de pieza, así que se usa la mediana de cada persona.

**Capacidad.** Se mide en la misma unidad: lo que la persona registra en una semana fuerte, el percentil 75 de sus
últimas 12 semanas con horas. Con menos de 6 semanas, la mediana de las del equipo. Sin ningún dato, la capacidad
declarada. Se suma cada día hábil que queda de la semana: un día vale la quinta parte, salvo que las reuniones de ese día
no dejen tanto de la jornada declarada (docs/23).

Contra las 40 h declaradas el riesgo nunca saltaba: el timesheet recoge unas 13 h por persona y semana, porque no
todo el trabajo se registra. Comparar horas de timesheet con horas de timesheet sí detecta a quien tiene más que una
semana fuerte.

**En riesgo.** Las tareas se ordenan por fecha. Las que ya no entran en la capacidad que queda son las que están en
riesgo. Sin días hábiles por delante no se marca riesgo.

## Otras tareas programadas

Además de `senales` (domingo 18:00), `foto_daily` (00:10, mide el día anterior) y `foto_semana` (domingo 17:55), el backend corre
otras tareas: `informe_mensual` (día 1, 08:00), `kpis_congelar` (día 1, 08:10), `horas` (cada 6 h),
`limpieza` (diario 03:30) y `vigia` (cada hora), entre otras. Todas están declaradas en
`backend/src/lib/jobs.ts`. La tabla completa, con qué hace cada una, está en
[Operar BackIO](./operacion.md#lo-que-corre-solo).
