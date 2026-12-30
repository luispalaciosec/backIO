# Cuentas al día

Que ninguna factura se pierda porque alguien del cliente se fue y nadie se enteró. BackIO muestra quién decide, aprueba,
recibe y paga en cada cliente, sigue cada factura hasta que se paga y avisa **antes de la fecha tope**, no después.

**La ejecutiva responde** por que sus cuentas estén al día en facturas, pagos y entregables. Administración factura como
siempre y no entra a BackIO: lo registra la ejecutiva. Etapa 1, aprobada por gerencia el 30/12/2026.

## Dónde se ve

| Pantalla | Qué muestra |
|---|---|
| **Cuentas al día** (`/cuentas`, en Trabajo) | Una fila por cliente con tres semáforos (entregables, facturas y pagos), qué toca hacer y a quién llamar. Lo rojo va primero. La ejecutiva abre en sus cuentas; gerencia y operaciones, en todas |
| **Ficha del cliente** | Las alertas, el mapa, las reglas de cobro, el recorrido de cada factura y cómo se cobra cada proyecto |
| **Dashboard, weekly y Mi día** | El bloque «Cobros en riesgo», solo si hay algo en rojo. En Mi día, solo las cuentas propias |
| **Proyecto** | Cómo se cobra y en qué va |

Los contactos que PrometIO manda sin que sean clientes todavía (sin mesa, ejecutiva, proyectos ni nada cargado) no salen en
la lista.

## Varios proyectos de una misma empresa

El cobro es de la **empresa**: los clientes de BackIO que le pertenecen comparten mapa, facturas y alertas, y responde la
ejecutiva de la empresa. Si no hay ejecutiva, los avisos van a operaciones. Sus tareas, su mesa y su Basecamp siguen separados.

- **Unirlos:** en la ficha, «Unirlos» junto al título del cobro. Si varias cuentas se parecen por el nombre, la lista lo
  avisa y las deja marcadas; nada se une sin que alguien lo confirme.
- **La empresa** puede ser un cliente que ya existe (muchas veces la manda PrometIO) o una nueva, solo con el nombre.
- **Al abrir la empresa** se ven todos sus proyectos con su salud, y desde cada uno se pasa a los demás.
- **«Cambiar cuáles son»** agrega o quita proyectos. Lo ya cargado se conserva: las personas y facturas que se registraron en un
  proyecto antes de unirlo pasan a verse en la empresa. Al separarlo, lo cargado mientras estaba unido se queda en la empresa.
- **Quién puede:** operaciones y gerencia, cualquiera; una ejecutiva, solo proyectos de sus cuentas, porque unir cambia quién
  ve los montos.
- También los junta [Rentabilidad](./21-clientes.md): una sola fila con el costo y los fees de todos, y el detalle debajo.

## El mapa del cliente

Hay cuatro papeles: **Decide → Aprueba → Recibe la factura → Paga**. El mapa muestra **tantas personas como tenga el
cliente**: una, dos, tres o cuatro.

- Solo **Recibe** y **Paga** son obligatorios, cada uno con su reemplazo. Decide y Aprueba se agregan si alguien aparte lo hace.
- Una persona puede tener varios papeles: se marcan juntos y sale una sola vez («Recibe la factura y paga»).

| Color | Significa |
|---|---|
| Verde | Recibe y Paga tienen persona y reemplazo |
| Amarillo | Falta el reemplazo en Recibe o Paga, quien decide o aprueba ya no trabaja ahí, o el mapa lleva más de 90 días sin confirmarse |
| Rojo | En Recibe o Paga no hay nadie, o la persona ya no trabaja ahí |

- **«Ya no trabaja ahí»** muestra al instante qué papeles y facturas quedan en el aire y avisa. El reemplazo puede tomar
  el papel con un clic. La persona no se borra: queda en la historia. En Recibe y Paga su lugar no se puede dejar vacío:
  el rojo se quita cuando otra persona lo toma.
- **Razones sociales:** Decide y Aprueba son del cliente; Recibe, Paga y las reglas de cobro son de cada razón social
  que paga (la empresa y su fideicomiso, por ejemplo).
- **Reglas de cobro:** día tope para recibir facturas, plazo de pago y desde cuándo corre (emisión, recepción o fecha
  tope), si entrega retención y si se factura todos los meses. En los meses cortos, un tope 29, 30 o 31 es el último día.
  Si «todos los meses» se activa después de la fecha tope, la primera factura es la del mes siguiente.
- Si en Recibe o Paga falta alguien, la cuenta sube en la lista y la luz de facturas o de pagos va en rojo, aunque todavía
  no haya una factura atascada.
- **Clientes dados de baja:** siguen en la lista mientras tengan facturas sin pagar, y no se les abren nuevas. El mapa y las
  facturas son de la empresa dueña con todos sus fees, activos o no.

## El recorrido de una factura

**Por facturar → Enviada → Recibida → Pagada.** Enviarla no basta. Cuenta como recibida solo si:

1. el cliente lo confirma desde el correo de BackIO;
2. alguien de Geeks registra quién lo confirmó, cuándo y por qué medio; o
3. el cliente entregó la retención (no aplica si no la entrega).

A quien se le factura todos los meses, BackIO le abre sola la factura del mes en «Por facturar». El número y el envío los
registra la ejecutiva. Si la factura se confirma después de la fecha tope, el plazo que corre desde el tope se cuenta
desde el del mes siguiente. Un paso mal registrado se deshace.

### Correo de confirmación

Es la única vez que BackIO le escribe a un cliente, y **la ejecutiva revisa y aprueba cada envío**. Lleva el número y la
fecha, sin el monto, y dos botones: «La recibí» y «Ya no me corresponde». Las respuestas al correo le llegan a la ejecutiva.

- Abrir el enlace no confirma nada: hay que pulsar el botón en la página, porque los antivirus de correo abren enlaces solos.
- El enlace es personal, sirve una vez y caduca a los 60 días. La página muestra solo el número y la fecha de envío.
- Vale solo el último correo. El enlace anterior deja de servir al volver a escribir, al cambiar el número, al deshacer el
  envío o cuando esa persona se va. Si el correo se reenvía, BackIO no sabe quién pulsó: por eso dice «confirmada desde el
  correo enviado a…».
- «Ya no me corresponde» o un correo rebotado ponen la factura en rojo y avisan al instante.

## Proyectos: cómo se cobran

Cada proyecto dice si está **dentro del fee**, **se factura aparte** o **va sin cobro** (con el motivo). Los que nacen de
una recurrencia entran al fee y los que nacen de una cotización se facturan aparte; en los demás lo elige la ejecutiva.
Un proyecto que se factura aparte puede tener varias facturas (anticipo y saldo).

La proforma sigue en PrometIO. En esta etapa la ejecutiva anota su número y si está aprobada; BackIO vigila que no se
trabaje sin proforma aprobada ni se entregue sin factura. Los proyectos de antes del 30/12/2026 no dan alerta: se
definen juntos desde la ficha.

## Alertas

En días hábiles, con los feriados de BackIO.

| Qué pasa | Avisa a la ejecutiva | Sube a operaciones y gerencia |
|---|---|---|
| Se fue quien recibe o paga | Al instante | Al instante |
| Correo rebotado o «Ya no me corresponde» | Al instante, y a operaciones | Con los plazos de «sin confirmar» |
| Por facturar | 5 días antes de la fecha tope | Cuando pasa la fecha tope |
| Enviada sin confirmar | A los 2 días | A los 5, o 2 días antes de la fecha tope |
| Vencida sin pago (aunque nadie confirmó que la recibió) | Al día siguiente del plazo | Al día siguiente del plazo |
| Proyecto en marcha sin decir cómo se cobra | A los 2 días | No sube |
| Proyecto aparte sin proforma aprobada | A los 2 días de empezar | A los 5 |
| Proyecto aparte entregado sin factura | Al día siguiente | A los 3 |

Una alerta **no se cierra: se corrige**. Se puede anotar qué se hizo y ponerla en espera hasta 2 días hábiles; el rojo se
sigue viendo. Al terminar la espera vuelve a avisar, y si mientras tanto
sube de nivel, avisa igual. Cada una avisa una vez por nivel, y lo de una misma persona sale junto en un solo correo, por la campana y
por [push](./24-avisos-push.md).

## Quién ve y cambia qué

| Rol | Mapa, facturas y proyectos | Montos | Escribirle al cliente |
|---|---|---|---|
| Ejecutiva | Ve y registra en todas las cuentas | Solo de sus cuentas | Solo a sus cuentas |
| Operaciones | Ve y registra en todas | No | Sí |
| Gerencia y admin | Ve y registra en todas | Todos | Sí |
| Líder de mesa | Ve y registra en todas | No | No |
| Colaborador, cliente y agentes | Nada | No | No |

Cada cambio queda en la auditoría con quien lo hizo.

Los montos viven en una tabla aparte (`facturas_montos`), y ni los avisos ni los correos los llevan.

## Por dentro

- Migración 61: nueve tablas con RLS. Las reglas (colores, vencimientos, alertas) están en `shared/src/cuentas.ts`, sin
  base de datos, y las usan igual el servidor y las pantallas.
- Servidor: `backend/src/lib/cuentas/` y `backend/src/lib/db/cuentas.ts`; rutas en `/api/v1/cuentas`.
- Página pública: `/factura/<enlace>`. En la base queda solo la huella del enlace, nunca el enlace.
- Tarea `cuentas_al_dia`, de lunes a viernes a las 08:15 ([Operar BackIO](./operacion.md#cobros-en-riesgo)).

**Todavía no hace:** traer la proforma y el número de factura desde PrometIO (etapa 2) ni el pago desde el sistema
contable (etapa 3). Hoy se registran a mano.
