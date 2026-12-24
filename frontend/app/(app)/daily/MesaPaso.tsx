'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const KEY = 'backio:daily:mesa';

/**
 * Paso 1 del daily: elegir la mesa. La mesa vive en la URL (?mesa=) y se recuerda en el navegador. «Mis cuentas»
 * (?mesa=cuentas) muestra los clientes de la ejecutiva en cualquier mesa, solo para leer (migración 37).
 */
export function MesaPaso({
  mesas,
  mesa,
  todas,
  misCuentas = false,
  cuentasPorMesa = {},
  dia = null,
}: {
  mesas: { id: string; nombre: string }[];
  mesa: string;
  todas: boolean;
  misCuentas?: boolean;
  /** Cuentas de la ejecutiva por mesa donde se producen: para que abra el daily de la mesa correcta. */
  cuentasPorMesa?: Record<string, string[]>;
  /** Día elegido, si no es hoy: se conserva al cambiar de mesa. */
  dia?: string | null;
}) {
  const router = useRouter();
  const ir = (id: string) => {
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* sin storage */
    }
    router.replace(`/daily?mesa=${id || 'todas'}${dia ? `&dia=${dia}` : ''}`);
    router.refresh();
  };
  useEffect(() => {
    if (mesa || todas) return;
    let ultima: string | null = null;
    try {
      ultima = localStorage.getItem(KEY);
    } catch {
      /* sin storage */
    }
    if (ultima && (ultima === '' || (ultima === 'cuentas' && misCuentas) || mesas.some((m) => m.id === ultima)))
      router.replace(ultima ? `/daily?mesa=${ultima}` : '/daily?mesa=todas');
  }, [mesa, todas, mesas, misCuentas, router]);
  if (!mesa && !todas) {
    return (
      <div className="card p-8 max-w-2xl mx-auto text-center space-y-4">
        <div className="text-3xl">🎯</div>
        <h2 className="text-xl font-semibold">¿De qué mesa es este daily?</h2>
        <p className="text-sm text-gray-500">
          Las cuatro columnas, la selección de tareas y la apertura o cierre que se publica en Basecamp se arman solo con los clientes y
          proyectos de la mesa elegida.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          {mesas.map((m) => (
            <button key={m.id} className="btn-primary px-6 py-3 text-base flex flex-col items-center" onClick={() => ir(m.id)}>
              <span>{m.nombre}</span>
              {cuentasPorMesa[m.id]?.length ? (
                <span className="text-[11px] font-normal opacity-90">Tus cuentas: {cuentasPorMesa[m.id]!.join(', ')}</span>
              ) : null}
            </button>
          ))}
          {misCuentas && (
            <button className="btn-secondary px-6 py-3 text-base" onClick={() => ir('cuentas')}>
              Mis cuentas
            </button>
          )}
        </div>
        <button className="text-xs text-gray-400 underline" onClick={() => ir('')}>
          Ver toda la agencia sin filtrar
        </button>
      </div>
    );
  }
  return (
    <select className="input w-44" value={mesa} onChange={(e) => ir(e.target.value)} title="Cambiar de mesa rearma todo el daily">
      <option value="">Toda la agencia</option>
      {mesas.map((m) => (
        <option key={m.id} value={m.id}>
          {m.nombre}
          {cuentasPorMesa[m.id]?.length ? ` · tus cuentas: ${cuentasPorMesa[m.id]!.length}` : ''}
        </option>
      ))}
      {misCuentas && <option value="cuentas">Mis cuentas</option>}
    </select>
  );
}
