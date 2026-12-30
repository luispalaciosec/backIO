# Avisos push

BackIO avisa al celular y a la computadora como notificación del sistema, aunque BackIO esté cerrado. Plan aprobado por
gerencia el 29/11/2026. Son los mismos avisos de la campana: el push es un canal más, no reemplaza a la campana.

## Qué avisos salen

| Aviso | A quién | Cuándo |
|---|---|---|
| El daily de la mesa está publicado (apertura o cierre) | Equipo de la mesa: responsables de sus tareas activas, ejecutivas de sus clientes y su líder, menos quien lo publicó | Al publicarlo |
| El weekly está publicado (plan operativo, acta o acumulado) | Equipo de la mesa, menos quien lo publicó | Al publicarlo |
| Tus KPIs del mes están listos | Colaboradores, líderes, ejecutivas y operaciones | Día 1, al congelar los KPIs (08:10) |
| El cliente aprobó o pidió ajustes en una tarea tuya | Responsables de la tarea, menos quien hizo el cambio | Cuando la aprobación pasa de «espera al cliente» a aprobada o rechazada |
| Un cobro está en riesgo | La ejecutiva de la cuenta y, si sube de nivel, operaciones y gerencia ([Cuentas al día](./25-cuentas-al-dia.md#alertas)) | Al instante si se fue quien recibe o paga; lo demás, a las 08:15 |
| No has puesto horas hoy | Quien tiene tareas en curso hoy (elegidas para el daily o en ejecución) y ninguna hora en el timesheet | Lunes a viernes, 17:30, después de traer las horas del día de Basecamp |

Solo salen **de lunes a viernes, de 8:00 a 19:00** (hora de Guayaquil). Fuera de ese horario el aviso queda en la campana.
Si el día 1 cae en fin de semana, el de KPIs queda solo en la campana.

El aviso lleva un título corto y abre la pantalla de BackIO que corresponde. Nunca lleva texto de Basecamp (regla 1).

## Cómo se activan

Cada persona los activa **en cada dispositivo** desde **Mis avisos** (abajo en el menú), o con la invitación que aparece
arriba en BackIO hasta activarlos. «Enviar un aviso de prueba» confirma que llegan.

- **Android y computadora** (Chrome, Edge, Firefox, Safari en Mac): desde el navegador, sin instalar nada.
- **iPhone:** iOS 16.4 o superior y **BackIO instalado** en la pantalla de inicio (Safari → Compartir → «Agregar a
  pantalla de inicio»). Desde Safari sin instalar no llegan.

## Administración

En **Admin → Avisos push**:
- se prende o apaga cada tipo de aviso para todo el equipo;
- se elige el ícono de la notificación (por defecto, el de BackIO);
- se ve quién los tiene activos y en qué dispositivos, y cuándo le llegó el último.

## Cómo funciona por dentro

- Estándar Web Push con claves VAPID. El aviso viaja cifrado por el servicio de push del navegador (Google, Apple,
  Mozilla o Microsoft), que no puede leerlo. No tiene costo.
- `push_suscripciones` (migración 56) guarda una fila por dispositivo: la dirección del servicio de push y sus claves
  públicas. RLS activa y sin políticas: solo el backend la lee. Solo se aceptan direcciones de los servicios de push
  conocidos.
- Si el servicio dice que un dispositivo ya no existe (desinstalaron o quitaron el permiso), su fila se borra sola.
- `public/sw.js` solo recibe y muestra avisos: no guarda páginas ni funciona sin conexión.
- La configuración (tipos e ícono) vive en `tenants.config.push`.

**Configuración del servidor (una vez):** generar las claves con `npx web-push generate-vapid-keys` y cargar en Railway
`VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` (y, opcional, `VAPID_SUBJECT` con un `mailto:` de la agencia). Sin ellas no se
ofrece activar avisos.

Código: `backend/src/lib/push.ts`, `backend/src/lib/avisos_push.ts`, `backend/src/routes/v1/push.ts`,
`frontend/components/AvisosPush.tsx`, `frontend/public/sw.js`.
