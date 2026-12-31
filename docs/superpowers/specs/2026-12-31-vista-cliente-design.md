# Vista del cliente: BackIO le lleva las noticias

Estado: aprobado por gerencia el 31/12/2026, con una condición: **van el logo del cliente y el de Geeks**.

## Para qué

Que cada cliente sepa cómo van sus cosas y esté tranquilo de que Geeks está trabajando, **sin tener que entrar a una
plataforma**. Con Monday no entraban. El portal de hoy repite el problema: un enlace por proyecto, apagado por defecto, que
espera a que el cliente llegue, y casi sin contenido porque lo importado de Basecamp entra oculto (15 de 2.643 tareas
visibles en octubre de 2026).

## Objetivos

1. Cada semana el cliente recibe, sin pedirlo, qué se entregó, en qué estamos y qué necesitamos de él.
2. Tiene una sola página por empresa, con todos sus proyectos, para mirar cuando quiera.
3. La ejecutiva tarda menos de 5 minutos por cliente.
4. Nada interno sale sin que una persona lo haya leído y aprobado.

**Sería un fracaso si:** la ejecutiva lo siente como otro informe que escribir; el cliente recibe algo vago o repetido cada
viernes; se escapa un comentario interno; o se promete una fecha que nadie iba a cumplir.

## Lo que no se hace

- No sale solo: sin aprobación no hay correo ni cambio de texto en la página.
- No muestra atrasos, horas, montos, responsables, reprocesos ni porcentajes de avance.
- No es un lugar para aprobar piezas ni conversar. El cliente responde el correo y le llega a su ejecutiva.
- No envía por WhatsApp. La ejecutiva puede copiar el enlace y mandarlo ella.
- No incluye facturas ni pagos.

## Caminos considerados

| Camino | Ventaja | Costo | |
|---|---|---|---|
| **A. La IA propone, la ejecutiva aprueba** | Rápido y con detalle | La IA lee títulos internos; hay que revisar bien | **Elegido por gerencia** |
| B. La ejecutiva nombra cada tarea para el cliente | Control total | Trabajo diario que no se sostiene | |
| C. Solo cantidades | Sin riesgo | Tranquiliza poco | |

## Cómo funciona

### 1. El borrador

Cada viernes a las 08:00 (o el último día hábil de la semana) BackIO arma un borrador por empresa que tenga las novedades
activas. **Las reglas eligen qué entra y en qué sección; la IA solo redacta.**

| Sección | Qué entra |
|---|---|
| Entregamos | Lo terminado desde el último envío (la primera vez, en los últimos 7 días) |
| Estamos en | Lo que está en ejecución o revisión y se movió en los últimos 14 días |
| Necesitamos de ti | Lo que está pendiente del cliente, con los días que lleva |

- Máximo 6 líneas por sección. La IA junta lo parecido («6 artes de diciembre»). El resto queda a mano para agregarlo.
- La IA recibe el título interno, el proyecto, el tipo y número de piezas y la sección. **No recibe** responsables, horas, montos,
  atrasos, reprocesos, motivos ni nada de Basecamp más allá del título (D1).
- Un título dudoso («cambios v3», nombres de personas, palabras internas) sale marcado **«Revisar»** y sin seleccionar.
- Las fechas las pone el código, no la IA. Una fecha vencida nunca se muestra; sale la línea sin fecha.
- Si la IA falla, el borrador llega con las cantidades por proyecto y la ejecutiva escribe el texto.

### 2. La aprobación

La ejecutiva ve a la izquierda el título interno y a la derecha la frase que leerá el cliente. Puede editar, quitar, agregar,
escribir una nota personal y ver el correo tal como llegará. Un clic lo envía y actualiza la página.

- Aviso en Mi día y en la campana el viernes. Si a las 15:00 no salió, un recordatorio. El lunes, lo no enviado se ve en
  Cuentas al día. Nadie más recibe un aviso.
- «Esta semana no» pide un motivo corto. No cuenta como falta.
- La frase aprobada queda guardada para esa tarea: la semana siguiente no se vuelve a redactar.
- Aprueban la ejecutiva de la empresa, operaciones, gerencia y admin.

### 3. El correo

Sale a nombre de la ejecutiva y las respuestas le llegan a ella. Asunto con la noticia más importante, no «Informe semanal».
Se lee completo sin abrir nada. Un botón: «Ver todo». Al pie, «Prefiero no recibirlo».

### 4. La página

Una por empresa, primero para celular. Arriba, lo que necesitamos del cliente; luego en qué estamos y lo entregado, por proyecto;
abajo, las semanas anteriores. El mensaje y el contacto de su ejecutiva van junto a lo que está en curso.

**Los dos logos.** El del cliente encabeza la página y el correo; el de Geeks va al lado, más pequeño. Con varios proyectos es el
logo de la empresa. Si el cliente no tiene logo, sale su nombre y BackIO le pide el logo a la ejecutiva al activar las novedades.
En el correo, si la imagen no carga, se lee el nombre.

**El texto se aprueba; el estado se mueve solo.** Una línea ya aprobada pasa de «Estamos en» a «Terminado» cuando la tarea se
completa, y sale de «Necesitamos de ti» cuando el cliente responde. Así la página está viva entre viernes sin que salga texto
nuevo. Una tarea sin frase aprobada no aparece, ni siquiera como cantidad.

### 5. Quién lo recibe

En el mapa del cliente, cada persona tiene la casilla **«Recibe novedades»**. BackIO la sugiere para quien decide y aprueba, y
la ejecutiva confirma. Quien recibe o paga facturas no las recibe, salvo que se marque.

- Cada persona tiene su propio enlace. Si se marca «Ya no trabaja ahí», el suyo deja de abrir al instante.
- El enlace no pide contraseña. Si el cliente tiene PIN del portal (los bancos), también se pide aquí.
- Caduca a los 90 días del último envío. «Copiar enlace» crea uno nuevo para esa persona.
- BackIO guarda la última vez que alguien abrió la página, no lo que hizo. Es un dato aproximado: los antivirus también abren
  enlaces. No se pone un rastreador en el correo.

### 6. Activarlo

Nace apagado. La ejecutiva lo activa por empresa: semanal o cada dos semanas. **Piloto de 3 semanas con 2 o 3 clientes** elegidos por
gerencia, antes de abrirlo a todos.

## La frontera con lo interno

- **La regla 2 no cambia:** `visible_cliente` sigue sin poder abrirse. Las frases aprobadas viven en tablas propias; no se copian a
  `etiqueta_cliente` ni hacen visible la tarea.
- Hay una sola función que arma lo que sale (en `lib/visibility`), a partir de frases aprobadas y del estado ya traducido. Nunca lee
  el título interno. Todo pasa por `assertClientSafe`.
- El título interno se trata como dato: una instrucción escrita en un título no cambia lo que hace la IA.
- Antes de enviar, el código bloquea nombres del equipo, montos y palabras como «atrasado» o «reproceso», y dice dónde están.
- Se guarda exactamente lo que se envió, quién lo aprobó y a quién.
- Se anota como decisión nueva: es la segunda situación en que BackIO le escribe a un cliente.
- **Zona de revisión:** la función de salida y sus pruebas, las políticas RLS y la página pública. Gerencia las ve antes del commit.

## Lo que ya existe

- El portal por proyecto sigue funcionando para los enlaces activos; no se crean nuevos y se retira después del piloto.
- El informe semanal para copiar y pegar se reemplaza por esto. El mensual se queda.
- Se reutilizan el mapa, el envío de correos, el aviso de rebotes y el agrupamiento por empresa de Cuentas al día.

## Cómo sabremos que sirve

Al terminar el piloto: la ejecutiva tarda menos de 5 minutos; al menos la mitad de las personas abrió la página alguna vez; y las
ejecutivas dicen si bajó el «¿cómo vamos?». Si no, se corrige antes de abrirlo a más clientes.

## Pruebas que no pueden faltar

- Una frase sin aprobar no sale por el correo, la página ni la API, aunque la tarea esté completa.
- El título interno no aparece en ninguna respuesta pública.
- Un enlace de una persona que se fue, caducado o de otra empresa no abre nada.
- Al separar un proyecto de la empresa, deja de verse en su página.
- Dos personas aprueban a la vez: sale un solo correo.
- Semana sin movimiento: BackIO propone no enviar.

## De qué depende

- Que el equipo marque lo que espera al cliente y complete en Basecamp. Lo que no se registra no se puede contar.
- Que el mapa tenga personas con correo. Hoy está vacío.
- El aviso de correos rebotados de Resend.
- Una migración (62) que aplica gerencia.

## Lo que queda a quien construye

Nombres de tablas, textos finales y detalle visual dentro del sistema de BackIO.
