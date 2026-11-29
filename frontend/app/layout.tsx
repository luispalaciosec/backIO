import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import './globals.css';

export const metadata: Metadata = {
  title: 'BackIO · Geeks',
  description: 'Sistema operativo de backlog · Geeks Ecuador',
  robots: { index: false, follow: false },
  // Instalable en el celular (app/manifest.ts). En iPhone: ícono propio y sin barra de Safari al abrir desde el inicio.
  appleWebApp: { capable: true, title: 'BackIO', statusBarStyle: 'default' },
  icons: { icon: '/backio-icon.svg', apple: '/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0073EA',
};

/** Render por petición: el nonce de la CSP (middleware) cambia en cada respuesta y Next lo aplica a sus scripts. */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
