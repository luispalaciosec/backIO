import { describe, expect, it } from 'vitest';
import { FERIADOS } from '../routes/v1/feriados';

describe('lista de feriados', () => {
  it('ordena y quita repetidos', () => {
    expect(FERIADOS.parse({ feriados: ['2027-01-01', '2026-12-25', '2027-01-01'] })).toEqual({ feriados: ['2026-12-25', '2027-01-01'] });
  });
  it('rechaza fechas que no existen, otros formatos y más de 60', () => {
    expect(FERIADOS.safeParse({ feriados: ['2026-02-30'] }).success).toBe(false);
    expect(FERIADOS.safeParse({ feriados: ['25/12/2026'] }).success).toBe(false);
    const muchos = Array.from({ length: 61 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
    expect(FERIADOS.safeParse({ feriados: muchos }).success).toBe(false);
  });
});
