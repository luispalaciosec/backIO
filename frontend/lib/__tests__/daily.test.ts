import { describe, expect, it } from 'vitest';
import { avisaA, delUltimoDaily } from '../daily';

const t = (id: string, daily_fecha: string | null) => ({ id, daily_fecha });

describe('delUltimoDaily', () => {
  it('sin ningún daily anterior no trae nada, aunque haya tareas sin elegir', () => {
    expect(delUltimoDaily([t('a', null), t('b', '2026-12-28')], '2026-12-28')).toEqual({ dia: null, tareas: [] });
  });
  it('trae solo lo del último día anterior al que se arma', () => {
    const r = delUltimoDaily([t('a', '2026-12-22'), t('b', '2026-12-23'), t('c', '2026-12-24'), t('d', null)], '2026-12-24');
    expect(r.dia).toBe('2026-12-23');
    expect(r.tareas.map((x) => x.id)).toEqual(['b']);
  });
});

describe('avisaA', () => {
  it('concuerda en singular, plural y sin dato', () => {
    expect(avisaA(1)).toBe('a 1 persona');
    expect(avisaA(5)).toBe('a las 5 personas');
    expect(avisaA(null)).toBe('a las personas');
  });
});
