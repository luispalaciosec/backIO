# Daily flexible: preparar un día antes y cerrar un día después

Estado: aprobado por gerencia el 23/12/2026.
Este documento cubre solo el daily. El asistente IO por mesa es otro proyecto y va después.

## Para qué

Las ejecutivas pidieron preparar el daily con un día de anticipación y hacer el cierre al día siguiente. Las razones:

- A veces el equipo termina después de las 18:00, cuando la mesa ya cerró, y ese trabajo queda fuera del registro.
- A veces no hay tiempo en la mañana para armar y publicar la apertura.
- Si el proceso es rígido, se abandona o deja de reflejar la realidad.

## Objetivos

1. Dejar lista hoy la apertura del siguiente día hábil, sin alterar el daily de hoy.
2. Publicarla con un clic o dejar programada una hora para que salga sola.
3. Hacer el cierre de un día hasta el final del siguiente día hábil.
4. Que la medición de cada día refleje lo que se terminó ese día, hasta la medianoche.

## Lo que no se hace

- No se programa el cierre: siempre lo publica una persona.
- BackIO no publica una apertura que nadie programó.
- No se planifica más allá del siguiente día hábil.
- No cambia el portal del cliente, ni el weekly salvo su conteo de cierres. El cumplimiento se sigue calculando igual.

**Sería un fracaso si:** preparar mañana daña la medición de hoy; sale sola una apertura vacía, vieja o a nombre de
quien no la programó; o el flujo del mismo día queda más largo que ahora.

## Caminos considerados

| Camino | Ventaja | Costo | |
|---|---|---|---|
| A. Fecha libre, siempre a mano | El más simple | Si la mañana se complica, la apertura no sale | |
| **B. Flexible con respaldo** | Clic o salida programada, según el día | Más construcción | **Elegido** |
| C. Todo automático a hora fija | Nadie se olvida | Rígido, y publica días que nadie revisó | |

## Lo que decidió gerencia

- El camino B.
- Una tarea cuenta el día en que se marcó en Basecamp. Si se marcó después del día que se cierra, el cierre la muestra
  aparte y **no sube el cumplimiento**.

## Cómo funciona

### Elegir el día

El paso 1 del daily suma un selector de día, después de la mesa:

```
Mesa: [ Omega ▾ ]     Día:  ( Ayer · falta el cierre )  [ Hoy ]  ( Mañana )
```

- **Hoy** es lo que se abre por defecto, igual que ahora. El día queda en la URL (`?dia=`).
- **El siguiente día hábil** permite armar el día, dejar notas y ver la apertura. El viernes dice «Lunes».
- **El día hábil anterior** aparece solo si su cierre no se publicó. Permite únicamente el cierre.
- El servidor valida el rango: apertura para hoy o el siguiente día hábil; cierre de hoy o del día hábil anterior. Fuera de
  eso responde 422 con el motivo.

### Una tarea puede estar en varios días

Hoy cada tarea guarda una sola `daily_fecha`; elegirla para mañana la saca de hoy. Se reemplaza por la tabla
`daily_seleccion`: una fila por tarea y día.

- Todo lo que pregunta «¿está en el daily de tal día?» pasa a leer esa tabla: el tablero, armar el día, escenarios, carga,
  Mi día, avisos, mensaje, borrador con IA y evolutivo.
- La API sigue aceptando `daily_fecha` en las escrituras. Una fecha agrega ese día; `null` quita solo hoy.
- La lista «Para hoy» del backlog marca y desmarca solo hoy.
- Se mantiene la regla: ninguna tarea entra al daily sin responsable.
- Una tarea cancelada o borrada sale de hoy y de los días futuros; los días pasados se conservan.
- La migración copia el `daily_fecha` actual. La historia anterior sigue en las fotos del evolutivo y la auditoría.
- La columna `daily_fecha` se conserva sin uso durante una versión, como respaldo, y se retira después.

### Apertura programada

Cuando el día elegido es el siguiente día hábil, el paso Publicar muestra:

```
Apertura del jueves 14 · 9 tareas · 3 notas
( ) La publico yo     (•) Que salga sola a las [ 09:00 ]
[ Dejar programada ]
```

- Se guarda en `daily_programacion`: mesa, día, hora y quién la programó. Hay una por mesa y día, y cualquiera de gestión de
  la mesa puede cambiarla o cancelarla. Quien la cambia pasa a ser quien la programó.
- **El mensaje se arma al salir**, con las tareas y notas de ese momento. Lo terminado en la noche ya no sale pendiente.
- Se publica con la cuenta de Basecamp de quien la programó.
- Sale con el formato fijo y las notas, **sin el borrador de IA**: un texto redactado la víspera puede contradecir los
  datos, y la IA no publica sin que alguien la lea. Para usar el borrador, se publica con un clic.
- Se puede preparar un mensaje la víspera, pero no publicarlo antes de su día: a Basecamp llega el día que corresponde.
- Se puede cambiar o cancelar hasta que salga, también esa misma mañana desde «Hoy».
- Si a la hora falta algo que se puede corregir (tareas, responsable o conexión), avisa una vez y vuelve a intentar durante 60
  minutos. Al corregirlo, sale sola. Pasado ese tiempo queda para publicar con un clic, y avisa.
- **No se publica, y avisa por la campana a quien la programó y al líder de la mesa,** si:
  - ya se publicó la apertura de ese día (en este caso no avisa: solo se da por hecha);
  - no hay ninguna tarea elegida;
  - alguna tarea no tiene responsable;
  - la persona ya no tiene conectado su Basecamp, o Basecamp rechaza la publicación;
  - pasaron más de 60 minutos de la hora programada, por ejemplo por una caída del servicio.
- Una tarea programada revisa cada 5 minutos. Usa el mismo candado y la misma verificación de duplicados que el botón.
- Si Basecamp no confirma si el mensaje llegó, no se reintenta solo: avisa para que una persona lo revise. El cliente de
  Basecamp hoy reintenta los errores 5xx también al crear, así que esta publicación necesita una vía sin reintentos.

### Cierre del día anterior

- El mensaje lleva en el título la fecha del día que se cierra, no la de publicación.
- Las cifras, lo completado y los cambios de fecha son de ese día completo, de 00:00 a 24:00 de Guayaquil.
- Lo que vence, lo atrasado, los bloqueos y «Quedó abierto» se listan **como están al publicar**: reconstruir su estado a la
  medianoche no aporta a quien lee en la mañana. El mensaje lo dice: «Pendientes al jueves 14, 09:20».
- Una tarea cerrada ese día y reabierta después sale en «Quedó abierto» con la nota «se reabrió», y cuenta como cerrada.
- Lo elegido que se marcó después de la medianoche va en una sección propia, «🕘 Marcadas después del día», por persona.
  No cuenta como cerrado ese día. Tampoco aparece en «Quedó abierto».
- Esa misma tarea cuenta como cerrada el día en que se marcó. Si no estaba elegida para ese día, va en «Completadas fuera
  del daily», según la regla actual.
- Antes de armarlo se traen las horas de Basecamp de ese día.
- «Nueva fecha» para lo que venció sigue disponible, pero en un cierre del día anterior no cambia el cumplimiento de ese día.

### Medición

- La foto del día pasa de las 19:30 a las 00:10 del día siguiente y mide el día completo.
- Esa foto **también actualiza las cifras de un día cuyo cierre se publicó temprano**. Si el cierre salió a las 18:00 y
  alguien terminó a las 20:15, el evolutivo lo cuenta. El mensaje en Basecamp no cambia, así que puede mostrar una cifra
  menor; el evolutivo lo aclara con «incluye lo terminado después del cierre».
- Las publicaciones guardan el día al que pertenecen. Las antiguas, que no lo tienen, usan su fecha de publicación.
- El conteo semanal de aperturas y cierres usa ese día, no el de publicación.
- **Un día terminado no se mejora después.** La foto de las 00:10 guarda la selección y las fechas de entrega de ese momento, y
  el cierre del día siguiente usa esas cifras. Reprogramar, quitar o cancelar una tarea en la mañana no sube el cumplimiento.
- Si el cierre se publicó el mismo día, la selección y las fechas quedan fijas a esa hora. La foto de las 00:10 solo suma lo
  que se terminó después.
- Si la foto de las 00:10 falta, el cierre la genera primero con la auditoría.
- Un cierre hecho al día siguiente marca la foto como publicada, sin cambiar la medición.
- El cierre del viernes hecho el lunes corrige solo el conteo de cierres de la semana guardada; sus demás cifras no cambian.
- **Fin de semana y feriados**: lo terminado en un día no hábil cuenta en el siguiente día hábil,
  como «Completadas fuera del daily». Si estaba elegido para el viernes, el cierre del viernes además lo muestra aparte.

### Recordatorios

| Aviso | Ahora | Después |
|---|---|---|
| Apertura sin publicar | 11:30 | 11:30, salvo que esté programada para más tarde |
| Cierre sin publicar | 18:00 del mismo día | 09:30 del siguiente día hábil |

Siguen siendo solo por la campana.

### Días hábiles y feriados

De lunes a viernes, menos los feriados. BackIO hoy no conoce los feriados, así que se agrega una lista en
`tenants.config.feriados`, editable en Admin. Se usa solo para calcular el día siguiente y el anterior, y para los
recordatorios, y para saber en qué día hábil cuenta lo terminado en un día no hábil. No cambia la capacidad de las personas.

## Restricciones

- Las tablas `daily_seleccion` y `daily_programacion` llevan `tenant_id` y RLS. **Son zona de revisión humana**: se generan
  y se detiene el trabajo hasta que gerencia las revise.
- El SQL va como migraciones secuenciales desde la 58, que aplica gerencia. El código nuevo no se despliega antes.
- Una sola regla: tablero, mensaje, borrador de IA y evolutivo siguen saliendo de las mismas funciones.
- Las pruebas de publicación se hacen solo en el proyecto sandbox.
- La interfaz pasa por las revisiones de diseño del proyecto y debe funcionar en celular.
- Se actualizan `05-rituales.md`, `15-ia.md`, `operacion.md`, `decisiones.md` y las páginas generadas en el mismo cambio.

## Cómo se comprueba

- Elegir para mañana una tarea que está hoy no cambia el daily ni el cumplimiento de hoy.
- Una tarea terminada a las 20:15 cuenta ese día; marcada a las 08:30 del siguiente, sale aparte.
- El viernes prepara el lunes, y el lunes cierra el viernes; lo mismo con un feriado en medio.
- Dos publicaciones a la vez, la programada y la del botón, dejan un solo mensaje.
- Cada motivo de no publicar avisa y no escribe en Basecamp.
- El flujo de hoy da los mismos resultados que antes del cambio.
- La RLS de las tablas nuevas se verifica con un usuario de otro tenant.

## Queda a criterio de quien construye

Nombres internos, índices, forma de los endpoints, textos menores y orden de las tareas, dentro de lo anterior.
