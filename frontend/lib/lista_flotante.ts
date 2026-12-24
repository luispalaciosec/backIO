const ANCHO = 256;
const ALTO = 320;
const MARGEN = 8;

export interface PosicionLista {
  /** Centro horizontal de la lista. */
  x: number;
  /** Borde pegado al botón: el superior si abre hacia abajo, el inferior si abre hacia arriba. */
  y: number;
  arriba: boolean;
  /** Alto máximo que cabe de ese lado. */
  alto: number;
}

/** Dónde abrir una lista de 256 px junto a su botón: hacia el lado con más espacio y sin salirse de la pantalla. */
export function posicionLista(
  boton: { left: number; width: number; top: number; bottom: number },
  ventana: { ancho: number; alto: number },
): PosicionLista {
  const abajo = ventana.alto - boton.bottom;
  const arriba = abajo < ALTO && boton.top > abajo;
  const borde = ANCHO / 2 + MARGEN;
  return {
    x: Math.max(borde, Math.min(boton.left + boton.width / 2, ventana.ancho - borde)),
    y: arriba ? boton.top - 4 : boton.bottom + 4,
    arriba,
    alto: Math.min(ALTO, (arriba ? boton.top : abajo) - 12),
  };
}
