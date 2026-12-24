import type { DailyView, Usuario, Mesa, Cliente } from '@backio/shared';
import { DailyPublicar } from './DailyPublicar';
import { ArmarDia } from './ArmarDia';
import { MesaPaso } from './MesaPaso';
import { DiaPaso, type Dias } from './DiaPaso';
import { apiServer } from '@/lib/api.server';
import { meServer, puedeEscribir } from '@/lib/me.server';
import { fecha } from '@/lib/format';
import { EstadoChip } from '@/components/ui/EstadoChip';
import { ZONA, diaLegible, hoyLocal, nombrePersona, MOTIVOS_REPROGRAMACION } from '@backio/shared';
import { USUARIOS_CON_INACTIVOS } from '@/lib/personas';

export const dynamic = 'force-dynamic';

/**
 * Daily: construcción secuencial. 1) mesa → 2) qué se trabaja hoy (solo tareas de la mesa)
 * → 3) tablero de la mesa → 4) apertura/cierre publicado en el board Daily de la mesa.
 * Una sola pantalla, sin scroll, proyectable. El daily no prioriza, desbloquea.
 * El día va en `?dia=` (23/12/2026): el anterior, solo para cerrarlo; hoy; o el siguiente, solo para dejar lista su apertura.
 */
export default async function DailyPage({ searchParams: spP }: { searchParams: Promise<{ mesa?: string; dia?: string }> }) {
  const searchParams = await spP;
  const [{ items: usuarios }, { items: mesas }, { items: clientes }, me] = await Promise.all([
    apiServer<{ items: Usuario[] }>(USUARIOS_CON_INACTIVOS),
    apiServer<{ items: Mesa[] }>('/mesas'),
    apiServer<{ items: Cliente[] }>('/clientes'),
    meServer(),
  ]);
  const activas = mesas.filter((m) => m.activa);
  // «Mis cuentas»: para quien es ejecutiva de algún cliente, sus cuentas de cualquier mesa (solo lectura).
  const misCuentas = !!me.usuario_id && clientes.some((c) => c.ejecutiva_id === me.usuario_id);
  // En qué mesa se produce cada cuenta de la ejecutiva: el selector lo muestra para que publique en la mesa correcta.
  const cuentasPorMesa: Record<string, string[]> = {};
  for (const c of clientes)
    if (c.activo && c.ejecutiva_id === me.usuario_id && c.mesa_id) (cuentasPorMesa[c.mesa_id] ??= []).push(c.nombre);
  const cuentas = misCuentas && searchParams.mesa === 'cuentas';
  const todas = searchParams.mesa === 'todas';
  const mesa =
    !todas && searchParams.mesa && activas.some((m) => m.id === searchParams.mesa)
      ? activas.find((m) => m.id === searchParams.mesa)!
      : null;
  const elegida = !!mesa || todas || cuentas;
  const dias = elegida ? await apiServer<Dias>(`/semanas/daily/dias${mesa ? `?mesa=${mesa.id}` : ''}`) : null;
  const hoy = dias?.hoy ?? hoyLocal();
  // Un día que ya no toca (un enlace viejo) vuelve a hoy.
  const dia = dias && [dias.anterior, dias.siguiente].includes(searchParams.dia ?? '') ? searchParams.dia! : hoy;
  const esHoy = dia === hoy;
  const cuando = esHoy ? 'hoy' : `el ${diaLegible(dia)}`;
  const d = elegida
    ? await apiServer<DailyView>(
        `/semanas/daily?${new URLSearchParams({
          ...(cuentas ? { ejecutiva: me.usuario_id! } : mesa ? { mesa: mesa.id } : {}),
          ...(esHoy ? {} : { dia }),
        })}`,
      )
    : null;
  const nombre = (id?: string) => {
    const u = usuarios.find((x) => x.id === id);
    return u ? nombrePersona(u) : '—';
  };
  const escribe = puedeEscribir(me.rol);
  const mesaNombre = cuentas ? 'Mis cuentas' : (mesa?.nombre ?? 'Toda la agencia');
  // Regla del daily: ninguna tarea entra sin responsable. Se avisa aquí y el backend bloquea la publicación.
  const sinResponsable = d
    ? [
        ...new Map(
          [
            ...d.hoy_se_trabaja,
            ...d.vencen_hoy_o_manana_sin_iniciar,
            ...d.atrasadas_sin_iniciar,
            ...d.bloqueos_nuevos,
            ...d.fechas_cambiadas,
          ]
            .filter((r) => r.owner_agencia.length === 0)
            .map((r) => [r.id, r]),
        ).values(),
      ]
    : [];
  const motivo = (v: string | null) => MOTIVOS_REPROGRAMACION.find((x) => x.valor === v)?.label ?? null;
  const Col = ({ titulo, items, vacio }: { titulo: string; items: DailyView['fechas_cambiadas']; vacio: string }) => (
    <section className="card flex flex-col min-h-0 w-[85%] max-h-[65dvh] shrink-0 snap-start md:w-auto md:max-h-none">
      <div className="px-4 py-3 border-b border-gray-200 font-semibold flex justify-between">
        <span>{titulo}</span>
        <span className="text-gray-400">{items.length}</span>
      </div>
      <ul className="p-3 space-y-2 overflow-auto">
        {items.length === 0 && <li className="text-sm text-gray-400">{vacio}</li>}
        {items.map((r) => (
          <li key={r.id} className="rounded-md border border-gray-200 p-3 text-sm">
            <div className="font-medium">{r.titulo_interno}</div>
            <div className="text-xs text-gray-500 flex justify-between mt-1">
              <span className={r.owner_agencia.length === 0 ? 'text-red-700 font-semibold' : ''}>
                {r.owner_agencia.length === 0 ? '⚠ Sin responsable' : nombre(r.owner_agencia[0])}
              </span>
              <span>{fecha(r.fecha_entrega)}</span>
            </div>
            {r.cambio && (
              <div className="text-xs text-gray-600 mt-1">
                {r.cambio.de ? `${fecha(r.cambio.de)} → ` : ''}
                <b>{fecha(r.cambio.a)}</b> · {motivo(r.cambio.motivo) ?? <em className="text-amber-700">sin motivo</em>}
              </div>
            )}
            <div className="mt-1">
              <EstadoChip estado={r.estado_operativo} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
  // `apilado`: en el celular el contenido va debajo del título, a todo el ancho.
  const Paso = ({ n, titulo, apilado, children }: { n: number; titulo: string; apilado?: boolean; children: React.ReactNode }) => (
    <div className={apilado ? 'flex flex-col gap-3 md:flex-row md:items-center md:gap-2' : 'flex items-center gap-2'}>
      <div className="flex items-center gap-2">
        <span className="h-6 w-6 rounded-full bg-brand text-white text-xs font-bold flex items-center justify-center shrink-0">{n}</span>
        <span className="text-xs uppercase tracking-wide text-gray-500 whitespace-nowrap">{titulo}</span>
      </div>
      {children}
    </div>
  );
  return (
    <div className="md:h-[calc(100vh-3rem)] flex flex-col gap-4">
      <header className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-2xl font-bold">
          Daily ·{' '}
          {new Intl.DateTimeFormat('es-EC', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }).format(
            new Date(`${dia}T12:00:00Z`),
          )}
          {elegida && <span className="text-gray-400 font-normal"> · {mesaNombre}</span>}
        </h1>
        {elegida && (
          <div className="flex items-center gap-5 flex-wrap">
            {dias && <DiaPaso dias={dias} dia={dia} mesa={cuentas ? 'cuentas' : (mesa?.id ?? 'todas')} />}
            <Paso n={1} titulo="Mesa">
              <MesaPaso
                mesas={activas.map((m) => ({ id: m.id, nombre: m.nombre }))}
                mesa={cuentas ? 'cuentas' : (mesa?.id ?? '')}
                todas={todas}
                misCuentas={misCuentas}
                cuentasPorMesa={cuentasPorMesa}
                dia={esHoy ? null : dia}
              />
            </Paso>
            {escribe && dia >= hoy && (
              <Paso n={2} titulo={esHoy ? 'Hoy' : 'Tareas'}>
                <ArmarDia
                  key={`${cuentas ? 'cuentas' : (mesa?.id ?? 'todas')}|${dia}`}
                  soloMisCuentas={cuentas}
                  dia={dia}
                  esHoy={esHoy}
                  mesa={mesa?.id ?? ''}
                  mesaNombre={mesaNombre}
                  seleccionadas={d?.hoy_se_trabaja.length ?? 0}
                  yo={me.usuario_id ?? null}
                />
              </Paso>
            )}
          </div>
        )}
      </header>
      {!elegida && (
        <MesaPaso
          mesas={activas.map((m) => ({ id: m.id, nombre: m.nombre }))}
          mesa=""
          todas={false}
          misCuentas={misCuentas}
          cuentasPorMesa={cuentasPorMesa}
        />
      )}
      {elegida && d && (
        <>
          {sinResponsable.length > 0 && (
            <div className="rounded-md border border-red-300 bg-red-50 text-red-900 px-4 py-3 text-sm flex items-start gap-3">
              <span className="text-lg leading-none">⚠</span>
              <div className="flex-1">
                <div className="font-semibold">
                  {sinResponsable.length === 1
                    ? 'Hay una tarea sin responsable en este daily.'
                    : `Hay ${sinResponsable.length} tareas sin responsable en este daily.`}{' '}
                  No se puede publicar hasta asignar a alguien.
                </div>
                <ul className="mt-1 list-disc pl-5">
                  {sinResponsable.map((r) => (
                    <li key={r.id}>{r.titulo_interno}</li>
                  ))}
                </ul>
              </div>
              <a className="btn-primary text-xs py-1 shrink-0" href={`/backlog${mesa ? `?mesa=${mesa.id}` : ''}`}>
                Asignar en el backlog
              </a>
            </div>
          )}
          {/* Celular: una columna a la vez, se desliza de lado. Escritorio: las cinco en una grilla, como siempre. */}
          <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory -mx-4 px-4 pb-1 md:mx-0 md:px-0 md:pb-0 items-start md:items-stretch md:grid md:grid-cols-5 md:gap-4 md:overflow-visible flex-1 min-h-0">
            <Col
              titulo={esHoy ? '🎯 Hoy se trabaja' : dia < hoy ? '🎯 Se trabajó' : '🎯 Se va a trabajar'}
              items={d.hoy_se_trabaja}
              vacio={`Nadie eligió tareas de ${mesaNombre} para ${cuando}.${esHoy ? ' Usa «Armar el día» o ☀ en el backlog.' : dia > hoy ? ' Usa «Armar el día».' : ''}`}
            />
            <Col
              titulo={esHoy ? 'Vence hoy o mañana sin iniciar' : 'Vence ese día o el siguiente sin iniciar'}
              items={d.vencen_hoy_o_manana_sin_iniciar}
              vacio="Nada vence sin iniciar."
            />
            <Col titulo="⏳ Atrasado sin iniciar" items={d.atrasadas_sin_iniciar} vacio="Nada atrasado sin iniciar." />
            <Col titulo="Bloqueos nuevos (24h)" items={d.bloqueos_nuevos} vacio="Sin bloqueos nuevos." />
            <Col
              titulo={esHoy ? 'Fechas cambiadas desde ayer' : 'Fechas cambiadas desde el día anterior'}
              items={d.fechas_cambiadas}
              vacio="Sin cambios de fecha."
            />
          </div>
          <footer className="card p-3">
            {cuentas ? (
              <span className="text-xs text-gray-400">
                Aquí eliges tus tareas {esHoy ? 'de hoy' : `d${cuando}`} en todas tus mesas. La apertura y el cierre se publican desde el
                daily de cada mesa.
              </span>
            ) : escribe ? (
              <Paso n={dia < hoy ? 2 : 3} titulo={dia < hoy ? 'Cerrar' : 'Publicar'} apilado>
                <DailyPublicar
                  key={`${mesa?.id ?? 'todas'}|${dia}`}
                  dia={dia}
                  hoy={hoy}
                  mesa={mesa?.id ?? ''}
                  mesaNombre={mesaNombre}
                  tieneBoard={!!mesa?.basecamp_board_daily_id}
                />
              </Paso>
            ) : (
              <span className="text-xs text-gray-400">Solo lectura · la apertura y el cierre los publica quien lleva la mesa</span>
            )}
          </footer>
        </>
      )}
    </div>
  );
}
