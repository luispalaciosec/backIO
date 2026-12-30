import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { Sidebar } from '@/components/Sidebar';
import { meServer } from '@/lib/me.server';
import { AvisoBasecamp } from '@/components/AvisoBasecamp';
import { Campana } from '@/components/Campana';
import { NavMovil } from '@/components/NavMovil';
import { AvisosPush } from '@/components/AvisosPush';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { data } = await (await supabaseServer()).auth.getUser();
  if (!data.user) redirect('/login');
  const me = await meServer();
  return (
    <div className="min-h-screen flex">
      {/* En el celular el menú lateral se cambia por la barra de abajo (NavMovil); en escritorio queda igual. */}
      {/* Fijo y del alto de la ventana: si se estira con la página, al bajar las opciones quedan arriba y se ve en blanco. */}
      <div className="hidden md:flex sticky top-0 h-dvh self-start shrink-0">
        <Sidebar email={data.user.email ?? ''} rol={me.rol} />
      </div>
      {/* pr-16: espacio para la campana fija de arriba a la derecha; sin él tapaba los botones de cada pantalla.
          En el celular: arriba, espacio para la campana; abajo, para la barra de navegación. */}
      <main className="flex-1 min-w-0 px-4 pt-14 pb-24 md:p-6 md:pr-16">
        <Campana />
        <AvisoBasecamp />
        {/* Invitación a activar los avisos push en este dispositivo; desaparece al activarlos o con «Ahora no». */}
        <div className="mb-4 empty:hidden">
          <AvisosPush compacto />
        </div>
        {children}
      </main>
      <NavMovil email={data.user.email ?? ''} rol={me.rol} />
    </div>
  );
}
