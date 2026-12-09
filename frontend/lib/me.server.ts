import type { Rol } from '@backio/shared';
import { apiServer } from './api.server';

export interface Me {
  nombre: string;
  rol: Rol | null;
  usuario_id: string | null;
  /** Mesa elegida por última vez en la barra de mesa y período (migración 57). */
  mesa_preferida: string | null;
}

/** Quién soy (rol) desde el backend; si falla, rol null (se trata como solo lectura). */
export async function meServer(): Promise<Me> {
  try {
    const m = await apiServer<{ nombre: string; rol: Rol | null; usuario_id: string | null; mesa_preferida?: string | null }>(
      '/usuarios/me',
    );
    return { nombre: m.nombre, rol: m.rol, usuario_id: m.usuario_id, mesa_preferida: m.mesa_preferida ?? null };
  } catch {
    return { nombre: '', rol: null, usuario_id: null, mesa_preferida: null };
  }
}

/** Roles que pueden generar/publicar (weekly, daily, proyectos): la definición vive en @backio/shared. */
export { puedeEscribir } from '@backio/shared';
