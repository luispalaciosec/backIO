import type { Semana, ProyectosWeekly, Acuerdo, Usuario, CapacidadPersona, Mesa, RequerimientoMetricas, Cliente } from '@backio/shared';
import { Fragment } from 'react';
import { apiServer } from '@/lib/api.server';
import { fecha } from '@/lib/format';
import { WeeklyActions, AcuerdoForm } from './WeeklyActions';
import { CausasPendientes } from './CausasPendientes';
import { SenalesWeekly } from './SenalesWeekly';
import { CompromisosWeekly } from './CompromisosWeekly';
import { ProyectosWeeklyVista } from './ProyectosWeekly';
import { PlanSemana } from './PlanSemana';
import { BloquesWeekly } from './BloquesWeekly';
import { CobrosEnRiesgo } from '@/components/cuentas/CobrosEnRiesgo';
import { AcumuladoWeekly } from './AcumuladoWeekly';
import { ComoSeCalcula } from '@/components/ui/ComoSeCalcula';
import { BarraContexto, MesaChips, PasoSemana } from '@/components/ui/BarraContexto';
import { meServer, puedeEscribir } from '@/lib/me.server';
import { hoyLocal, nombrePersona } from '@backio/shared';
import { USUARIOS_CON_INACTIVOS } from '@/lib/personas';

export const dynamic = 'force-dynamic';

interface ReunionesSemana {
  total: number;
  internas: number;
  clientes: { cliente_id: string; horas: number; personas: { usuario_id: string; horas: number }[] }[];
}
const h1 = (n: number) => `${n.toLocaleString('es-EC', { maximumFractionDigits: 1 })} h`;

const BASE_CAPACIDAD = {
  ritmo: 'Su semana fuerte en el timesheet (12 semanas)',
  equipo: 'Sin timesheet suficiente: la semana fuerte del equipo',
  declarada: 'Capacidad declarada (no hay timesheet)',
} as const;

export default async function WeeklyPage({
  searchParams: spP,
}: {
  searchParams: Promise<{ mesa?: string; vista?: string; dia?: string }>;
}) {
  const searchParams = await spP;
  const [semana, me, { items: mesas }] = await Promise.all([
    apiServer<Semana>('/semanas/actual'),
    meServer(),
    apiServer<{ items: Mesa[] }>('/mesas'),
  ]);
  const escribe = puedeEscribir(me.rol);
  // El weekly es de una mesa: señales, acuerdos y compromisos son los suyos (migración 35). «todas» = toda la agencia.
  const activas = mesas.filter((m) => m.activa);
  // «Mis cuentas»: las cuentas de la ejecutiva, de cualquier mesa. Es para revisar y actuar; los documentos salen por mesa.
  // Sin ?mesa=, la que la persona eligió por última vez en cualquier pantalla (barra de mesa y período, 08/12/2026).
  const pedida = searchParams.mesa ?? me.mesa_preferida ?? undefined;
  const cuentas = pedida === 'cuentas';
  const todas = pedida === 'todas' || cuentas;
  const mesa = todas ? null : (activas.find((m) => m.id === pedida) ?? activas[0] ?? null);
  // Vistas del weekly (27/11): «Reunión» (por proyecto) y «Acumulado» (todo lo de la semana, con piezas). Cambia la forma,
  // no la medición: las dos salen de la misma regla del cierre del daily.
  const acumulado = searchParams.vista === 'acumulado';
  const vistas = (
    <nav className="inline-flex rounded-md border border-gray-200 bg-white p-0.5 text-sm" aria-label="Vista del weekly">
      {[
        { id: 'reunion', nombre: 'Reunión', href: `/weekly?mesa=${pedida ?? mesa?.id ?? ''}` },
        { id: 'acumulado', nombre: 'Acumulado', href: `/weekly?mesa=${mesa?.id ?? activas[0]?.id ?? ''}&vista=acumulado` },
      ].map((v) => (
        <a
          key={v.id}
          href={v.href}
          aria-current={(v.id === 'acumulado') === acumulado ? 'page' : undefined}
          className={`px-3 py-1.5 rounded ${(v.id === 'acumulado') === acumulado ? 'bg-brand text-white' : 'text-gray-600 hover:bg-gray-100'}`}
        >
          {v.nombre}
        </a>
      ))}
    </nav>
  );
  if (acumulado) {
    const m = mesa ?? activas[0] ?? null;
    return (
      <div className="space-y-6">
        <header className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">Weekly acumulado · {m?.nombre ?? 'sin mesa'}</h1>
            {vistas}
          </div>
        </header>
        <BarraContexto
          mesa={<MesaChips valor={m?.id ?? ''} mesas={activas} todas={false} />}
          periodo={<PasoSemana dia={searchParams.dia ?? hoyLocal()} />}
        />
        {m ? (
          <AcumuladoWeekly key={`${m.id}-${searchParams.dia ?? ''}`} mesaId={m.id} dia={searchParams.dia ?? null} puedePublicar={escribe} />
        ) : (
          <p className="text-sm text-gray-500">No hay mesas activas.</p>
        )}
      </div>
    );
  }
  const deLaMesa = (a: Acuerdo) => !mesa || a.mesa_id === mesa.id;
  // Todo en paralelo (rendimiento, 29/11): antes las reuniones y las tareas se pedían después, una tras otra.
  const [
    agenda,
    { items: acuerdosTodos },
    { items: abiertosTodos },
    { items: capacidad },
    { items: usuarios },
    { items: clientes },
    reuniones,
    { items: reqs },
  ] = await Promise.all([
    apiServer<ProyectosWeekly>(
      `/semanas/${semana.id}/proyectos${mesa ? `?mesa=${mesa.id}` : cuentas && me.usuario_id ? `?ejecutiva=${me.usuario_id}` : ''}`,
    ),
    apiServer<{ items: Acuerdo[] }>(`/semanas/${semana.id}/acuerdos`),
    apiServer<{ items: Acuerdo[] }>('/semanas/acuerdos/abiertos'),
    apiServer<{ items: CapacidadPersona[] }>(`/semanas/${semana.id}/capacidad${mesa ? `?mesa=${mesa.id}` : ''}`),
    apiServer<{ items: Usuario[] }>(USUARIOS_CON_INACTIVOS),
    apiServer<{ items: Pick<Cliente, 'id' | 'nombre' | 'ejecutiva_id' | 'mesa_id' | 'empresa_id'>[] }>('/clientes'),
    // Reuniones y visitas de la semana (docs/23): si falla, el weekly sigue sin esa sección.
    apiServer<ReunionesSemana>(`/semanas/${semana.id}/reuniones${mesa ? `?mesa=${mesa.id}` : ''}`).catch(() => null),
    apiServer<{ items: RequerimientoMetricas[] }>('/requerimientos?activos=1'),
  ]);
  const misClientes = clientes.filter((c) => !!me.usuario_id && c.ejecutiva_id === me.usuario_id);
  const misClientesIds = misClientes.map((c) => c.id);
  const tieneCuentas = misClientes.length > 0;
  const deMisCuentas = (a: Acuerdo) =>
    a.responsable_id === me.usuario_id ||
    (!!a.requerimiento_id && misClientesIds.includes(reqs.find((r) => r.id === a.requerimiento_id)?.cliente_id ?? '')) ||
    (!!a.proyecto_id && agenda.clientes.some((c) => c.proyectos.some((p) => p.proyecto_id === a.proyecto_id)));
  const acuerdos = acuerdosTodos.filter(deLaMesa).filter((a) => !cuentas || deMisCuentas(a));
  const abiertos = abiertosTodos.filter(deLaMesa).filter((a) => !cuentas || deMisCuentas(a));
  const titulos = Object.fromEntries(reqs.map((r) => [r.id, r.titulo_interno]));
  const ownersDeTarea = Object.fromEntries(reqs.map((r) => [r.id, r.owner_agencia]));
  const activos = usuarios.filter((u) => u.activo).map((u) => ({ id: u.id, nombre: u.nombre }));
  const clienteDeTarea = Object.fromEntries(reqs.map((r) => [r.id, r.cliente_id]));
  const nombreCliente = Object.fromEntries(clientes.map((c) => [c.id, c.nombre]));
  const mesaDeCliente = Object.fromEntries(clientes.filter((c) => c.mesa_id).map((c) => [c.id, c.mesa_id!]));
  const ejecutivaDeCliente = Object.fromEntries(clientes.filter((c) => c.ejecutiva_id).map((c) => [c.id, c.ejecutiva_id!]));
  const nombres = Object.fromEntries(usuarios.map((u) => [u.id, nombrePersona(u)]));
  // En «Mis cuentas», la capacidad muestra a quienes tienen tareas de esas cuentas y solo el riesgo de ellas.
  const personasDeMisCuentas = new Set(reqs.filter((r) => misClientesIds.includes(r.cliente_id)).flatMap((r) => r.owner_agencia));
  const capacidadVista = cuentas
    ? capacidad
        .filter((c) => personasDeMisCuentas.has(c.usuario_id))
        .map((c) => ({ ...c, en_riesgo: c.en_riesgo?.filter((t) => misClientesIds.includes(t.cliente_id)) }))
    : capacidad;
  const nombre = (id: string) => nombres[id] ?? '—';
  // En riesgo = tareas que no entran en lo que queda de la semana. El backend no marca ninguna si no quedan días hábiles
  // (fin de semana): ahí nadie está en riesgo aunque tenga horas pendientes contra 0 h disponibles.
  const enRiesgo = (c: CapacidadPersona) => !!c.en_riesgo?.length;
  const diaSemana = new Date(`${hoyLocal()}T12:00:00Z`).getUTCDay();
  const finDeSemana = (diaSemana === 0 || diaSemana === 6) && hoyLocal() >= semana.fecha_inicio && hoyLocal() <= semana.fecha_fin;
  const capacidadRiesgo = capacidadVista.filter(enRiesgo);
  const capacidadHolgura = capacidadVista.filter((c) => !enRiesgo(c));
  const reunionesVista = reuniones?.clientes.filter((r) => !cuentas || misClientesIds.includes(r.cliente_id));
  const hoy = hoyLocal();
  const vencidos = abiertos.filter((a) => a.fecha_compromiso < hoy);

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between gap-4">
        <div>
          <div className="mb-2">{vistas}</div>
          <h1 className="text-2xl font-bold">
            Weekly · Semana {semana.numero_iso} · {cuentas ? 'Mis cuentas' : (mesa?.nombre ?? 'Toda la agencia')}
          </h1>
          <p className="text-sm text-gray-500">
            {fecha(semana.fecha_inicio)} – {fecha(semana.fecha_fin)} · agenda generada por el motor de señales
          </p>
        </div>
        {cuentas ? (
          <span className="text-xs text-gray-400">Los documentos se generan desde el weekly de cada mesa</span>
        ) : escribe ? (
          <WeeklyActions key={mesa?.id ?? 'todas'} semanaId={semana.id} mesa={mesa?.id ?? ''} />
        ) : (
          <span className="text-xs text-gray-400">Solo lectura · los documentos los genera operaciones</span>
        )}
      </header>
      <BarraContexto
        mesa={
          <MesaChips
            valor={cuentas ? 'cuentas' : (mesa?.id ?? '')}
            mesas={activas}
            extras={tieneCuentas ? [{ id: 'cuentas', nombre: 'Mis cuentas' }] : []}
          />
        }
        periodo={<span className="text-sm font-medium text-gray-700">Semana {semana.numero_iso} · en curso</span>}
      />

      {/* Cobros en riesgo: de las cuentas de la mesa (el cobro es de la empresa dueña del fee). No es una señal guardada. */}
      <CobrosEnRiesgo
        soloMias={cuentas}
        clientes={mesa ? clientes.filter((c) => c.mesa_id === mesa.id).map((c) => c.empresa_id ?? c.id) : undefined}
      />

      <BloquesWeekly
        semanaId={semana.id}
        mesa={mesa?.id ?? ''}
        bloques={[
          {
            titulo: 'Compromisos',
            contenido: <CompromisosWeekly vencidos={vencidos} semanaId={semana.id} nombre={nombres} escribe={escribe} />,
          },
          {
            titulo: 'Proyectos',
            contenido: (
              <ProyectosWeeklyVista
                key={pedida ?? ''}
                datos={agenda}
                semanaId={semana.id}
                mesaId={mesa?.id ?? null}
                mesaDeCliente={mesaDeCliente}
                nombres={nombres}
                usuarios={activos}
                escribe={escribe}
              />
            ),
          },
          {
            titulo: 'Equipo',
            contenido: (
              <div className="space-y-6">
                <section className="card">
                  <div className="px-4 py-3 border-b border-gray-200 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <div className="font-semibold">3. Equipo: capacidad y riesgo de la semana</div>
                    <ComoSeCalcula>
                      <p>
                        <b>Horas estimadas:</b> lo que cada persona tarda de verdad en una tarea (timesheet de las últimas 12 semanas), en
                        todas sus mesas.
                      </p>
                      <p>
                        <b>Disponibles:</b> lo que registra en una semana fuerte, por los días hábiles que quedan, menos lo que las
                        reuniones de cada día no dejan de su jornada. Sin timesheet suficiente, lo del equipo.
                      </p>
                      <p>Lo que no entra, por fecha, queda en riesgo.</p>
                    </ComoSeCalcula>
                  </div>
                  <PlanSemana
                    key={mesa?.id ?? 'todas'}
                    semanaId={semana.id}
                    mesa={mesa?.id ?? ''}
                    clientes={nombreCliente}
                    owners={ownersDeTarea}
                    usuarios={activos}
                    escribe={escribe}
                  />
                  <div className="overflow-x-auto">
                    <table className="tabla-apilable w-full">
                      <thead className={capacidadRiesgo.length ? '' : 'sr-only'}>
                        <tr>
                          <th className="th">Persona</th>
                          <th className="th text-right">Tareas</th>
                          <th className="th text-right">% total</th>
                          <th className="th text-right">Horas estimadas</th>
                          <th className="th text-right">Disponibles</th>
                        </tr>
                      </thead>
                      <tbody>
                        {capacidadRiesgo.map((c) => {
                          const exceso = enRiesgo(c);
                          return (
                            <Fragment key={c.usuario_id}>
                              <tr>
                                <td className="td ta-titulo">{c.nombre}</td>
                                <td className="td text-right ta-chip" data-label="Tareas">
                                  {c.tareas}
                                </td>
                                <td
                                  className={`td text-right ta-chip ${c.pct_del_total > 30 ? 'text-red-600 font-semibold' : ''}`}
                                  data-label="% del total"
                                >
                                  {c.pct_del_total}%
                                </td>
                                <td
                                  className={`td text-right tabular-nums ${exceso ? 'text-red-600 font-semibold' : ''}`}
                                  data-label="Horas estimadas"
                                >
                                  {c.horas_estimadas !== undefined ? `${Math.round(c.horas_estimadas)} h` : '—'}
                                </td>
                                <td
                                  className="td text-right tabular-nums"
                                  data-label="Disponibles"
                                  title={c.capacidad_base ? BASE_CAPACIDAD[c.capacidad_base] : 'Capacidad declarada'}
                                >
                                  <span>
                                    {c.capacidad_restante !== undefined
                                      ? `${Math.round(c.capacidad_restante)} h`
                                      : `${c.capacidad_semanal} h`}
                                    {!!c.reuniones_restantes && (
                                      <span
                                        className="block text-[11px] text-gray-500"
                                        title="Horas en reuniones los días que quedan, ya descontadas de lo disponible"
                                      >
                                        {Math.round(c.reuniones_restantes)} h en reuniones
                                      </span>
                                    )}
                                  </span>
                                </td>
                              </tr>
                              {!!c.en_riesgo?.length && (
                                <tr className="ta-continua">
                                  <td className="td pt-0 pb-3 ta-bloque" colSpan={5}>
                                    <div className="rounded-md bg-red-50 px-3 py-2 text-xs">
                                      <div className="font-semibold text-red-700">
                                        En riesgo ({c.en_riesgo.length}): no entran en lo que le queda de la semana
                                      </div>
                                      <ul className="mt-1 space-y-0.5 text-gray-700">
                                        {c.en_riesgo.map((t) => (
                                          <li key={t.id}>
                                            {t.titulo} · {nombreCliente[t.cliente_id] ?? ''} · vence el {fecha(t.fecha_entrega)} · ~
                                            {t.horas} h
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                        {capacidadHolgura.length > 0 && (
                          <tr>
                            <td className="td" colSpan={5}>
                              <details>
                                <summary className="cursor-pointer text-sm text-gray-600">
                                  {capacidadRiesgo.length === 0 && finDeSemana
                                    ? `Fin de semana: ya no quedan días hábiles y nadie está en riesgo. Ver las ${capacidadHolgura.length} ${capacidadHolgura.length === 1 ? 'persona' : 'personas'} con tareas`
                                    : `${capacidadHolgura.length} ${capacidadHolgura.length === 1 ? 'persona' : 'personas'} con holgura${capacidadRiesgo.length === 0 ? ': nadie en riesgo esta semana' : ''}`}
                                </summary>
                                <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 text-sm">
                                  {capacidadHolgura.map((c) => (
                                    <li key={c.usuario_id} className="flex justify-between gap-3 tabular-nums">
                                      <span>{c.nombre}</span>
                                      <span className="text-gray-500">
                                        {c.tareas} {c.tareas === 1 ? 'tarea' : 'tareas'}
                                        {c.horas_estimadas !== undefined ? ` · ${Math.round(c.horas_estimadas)} h` : ''}
                                        {c.capacidad_restante !== undefined ? ` de ${Math.round(c.capacidad_restante)} h` : ''}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            </td>
                          </tr>
                        )}
                        {capacidadVista.length === 0 && (
                          <tr>
                            <td className="td text-gray-400" colSpan={5}>
                              Sin tareas esta semana.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {reunionesVista && reunionesVista.length > 0 && (
                    <details className="border-t border-gray-100">
                      <summary className="cursor-pointer px-4 py-2 text-sm text-gray-600">
                        Reuniones y visitas con clientes: {h1(reunionesVista.reduce((t, r) => t + r.horas, 0))}
                        {!cuentas && !!reuniones?.internas && ` · además ${h1(reuniones.internas)} internas`} (ya descontadas)
                      </summary>
                      <ul className="divide-y divide-gray-100 text-sm">
                        {reunionesVista.map((r) => (
                          <li key={r.cliente_id} className="px-4 py-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                            <span className="font-medium">{nombreCliente[r.cliente_id] ?? 'Cliente'}</span>
                            <span className="text-xs text-gray-500">
                              {r.personas.map((p) => `${nombre(p.usuario_id).split(' ')[0]} ${h1(p.horas)}`).join(' · ')}
                            </span>
                            <span className="tabular-nums font-semibold ml-auto">{h1(r.horas)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </section>

                <SenalesWeekly
                  titulo="Otras señales: personas y cuentas"
                  senales={agenda.otras_senales}
                  semanaId={semana.id}
                  mesaId={mesa?.id ?? null}
                  clienteDeTarea={clienteDeTarea}
                  ownersDeTarea={ownersDeTarea}
                  clientes={nombreCliente}
                  ejecutivas={ejecutivaDeCliente}
                  mesaDeCliente={mesaDeCliente}
                  soloCuentasDe={cuentas ? (me.usuario_id ?? null) : null}
                  nombre={nombres}
                  usuarios={activos}
                  yo={me.usuario_id ?? null}
                  escribe={escribe}
                />
              </div>
            ),
          },
        ]}
        lateral={
          <>
            <CausasPendientes
              key={searchParams.mesa ?? ''}
              mesa={mesa?.id ?? ''}
              clientes={nombreCliente}
              misClientes={misClientesIds}
              soloMias={cuentas}
              escribe={escribe}
            />
            <section className="card p-4 space-y-3">
              <div className="font-semibold">Acuerdos de la sesión</div>
              <p className="text-xs text-gray-500">Cada acuerdo lleva responsable y una fecha concreta del calendario.</p>
              {escribe ? (
                <AcuerdoForm
                  semanaId={semana.id}
                  mesaId={mesa?.id ?? null}
                  mesaNombre={mesa?.nombre ?? 'toda la agencia'}
                  usuarios={activos}
                  tareas={reqs
                    .filter((r) => !mesa || clientes.find((c) => c.id === r.cliente_id)?.mesa_id === mesa.id)
                    .map((r) => ({ id: r.id, titulo: r.titulo_interno }))}
                />
              ) : (
                <p className="text-xs text-gray-400">Los acuerdos los registra quien dirige el weekly.</p>
              )}
              <ul className="divide-y divide-gray-100 text-sm">
                {acuerdos.map((a) => (
                  <li key={a.id} className="py-2">
                    <div>{a.descripcion}</div>
                    <div className="text-xs text-gray-500">
                      {nombre(a.responsable_id)} · {fecha(a.fecha_compromiso)} · {a.estado}
                      {a.requerimiento_id && titulos[a.requerimiento_id] ? ` · ${titulos[a.requerimiento_id]}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </>
        }
      />
    </div>
  );
}
