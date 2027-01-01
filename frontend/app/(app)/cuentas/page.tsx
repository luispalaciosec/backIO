import Link from 'next/link';
import { mismaEmpresa, nombresCortos, type CuentaResumen } from '@backio/shared';
import { ApiError } from '@/lib/api';
import { apiServer } from '@/lib/api.server';
import { meServer, puedeEscribir } from '@/lib/me.server';
import { fecha } from '@/lib/format';
import { Alert } from '@/components/ui/Alert';
import { Parecidas } from '@/components/cuentas/UnirEmpresa';
import { NovedadesPorEnviar } from '@/components/novedades/NovedadesPorEnviar';
import { Llamar, Luz, TEXTO_SEMAFORO, TONO } from '@/components/cuentas/comun';

export const dynamic = 'force-dynamic';

/** Cuentas al día (docs/25): una fila por cuenta, lo rojo arriba, con lo que toca hacer y a quién llamar. */
export default async function CuentasPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const [{ ver }, me] = await Promise.all([searchParams, meServer()]);
  if (!puedeEscribir(me.rol)) return <p className="text-sm text-gray-600">Cuentas al día es para el equipo de gestión.</p>;
  let items: CuentaResumen[];
  try {
    ({ items } = await apiServer<{ items: CuentaResumen[] }>('/cuentas'));
  } catch (e) {
    if (e instanceof ApiError && e.status === 503) return <Alert tipo="warn">{e.message}</Alert>;
    throw e;
  }
  const tieneMias = items.some((c) => c.mia);
  const mias = tieneMias && (ver ? ver === 'mias' : me.rol === 'ejecutiva');
  const filas = mias ? items.filter((c) => c.mia) : items;
  // Que falte quien recibe o quien paga también es un cobro en riesgo, aunque hoy no haya una factura atascada.
  const rojas = filas.filter((c) => c.mapa.color === 'rojo' || c.alertas.some((a) => a.color === 'rojo')).length;
  const sinMapa = filas.filter((c) => c.mapa.color === 'gris').length;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl font-bold">{mias ? 'Mis cuentas al día' : 'Cuentas al día'}</h1>
          <p className="text-sm text-gray-600">
            {rojas ? `${rojas} de ${filas.length} con el cobro en riesgo` : `${filas.length} cuentas, ningún cobro en riesgo registrado`}
            {sinMapa ? ` · ${sinMapa} sin mapa todavía` : ''}
          </p>
        </div>
        {tieneMias && (
          <nav className="inline-flex rounded-md border border-gray-200 bg-white p-0.5 text-sm" aria-label="Qué cuentas ver">
            {[
              { id: 'mias', nombre: 'Mis cuentas', activa: mias },
              { id: 'todas', nombre: 'Todas', activa: !mias },
            ].map((v) => (
              <Link
                key={v.id}
                href={`/cuentas?ver=${v.id}`}
                aria-current={v.activa ? 'page' : undefined}
                className={`px-3 py-1.5 rounded ${v.activa ? 'bg-brand text-white' : 'text-gray-700 hover:bg-gray-100'}`}
              >
                {v.nombre}
              </Link>
            ))}
          </nav>
        )}
      </header>

      <Parecidas grupos={mismaEmpresa(filas.map((c) => ({ id: c.cliente_id, nombre: c.cliente })))} />

      <NovedadesPorEnviar soloMias={mias} />

      <div className="card overflow-hidden">
        <table className="tabla-apilable w-full text-sm">
          <thead>
            <tr>
              <th className="th">Cuenta</th>
              <th className="th">Entregables</th>
              <th className="th">Facturas</th>
              <th className="th">Pagos</th>
              <th className="th w-1/2">Qué toca hacer</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((c) => (
              <Fila key={c.cliente_id} c={c} />
            ))}
            {filas.length === 0 && (
              <tr>
                <td className="td text-gray-600" colSpan={5}>
                  No hay cuentas activas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Fila({ c }: { c: CuentaResumen }) {
  const a = c.alertas[0];
  const href = `/clientes/${c.cliente_id}?ver=cobro`;
  return (
    <tr className="hover:bg-gray-50">
      <td className="td ta-titulo">
        <div>
          <Link href={href} className="font-semibold underline decoration-gray-300 underline-offset-2 hover:decoration-current">
            {c.cliente}
          </Link>
          {c.clientes.length > 0 && (
            <div className="text-gray-700 font-normal">
              {c.clientes.length === 1 ? '1 proyecto' : `${c.clientes.length} proyectos`}:{' '}
              {nombresCortos(c.clientes.map((x) => x.nombre))
                .slice(0, 4)
                .join(', ')}
              {c.clientes.length > 4 ? ` y ${c.clientes.length - 4} más` : ''}
            </div>
          )}
          <div className="text-gray-600 font-normal">{c.ejecutivas.map((e) => e.nombre).join(', ') || 'Sin ejecutiva'}</div>
        </div>
      </td>
      {(['entregables', 'facturas', 'pagos'] as const).map((s) => (
        <td key={s} className="td whitespace-nowrap" data-label={s[0]!.toUpperCase() + s.slice(1)}>
          <Luz color={c[s]} texto={TEXTO_SEMAFORO[s][c[s]]} />
        </td>
      ))}
      <td className="td ta-bloque">
        {a ? (
          <div className="space-y-1">
            <p className={`font-medium ${TONO[a.color].texto}`}>
              <Link href={href} className="underline underline-offset-2 hover:no-underline">
                {a.titulo}
                {c.alertas.length > 1 && <span className="font-normal"> · y {c.alertas.length - 1} más</span>}
              </Link>
            </p>
            <p className="text-gray-700">{a.accion}</p>
            {a.llamar && <Llamar c={a.llamar} />}
            {c.mapa.paso && a.tipo !== 'persona_salio' && (
              <p>
                <Link href={href} className="toque font-medium text-red-700 underline underline-offset-2 hover:no-underline">
                  {c.mapa.paso}
                </Link>
              </p>
            )}
            {a.pospuesta_hasta && (
              <p className="text-gray-600">
                En espera hasta el {fecha(a.pospuesta_hasta)}
                {a.nota ? `: ${a.nota}` : ''}
              </p>
            )}
          </div>
        ) : c.mapa.paso ? (
          <Link href={href} className={`toque font-medium underline underline-offset-2 hover:no-underline ${TONO[c.mapa.color].texto}`}>
            {c.mapa.paso}
          </Link>
        ) : c.mapa.motivos.length ? (
          <span className={TONO[c.mapa.color].texto}>{c.mapa.motivos.join(' · ')}</span>
        ) : (
          <span className="text-gray-600">Nada pendiente</span>
        )}
        {c.anteriores_sin_definir > 0 && (
          <p className="text-gray-600 mt-1">
            {c.anteriores_sin_definir === 1
              ? '1 proyecto anterior no dice cómo se cobra'
              : `${c.anteriores_sin_definir} proyectos anteriores no dicen cómo se cobran`}
          </p>
        )}
      </td>
    </tr>
  );
}
