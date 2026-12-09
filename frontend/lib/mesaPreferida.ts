'use client';
/**
 * Mesa preferida de la persona (migración 57): la última que eligió en la barra de mesa y período. Vive en su perfil, no
 * en el navegador, así que también se respeta en el celular. Null = toda la agencia.
 */
import { api } from './api';

let pedido: Promise<string | null> | null = null;

/** Una sola consulta por carga de página, compartida entre pantallas y componentes. */
export function leerMesaPreferida(): Promise<string | null> {
  pedido ??= api<{ mesa_preferida?: string | null }>('/usuarios/me')
    .then((m) => m.mesa_preferida ?? null)
    .catch(() => null);
  return pedido;
}

/** Guarda la elección sin bloquear la pantalla: si falla, la mesa se sigue viendo y solo no se recuerda. */
export function guardarMesaPreferida(mesaId: string | null): void {
  pedido = Promise.resolve(mesaId);
  void api('/usuarios/me/mesa', { method: 'PUT', json: { mesa_id: mesaId } }).catch(() => undefined);
}
