'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Alert } from '@/components/ui/Alert';

interface ConfigAvisos {
  configurado: boolean;
  horario: string;
  tipos: { id: string; descripcion: string; activo: boolean }[];
  icono: string | null;
  icono_por_defecto: string;
  personas: {
    usuario_id: string;
    nombre: string;
    rol: string;
    dispositivos: { dispositivo: string | null; desde: string; ultimo_envio: string | null }[];
  }[];
}

const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }) : '—');

/** Admin → Avisos push (docs/24): qué avisos salen, con qué ícono, y quién los tiene activos. */
export default function AdminAvisosPage() {
  const [d, setD] = useState<ConfigAvisos | null>(null);
  const [tipos, setTipos] = useState<Record<string, boolean>>({});
  const [icono, setIcono] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await api<ConfigAvisos>('/admin/push');
      setD(r);
      setTipos(Object.fromEntries(r.tipos.map((t) => [t.id, t.activo])));
      setIcono(r.icono ?? '');
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo cargar la configuración' });
    }
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function guardar() {
    setBusy(true);
    setMsg(null);
    try {
      await api('/admin/push', { method: 'PUT', json: { tipos, icono: icono.trim() || null } });
      setMsg({ tipo: 'ok', texto: 'Guardado.' });
      await cargar();
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo guardar' });
    }
    setBusy(false);
  }

  const con = d?.personas.filter((p) => p.dispositivos.length > 0) ?? [];
  const sin = d?.personas.filter((p) => p.dispositivos.length === 0) ?? [];
  const vistaIcono = icono.trim() || d?.icono_por_defecto || '/icon-192.png';

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Avisos push</h1>
        <p className="text-sm text-gray-500">
          Notificaciones al celular y a la computadora. {d?.horario ?? 'Lunes a viernes, de 8:00 a 19:00'}: fuera de ese horario quedan solo
          en la campana de BackIO.
        </p>
      </header>
      {msg && <Alert tipo={msg.tipo}>{msg.texto}</Alert>}
      {d && !d.configurado && (
        <Alert tipo="warn">
          Faltan las claves VAPID en el servidor (VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY en Railway). Hasta cargarlas, nadie puede activar los
          avisos.
        </Alert>
      )}

      {d && (
        <section className="card p-5 space-y-4">
          <h2 className="font-semibold">Qué avisos salen</h2>
          <ul className="space-y-2">
            {d.tipos.map((t) => (
              <li key={t.id}>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={tipos[t.id] ?? true}
                    onChange={(e) => setTipos((x) => ({ ...x, [t.id]: e.target.checked }))}
                  />
                  <span>{t.descripcion}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="border-t border-gray-100 pt-4 space-y-2">
            <h2 className="font-semibold">Ícono de la notificación</h2>
            <div className="flex flex-wrap items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={vistaIcono} alt="Ícono de los avisos" width={48} height={48} className="rounded-lg border border-gray-200" />
              <label className="flex-1 min-w-64 text-sm">
                <span className="block text-gray-600 mb-1">
                  Dirección de la imagen (cuadrada, PNG, 192 px o más). Vacío: el ícono de BackIO.
                </span>
                <input
                  className="input w-full"
                  placeholder={d.icono_por_defecto}
                  value={icono}
                  onChange={(e) => setIcono(e.target.value)}
                />
              </label>
            </div>
          </div>
          <button className="btn-primary" disabled={busy} onClick={guardar}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        </section>
      )}

      {d && (
        <section className="card overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">Quién los tiene activos</h2>
            <span className="text-sm text-gray-500 tabular-nums">
              {con.length} de {d.personas.length} personas
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="th">Persona</th>
                  <th className="th">Rol</th>
                  <th className="th">Dispositivos</th>
                  <th className="th">Último aviso</th>
                </tr>
              </thead>
              <tbody>
                {[...con, ...sin].map((p) => {
                  const ultimo =
                    p.dispositivos
                      .map((x) => x.ultimo_envio)
                      .filter((x): x is string => !!x)
                      .sort()
                      .at(-1) ?? null;
                  return (
                    <tr key={p.usuario_id}>
                      <td className="td">{p.nombre}</td>
                      <td className="td text-gray-500">{p.rol}</td>
                      <td className="td">
                        {p.dispositivos.length ? (
                          <span className="text-emerald-700">{p.dispositivos.map((x) => x.dispositivo ?? 'Dispositivo').join(' · ')}</span>
                        ) : (
                          <span className="text-gray-400">No activó los avisos</span>
                        )}
                      </td>
                      <td className="td text-gray-500 tabular-nums">{fecha(ultimo)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
