'use client';
import { useEffect, useState } from 'react';
import { mismaEmpresa, type Cliente, type CuentaDetalle } from '@backio/shared';
import { api } from '@/lib/api';
import { Campo, Ventana, txt } from './Ventana';

const NUEVA = 'nueva';
const llano = (x: string) =>
  x
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/**
 * Une varios clientes de BackIO en una sola empresa: comparten mapa, facturas y alertas. Los que se parecen por el nombre
 * vienen marcados, pero siempre los confirma una persona.
 */
export function UnirEmpresa({ de, alCerrar }: { de: { id: string; nombre: string }; alCerrar: () => void }) {
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const [empresa, setEmpresa] = useState(NUEVA);
  const [nombre, setNombre] = useState('');
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  // Los que ya venían marcados van primero y ahí se quedan: si la lista se reordenara al marcar, se perdería el sitio.
  const [iniciales, setIniciales] = useState<Set<string>>(new Set());
  const [buscar, setBuscar] = useState('');
  useEffect(() => {
    let vigente = true;
    api<{ items: Cliente[] }>('/clientes')
      .then(({ items }) => {
        if (!vigente) return;
        const reales = items.filter((c) => !c.es_prueba);
        const suyos = reales.filter((c) => c.empresa_id === de.id);
        const grupo = mismaEmpresa(reales).find((g) => g.ids.includes(de.id));
        const parecidos = reales.filter((c) => c.id === de.id || (grupo?.ids.includes(c.id) && !c.empresa_id));
        // Ya agrupada: ella es la empresa. Si no, la que se llama como el grupo (PrometIO suele mandarla), o una nueva.
        const matriz = suyos.length ? de.id : parecidos.find((c) => grupo && llano(c.nombre) === llano(grupo.nombre))?.id;
        setClientes(reales);
        setEmpresa(matriz ?? NUEVA);
        setNombre(grupo?.nombre ?? de.nombre);
        const ids = new Set([...suyos, ...parecidos].map((c) => c.id));
        setMarcados(ids);
        setIniciales(ids);
      })
      .catch(() => vigente && setFallo(true));
    return () => {
      vigente = false;
    };
  }, [de.id, de.nombre]);

  const nombreDe = (id: string | null | undefined) => clientes?.find((c) => c.id === id)?.nombre;
  const agrupa = (c: Cliente) => c.id !== de.id && !!clientes?.some((x) => x.empresa_id === c.id);
  const lista = (clientes ?? [])
    // Los contactos del CRM sin mesa ni ejecutiva no tienen proyectos; una empresa que ya agrupa a otros no va dentro de otra.
    .filter((c) => c.id !== empresa && !agrupa(c) && (marcados.has(c.id) || c.mesa_id || c.ejecutiva_id || c.basecamp_project_id))
    .filter((c) => !buscar || llano(c.nombre).includes(llano(buscar)))
    .sort((a, b) => Number(iniciales.has(b.id)) - Number(iniciales.has(a.id)));
  const elegidos = [...marcados].filter((id) => id !== empresa);
  return (
    <Ventana
      titulo="Proyectos de una misma empresa"
      accion={elegidos.length ? `Unir ${elegidos.length} ${elegidos.length === 1 ? 'proyecto' : 'proyectos'}` : 'Guardar'}
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        const r = await api<CuentaDetalle>(`/cuentas/${de.id}/empresa`, {
          method: 'PUT',
          json: { empresa: empresa === NUEVA ? { nombre: txt(f, 'nombre') } : { id: empresa }, clientes: elegidos },
        });
        // Cambia la lista entera de cuentas: se vuelve a cargar todo.
        window.location.assign(`/clientes/${r.cliente_id}?ver=cobro`);
      }}
    >
      <p className="text-sm text-gray-700">
        Comparten las personas, las facturas y las alertas. Sus tareas, su mesa y su Basecamp siguen separados.
      </p>
      {fallo ? (
        <p role="alert" className="text-sm text-red-700">
          No se pudieron cargar los clientes. Cierra e intenta de nuevo.
        </p>
      ) : !clientes ? (
        <p role="status" className="text-sm text-gray-600">
          Cargando clientes…
        </p>
      ) : (
        <>
          <Campo etiqueta="Empresa">
            {(id) => (
              <select id={id} className="input" value={empresa} onChange={(e) => setEmpresa(e.target.value)}>
                <option value={NUEVA}>Crear la empresa…</option>
                {clientes
                  .filter((c) => !c.empresa_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
              </select>
            )}
          </Campo>
          {empresa === NUEVA && (
            <Campo etiqueta="Nombre de la empresa">
              {(id) => (
                <input
                  id={id}
                  name="nombre"
                  required
                  minLength={2}
                  maxLength={120}
                  className="input"
                  autoComplete="off"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                />
              )}
            </Campo>
          )}
          <fieldset>
            <legend className="text-sm font-medium text-gray-800 mb-1">Proyectos que le pertenecen</legend>
            <input
              type="search"
              className="input mb-2"
              aria-label="Buscar proyecto"
              placeholder="Buscar"
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
            <ul className="max-h-60 overflow-y-auto overscroll-contain rounded-md border border-gray-200 divide-y divide-gray-100">
              {lista.map((c) => (
                <li key={c.id}>
                  <label className="flex items-start gap-2.5 px-3 py-2 text-sm cursor-pointer has-[:checked]:bg-brand/5 [@media(pointer:coarse)]:min-h-11">
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-brand"
                      checked={marcados.has(c.id)}
                      onChange={(e) => {
                        const s = new Set(marcados);
                        if (e.target.checked) s.add(c.id);
                        else s.delete(c.id);
                        setMarcados(s);
                      }}
                    />
                    <span className="min-w-0 break-words">
                      {c.nombre}
                      {c.empresa_id && c.empresa_id !== empresa && (
                        <span className="block text-xs text-gray-600">Hoy es de {nombreDe(c.empresa_id) ?? 'otra empresa'}</span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
              {lista.length === 0 && <li className="px-3 py-2 text-sm text-gray-600">Ninguno con ese nombre.</li>}
            </ul>
          </fieldset>
        </>
      )}
    </Ventana>
  );
}

/** Aviso en la lista: varias cuentas que por el nombre parecen la misma empresa. */
export function Parecidas({ grupos }: { grupos: { nombre: string; ids: string[] }[] }) {
  const [abierto, setAbierto] = useState<{ id: string; nombre: string } | null>(null);
  if (!grupos.length) return null;
  return (
    <section aria-label="Cuentas que parecen de la misma empresa" className="rounded-md border border-gray-300 bg-white text-sm">
      <ul className="divide-y divide-gray-100">
        {grupos.map((g) => (
          <li key={g.ids[0]} className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <span>
              Hay <strong className="font-semibold">{g.ids.length} cuentas</strong> que parecen de {g.nombre}. Si son la misma empresa,
              únelas y llenas el mapa una sola vez.
            </span>
            <button type="button" className="btn-secondary" onClick={() => setAbierto({ id: g.ids[0]!, nombre: g.nombre })}>
              Unir {g.nombre}
            </button>
          </li>
        ))}
      </ul>
      {abierto && <UnirEmpresa de={abierto} alCerrar={() => setAbierto(null)} />}
    </section>
  );
}
