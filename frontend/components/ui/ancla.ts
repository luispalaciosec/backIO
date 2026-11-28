import type { CSSProperties } from 'react';

/** Une un botón con su popover por anchor positioning (clase `anclado` en globals.css). `id` sale de useId(). */
export function ancla(id: string): { boton: CSSProperties; panel: CSSProperties } {
  const nombre = `--ancla-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return { boton: { anchorName: nombre } as CSSProperties, panel: { positionAnchor: nombre } as CSSProperties };
}
