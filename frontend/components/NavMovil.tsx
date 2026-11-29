'use client';
import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Rol } from '@backio/shared';
import { Icono, type NombreIcono } from '@/components/ui/Icono';
import { Sidebar } from '@/components/Sidebar';

const ATAJOS: { href: string; label: string; icon: NombreIcono }[] = [
  { href: '/mi-dia', label: 'Mi día', icon: 'dia' },
  { href: '/daily', label: 'Daily', icon: 'daily' },
  { href: '/weekly', label: 'Weekly', icon: 'weekly' },
  { href: '/backlog', label: 'Backlog', icon: 'backlog' },
];

/**
 * Navegación del celular (menos de 768 px): una barra abajo con lo de todos los días y «Más», que abre el menú completo en
 * un cajón (<dialog> modal: atrapa el foco, se cierra con Esc, tocando afuera o al navegar). En escritorio no se muestra.
 */
export function NavMovil({ email, rol }: { email: string; rol: Rol | null }) {
  const pathname = usePathname();
  const cajon = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    cajon.current?.close();
  }, [pathname]);

  return (
    <>
      <nav
        aria-label="Navegación principal"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="grid grid-cols-5">
          {ATAJOS.map((a) => {
            const activo = pathname === a.href || pathname.startsWith(`${a.href}/`);
            return (
              <li key={a.href}>
                <Link
                  href={a.href}
                  aria-current={activo ? 'page' : undefined}
                  className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${activo ? 'text-brand font-semibold' : 'text-gray-600'}`}
                >
                  <Icono nombre={a.icon} className="w-6 h-6" />
                  {a.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => cajon.current?.showModal()}
              className="w-full flex flex-col items-center gap-0.5 py-2 text-[11px] text-gray-600"
            >
              <Icono nombre="menu" className="w-6 h-6" />
              Más
            </button>
          </li>
        </ul>
      </nav>
      <dialog
        ref={cajon}
        aria-label="Menú"
        onClick={(e) => {
          if (e.target === e.currentTarget) cajon.current?.close();
        }}
        className="md:hidden m-0 ml-auto h-dvh max-h-dvh w-[min(20rem,88vw)] max-w-none p-0 bg-white shadow-xl backdrop:bg-gray-900/40"
      >
        <Sidebar email={email} rol={rol} cajon />
      </dialog>
    </>
  );
}
