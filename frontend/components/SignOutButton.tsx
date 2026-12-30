'use client';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { Icono } from '@/components/ui/Icono';

export function SignOutButton({ className, soloIcono = false }: { className: string; soloIcono?: boolean }) {
  const router = useRouter();
  return (
    <button
      type="button"
      title="Salir"
      className={className}
      onClick={async () => {
        await supabaseBrowser().auth.signOut();
        router.replace('/login');
        router.refresh();
      }}
    >
      <Icono nombre="salir" className={soloIcono ? 'w-5 h-5' : 'w-4 h-4'} titulo={soloIcono ? 'Salir' : undefined} />
      {!soloIcono && 'Salir'}
    </button>
  );
}
