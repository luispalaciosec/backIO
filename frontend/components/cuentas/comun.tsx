import type { ColorCuenta, Contacto } from '@backio/shared';
import { Icono } from '@/components/ui/Icono';

/** Color de fondo, borde y texto de cada estado. El color nunca va solo: siempre lo acompaña una palabra. */
export const TONO: Record<ColorCuenta, { punto: string; caja: string; texto: string; aro: string }> = {
  verde: {
    punto: '#0B7A3B',
    caja: 'bg-green-50 border-green-200',
    texto: 'text-green-800',
    aro: 'border-[#0B7A3B] bg-green-50 text-green-900',
  },
  amarillo: {
    punto: '#D97706',
    caja: 'bg-amber-50 border-amber-300',
    texto: 'text-amber-800',
    aro: 'border-amber-500 bg-amber-50 text-amber-900',
  },
  rojo: { punto: '#DC2626', caja: 'bg-red-50 border-red-200', texto: 'text-red-700', aro: 'border-red-600 bg-red-50 text-red-800' },
  gris: { punto: '#98A2B3', caja: 'bg-gray-50 border-gray-200', texto: 'text-gray-600', aro: 'border-gray-400 bg-gray-50 text-gray-700' },
};

export function Luz({ color, texto }: { color: ColorCuenta; texto: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm ${TONO[color].texto}`}>
      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: TONO[color].punto }} aria-hidden />
      {texto}
    </span>
  );
}

export const TEXTO_SEMAFORO: Record<'entregables' | 'facturas' | 'pagos', Record<ColorCuenta, string>> = {
  entregables: { verde: 'Al día', amarillo: 'En observación', rojo: 'En riesgo', gris: 'Sin datos' },
  facturas: { verde: 'Al día', amarillo: 'Falta un paso', rojo: 'En riesgo', gris: 'Sin facturas' },
  pagos: { verde: 'Al día', amarillo: 'Por vencer', rojo: 'En riesgo', gris: 'Sin datos' },
};

/** Número para tel: y WhatsApp. Los celulares de Ecuador (09…) se pasan a formato internacional. */
export function numeros(telefono: string): { tel: string; whatsapp: string | null } {
  const limpio = telefono.replace(/[^\d+]/g, '');
  const movil = /^09\d{8}$/.exec(limpio) ? `593${limpio.slice(1)}` : /^\+?(5939\d{8})$/.exec(limpio)?.[1];
  return { tel: limpio, whatsapp: movil ?? null };
}

/** A quién llamar, con los accesos para hacerlo ya. */
export function Llamar({ c }: { c: Contacto }) {
  const n = c.telefono ? numeros(c.telefono) : null;
  const enlace = 'font-semibold underline underline-offset-2 hover:no-underline';
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <Icono nombre="telefono" className="w-4 h-4" />
      <span>
        {c.nombre}
        {c.cargo ? `, ${c.cargo}` : ''}
      </span>
      {n?.tel && (
        <a className={enlace} href={`tel:${n.tel}`}>
          {c.telefono}
        </a>
      )}
      {n?.whatsapp && (
        <a className={enlace} href={`https://wa.me/${n.whatsapp}`} target="_blank" rel="noreferrer">
          WhatsApp
        </a>
      )}
      {c.correo && (
        <a className={`${enlace} break-all`} href={`mailto:${c.correo}`}>
          {n ? 'Correo' : c.correo}
        </a>
      )}
    </span>
  );
}

const exacto = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' });
export const montoExacto = (n: number) => exacto.format(n);
