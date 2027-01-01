'use client';
import { useState } from 'react';
import type { FrecuenciaNovedades, NovedadesVista } from '@backio/shared';
import { Opciones, Ventana } from '@/components/cuentas/Ventana';
import type { Pedir } from './Novedades';

/** Encender o apagar las novedades y elegir quién las recibe, entre las personas del mapa de la cuenta. */
export function Activar({ v, pedir, alCerrar }: { v: NovedadesVista; pedir: Pedir; alCerrar: () => void }) {
  const [frecuencia, setFrecuencia] = useState<FrecuenciaNovedades>(v.frecuencia);
  const [activa, setActiva] = useState<'si' | 'no'>('si');
  const alguna = v.personas.some((p) => p.recibe);
  return (
    <Ventana
      titulo={v.activa ? 'Quién recibe las novedades' : 'Activar novedades'}
      accion={!v.activa ? 'Activar' : activa === 'no' ? 'Apagar novedades' : 'Guardar'}
      peligro={activa === 'no'}
      alCerrar={alCerrar}
      alGuardar={async (f) => {
        await pedir('PUT', '/config', { activa: activa === 'si', frecuencia, reciben: f.getAll('reciben').map(String) });
      }}
    >
      {v.personas.length === 0 ? (
        <p className="text-sm text-gray-700">
          Todavía no hay personas en el mapa de esta cuenta. Agrégalas en «Cobro de {v.cliente}», con su correo, y vuelve aquí.
        </p>
      ) : (
        <fieldset>
          <legend className="text-sm font-medium text-gray-800 mb-1">Las reciben</legend>
          <div className="space-y-1">
            {v.personas.map((p) => (
              <label
                key={p.id}
                className={`flex items-start gap-2.5 rounded-md border border-gray-200 px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/5 [@media(pointer:coarse)]:min-h-11 ${p.correo ? 'cursor-pointer' : 'bg-gray-50'}`}
              >
                <input
                  type="checkbox"
                  name="reciben"
                  value={p.id}
                  disabled={!p.correo}
                  // La primera vez se proponen las que deciden o aprueban; quien pidió no recibirlas, nunca.
                  defaultChecked={p.recibe || (!alguna && !v.activa && p.sugerida && !p.baja && !!p.correo)}
                  className="mt-0.5 accent-brand"
                />
                <span className="min-w-0 break-words">
                  {p.nombre}
                  {p.cargo && <span className="text-gray-600">, {p.cargo}</span>}
                  <span className={`block text-xs ${p.baja ? 'text-amber-800' : 'text-gray-600'}`}>
                    {p.baja
                      ? 'Pidió no recibirlas. Márcala solo si te lo volvió a pedir.'
                      : (p.correo ?? 'Falta su correo: agrégalo en el mapa')}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Opciones
        leyenda="Cada cuánto"
        nombre="frecuencia"
        valor={frecuencia}
        onCambio={setFrecuencia}
        opciones={[
          { id: 'semanal', texto: 'Cada semana' },
          { id: 'quincenal', texto: 'Cada dos semanas' },
        ]}
      />
      {v.activa && (
        <Opciones
          leyenda="Estado"
          nombre="activa"
          valor={activa}
          onCambio={setActiva}
          opciones={[
            { id: 'si', texto: 'Encendidas' },
            { id: 'no', texto: 'Apagadas', ayuda: 'No se preparan más y los enlaces que ya tiene el cliente dejan de abrir.' },
          ]}
        />
      )}
    </Ventana>
  );
}
