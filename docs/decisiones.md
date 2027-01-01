# Registro de decisiones

Por qué BackIO funciona como funciona. Cada decisión dice qué se decidió, por qué, cuándo y quién la tomó. Antes de
cambiar una de estas reglas, conviene leer su porqué: casi todas nacieron de un problema real.

Para agregar una decisión: copia el formato de las de abajo, con la fecha y la persona, y enlaza la página que la
explica en detalle. Un «—» en la columna «Por qué» significa que el motivo no quedó escrito: si lo sabes, complétalo.

## Las cinco reglas que no se rompen

Vienen del diseño original (`CLAUDE.md`) y se sostienen en el código, no en la buena voluntad.

### R1 · El texto de Basecamp no entra a BackIO

**Qué.** De Basecamp solo se sincronizan el estado de completado, la fecha de cierre, la fecha de entrega y los
asignados. Nunca comentarios, descripciones ni adjuntos.

**Por qué.** Es la única garantía estructural de que un comentario interno («esto está horrible») no llegue al cliente:
si el texto nunca entra, no hay error posible que lo saque. La excepción acotada es [D1](#d1).

**Dónde.** `lib/basecamp/sync.ts` (`extractSafeTodo`), [Integración con Basecamp](./04-basecamp.md).

### R2 · La visibilidad se hereda, no se decide

**Qué.** Si una tarea es visible para el cliente lo dice la plantilla. Una persona puede ocultarla, nunca abrirla.

**Por qué.** Es la segunda defensa de la frontera con el cliente: aunque algo falle en la pantalla, nada se abre por accidente. Para hacer visible algo que no lo era se edita la plantilla.

**Dónde.** Un trigger de la base lo impide aunque la pantalla falle. [Qué ve el cliente](./02-visibilidad.md).

### R3 · Los estados no se sincronizan en los dos sentidos

**Qué.** Basecamp manda sobre «completado». BackIO manda sobre todo lo demás: estado operativo, aprobación y prioridad.
La fecha de entrega la decide el cambio más reciente: si alguien la cambia en Basecamp después que en BackIO, BackIO la
acepta como reprogramación desde Basecamp (sin motivo, queda en Causas pendientes); si BackIO la cambió después, la
vuelve a enviar (decisión de gerencia, 19/10/2026; antes BackIO siempre reenviaba la suya).

**Por qué.** Basecamp solo conoce «completado sí o no» y BackIO tiene ocho estados operativos: mapearlos en los dos sentidos genera conflictos permanentes.

**Dónde.** `lib/requerimientos/actualizar.ts`, `lib/basecamp/sync.ts` (`aceptarFechaDeBasecamp`), `lib/basecamp/reconcile.ts`.

### R4 · Un agente propone y una persona confirma

**Qué.** Las tools de escritura del MCP devuelven un plan de cambios y no ejecutan nada. La ejecución es una segunda
llamada con el `plan_id`, que vence en 15 minutos, es de un solo uso y solo la puede confirmar la misma credencial.

**Por qué.** Un agente que malinterpreta una instrucción podría crear 40 tareas de golpe.

**Dónde.** `lib/mcp/tools/write_*.ts`, [API y agentes](./07-api-mcp.md).

### R5 · `tenant_id` y RLS en todas las tablas

**Qué.** Toda tabla tiene `tenant_id` y políticas de seguridad por fila, aunque hoy exista un solo tenant (Geeks).

**Por qué.** Es lo que permite llevar BackIO a otra organización sin reescribirlo, y lo que impide que un error
mezcle datos entre organizaciones.

**Dónde.** [Modelo de datos](./01-modelo-datos.md).

## Decisiones de producto

| Id | Decisión | Por qué | Fecha · quién |
|---|---|---|---|
| <span id="d1">D1</span> | El **título** de los to-dos de Basecamp entra como título interno, nunca visible al cliente | Sin títulos no se podían importar las listas existentes; el título es un dato operativo, no una conversación | 04/09/2026 · Gerencia |
| <span id="d1b">D1b</span> | El **nombre de la lista** de Basecamp entra como nombre del proyecto y el cliente lo ve en el portal; el equipo nombra las listas como las vería el cliente | El portal necesita un nombre de proyecto y ese es el que le pone el equipo; no es una conversación | 13/10/2026 · Gerencia |
| <span id="d1c">D1c</span> | El **asunto de los mensajes** de los tableros del proyecto de la mesa se muestra, sin guardarse, en el selector de dónde publicar el acumulado del weekly. Nunca el cuerpo ni los comentarios | Pegar el enlace obligaba a entrar a Basecamp solo para copiarlo; lo ve solo el equipo interno que publica y no queda en la base | 08/12/2026 · Gerencia |
| D2 | Los fees generan el proyecto del mes siguiente **el día configurado** de cada recurrencia (25 por defecto, de 1 a 28), con el patrón de la plantilla. Se configura en Admin → Recurrencias; el proyecto se crea completo y baja a Basecamp sin pasar por un borrador | — | 04/09/2026 · Operaciones |
| D3 | Los textos de la IA se firman «Redactado por BackIO, publicado por [persona]» | La IA redacta y una persona publica: queda claro quién responde | Por defecto; ajustable · Operaciones / ejecutivas |
| D4 | El informe mensual trae la lectura del mes, las decisiones y tablas por cliente y por persona | Formato inicial; se ajusta con operaciones | 09/2026 · Operaciones |
| D5 | Fecha objetivo para dejar Monday | Pendiente | — · Gerencia |
| — | Product owner: **la jefa de operaciones**; gerencia, último recurso | — | 03/09/2026 · Gerencia |
| — | **CoreIO no se construye** por ahora: tablas propias más el `cliente_id` compartido con PrometIO y su webhook | — | 03/09/2026 · Gerencia. Ver la propuesta en [CoreIO](./10-core.md) |
| — | La gerencia general **no aparece** en el backlog operativo | El weekly es de operaciones; sin excepciones en el motor de señales, simplemente no se le asignan tareas | 03/09/2026 · Gerencia |
| — | Notificaciones **por correo** | — | 03/09/2026 · Gerencia |
| — | Máximo **50 to-dos** por operación en Basecamp; sobre eso, confirmación explícita adicional | Acota el daño de una creación masiva por error ([Basecamp](./04-basecamp.md)) | 03/09/2026 · Gerencia |
| — | Cambiar la fecha de entrega desde la pantalla **exige motivo** (API y agentes pueden omitirlo y queda «sin causa» como señal) | Sin motivo no se puede saber a quién atribuir el atraso | 04/09/2026 |
| — | En el portal, una tarea cancelada se muestra como «En proceso» | — | 04/09/2026 · Gerencia |
| — | En el portal, las tareas canceladas **no cuentan en el avance** del proyecto (siguen en la lista como «En proceso») | — | 11/10/2026 · Gerencia |
| — | **Ninguna tarea entra al daily sin responsable** | En el daily nadie sabría a quién preguntar | 22/09/2026 |
| — | **Basecamp es un origen aceptado**: lo que el equipo crea allí entra solo a BackIO | Tras una semana de uso real, producción seguía creando to-dos en Basecamp y las ejecutivas gastaban su tiempo adoptando huérfanos ([Basecamp](./04-basecamp.md#basecamp-como-origen-aceptado-23-09-2026)) | 23/09/2026 · Gerencia |
| — | Cuando alguien se va, una tarea reasignada **cuenta para quien la cierra**; si la recibió con menos de 3 días hábiles para la entrega (o vencida) queda «heredada» y su atraso no cuenta para nadie | — | 11/10/2026 · Gerencia. Ver [Cuando alguien se va](./20-salida.md) |
| — | Las tareas de quien se va se reparten **por cliente, con vista previa**: por defecto al líder de la mesa, con cambio por grupo o por tarea | — | 11/10/2026 · Gerencia |
| — | En una salida, BackIO **cambia también al responsable en Basecamp**, de a 50 to-dos | — | 11/10/2026 · Gerencia |
| — | Lo que alguien hace desde BackIO se escribe en Basecamp **con su propia cuenta**; si no la conectó, BackIO no escribe por ella. Lo automático con responsable (fee recurrente, fecha reenviada) va con la cuenta de esa persona; sin usuario «BackIO» aparte. Todos usan BackIO y Basecamp por igual | Basecamp mostraba todo como hecho por quien conectó la integración y se perdía la trazabilidad de quién hizo qué | 16/10/2026 · Gerencia. Ver [Basecamp](./04-basecamp.md#autenticacion) |
| — | En Basecamp no sale nada a nombre de quien no lo hizo. La fecha cambiada en Basecamp después que en BackIO se acepta como reprogramación desde Basecamp; lo automático cuyo responsable no conectó su Basecamp no se escribe y se avisa; la cuenta de la organización solo lee; una API key escribe a nombre de quien la creó | Una ejecutiva cambió una fecha en Basecamp, la reconciliación la revirtió y Basecamp mostró como autor a quien había conectado la integración | 19/10/2026 · Gerencia. Ver [Basecamp](./04-basecamp.md#autenticacion) |
| — | El plan y el acta de cada mesa llevan un marcador: meta del 80 % igual para todas las mesas, racha, récord del trimestre y reconocimiento a quien entregó todo a tiempo con al menos 4 tareas. Sobrio: sin emojis ni lenguaje de juego, y nunca se nombra a quien no cumplió | Que el weekly sea más motivador sin quitarle seriedad | 20/10/2026 · Gerencia. Ver [Rituales](./05-rituales.md#marcador-20-10-2026) |
| — | En el marcador, cada tarea cuenta en la semana de su fecha original; solo una reprogramación atribuible al cliente la pasa a otra semana. Una reprogramación sin motivo cuenta como del equipo | Reprogramar una tarea atrasada la sacaba de su semana y mejoraba el resultado | 21/10/2026 · Gerencia |
| — | Cada acuerdo del weekly pertenece a la mesa en cuyo weekly se acordó | Adivinar la mesa por las tareas del responsable duplicaba acuerdos entre mesas y perdía los de quien no tiene tareas en la mesa | 21/10/2026 · Gerencia |
| — | BackIO guarda la última fecha que vio en Basecamp y solo acepta una fecha de Basecamp distinta de esa | Comparar horas del to-do fallaba: un comentario en Basecamp revirtió un cambio hecho en BackIO | 21/10/2026 · Gerencia |
| — | Botón «Atendida» en las señales del weekly, con quién y cuándo, y señales agrupadas por cliente | Ninguna de las 457 señales se había podido marcar como atendida y eran demasiadas para revisarlas sueltas | 21/10/2026 · Gerencia |
| — | Una empresa de PrometIO puede ser dueña de varios fees en BackIO (`empresa_id`): sus cotizaciones se convierten en proyecto de uno de esos fees. Las compañías de prueba se marcan como tales. Los duplicados de PrometIO se unifican allá y en BackIO se desactiva el que sobra | Las cotizaciones de una empresa así llegaban a un cliente sin mesa ni Basecamp, donde nadie las veía | 28/10/2026 · Gerencia |
| — | La empresa dueña de varios fees tiene la misma ejecutiva que sus fees: sus cotizaciones avisan a ella y a operaciones, ya no a todas las ejecutivas | Cuatro cotizaciones habían generado 16 avisos a personas que no llevan esas cuentas | 04/11/2026 · Gerencia |
| — | Cancelar una tarea en BackIO archiva su to-do en Basecamp, a nombre de quien la cancela; reabrirla lo vuelve a activar | «Briefing Pasaportes» se canceló en BackIO y siguió abierto en Basecamp | 28/10/2026 · Gerencia |
| — | Cambiar responsables en BackIO actualiza los asignados del to-do en Basecamp, a nombre de quien reasigna; los externos asignados (como un proveedor) se conservan. Las personas del área comercial y los proveedores externos no tienen usuario en BackIO; lo de quien ya salió pasa a quien hereda sus cuentas | Reasignar en BackIO no llegaba a Basecamp y la sincronización lo deshacía | 28/10/2026 · Gerencia |
| — | **Acme EC S.A.S es cliente de prueba**: no cuenta en señales, actas, dashboard, personas ni KPIs | Es el cliente del sandbox de Basecamp; sus tareas de prueba ensuciaban el weekly de las mesas | 19/10/2026 · Gerencia |
| — | **Mesa y ejecutiva de cuenta son cosas distintas**: la mesa es el equipo que produce (daily y weekly); la ejecutiva de cuenta se asigna por cliente y puede tener cuentas en varias mesas. Un cliente se queda en la mesa que lo produce | una ejecutiva lleva una cuenta que produce otra mesa, sin pertenecer a ella ([Clientes](./21-clientes.md)) | 29/10/2026 · Gerencia |
| — | **Ficha de cliente** con la ejecutiva, proyectos, atrasos, salud por entregas y reprocesos, y sugerencias de la IA. La salud del dashboard y la de la ficha son la misma regla | — | 29/10/2026 · Gerencia |
| — | La salud del cliente mide el % a tiempo **solo con el trabajo pedido desde el 21/09/2026**; lo importado de antes es historia | En septiembre se cerraron en bloque cientos de to-dos viejos de Basecamp con meses de atraso: el cliente más grande daba 12 % a tiempo y 14 de 15 clientes salían en rojo ([Clientes](./21-clientes.md#salud)) | 29/10/2026 · Gerencia |
| — | Una tarea **esperando al cliente** no cuenta como atraso nuestro en la salud del cliente: es una alerta para que la ejecutiva pida el feedback | El atraso es del cliente; contarlo pintaba en rojo cuentas por algo que no depende del equipo (en un cliente, una landing esperaba su respuesta hacía 44 días) | 29/10/2026 · Gerencia |
| — | **«¿Ya se entregó?»**: a quien tiene una tarea vencida y quieta se le pregunta si la entregó; la fecha que declara manda para «a tiempo» y el to-do se cierra en Basecamp con su cuenta | Las tareas entregadas a tiempo pero cerradas tarde en Basecamp contaban como atrasadas («Cronograma octubre»: 35 días) ([Mi día y avisos](./22-avisos.md)) | 30/10/2026 · Gerencia |
| — | La espera del cliente se mide desde que la tarea pasa a «pendiente del cliente»; el portal no cambia y la ejecutiva pide el feedback por su canal | — | 30/10/2026 · Gerencia |
| — | Los avisos llegan **por correo y a la campana de BackIO**; «Mi día» es un correo por persona de lunes a viernes, que cada uno puede desactivar (sigue llegando a la campana) | Que nadie tenga que entrar a buscar lo suyo, y que la ejecutiva se entere cuando una cuenta empeora ([Mi día y avisos](./22-avisos.md)) | 30/10/2026 · Gerencia |
| — | El **riesgo de la semana** compara horas del timesheet con horas del timesheet: lo que cada persona tarda por tarea contra lo que registra en una semana fuerte (percentil 75), no contra las 40 h declaradas | Con las 40 h nunca saltaba: el timesheet recoge ~13 h por persona y semana. Ninguna tarea tiene tipo de pieza, así que se estima por persona ([Rituales](./05-rituales.md#riesgo-de-la-semana)) | 30/10/2026 · Gerencia |
| — | El **informe para el cliente** lo redacta la IA como borrador con números por proyecto (entregas, próximas, esperando al cliente) y el nombre solo de lo visible; la ejecutiva completa el detalle y lo envía desde su correo. No se publica en el portal | Solo 15 de 2.643 tareas eran visibles para el cliente: lo importado de Basecamp entra oculto y la regla 2 no deja abrirlo ([Clientes](./21-clientes.md#informe-para-el-cliente)) | 30/10/2026 · Gerencia |
| — | **Rentabilidad** con fee mensual por cliente y sueldo mensual por persona, visibles solo para gerencia y admin. El costo de un cliente es el sueldo de cada persona repartido según sus horas registradas en el mes | Ningún proyecto tenía valor cotizado; y horas × costo por hora dejaba fuera dos tercios de los sueldos porque el timesheet recoge ~13 de 40 h ([Clientes](./21-clientes.md#rentabilidad-rentabilidad)) | 30/10/2026 · Gerencia |
| — | El daily separa **lo atrasado sin iniciar** de lo que vence, agrupa por cliente con una mención a la ejecutiva por cliente, y **pide confirmar** antes de publicar en una mesa ajena, una apertura desde las 14:00 o una apertura sin nada elegido para hoy. Mi día suma **«Tus cuentas»** para las ejecutivas | La apertura de Omega del 30/10/2026: publicada a las 17:23 por una ejecutiva con sus tareas en Orión, vacía, con 45 «vence» de hasta 63 días de atraso y la ejecutiva mencionada unas 40 veces ([Rituales](./05-rituales.md#daily-15-min)) | 31/10/2026 · Gerencia |
| — | El cumplimiento del cierre se mide sobre **lo que se entregaba ese día**; lo elegido que se entrega otro día va como **«en curso»** (con avance si tuvo horas o un cambio de estado) y no cuenta como incumplido. Se aplicó a toda la historia | El cierre mostraba «0 de 10» a quien trabajó todo el día en tareas de varios días (guiones, gráficas con revisiones) | 27/11/2026 · Gerencia |
| — | El weekly tiene **varias vistas con una sola medición**: «Reunión» (por proyecto) y «Acumulado» (todo lo de la semana, por equipo y persona, con estado y piezas de cada tarea). El cumplimiento de todas sale de la regla del cierre del daily, sumada por día hábil | Una ejecutiva armaba a mano el acumulado de su mesa; se pidió cambiar la forma sin cambiar el fondo | 27/11/2026 · Gerencia |
| — | **Avisos push** al celular y la computadora (Web Push, sin costo) solo para 5 avisos: daily publicado, weekly publicado, KPIs del mes listos, decisión del cliente y «no has puesto horas hoy». Lunes a viernes de 8:00 a 19:00; cada persona los activa por dispositivo; administración prende o apaga cada tipo, elige el ícono y ve quién los tiene | El equipo trabaja desde el celular; los avisos de la campana no se ven si BackIO está cerrado. Pocos tipos y en horario laboral para que no se silencien ([Avisos push](./24-avisos-push.md)) | 29/11/2026 · Gerencia |
| — | **Orden común de las pantallas:** resumen (máximo 4 cifras) → requiere acción → detalle plegado → método a un clic («¿Cómo se calcula?»). El subtítulo de una cifra solo matiza esa misma cifra, nunca muestra otra. Se aplicó en el Dashboard (4 cifras, arrastre y clientes en alerta; producción y salud de cada cliente, plegadas; la carga por persona, en Personas), la ficha del cliente (lo accionable arriba; IA e histórico plegados; cotizado por hora de timesheet), el weekly (Modo reunión como acción principal; documentos en un menú), Personas (tarjeta de 3 datos), el evolutivo (pestañas diario y semanal; «Reconstruir» en Admin → Mantenimiento) y el menú lateral (por uso, con un solo set de íconos). Daily, Mi día y los íconos del weekly acumulado no se tocaron | Revisión de diseño del 28/11: el Dashboard tenía 11 cifras al mismo nivel y medía siete pantallas, y algunos subtítulos mostraban otra métrica («Horas» con reprogramaciones), lo que llevaba a leer mal. La medición no cambia | 28/11/2026 · Gerencia |
| — | **Una sola barra de mesa y período:** arriba de Dashboard, Weekly (reunión y acumulado), Clientes, Backlog, Proyectos, Evolutivo, Personas, Rentabilidad y KPIs, con el mismo aspecto: la mesa en botones y el período con ← → y «Hoy» (o ventanas fijas: 7 · 30 · 90 días en el Dashboard; Hoy · Semana · Mes en Personas). Todo queda en la dirección. La mesa elegida se guarda en el perfil (migración 57) y las demás pantallas abren en ella, también en el celular. Daily y Mi día no cambian | Cada pantalla filtraba distinto y la mesa se perdía al cambiar de pantalla o recargar | 08/12/2026 · Gerencia |
| — | **Semáforo único:** verde desde 90 %, amarillo desde 70 %, en el daily, el evolutivo, el marcador (meta 90 %) y el weekly. La salud del cliente conserva sus umbrales | Había colores distintos en cada pantalla para el mismo cumplimiento | 27/11/2026 · Gerencia |
| — | **El daily compartido no pone barreras:** las confirmaciones de publicar pasan a una vista previa de un clic, y lo que una segunda ejecutiva suma va como comentario en el mismo mensaje. Nadie espera a nadie | «Que no ponga barreras» y mesas con varias ejecutivas; el daily llevaba días sin publicarse ([Rituales](./05-rituales.md#daily-compartido)) | 04/11/2026 · Gerencia |
| — | **Daily flexible:** la apertura se prepara hasta un día hábil antes y puede salir sola a una hora que alguien programó; el cierre se publica hasta el final del siguiente día hábil. Lo marcado después de la medianoche va aparte y no sube el cumplimiento. Un cierre temprano **ya no congela las cifras** (antes sí): la foto de las 00:10 mide el día completo. Lo terminado en fin de semana o feriado cuenta en el siguiente día hábil | El equipo a veces termina después del cierre, y en la mañana no siempre hay tiempo para armar la apertura: un proceso rígido se abandona o deja de mostrar la realidad ([Rituales](./05-rituales.md#elegir-el-dia)) | 23/12/2026 · Gerencia |
| — | **El weekly se revisa por proyecto,** no tarea por tarea: reemplaza a las listas de señales y arrastre. El estado sale de las tareas | El weekly decide y el daily ejecuta; en Omega 88 tareas son 26 proyectos, y 6 de ellos no necesitan discusión ([Rituales](./05-rituales.md#el-weekly-se-revisa-por-proyecto-4-11-2026)) | 04/11/2026 · Gerencia |
| — | BackIO **recomienda** con qué tareas armar el día (tres escenarios ajustados a las horas de cada persona). Las reglas deciden, la IA solo explica y nada se marca sin un clic. Lo atrasado y quieto no se sugiere: se pregunta si sigue vivo | Elegir era manual entre 124 tareas y nadie eligió ni publicó el 2 y 3 de noviembre. 43 de las 77 atrasadas llevaban más de 7 días quietas ([Rituales](./05-rituales.md#escenarios-recomendados)) | 4/11/2026 · Gerencia |
| — | **Cuentas al día vive en BackIO y responde la ejecutiva.** Cada cliente tiene un mapa de quién decide, aprueba, recibe y paga, con reemplazos; cada factura necesita que el cliente confirme que la recibió; y los proyectos fuera del fee se vigilan hasta facturarse. Administración sigue facturando igual y no entra a BackIO. La ejecutiva ve montos solo de sus cuentas | Se fue la persona que recibía las facturas de un cliente, el correo automático siguió saliendo y nadie se enteró hasta que se pasó la fecha tope ([Cuentas al día](./25-cuentas-al-dia.md)) | 30/12/2026 · Gerencia |
| — | **BackIO le escribe al cliente solo para confirmar una factura**, y la ejecutiva aprueba cada envío. El correo no lleva el monto y abrir el enlace no confirma nada | Enviar una factura no prueba que alguien la recibió; y los antivirus de correo abren enlaces solos | 30/12/2026 · Gerencia |
| — | **Novedades para el cliente:** un correo semanal y una página por empresa, sin usuario ni clave. La IA propone las frases a partir de los títulos internos y la ejecutiva aprueba cada envío; `visible_cliente` no cambia. Van el logo del cliente y el de Geeks | El cliente no entraba a mirar un tablero. Casi nada es visible para él, así que un resumen solo con lo visible salía vacío ([Novedades](./26-novedades-cliente.md)) | 31/12/2026 · Gerencia |
| — | Los títulos del daily llevan **emojis fijos** (🎯 ⛔ ✅…), y los pone el código, no la IA | Son el formato del equipo en Basecamp y sirven para encontrar cada sección de un vistazo | 11/10/2026 · Gerencia |

## Decisiones técnicas

| Decisión | Por qué | Fecha |
|---|---|---|
| «A tiempo» se calcula con el **día en hora de Guayaquil** y con una sola función para todo el sistema | Cumplimiento y KPIs daban números distintos para la misma tarea | 10/10/2026 (auditoría, B4) |
| Las tareas programadas se registran en `cron_runs` y un **vigía** avisa si una no corre | Un despliegue a la hora de un job lo perdía sin que nadie se enterara | 10–11/10/2026 |
| Las operaciones de varios pasos (import CSV, Builder, quitar acceso) van en **una transacción** de Postgres | Un fallo a medias dejaba proyectos huérfanos o credenciales vivas | 11/10/2026 (migración 29) |
| Errores a **Sentry sin datos personales** ni del cliente | Ver los errores sin exponer información | 11/10/2026 |
| La documentación (`/docs`) se abre **solo con sesión iniciada** en BackIO; sin sesión, lleva al login y vuelve a la página pedida. Sigue sin secretos, vulnerabilidades abiertas ni nombres de clientes o personas | Es información interna de la agencia: no tiene por qué verla cualquiera con el enlace | 03/12/2026 · Gerencia |
| La documentación es **escrita a mano**, sin wikis generados por IA, y se publica en `backio.vercel.app/docs` (pública, fuera de buscadores), después de cerrar los pendientes de seguridad | La documentación es la fuente de verdad: tiene que ser exacta. Publicarla junto a la app evita montar otra plataforma | 11/10/2026 · Gerencia |
| **Guardia de la base**: si la base no responde 5 min se avisa por correo y push a admin; a los 10 min el backend reinicia el proyecto de Supabase (hasta 3 veces, cada 20 min); un monitor externo vigila al backend | La caída del 09/12/2026 duró 13 horas de noche sin que nadie se enterara; reiniciar es lo que la resolvió las tres veces | 10/12/2026 · Gerencia |
| **Versiones numeradas y GitHub ordenado**: releases con versionado semántico desde la v1.0.0; en `main` solo se fusiona con merge commit, la rama se borra al fusionar y no se puede borrar ni reescribir `main`; Dependabot y escaneo de secretos activos | Saber qué versión corre y qué cambió entre una y otra; un historial de un solo estilo; y como el repositorio es público, que una dependencia vulnerable o un secreto subido por error avisen solos | 12/12/2026 · Gerencia |

El detalle de las decisiones de seguridad está en [Seguridad](./18-seguridad.md) y en
[Endurecimiento tras la auditoría](./endurecimiento.md).
