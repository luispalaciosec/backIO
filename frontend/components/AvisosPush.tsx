'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface MiEstado {
  configurado: boolean;
  clave_publica: string | null;
  horario: string;
  dispositivos: { endpoint: string; dispositivo: string | null; created_at: string; ultimo_envio: string | null }[];
}

type Soporte = 'si' | 'no' | 'instalar_ios';

/** «Chrome en Android», «Safari en iPhone»: para que la persona reconozca sus dispositivos. */
function nombreDispositivo(): string {
  const ua = navigator.userAgent;
  const so = /iPhone|iPad/.test(ua)
    ? 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac/.test(ua)
        ? 'Mac'
        : /Windows/.test(ua)
          ? 'Windows'
          : 'computadora';
  const nav = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'navegador';
  return `${nav} en ${so}`;
}

function soporte(): Soporte {
  if (typeof window === 'undefined') return 'no';
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const instalada = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  // En iPhone los avisos solo funcionan con BackIO instalado en la pantalla de inicio (iOS 16.4 o superior).
  if (ios && !instalada) return 'instalar_ios';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'si' : 'no';
}

function claveABytes(base64: string): Uint8Array<ArrayBuffer> {
  const relleno = '='.repeat((4 - (base64.length % 4)) % 4);
  const b = atob((base64 + relleno).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function registro(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/**
 * Activar o desactivar los avisos de BackIO en este dispositivo (docs/24-avisos-push). `compacto`: la invitación de arriba en BackIO, que solo
 * aparece si se pueden activar y todavía no están activos aquí.
 */
export function AvisosPush({ compacto = false }: { compacto?: boolean }) {
  const [estado, setEstado] = useState<MiEstado | null>(null);
  const [aqui, setAqui] = useState<string | null>(null);
  const [sop, setSop] = useState<Soporte>('no');
  const [permiso, setPermiso] = useState<NotificationPermission | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [cerrado, setCerrado] = useState(false);

  const cargar = useCallback(async () => {
    const s = soporte();
    setSop(s);
    if (s === 'si') {
      setPermiso(Notification.permission);
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      setAqui(sub?.endpoint ?? null);
    }
    try {
      setEstado(await api<MiEstado>('/push/mi-estado'));
    } catch {
      setEstado(null);
    }
  }, []);
  useEffect(() => {
    void cargar();
    try {
      setCerrado(localStorage.getItem('backio:avisos:recordatorio') === 'cerrado');
    } catch {
      /* sin storage */
    }
  }, [cargar]);

  const activoAqui = !!aqui && !!estado?.dispositivos.some((d) => d.endpoint === aqui);

  async function activar() {
    if (!estado?.clave_publica) return;
    setBusy(true);
    setMsg(null);
    try {
      const p = await Notification.requestPermission();
      setPermiso(p);
      if (p !== 'granted') throw new Error('No diste permiso para avisos. Puedes activarlo en la configuración del navegador.');
      const reg = await registro();
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveABytes(estado.clave_publica) }));
      const j = sub.toJSON();
      await api('/push/suscripciones', {
        method: 'POST',
        json: { endpoint: sub.endpoint, keys: j.keys, dispositivo: nombreDispositivo() },
      });
      setMsg({ tipo: 'ok', texto: 'Listo: los avisos de BackIO llegarán a este dispositivo.' });
      await cargar();
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError || e instanceof Error ? e.message : 'No se pudieron activar los avisos' });
    }
    setBusy(false);
  }

  async function desactivar() {
    setBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api('/push/suscripciones', { method: 'DELETE', json: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
      setMsg({ tipo: 'ok', texto: 'Avisos desactivados en este dispositivo.' });
      await cargar();
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudieron desactivar' });
    }
    setBusy(false);
  }

  async function probar() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ enviados: number }>('/push/probar', { method: 'POST' });
      setMsg(
        r.enviados
          ? { tipo: 'ok', texto: `Aviso de prueba enviado a ${r.enviados} ${r.enviados === 1 ? 'dispositivo' : 'dispositivos'}.` }
          : { tipo: 'error', texto: 'No salió el aviso de prueba. Desactiva y vuelve a activar en este dispositivo.' },
      );
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo enviar la prueba' });
    }
    setBusy(false);
  }

  if (compacto) {
    if (cerrado || !estado?.configurado || sop !== 'si' || activoAqui || permiso === 'denied') return null;
    return (
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>Recibe en este dispositivo los avisos de BackIO: daily y weekly publicados, KPIs, decisiones del cliente y horas.</span>
        <span className="flex gap-2">
          <button className="btn-primary text-xs" disabled={busy} onClick={activar}>
            Activar avisos
          </button>
          <button
            className="btn-ghost text-xs"
            onClick={() => {
              setCerrado(true);
              try {
                localStorage.setItem('backio:avisos:recordatorio', 'cerrado');
              } catch {
                /* sin storage */
              }
            }}
          >
            Ahora no
          </button>
        </span>
      </div>
    );
  }

  return (
    <section className="card p-5 space-y-4 max-w-2xl">
      <div>
        <h2 className="font-semibold">Avisos en este dispositivo</h2>
        <p className="text-sm text-gray-500">
          Llegan como notificación del celular o de la computadora, aunque BackIO esté cerrado.{' '}
          {estado?.horario ?? 'Lunes a viernes, de 8:00 a 19:00'}; fuera de ese horario quedan solo en la campana.
        </p>
      </div>
      {estado && !estado.configurado && <p className="text-sm text-amber-700">Los avisos todavía no están configurados en BackIO.</p>}
      {sop === 'instalar_ios' && (
        <p className="text-sm text-amber-800">
          En iPhone primero instala BackIO: en Safari toca Compartir → «Agregar a pantalla de inicio», ábrelo desde ese ícono y vuelve aquí.
        </p>
      )}
      {sop === 'no' && <p className="text-sm text-gray-600">Este navegador no admite avisos.</p>}
      {sop === 'si' && permiso === 'denied' && (
        <p className="text-sm text-amber-800">
          Bloqueaste los avisos para BackIO en este navegador. Actívalos desde el candado de la barra de direcciones (o en Ajustes del
          celular) y recarga.
        </p>
      )}
      {sop === 'si' && estado?.configurado && (
        <div className="flex flex-wrap items-center gap-3">
          <span className={`text-sm font-medium ${activoAqui ? 'text-emerald-700' : 'text-gray-600'}`}>
            {activoAqui ? 'Activos en este dispositivo' : 'Apagados en este dispositivo'}
          </span>
          {activoAqui ? (
            <>
              <button className="btn-secondary text-sm" disabled={busy} onClick={probar}>
                Enviar un aviso de prueba
              </button>
              <button className="btn-ghost text-sm" disabled={busy} onClick={desactivar}>
                Desactivar
              </button>
            </>
          ) : (
            <button className="btn-primary text-sm" disabled={busy || permiso === 'denied'} onClick={activar}>
              Activar avisos
            </button>
          )}
        </div>
      )}
      {msg && <p className={`text-sm ${msg.tipo === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>{msg.texto}</p>}
      {!!estado?.dispositivos.length && (
        <div>
          <div className="text-xs uppercase tracking-wide text-gray-500 mb-1">Tus dispositivos con avisos</div>
          <ul className="text-sm divide-y divide-gray-100">
            {estado.dispositivos.map((d) => (
              <li key={d.endpoint} className="py-1.5 flex justify-between gap-3">
                <span>
                  {d.dispositivo ?? 'Dispositivo'}
                  {d.endpoint === aqui && <span className="text-gray-500"> · este</span>}
                </span>
                <span className="text-xs text-gray-500">
                  {d.ultimo_envio ? `último aviso ${new Date(d.ultimo_envio).toLocaleString('es-EC')}` : 'sin avisos todavía'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
