import type { MetadataRoute } from 'next';

/** BackIO instalable en el celular (PWA): abre en «Mi día», a pantalla completa, con el ícono de la app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'BackIO · Geeks',
    short_name: 'BackIO',
    description: 'Backlog, rituales y equipo de Geeks Ecuador',
    lang: 'es-EC',
    start_url: '/mi-dia',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: '#0073EA',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Mi día', url: '/mi-dia' },
      { name: 'Daily', url: '/daily' },
      { name: 'Weekly', url: '/weekly' },
    ],
  };
}
