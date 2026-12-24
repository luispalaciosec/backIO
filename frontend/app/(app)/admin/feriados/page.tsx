'use client';
import { useCallback, useEffect, useState } from 'react';
import { hoyLocal } from '@backio/shared';
import { api, ApiError } from '@/lib/api';
import { Alert } from '@/components/ui/Alert';

const legible = (d: string) =>
  new Intl.DateTimeFormat('es-EC', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${d}T12:00:00Z`),
  );

/** Admin → Feriados (docs/05): los días sin daily. Cada cambio se guarda al instante. */
export default function AdminFeriadosPage() {
  const [dias, setDias] = useState<string[] | null>(null);
  const [nuevo, setNuevo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setDias((await api<{ feriados: string[] }>('/admin/feriados')).feriados);
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudieron cargar los feriados' });
    }
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function guardar(lista: string[], texto: string) {
    setBusy(true);
    setMsg(null);
    try {
      setDias((await api<{ feriados: string[] }>('/admin/feriados', { method: 'PUT', json: { feriados: lista } })).feriados);
      setNuevo('');
      setMsg({ tipo: 'ok', texto });
    } catch (e) {
      setMsg({ tipo: 'error', texto: e instanceof ApiError ? e.message : 'No se pudo guardar' });
    }
    setBusy(false);
  }

  const hoy = hoyLocal();
  const proximos = dias?.filter((d) => d >= hoy) ?? [];
  const pasados = dias?.filter((d) => d < hoy).reverse() ?? [];
  const repetido = !!nuevo && !!dias?.includes(nuevo);

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Feriados</h1>
        <p className="text-sm text-gray-500">
          Esos días no hay daily ni recordatorios, y lo que se termine cuenta en el siguiente día hábil. Los fines de semana ya están
          incluidos.
        </p>
      </header>
      {msg && <Alert tipo={msg.tipo}>{msg.texto}</Alert>}
      {dias && (
        <section className="card p-5 space-y-4">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (nuevo && !repetido) void guardar([...dias, nuevo], `Agregado: ${legible(nuevo)}.`);
            }}
          >
            <label className="text-sm">
              <span className="block text-gray-600 mb-1">Fecha</span>
              <input type="date" className="input" required value={nuevo} onChange={(e) => setNuevo(e.target.value)} />
            </label>
            <button className="btn-primary" disabled={busy || !nuevo || repetido}>
              {busy ? 'Guardando…' : 'Agregar feriado'}
            </button>
            {repetido && <span className="text-sm text-gray-500 pb-2">Esa fecha ya está en la lista.</span>}
          </form>
          {proximos.length === 0 && <p className="text-sm text-gray-500">No hay feriados próximos cargados.</p>}
          <ul className="divide-y divide-gray-100">
            {proximos.map((d) => (
              <li key={d} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="first-letter:uppercase">{legible(d)}</span>
                <button
                  className="link-danger"
                  disabled={busy}
                  aria-label={`Quitar ${legible(d)}`}
                  onClick={() =>
                    void guardar(
                      dias.filter((x) => x !== d),
                      `Quitado: ${legible(d)}.`,
                    )
                  }
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
          {pasados.length > 0 && (
            <details className="text-sm text-gray-500">
              <summary className="cursor-pointer">Feriados pasados ({pasados.length})</summary>
              <ul className="mt-2 space-y-1">
                {pasados.map((d) => (
                  <li key={d} className="first-letter:uppercase">
                    {legible(d)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
