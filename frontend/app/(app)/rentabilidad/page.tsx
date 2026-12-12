import Link from 'next/link';
import { ComoSeCalcula } from '@/components/ui/ComoSeCalcula';
import { BarraContexto, PasoMes } from '@/components/ui/BarraContexto';
import { Fragment } from 'react';
import type { RentabilidadMes } from '@backio/shared';
import { hoyLocal } from '@backio/shared';
import { apiServer } from '@/lib/api.server';
import { meServer } from '@/lib/me.server';
import { dinero } from '@/lib/format';

export const dynamic = 'force-dynamic';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

const quien = (personas: RentabilidadMes['clientes'][number]['personas']) =>
  personas
    .slice(0, 3)
    .map((p) => {
      const n = p.nombre.split(' ')[0];
      if (p.reparto === 'cuenta') return `${n} (ejecutiva)`;
      if (p.reparto === 'reuniones') return `${n} ${Math.round(p.horas_reunion ?? 0)} h en reuniones`;
      return `${n} ${Math.round(p.horas)} h${p.horas_reunion ? ` + ${Math.round(p.horas_reunion)} h en reuniones` : ''}`;
    })
    .join(' · ') + (personas.length > 3 ? ` y ${personas.length - 3} más` : '');

/** Rentabilidad por cliente (docs/21): solo gerencia y admin. */
export default async function RentabilidadPage({ searchParams: spP }: { searchParams: Promise<{ mes?: string }> }) {
  const sp = await spP;
  const me = await meServer();
  if (me.rol !== 'admin' && me.rol !== 'gerencia')
    return <p className="text-sm text-gray-500">La rentabilidad es solo para gerencia y admin.</p>;
  const actual = hoyLocal().slice(0, 7);
  const mes = sp.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.mes) && sp.mes <= actual ? sp.mes : actual;
  const r = await apiServer<RentabilidadMes>(`/rentabilidad?mes=${mes}`);
  const sinFee = r.clientes.filter((c) => c.fee === null);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Rentabilidad · {nombreMes(mes)}</h1>
          <div className="text-sm text-gray-500 flex flex-wrap items-baseline gap-x-3">
            <span>Fee menos sueldos repartidos, por cliente</span>
            <ComoSeCalcula>
              <p>
                Fee del cliente menos el sueldo de cada persona repartido según las horas que registró en ese cliente durante el mes, más
                sus reuniones y visitas con él.
              </p>
              <p>
                El sueldo de cada ejecutiva va a los clientes con los que se reunió, por la parte de su jornada que pasó en reuniones; el
                resto, entre sus cuentas según el fee de cada una.
              </p>
            </ComoSeCalcula>
          </div>
        </div>
        <nav className="flex items-center gap-2 text-sm">
          <Link className="btn-primary text-xs" href="/rentabilidad/costos">
            Sueldos y fees
          </Link>
        </nav>
      </header>
      <BarraContexto periodo={<PasoMes mes={mes} />} />

      <section className="grid gap-3 sm:grid-cols-3">
        {[
          ['Fees del mes', r.totales.fee],
          ['Costo repartido', r.totales.costo],
          ['Margen', r.totales.margen],
        ].map(([k, v]) => (
          <div key={k as string} className="card p-4">
            <div className="text-xs uppercase tracking-wide text-gray-500">{k}</div>
            <div className={`text-3xl font-bold tabular-nums mt-1 ${k === 'Margen' && (v as number) < 0 ? 'text-red-600' : ''}`}>
              {dinero(v as number)}
            </div>
          </div>
        ))}
      </section>

      {(r.sin_repartir.total > 0 || r.sin_sueldo.length > 0 || r.horas_sin_costo > 0 || sinFee.length > 0) && (
        <section className="card p-4 text-sm space-y-1.5 bg-amber-50/60">
          <div className="font-semibold">Lo que este cálculo no cubre</div>
          {r.sin_repartir.total > 0 && (
            <p>
              <b>{dinero(r.sin_repartir.total)}</b> de sueldos de personas sin horas registradas en el mes y sin cuentas a su cargo, que no
              se pueden repartir entre clientes: {r.sin_repartir.personas.map((p) => p.nombre).join(', ')}.
            </p>
          )}
          {r.sin_sueldo.length > 0 && (
            <p>
              Personas con horas pero sin sueldo cargado (sus horas no tienen costo):{' '}
              {r.sin_sueldo.map((p) => `${p.nombre} (${Math.round(p.horas)} h)`).join(', ')}.
            </p>
          )}
          {r.horas_sin_costo > 0 && <p>{Math.round(r.horas_sin_costo)} h del timesheet sin persona o sin cliente.</p>}
          {sinFee.length > 0 && <p>{sinFee.length} clientes con costo pero sin fee cargado: su margen no se puede calcular.</p>}
        </section>
      )}

      <section className="card overflow-x-auto">
        <table className="tabla-apilable w-full">
          <thead>
            <tr>
              <th className="th">Cliente</th>
              <th className="th text-right">Fee</th>
              <th className="th text-right">Costo</th>
              <th className="th text-right">Margen</th>
              <th className="th text-right">%</th>
              <th className="th text-right">Horas</th>
              <th className="th text-right" title="Reuniones y visitas con el cliente (calendarios)">
                En reuniones
              </th>
              <th className="th">Quién</th>
            </tr>
          </thead>
          <tbody>
            {r.clientes.map((c) => (
              <Fragment key={c.cliente_id}>
                <tr>
                  <td className="td ta-titulo">
                    <span>
                      <Link href={`/clientes/${c.cliente_id}`} className="hover:underline">
                        {c.cliente}
                      </Link>
                      {c.marcas?.length ? (
                        <span className="block text-xs font-normal text-gray-500">
                          Un fee por {c.marcas.length} marcas: el margen es de todas juntas
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="td text-right tabular-nums ta-chip" data-label="Fee">
                    {dinero(c.fee)}
                  </td>
                  <td className="td text-right tabular-nums ta-chip" data-label="Costo">
                    {dinero(c.costo)}
                  </td>
                  <td
                    className={`td text-right tabular-nums font-semibold ta-chip ${c.margen !== null && c.margen < 0 ? 'text-red-600' : ''}`}
                    data-label="Margen"
                  >
                    {dinero(c.margen)}
                  </td>
                  <td
                    className={`td text-right tabular-nums ta-lado ${c.margen_pct !== null && c.margen_pct < 20 ? 'text-amber-700' : ''}`}
                  >
                    {c.margen_pct === null ? '—' : `${c.margen_pct} %`}
                  </td>
                  <td className="td text-right tabular-nums ta-chip" data-label="Horas">
                    {Math.round(c.horas)}
                  </td>
                  <td className="td text-right tabular-nums ta-chip" data-label="En reuniones">
                    {c.horas_reunion ? Math.round(c.horas_reunion) : '—'}
                  </td>
                  <td className="td text-xs text-gray-500" data-label="Quién">
                    {quien(c.personas)}
                  </td>
                </tr>
                {/* Las marcas, debajo de su empresa: cuánto cuesta y cuánto trabajo se lleva cada una. */}
                {c.marcas?.map((m) => (
                  <tr key={m.cliente_id} className="text-sm text-gray-600 ta-continua">
                    <td className="td pl-8 ta-titulo">
                      <span>
                        <span aria-hidden className="md:hidden">
                          ↳{' '}
                        </span>
                        <Link href={`/clientes/${m.cliente_id}`} className="hover:underline">
                          {m.cliente}
                        </Link>
                      </span>
                    </td>
                    <td className="td text-right text-gray-400 ta-oculta">incluido</td>
                    <td className="td text-right tabular-nums ta-chip" data-label="Costo">
                      {dinero(m.costo)}
                    </td>
                    <td className="td text-right text-gray-400 ta-oculta">—</td>
                    <td className="td text-right text-gray-400 ta-oculta">—</td>
                    <td className="td text-right tabular-nums ta-chip" data-label="Horas">
                      {Math.round(m.horas)}
                    </td>
                    <td className="td text-right tabular-nums ta-chip" data-label="En reuniones">
                      {m.horas_reunion ? Math.round(m.horas_reunion) : '—'}
                    </td>
                    <td className="td text-xs text-gray-500" data-label="Quién">
                      {quien(m.personas)}
                    </td>
                  </tr>
                ))}
              </Fragment>
            ))}
            {r.clientes.length === 0 && (
              <tr>
                <td className="td text-gray-400 ta-bloque" colSpan={8}>
                  Sin fees ni sueldos cargados para este mes. Cárgalos en «Sueldos y fees».
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
