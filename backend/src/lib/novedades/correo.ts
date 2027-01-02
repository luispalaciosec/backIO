/** El correo de novedades (docs/26). Sale a nombre de la ejecutiva, se lee completo sin abrir nada y lleva los dos logos. */
import { SECCIONES, SECCION_LABEL, ZONA, type ContenidoNovedad, type SeccionNovedad } from '@backio/shared';
import { esc } from '../notificaciones/email';

const largo = new Intl.DateTimeFormat('es-EC', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' });
const corto = new Intl.DateTimeFormat('es-EC', { timeZone: ZONA, day: 'numeric', month: 'long' });
const dia = (d: string, f = corto) => f.format(new Date(`${d}T12:00:00-05:00`)).replace(', ', ' ');

export interface CorreoNovedades {
  asunto: string;
  saludo: string;
  contenido: ContenidoNovedad;
  empresa: { nombre: string; logo_url: string | null };
  firma: string;
  /** Dirección pública de BackIO, para el logo de Geeks. */
  base: string;
}

const detalle = (s: SeccionNovedad, f: string | null): string =>
  !f
    ? ''
    : s === 'entregamos'
      ? `Listo el ${dia(f)}`
      : s === 'estamos'
        ? `Previsto para el ${dia(f)}`
        : `Pendiente desde el ${dia(f, largo)}`;
/** Primero lo que se pide: es lo único que el cliente tiene que hacer. */
const ORDEN: SeccionNovedad[] = ['necesitamos', ...SECCIONES.filter((s) => s !== 'necesitamos')];
const secciones = (c: ContenidoNovedad) =>
  ORDEN.map((s) => ({ s, titulo: SECCION_LABEL[s], lineas: c.lineas.filter((l) => l.seccion === s) })).filter((x) => x.lineas.length);

/** La noticia, si la IA no propuso asunto. */
export function asuntoPorDefecto(c: ContenidoNovedad): string {
  const primera = (s: SeccionNovedad) => c.lineas.find((l) => l.seccion === s)?.frase;
  const listo = primera('entregamos');
  const pide = primera('necesitamos');
  const avanza = primera('estamos');
  const asunto = listo ? `Entregamos: ${listo}` : pide ? `Necesitamos de ti: ${pide}` : avanza ? `Avanzamos en: ${avanza}` : '';
  // Sin cortar una palabra por la mitad.
  return asunto.length <= 120 ? asunto : `${asunto.slice(0, 119).replace(/\s+\S*$/, '')}…`;
}

export function htmlNovedades(c: CorreoNovedades, url: string): string {
  const varios = new Set(c.contenido.lineas.map((l) => l.proyecto_id)).size > 1;
  const cliente = c.empresa.logo_url
    ? `<img src="${esc(c.empresa.logo_url)}" alt="${esc(c.empresa.nombre)}" height="52" style="display:block;height:52px;width:auto;max-width:200px;border:0;font-size:19px;font-weight:700;color:#14213A">`
    : `<span style="font-size:21px;font-weight:700;color:#14213A">${esc(c.empresa.nombre)}</span>`;
  const bloque = (x: ReturnType<typeof secciones>[number]) => {
    const pide = x.s === 'necesitamos';
    const [titulo, texto, suave, linea] = pide
      ? ['#6B4200', '#4A2E00', '#6B4200', '#F0D9A8']
      : ['#14213A', '#14213A', '#52607A', '#DCE3EE'];
    const filas = x.lineas.map((l, i) => {
      const sub = [varios ? l.proyecto : '', detalle(l.seccion, l.fecha)].filter(Boolean).join(' · ');
      return `<tr><td style="padding:10px 0;${i ? `border-top:1px solid ${linea}` : ''}"><div style="font-size:16px;line-height:1.45;color:${texto}">${esc(l.frase)}</div>${sub ? `<div style="font-size:14px;line-height:1.45;color:${suave};margin-top:2px">${esc(sub)}</div>` : ''}</td></tr>`;
    });
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px${pide ? ';background:#FFF1D6;border-radius:10px' : ''}"><tr><td style="${pide ? 'padding:16px 18px 8px' : ''}"><h2 style="margin:0 0 4px;font-size:18px;line-height:1.3;color:${titulo}">${esc(x.titulo)}</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas.join('')}</table></td></tr></table>`;
  };
  const p = (t: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#14213A">${esc(t).replace(/\n/g, '<br>')}</p>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#FFFFFF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px"><tr><td valign="middle">${cliente}</td><td align="right" valign="middle"><img src="${esc(c.base)}/geeks-logo.png" alt="Geeks" width="35" height="42" style="display:inline-block;border:0;border-radius:6px;font-size:14px;color:#52607A"></td></tr></table>
${p(c.saludo)}${c.contenido.nota ? p(c.contenido.nota) : ''}
${secciones(c.contenido).map(bloque).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 26px"><tr><td style="border-radius:8px;background:#0061C6"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none">Ver todo</a></td></tr></table>
<p style="margin:0 0 26px;font-size:16px;line-height:1.55;color:#14213A">${esc(c.firma)}<br><span style="color:#52607A">Soy tu ejecutiva en Geeks. Si respondes este correo, me llega a mí.</span></p>
<p style="margin:0;padding-top:14px;border-top:1px solid #DCE3EE;font-size:13px;line-height:1.5;color:#52607A">El enlace es solo para ti. <a href="${esc(url)}?baja=1" style="color:#52607A">Prefiero no recibirlo</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

export function textoNovedades(c: CorreoNovedades, url: string): string {
  return [
    c.saludo,
    ...(c.contenido.nota ? [c.contenido.nota] : []),
    ...secciones(c.contenido).map((x) =>
      [
        x.titulo.toUpperCase(),
        ...x.lineas.map((l) => `- ${l.frase} (${[l.proyecto, detalle(l.seccion, l.fecha)].filter(Boolean).join(', ')})`),
      ].join('\n'),
    ),
    `Ver todo: ${url}`,
    `${c.firma}\nSoy tu ejecutiva en Geeks. Si respondes este correo, me llega a mí.`,
    `Prefiero no recibirlo: ${url}?baja=1`,
  ].join('\n\n');
}
