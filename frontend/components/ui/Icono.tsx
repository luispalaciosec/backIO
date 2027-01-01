/**
 * Íconos de BackIO: un solo set dibujado en SVG (24 × 24, trazo de 1,75, puntas redondeadas, color del texto).
 * Reemplaza los glifos y emojis sueltos que había en el menú y en los botones.
 */
const TRAZOS = {
  dia: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  tablero: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  daily: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
  weekly: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2M14 17h2',
  evolutivo: 'M4 19h16M5 15l4-4 3 3 7-7M15 7h4v4',
  backlog: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  clientes: 'M4 20V8l8-4 8 4v12M9 20v-5h6v5M8 11h.01M12 11h.01M16 11h.01',
  proyectos: 'M3 7h7l2 2h9v10H3zM3 7V5h6l2 2',
  entradas: 'M4 13h4l2 3h4l2-3h4M4 13l3-8h10l3 8v6H4z',
  personas: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 3 6',
  kpis: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 12h.01',
  diaADia: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  informe: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  canal: 'M5 20V10M10 20V4M15 20v-7M20 20v-11',
  estatus: 'M7 4h10v17H7zM10 2h4v4h-4zM10 11h5M10 15h5',
  rentabilidad:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2',
  mesas: 'M3 5h18v14H3zM3 10h18M9 10v9',
  usuarios: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  plantillas: 'M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z',
  piezas: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5',
  recurrencias: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  integraciones: 'M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4',
  llave: 'M15 9a4 4 0 1 0-3.5 4L4 20.5V22h3v-2h2v-2h2l1.5-1.5A4 4 0 0 0 15 9ZM16 8h.01',
  servicios: 'M3 12h4l3-7 4 14 3-7h4',
  auditoria: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  mantenimiento: 'M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5L15 12l-3-3z',
  descargar: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  ia: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z',
  basecamp: 'M3 18c3-6 6-9 9-9s6 3 9 9M3 18h18',
  calendario: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  mas: 'M12 5v14M5 12h14',
  telefono: 'M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3Z',
  cobro: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  alerta: 'M12 4 2.8 20h18.4zM12 10v4.5M12 17.2h.01',
  correo: 'M3 6h18v12H3zM3.5 7l8.5 6 8.5-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  campana: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9M10 20.5a2 2 0 0 0 4 0',
  salir: 'M14 4H5v16h9M10 12h10M16 8l4 4-4 4',
  flecha: 'M9 6l6 6-6 6',
  expandir: 'M13 6l6 6-6 6M5 6l6 6-6 6',
  contraer: 'M11 6l-6 6 6 6M19 6l-6 6 6 6',
} as const;

export type NombreIcono = keyof typeof TRAZOS;

export function Icono({ nombre, className = 'w-5 h-5', titulo }: { nombre: NombreIcono; className?: string; titulo?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden={titulo ? undefined : true}
      role={titulo ? 'img' : undefined}
    >
      {titulo && <title>{titulo}</title>}
      <path d={TRAZOS[nombre]} />
    </svg>
  );
}
