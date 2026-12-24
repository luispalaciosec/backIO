import { describe, expect, it } from 'vitest';
import { posicionLista } from '../lista_flotante';

const boton = (left: number, top: number) => ({ left, width: 28, top, bottom: top + 28 });

describe('posicionLista', () => {
  it('abre hacia abajo si cabe', () => {
    expect(posicionLista(boton(600, 100), { ancho: 1280, alto: 900 })).toEqual({ x: 614, y: 132, arriba: false, alto: 320 });
  });
  it('sin espacio abajo, abre hacia arriba', () => {
    expect(posicionLista(boton(600, 800), { ancho: 1280, alto: 900 })).toMatchObject({ y: 796, arriba: true, alto: 320 });
  });
  it('en una ventana baja elige el lado con más espacio y no pasa de él', () => {
    expect(posicionLista(boton(600, 100), { ancho: 1280, alto: 400 })).toMatchObject({ arriba: false, alto: 260 });
  });
  it('en el celular no se sale por los lados', () => {
    expect(posicionLista(boton(255, 100), { ancho: 375, alto: 812 }).x).toBe(375 - 128 - 8);
    expect(posicionLista(boton(0, 100), { ancho: 375, alto: 812 }).x).toBe(128 + 8);
  });
});
