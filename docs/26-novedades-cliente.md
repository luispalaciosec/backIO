# 26 · Novedades para el cliente

> Desde el 31/12/2026. Requiere la migración 62.

Cada semana el cliente recibe un correo corto que dice qué se entregó, en qué estamos y qué necesitamos de él. El correo
se lee completo sin abrir nada y lleva un enlace a su página, que se mantiene al día sola. No necesita usuario ni clave.

**Nada llega al cliente sin que una persona lo apruebe.** BackIO escribe el borrador; la ejecutiva lo revisa y lo envía.

## Cómo se usa

1. **Activar.** En la ficha del cliente, «Novedades para…» → **Activar novedades**. Se elige quién las recibe entre las
   personas del [mapa de la cuenta](./25-cuentas-al-dia.md) (hace falta su correo) y cada cuánto: cada semana o cada dos.
   Nacen apagadas para todos los clientes.
2. **Logo.** Si el cliente no tiene logo, la ficha lo pide. PNG, JPG o WebP de hasta 1 MB. Va en el correo y en la página,
   junto al de Geeks. Mientras falte, sale el nombre de la empresa. También lo pide si el guardado era un enlace de otro
   sitio y dejó de cargar: los de redes sociales caducan. El que se sube desde la ficha queda guardado en BackIO.
3. **El último día hábil de la semana, a las 08:00,** el borrador está listo y llega un aviso a la campana. También se ve en
   Mi día y en Cuentas al día. A las 15:00 hay un recordatorio de lo que falta por enviar.
4. **Revisar.** Sale solo lo marcado, tal como está escrito. Cada línea muestra debajo el título interno del que salió: es
   solo para el equipo. Se puede corregir la frase, quitar la fecha, cambiar el asunto y sumar un mensaje propio.
5. **Ver el correo y enviar.** Se ve el correo tal como llegará, a quién y con qué asunto. Al aprobar, sale un correo por
   persona a nombre de la ejecutiva, y las respuestas le llegan a ella. Si la cuenta no tiene ejecutiva, firma y recibe las
   respuestas quien aprueba; por eso el cliente lee «tu contacto en Geeks».

Si una semana no corresponde, «Esta semana no se envía» pide el motivo y lo guarda. Un borrador que nadie envió se reemplaza
con el de la semana siguiente: no se acumulan.

La empresa con varios proyectos recibe **un solo correo y tiene una sola página**, con sus proyectos separados.

## Quién puede qué

| | Ver | Activar, corregir y enviar |
|---|---|---|
| Ejecutiva de la cuenta, operaciones, gerencia y admin | Sí | Sí |
| Otra ejecutiva | Sí | No |
| Colaborador, llaves de API y agentes | No | No |

## Qué entra en cada sección

Las reglas están en `shared/src/novedades.ts`, sin base de datos.

| Sección | Qué entra |
|---|---|
| **Entregamos** | Lo terminado desde que se escribió el envío anterior, sin repetir lo ya contado (una semana si es el primero, cinco como máximo) |
| **Estamos en** | Lo que está en curso. La fecha sale solo si es cierta: nunca una vencida |
| **Necesitamos de ti** | Lo que espera al cliente. «Pendiente desde» es el último movimiento de la tarea: puede ser posterior al día en que se le pidió |

El borrador trae hasta 20 tareas por sección y salen marcadas hasta 6 líneas de cada una.

**Qué frena una frase.** Sale sin marcar si el título es dudoso, si la IA no lo entendió o si nombra a otro cliente o a alguien que ya
salió del equipo. Y no se puede enviar si lleva el nombre de alguien
del equipo, un monto, un enlace o palabras internas («atrasado», «reproceso»…). La misma revisión corre otra vez al enviar.

## Qué recibe la IA

Solo cinco datos por tarea: título, proyecto, tipo de pieza, cantidad de piezas y sección. Nunca responsables, horas,
prioridades, comentarios ni identificadores. Una frase aprobada se reutiliza la semana siguiente sin volver a redactarla.

Al cliente se le habla de tú. Si la IA propone un asunto con «su» o «usted», se descarta y el correo lo arma con la primera
línea; si es una frase, queda sin marcar y con el motivo, para que la ejecutiva decida.

Si la IA falla o está apagada, el borrador llega igual, con cuántas tareas hay por proyecto, para que la ejecutiva escriba.

## La frontera

La [regla 2](./02-visibilidad.md) no cambia: `visible_cliente` y `etiqueta_cliente` no se tocan. Las frases aprobadas viven
en sus propias tablas. Todo lo que ve el cliente sale de dos funciones de `shared/src/visibility/novedades.ts`:
`contenidoNovedad()` (correo) y `paginaCliente()` (página). Escriben cada campo a mano y pasan por `assertClientSafe`.

- Un título interno puede inspirar una frase, pero no sale: sale la frase que una persona aprobó.
- Se envía exactamente lo que se vio. Si algo cambia entre la vista previa y el envío, BackIO lo detiene y lo vuelve a mostrar.
- Lo enviado queda guardado y la base no deja cambiarlo ni borrarlo. Reenviar a alguien manda eso mismo, y se detiene si un
  proyecto ya no es de la empresa o si las novedades se apagaron.
- La página muestra las frases aprobadas y solo actualiza cómo va cada tarea. Lo que ya no espera al cliente desaparece de
  «Necesitamos de ti».

## El enlace del cliente

- Es personal, dura 90 días y cada correo trae uno nuevo. En la base queda solo su huella.
- Deja de abrir si la persona ya no trabaja ahí, si el cliente se va o si se apagan las novedades. Todos esos casos
  responden lo mismo.
- Si el cliente tiene PIN del portal, también se pide aquí.
- «Prefiero no recibirlo» pide un clic en la página, porque los antivirus abren los enlaces de los correos. La página le sigue
  abriendo. Para volver a enviarle, la ejecutiva lo marca otra vez.
- La ejecutiva puede **copiar el enlace** de una persona para mandárselo por otro medio.
- «Abrió la página el…» se anota cuando la página carga en un navegador. Algunos antivirus también lo hacen: es una señal,
  no una prueba.

**Para ensayar** sirve un cliente marcado de prueba: desde su ficha funcionan el mapa, las novedades y la página, con correos de
verdad a quien pongas. No sale en Cuentas al día, en los avisos ni en la tarea automática: el borrador se pide a mano.

Si un correo rebota, esa persona deja de recibirlos y la ejecutiva recibe un aviso para corregirlo.

## Por dentro

- Migración 62: cinco tablas con RLS (`novedades_cuenta`, `novedades`, `novedades_lineas`, `novedades_envios`,
  `novedades_enlaces`), dos columnas en `cuenta_contactos` y el espacio público `logos`.
- Servidor: `backend/src/lib/novedades/` y `backend/src/lib/db/novedades.ts`. Rutas en `/api/v1/novedades` (equipo) y
  `/api/novedades` (página pública).
- Pantallas: `frontend/components/novedades/` y `frontend/app/n/[token]/`.
- Tareas `novedades` y `novedades_recordatorio` ([Operar BackIO](./operacion.md#novedades-para-el-cliente)).
