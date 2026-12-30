# Cuentas al día: mapa del cliente y cobro vigilado

Estado: aprobado por gerencia el 30/12/2026.
La vista para el cliente (qué ve y cómo le llega) es otro proyecto. Va después y usará este mapa.

## Para qué

La persona de un cliente que recibía las facturas dejó la empresa. La factura salió en automático a su correo, nadie la
procesó y Geeks se enteró cuando ya era tarde para cobrar ese mes. Nadie lo vio porque:

- «enviada» se tomó como «recibida»;
- el cobro dependía de una sola persona del cliente y eso no se veía en ningún lado;
- en Geeks nadie tenía a cargo confirmar la recepción;
- el cliente es un fideicomiso y no entrega retención, así que faltó la pista de que la factura se estaba procesando;
- cada cliente tiene una fecha tope para recibir facturas y un plazo de pago, y no estaban registrados.

La facturación sostiene a la agencia. Vigilarla es parte de la operación, no una tarea aparte.

## Objetivos

1. Ver de un vistazo quién decide, aprueba, recibe la factura y paga en cada cliente, y quién reemplaza a cada uno.
2. Saber que un cobro está en riesgo **antes** de la fecha tope del cliente.
3. Que cada factura tenga una confirmación real de recibida.
4. Que la ejecutiva vea sus cuentas al día en tres cosas: entregables, facturas y pagos.

## Lo que no se hace

- BackIO no emite, corrige ni anula facturas. Eso sigue en Contífico.
- No mueve dinero ni lleva la contabilidad de los cobros. Antes de la etapa 3 solo guarda una marca de «pagada».
- No reemplaza al CRM: PrometIO sigue siendo el dueño de los contactos.
- No detecta solo que alguien se fue mirando LinkedIn u otras redes.
- Nada de esto sale en el portal del cliente, en las llaves de API ni en las herramientas de agentes.

**Sería un fracaso si:** hay tantas alertas que se ignoran; el mapa se llena una vez y envejece; una factura sale como
«recibida» sin que nadie lo haya dicho; o la alerta llega a todos y no es de nadie.

## Caminos considerados

| Camino | Ventaja | Costo | |
|---|---|---|---|
| A. Solo vigilar pagos vencidos | El más rápido | Avisa tarde: en el caso real, después de perder el mes | |
| **B. Mapa + factura confirmada + pago** | Avisa antes de la fecha tope y dice a quién llamar | Hay que mantener el mapa | **Elegido** |
| C. Detectar salidas por señales automáticas | Nadie registra nada | Falla: un correo puede seguir activo meses después | Se suma a B como señal extra (correo rebotado) |

## Lo que decidió gerencia

- Vive en BackIO.
- **La ejecutiva responde** por que sus cuentas estén al día en facturas, pagos y entregables. El equipo administrativo
  factura; ella está encima para que lo haga.
- El mapa tiene que ser muy visual.
- Se alerta si una persona del mapa se va, si no tiene reemplazo o si nadie confirma que recibió la factura.
- Cada factura necesita una confirmación del cliente; enviarla no basta.
- Cuentan la fecha tope de recepción y el plazo de pago de cada cliente.
- **Administración no entra a BackIO.** Sigue facturando como hoy; la ejecutiva registra en BackIO.
- El plazo de pago se cuenta distinto según el cliente: desde la emisión, la recepción o la fecha tope.
- La ejecutiva ve los montos **solo de sus cuentas**. Gerencia y admin ven todos.
- BackIO puede escribirle al cliente para confirmar la recepción, **si la ejecutiva aprueba cada envío**. Es la primera vez
  que BackIO le escribe a un cliente; se anota en el registro de decisiones.

## Cómo funciona

### 1. Mapa del cliente (en su ficha)

Cuatro papeles en fila: **Decide → Aprueba → Recibe la factura → Paga**. Cada uno muestra persona, cargo y reemplazo.

| Color | Significa |
|---|---|
| Verde | Hay persona y reemplazo |
| Amarillo | Falta el reemplazo, falta la persona en Decide o Aprueba, o una sola persona cubre todo |
| Rojo | En Recibe o Paga no hay nadie, o la persona ya no está |

- Una persona puede tener varios papeles.
- «Ya no trabaja ahí» es un botón en la persona. Pide la fecha y deja ver al instante qué papeles y facturas quedan en el
  aire. El rojo se quita solo cuando otra persona toma el papel; el reemplazo puede tomarlo con un clic.
- La persona que se fue queda en la historia, no se borra.
- **Vigencia:** cada 90 días BackIO pide a la ejecutiva confirmar que el mapa sigue igual, con un clic. Sin confirmar, el
  mapa pasa a amarillo.

**Quién paga.** Un cliente puede pagar por más de una razón social (la empresa y su fideicomiso, por ejemplo). Decide y
Aprueba son del cliente; **Recibe, Paga y las reglas de cobro son de cada razón social**, porque pueden ser personas y
fechas distintas. Con una sola razón social, que es lo normal, se ve un único mapa.

Las **reglas de cobro** son: día tope para recibir facturas, plazo de pago en días y desde
cuándo se cuenta (emisión, recepción o fecha tope), si entrega retención (un fideicomiso,
por lo general, no) y si se factura todos los meses.

### 2. Recorrido de cada factura

**Por facturar → Enviada → Recibida → Pagada**, con la fecha tope a la vista.

Cuenta como **recibida** solo si:
1. el cliente lo confirma desde el correo de BackIO; o
2. alguien de Geeks registra quién lo confirmó, cuándo y por qué medio; o
3. el cliente entregó la retención y alguien de Geeks la marca. No aplica si el cliente no entrega retención.

**Correo de confirmación.** La factura sigue saliendo como hoy. Al registrarla como enviada, BackIO deja listo un correo
corto para quien la recibe y la ejecutiva lo revisa y lo envía con un clic. Lleva el número y la fecha, sin el monto, y dos
botones: **«La recibí»** y **«Ya no me corresponde»**. Las respuestas le llegan
a la ejecutiva. Abrir el enlace no confirma nada: hay que pulsar el botón en la página, porque los antivirus de correo
abren enlaces solos. «Ya no me corresponde», o un correo rebotado, pone el cobro en rojo.

**Vencimiento.** Se calcula con la regla del cliente. Si el plazo corre desde la recepción y nadie la confirmó, la factura no
tiene vencimiento todavía: sigue en rojo por «sin confirmar». Si se pasa la fecha tope sin confirmación, queda en rojo como
«perdió la fecha tope» y el plazo que corre desde el tope se cuenta desde el del mes siguiente.

### 3. Proyectos fuera de fee

Pedido de gerencia: lo que no entra en el fee también se proforma y se factura.

**Proformado → Aprobado → Por facturar → Enviada → Recibida → Pagada**

- La proforma (cotización), su aprobación y el número de factura **siguen en PrometIO**. BackIO no crea proformas.
- BackIO vigila lo que PrometIO no puede ver: trabajo que ya se está haciendo o ya se entregó sin proforma aprobada o sin
  factura.
- Cada proyecto de un cliente externo dice cómo se cobra: **dentro del fee**, **se factura aparte** o **sin cobro** (con el
  motivo). Los que nacen de una recurrencia son «dentro del fee»; los que nacen de una cotización, «se factura aparte». En
  los demás lo elige la ejecutiva, y mientras no lo haga salen como «sin definir cobro».
- Un proyecto que se factura aparte puede tener una o varias facturas (anticipo y saldo, por ejemplo), cada una con su
  propio recorrido. PrometIO hoy guarda un solo número de factura por cotización; las partes se llevan en BackIO.
- En la etapa 1, si la proforma no llegó desde PrometIO, la ejecutiva anota su número y si está aprobada.

### 4. Alertas

Siempre con una responsable: la ejecutiva de la cuenta. Si la empresa tiene varios fees, la de la empresa, como ya pasa
con las cotizaciones; si no hay ejecutiva, operaciones. Días hábiles, con los feriados de BackIO.

| Qué pasa | Cuándo | A quién |
|---|---|---|
| Alguien del papel Recibe o Paga ya no está | Al instante | Ejecutiva, operaciones y gerencia |
| Correo rebotado o «Ya no me corresponde» | Al instante | Ejecutiva y operaciones |
| Algo por facturar y se acerca la fecha tope | 5 días hábiles antes | Ejecutiva, para que apure a administración |
| Proyecto con tareas en marcha y sin definir cómo se cobra | 2 días hábiles después de empezar | Ejecutiva |
| Proyecto que se factura aparte, en marcha y sin proforma aprobada | 2 días hábiles después de empezar | Ejecutiva; a los 5, también operaciones y gerencia |
| Proyecto que se factura aparte, entregado y sin factura | El día hábil siguiente a la entrega | Ejecutiva; a los 3, también operaciones y gerencia |
| Factura sin confirmar | 2 días hábiles después de enviada | Ejecutiva |
| Factura sin confirmar | 5 días hábiles después, o 2 antes de la fecha tope, lo que llegue primero | También operaciones y gerencia |
| Factura vencida sin pago | El día siguiente al plazo | Ejecutiva, operaciones y gerencia |

Una alerta **se resuelve, no se cierra**: desaparece cuando se corrige la causa. La ejecutiva puede anotar qué hizo y
posponerla hasta 2 días hábiles; el rojo se sigue viendo. Cada alerta avisa una vez por nivel, no todos los días.

**Dónde se ve:** barra roja en la ficha del cliente, bloque «Cobros en riesgo» arriba en el dashboard, señal en el weekly,
Mi día de la ejecutiva como aviso, campana, push y correo. En el daily no. El push respeta su horario (lunes a viernes, de 8:00 a 19:00); fuera de él, la
alerta queda en la campana y sale el correo.

### 5. Mis cuentas al día

Una pantalla con una fila por cliente y tres semáforos: **Entregables** (la salud que ya existe), **Facturas** y **Pagos**.
Lo rojo va arriba, con la próxima acción y a quién llamar. La ejecutiva abre en sus cuentas; gerencia y operaciones, en
todas.

## De dónde sale cada dato

| Dato | Dueño | Cómo llega a BackIO |
|---|---|---|
| Nombre, cargo, correo y teléfono del contacto | PrometIO | Desde la etapa 2. En la 1 se escribe en BackIO |
| Papel, reemplazo, salida, reglas de cobro, confirmación | BackIO | — |
| Proforma aprobada de un proyecto fuera de fee | PrometIO | Ya llega hoy, al aprobarse |
| Proforma en preparación, lo que está por facturar y lo facturado | PrometIO (estados de la cotización) | Etapa 2 |
| Cómo se cobra cada proyecto | BackIO | — |
| Factura: número, fecha, anulada | Contífico | Etapa 2, a través de PrometIO |
| Vencimiento, saldo y cobros | Contífico | Etapa 3, a través de PrometIO |

- BackIO no habla con Contífico directamente: PrometIO ya tiene esa conexión y la clave no se duplica.
- La factura se une al cliente por RUC. **Un cliente puede tener varios RUC** (por ejemplo, la empresa y su fideicomiso).
  Lo que no coincide queda en «Sin cliente» para que alguien lo asigne una vez; no se adivina por el nombre.
- El RUC ya guardado en BackIO es uno por cliente y se reemplaza al llegar otro: pasa a ser una lista de razones sociales.
- Al conectar PrometIO, los contactos escritos a mano se enlazan por correo; los que no coinciden los une una persona. La
  salida marcada en BackIO manda aunque PrometIO todavía muestre a la persona como activa.
- Los fees mensuales ya nacen en PrometIO como «por facturar» cada mes. En la etapa 1, BackIO abre cada mes una factura
  pendiente por cada razón social marcada «se factura todos los meses».
- Si la empresa tiene varios fees en BackIO, el mapa y las facturas viven en la empresa y se ven en cada fee.
- Una factura anulada sale del recorrido y apaga sus alertas.
- Si PrometIO o Contífico no responden, BackIO muestra la fecha del último dato y **no** da por pagado ni por vencido nada.

## Etapas

1. **Mapa, reglas de cobro, proyectos fuera de fee y facturas a mano.** Sin depender de otros sistemas. La ejecutiva registra la
   factura enviada; funcionan la confirmación, el correo, las alertas y «Mis cuentas al día». El pago se marca a mano: «vencida sin pago» avisa a la ejecutiva
   y le pide confirmar con administración antes de subir a gerencia.
2. **Facturas solas.** PrometIO manda contactos, lo que está por facturar y las facturas emitidas.
3. **Pagos.** Vencimiento, saldo y vencidas.

Cada etapa sirve sola. Antes de la 2 se comprueba con facturas reales qué campos entrega la versión de Contífico que usa
PrometIO. Antes de la 3 se comprueba que los cobros se registren ahí: sin eso, «vencida sin pago» daría falsas alarmas.

## Restricciones

- Tablas nuevas con `tenant_id` y RLS, en migraciones que aplica gerencia. Lectura solo para gestión; un colaborador no ve
  nada de esto. El monto se guarda aparte: lo leen gerencia, admin y la ejecutiva de esa cuenta. Operaciones y las demás
  ejecutivas ven número, fecha y estado.
- Zona de revisión: las políticas RLS y la página pública de confirmación.
- El enlace de confirmación es aleatorio, de un solo uso, caduca a los 60 días y solo muestra número y fecha.
- Los datos de contacto son personales: no van a registros de errores, a la IA ni a los agentes.
- Cada cambio del mapa y cada confirmación deja quién y cuándo.

## Lo que queda a quien construye

Nombres de tablas, textos finales de correos y avisos, detalle visual dentro del sistema de BackIO y cómo se transporta
la información desde PrometIO.
