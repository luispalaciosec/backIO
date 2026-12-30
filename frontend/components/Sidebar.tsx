'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { puedeEscribir, type Rol } from '@backio/shared';
import { SignOutButton } from '@/components/SignOutButton';
import { Icono, type NombreIcono } from '@/components/ui/Icono';

type Hoja = { href: string; label: string; icon: NombreIcono };
type Grupo = { id: string; label: string; icon: NombreIcono; items: Hoja[] };

/**
 * Menú por uso: arriba lo de todos los días (Mi día, Dashboard, Daily, Weekly); después Trabajo, Análisis e Informes;
 * Admin al final. Cada concepto vive en un solo lugar (revisión de diseño del 28/11/2026).
 */
const PRINCIPALES: Hoja[] = [
  { href: '/mi-dia', label: 'Mi día', icon: 'dia' },
  { href: '/dashboard', label: 'Dashboard', icon: 'tablero' },
  { href: '/daily', label: 'Daily', icon: 'daily' },
  { href: '/weekly', label: 'Weekly', icon: 'weekly' },
];
const GRUPOS: Grupo[] = [
  {
    id: 'trabajo',
    label: 'Trabajo',
    icon: 'backlog',
    items: [
      { href: '/backlog', label: 'Backlog', icon: 'backlog' },
      { href: '/clientes', label: 'Clientes', icon: 'clientes' },
      { href: '/cuentas', label: 'Cuentas al día', icon: 'cobro' },
      { href: '/proyectos', label: 'Proyectos', icon: 'proyectos' },
      { href: '/huerfanos', label: 'Entradas Basecamp', icon: 'entradas' },
    ],
  },
  {
    id: 'analisis',
    label: 'Análisis',
    icon: 'evolutivo',
    items: [
      { href: '/personas', label: 'Personas', icon: 'personas' },
      { href: '/kpis', label: 'KPIs', icon: 'kpis' },
      { href: '/dia-a-dia', label: 'Día a día', icon: 'diaADia' },
      { href: '/evolutivo', label: 'Evolutivo', icon: 'evolutivo' },
      // Solo gerencia y admin (sueldos y fees, migración 41).
      { href: '/rentabilidad', label: 'Rentabilidad', icon: 'rentabilidad' },
    ],
  },
  {
    id: 'informes',
    label: 'Informes',
    icon: 'informe',
    items: [
      { href: '/informes', label: 'Informes mensuales', icon: 'informe' },
      { href: '/informes/canal', label: 'Informe por canal', icon: 'canal' },
      { href: '/informes/estatus', label: 'Estatus por cliente', icon: 'estatus' },
    ],
  },
];
const ADMIN_GRUPOS: Grupo[] = [
  {
    id: 'cuentas',
    label: 'Cuentas y equipo',
    icon: 'clientes',
    items: [
      { href: '/admin/clientes', label: 'Configurar clientes', icon: 'clientes' },
      { href: '/admin/mesas', label: 'Mesas', icon: 'mesas' },
      { href: '/admin/usuarios', label: 'Usuarios', icon: 'usuarios' },
    ],
  },
  {
    id: 'catalogo',
    label: 'Catálogo',
    icon: 'plantillas',
    items: [
      { href: '/admin/plantillas', label: 'Plantillas', icon: 'plantillas' },
      { href: '/admin/tipos-pieza', label: 'Tipos de pieza', icon: 'piezas' },
      { href: '/admin/recurrencias', label: 'Recurrencias', icon: 'recurrencias' },
      { href: '/admin/kpis', label: 'Definir KPIs', icon: 'kpis' },
    ],
  },
  {
    id: 'sistema',
    label: 'Sistema',
    icon: 'integraciones',
    items: [
      { href: '/admin/integraciones', label: 'Integraciones', icon: 'integraciones' },
      { href: '/admin/api-keys', label: 'API keys', icon: 'llave' },
      { href: '/admin/avisos', label: 'Avisos push', icon: 'campana' },
      { href: '/admin/feriados', label: 'Feriados', icon: 'calendario' },
      { href: '/admin/servicios', label: 'Servicios', icon: 'servicios' },
      { href: '/admin/auditoria', label: 'Auditoría', icon: 'auditoria' },
      { href: '/admin/mantenimiento', label: 'Mantenimiento', icon: 'mantenimiento' },
    ],
  },
];
/** Accesos personales del pie del menú. */
const CUENTA: (Hoja & { titulo: string })[] = [
  {
    href: '/mi-basecamp',
    label: 'Mi Basecamp',
    icon: 'basecamp',
    titulo: 'Mi Basecamp: lo que haces aquí sale a tu nombre en Basecamp',
  },
  { href: '/mi-avisos', label: 'Mis avisos', icon: 'campana', titulo: 'Mis avisos: recíbelos en el celular o la computadora' },
  { href: '/mi-google', label: 'Mi Calendar', icon: 'calendario', titulo: 'Mi Google Calendar: tus reuniones cuentan como trabajo' },
];
const CASILLA =
  'flex items-center gap-2 min-w-0 rounded-md px-2 py-1.5 text-xs [@media(pointer:coarse)]:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50';
const KEY_ABIERTOS = 'backio:sidebar:abiertos'; // preferencia de UI
const KEY = 'backio:sidebar:colapsado'; // preferencia de UI, no dato de negocio

/** `cajon`: el menú completo dentro del cajón del celular (NavMovil): siempre expandido y sin el botón de ocultar. */
export function Sidebar({ email, rol, cajon = false }: { email: string; rol: Rol | null; cajon?: boolean }) {
  const esAdmin = rol === 'admin';
  const escribe = puedeEscribir(rol);
  const veRentabilidad = rol === 'admin' || rol === 'gerencia';
  const [colapsadoGuardado, setColapsado] = useState(false);
  const colapsado = !cajon && colapsadoGuardado;
  const pathname = usePathname();
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setColapsado(localStorage.getItem(KEY) === '1');
      const a = JSON.parse(localStorage.getItem(KEY_ABIERTOS) ?? '[]') as string[];
      setAbiertos(new Set(a));
    } catch {
      /* ignore */
    }
  }, []);
  // El grupo de la página actual siempre queda abierto.
  const grupoActual = [...GRUPOS, ...ADMIN_GRUPOS].find((g) =>
    g.items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`)),
  )?.id;
  const toggleGrupo = (id: string) =>
    setAbiertos((s0) => {
      const n = new Set(s0);
      n.has(id) ? n.delete(id) : n.add(id);
      try {
        localStorage.setItem(KEY_ABIERTOS, JSON.stringify([...n]));
      } catch {
        /* ignore */
      }
      return n;
    });
  const toggle = () =>
    setColapsado((c) => {
      try {
        localStorage.setItem(KEY, c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });

  const Item = ({ href, label, icon, sub = false }: { href: string; label: string; icon: NombreIcono; sub?: boolean }) => {
    const activo =
      pathname === href || (href !== '/informes' && pathname.startsWith(`${href}/`)) || (href === '/informes' && pathname === '/informes');
    return (
      <Link
        href={href}
        title={label}
        className={`flex items-center gap-3 rounded-md py-1.5 text-sm ${activo ? 'bg-brand/10 text-brand font-medium' : 'text-gray-700 hover:bg-gray-100'} ${colapsado ? 'justify-center px-0' : sub ? 'pl-9 pr-3' : 'px-3'}`}
      >
        {(colapsado || !sub) && <Icono nombre={icon} />}
        {!colapsado && <span>{label}</span>}
      </Link>
    );
  };
  const GrupoNav = ({ g }: { g: Grupo }) => {
    const abierto = colapsado ? false : abiertos.has(g.id) || grupoActual === g.id;
    const activoDentro = grupoActual === g.id;
    if (colapsado)
      return (
        <>
          {g.items.map((i) => (
            <Item key={i.href} {...i} />
          ))}
        </>
      );
    return (
      <div>
        <button
          type="button"
          onClick={() => toggleGrupo(g.id)}
          className={`w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium ${activoDentro ? 'text-brand' : 'text-gray-800 hover:bg-gray-100'}`}
        >
          <Icono nombre={g.icon} />
          <span className="flex-1 text-left">{g.label}</span>
          <Icono
            nombre="flecha"
            className={`w-4 h-4 text-gray-400 transition-transform motion-reduce:transition-none ${abierto ? 'rotate-90' : ''}`}
          />
        </button>
        {abierto && (
          <div className="space-y-0.5 mt-0.5">
            {g.items.map((i) => (
              <Item key={i.href} {...i} sub />
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`${cajon ? 'w-full h-full' : `${colapsado ? 'w-16' : 'w-60'} border-r border-gray-200 transition-[width] duration-200`} shrink-0 bg-white flex flex-col`}
    >
      <div className={`flex items-center gap-3 border-b border-gray-200 ${colapsado ? 'justify-center px-2 py-3' : 'px-4 py-3'}`}>
        <Link href="/backlog" className="flex items-center gap-3 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/backio-icon.svg" alt="BackIO" width={36} height={36} className="rounded-lg shrink-0" />
          {!colapsado && (
            <div className="min-w-0">
              <div className="text-lg font-bold tracking-tight leading-tight">BackIO</div>
              <div className="text-xs text-gray-500 truncate">Geeks Ecuador</div>
            </div>
          )}
        </Link>
      </div>
      <nav className="flex-1 min-h-0 p-2 space-y-1 overflow-y-auto overscroll-contain">
        {PRINCIPALES.map((i) => (
          <Item key={i.href} {...i} />
        ))}
        <div className="h-2" aria-hidden />
        {/* KPIs: gestión ve el tablero; un colaborador ve «Mis KPIs» (solo lo suyo, lo acota el backend). */}
        {GRUPOS.map((g0) => ({ ...g0, items: g0.items.filter((i) => veRentabilidad || i.href !== '/rentabilidad') })).map((g) => (
          <GrupoNav
            key={g.id}
            g={
              escribe
                ? g
                : {
                    ...g,
                    items: g.items
                      .filter((i) => !['/evolutivo', '/personas', '/clientes', '/cuentas'].includes(i.href))
                      .map((i) => (i.href === '/kpis' ? { ...i, label: 'Mis KPIs' } : i)),
                  }
            }
          />
        ))}
        {esAdmin && (
          <div
            className={`pt-3 mt-3 border-t border-gray-100 text-[10px] uppercase tracking-wide text-gray-400 ${colapsado ? 'text-center' : 'px-3'}`}
          >
            {colapsado ? '•' : 'Admin'}
          </div>
        )}
        {esAdmin && ADMIN_GRUPOS.map((g) => <GrupoNav key={g.id} g={g} />)}
        {escribe && (
          <Link href="/proyectos/nuevo" title="Nuevo proyecto" className={`btn-primary w-full mt-4 ${colapsado ? 'px-0' : ''}`}>
            {colapsado ? <Icono nombre="mas" titulo="Nuevo proyecto" /> : '+ Nuevo proyecto'}
          </Link>
        )}
        {escribe && !colapsado && (
          <Link href="/proyectos/importar" className="btn-ghost w-full text-xs">
            Importar CSV
          </Link>
        )}
      </nav>
      {/* Pie: cada acceso en su casilla (dos por fila); en una sola fila no cabían en 240 px y se montaban sobre la página. */}
      <div
        className={`shrink-0 p-2 border-t border-gray-200 text-xs text-gray-500 space-y-1 ${cajon ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : ''}`}
      >
        <div className={colapsado ? 'flex flex-col gap-1' : 'grid grid-cols-[auto_1fr] gap-1'}>
          {CUENTA.map((c) => (
            <Link
              key={c.href}
              href={c.href}
              title={c.titulo}
              aria-current={pathname === c.href ? 'page' : undefined}
              className={`${CASILLA} ${colapsado ? 'justify-center' : ''} ${pathname === c.href ? 'bg-brand/10 text-brand font-medium' : 'text-gray-700 hover:bg-gray-100'}`}
            >
              <Icono nombre={c.icon} className={colapsado ? 'w-5 h-5' : 'w-4 h-4'} titulo={colapsado ? c.label : undefined} />
              {!colapsado && <span className="truncate">{c.label}</span>}
            </Link>
          ))}
          <SignOutButton
            soloIcono={colapsado}
            className={`${CASILLA} text-gray-700 hover:bg-gray-100 ${colapsado ? 'justify-center' : ''}`}
          />
        </div>
        <div className={`flex items-center gap-2 ${colapsado ? 'justify-center' : 'pl-2'}`}>
          {!colapsado && (
            <span className="truncate flex-1 min-w-0" title={rol ? `${email} · Rol: ${rol}` : email}>
              {email}
            </span>
          )}
          {!cajon && (
            <button
              type="button"
              onClick={toggle}
              className={`${CASILLA} shrink-0 text-gray-700 hover:bg-gray-100`}
              title={colapsado ? 'Expandir panel' : 'Ocultar panel'}
              aria-label={colapsado ? 'Expandir panel' : 'Ocultar panel'}
            >
              <Icono nombre={colapsado ? 'expandir' : 'contraer'} className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
