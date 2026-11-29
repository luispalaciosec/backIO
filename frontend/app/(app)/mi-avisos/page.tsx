import { AvisosPush } from '@/components/AvisosPush';

/** «Mis avisos»: activar los avisos push de BackIO en cada dispositivo (docs/24). */
export default function MisAvisosPage() {
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold">Mis avisos</h1>
        <p className="text-sm text-gray-500">
          Actívalos en cada dispositivo donde quieras recibirlos: el celular, la computadora o los dos.
        </p>
      </header>
      <AvisosPush />
    </div>
  );
}
