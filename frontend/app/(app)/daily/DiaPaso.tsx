import Link from 'next/link';
import { diaLegible } from '@backio/shared';

export interface Dias {
  /** Día hábil anterior, solo si a la mesa le falta su cierre. */
  anterior: string | null;
  hoy: string;
  siguiente: string;
}

/** Qué daily se está mirando. Hoy es lo normal; el anterior solo aparece si quedó sin cierre, y el siguiente se puede dejar listo. */
export function DiaPaso({ dias, dia, mesa }: { dias: Dias; dia: string; mesa: string }) {
  const opciones = [
    ...(dias.anterior ? [{ dia: dias.anterior, texto: `Cerrar el ${diaLegible(dias.anterior)}` }] : []),
    { dia: dias.hoy, texto: 'Hoy' },
    { dia: dias.siguiente, texto: `Preparar el ${diaLegible(dias.siguiente)}` },
  ];
  return (
    <nav aria-label="Día del daily" className="inline-flex max-w-full rounded-md border border-gray-300 overflow-hidden text-sm">
      {opciones.map((o) => (
        <Link
          key={o.dia}
          href={`/daily?mesa=${mesa}${o.dia === dias.hoy ? '' : `&dia=${o.dia}`}`}
          aria-current={o.dia === dia ? 'date' : undefined}
          className={`inline-flex items-center justify-center text-center [text-wrap:balance] px-3 py-1.5 border-l first:border-l-0 border-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50 [@media(pointer:coarse)]:min-h-11 ${
            o.dia === dia ? 'bg-brand text-white font-medium' : 'bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          {o.texto}
        </Link>
      ))}
    </nav>
  );
}
