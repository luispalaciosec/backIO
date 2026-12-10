import { describe, expect, it } from 'vitest';
import {
  AVISO_TRAS_MS,
  ENTRE_REINICIOS_MS,
  MAX_REINICIOS,
  REINICIO_TRAS_MS,
  decidir,
  estadoInicial,
  minutos,
  refProyecto,
} from './guardia_base';

const MIN = 60_000;
const T0 = 1_000_000_000_000;

/** Simula minuto a minuto una caída de `durMin` minutos y devuelve las acciones con su minuto. */
function simular(durMin: number, puede = true, volverEn?: number) {
  let e = estadoInicial();
  const log: string[] = [];
  for (let m = 0; m <= durMin; m++) {
    const caida = volverEn !== undefined && m >= volverEn ? 0 : T0;
    const r = decidir(e, caida, T0 + m * MIN, puede);
    e = r.estado;
    for (const a of r.acciones) log.push(`${m}:${a}`);
  }
  return log;
}

describe('guardia de la base', () => {
  it('con la base sana no hace nada', () => {
    const r = decidir(estadoInicial(), 0, T0, true);
    expect(r.acciones).toEqual([]);
  });

  it('una caída corta (menos de 5 min) no avisa ni al volver', () => {
    expect(simular(10, true, 4)).toEqual([]);
  });

  it('avisa a los 5 min, reinicia a los 10, reintenta cada 20 hasta 3 y después pide ayuda una sola vez', () => {
    expect(AVISO_TRAS_MS).toBe(5 * MIN);
    expect(REINICIO_TRAS_MS).toBe(10 * MIN);
    expect(ENTRE_REINICIOS_MS).toBe(20 * MIN);
    expect(MAX_REINICIOS).toBe(3);
    expect(simular(180)).toEqual(['5:avisar_caida', '10:reiniciar', '30:reiniciar', '50:reiniciar', '70:avisar_sin_recuperar']);
  });

  it('al volver avisa la duración', () => {
    const log = simular(20, true, 15);
    expect(log).toEqual(['5:avisar_caida', '10:reiniciar', '15:avisar_vuelta']);
    let e = estadoInicial();
    e = decidir(e, T0, T0 + 6 * MIN, true).estado;
    const r = decidir(e, 0, T0 + 15 * MIN, true);
    expect(r.acciones).toEqual(['avisar_vuelta']);
    expect(r.duracionMs).toBe(15 * MIN);
  });

  it('sin token solo avisa, y a la hora recuerda que hace falta una persona', () => {
    expect(simular(120, false)).toEqual(['5:avisar_caida', '60:avisar_sin_recuperar']);
  });

  it('una caída nueva empieza de cero', () => {
    let e = estadoInicial();
    for (let m = 0; m <= 12; m++) e = decidir(e, T0, T0 + m * MIN, true).estado;
    e = decidir(e, 0, T0 + 13 * MIN, true).estado;
    const T1 = T0 + 100 * MIN;
    const r = decidir(e, T1, T1 + 5 * MIN, true);
    expect(r.acciones).toEqual(['avisar_caida']);
  });

  it('saca el ref del proyecto y escribe la duración', () => {
    expect(refProyecto('https://abcxyz.supabase.co')).toBe('abcxyz');
    expect(refProyecto('http://localhost:54321')).toBeNull();
    expect(minutos(7 * MIN)).toBe('7 min');
    expect(minutos(135 * MIN)).toBe('2 h 15 min');
  });
});
