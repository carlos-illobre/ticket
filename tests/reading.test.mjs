import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropRepeatedDiscounts, likelyQuantity, withQuantity } from '../js/reading.js';

const item = (descripcion, cantidad, precio_unitario) => ({ descripcion, cantidad, precio_unitario, importe: cantidad * precio_unitario });
const off = (descripcion, importe) => ({ descripcion, importe });
const PROMO = '| 10% Prueba |';
const base = {
  articulos: [item('Pan', 1, 100), item('Té', 1, 200), item('Sal', 1, 300), item('Torta', 2, 50), item('Torta', 1, 50)],
  descuentos: [off('-2x1 Tortas', -50), off(PROMO, -10), off(PROMO, -20), off(PROMO, -30), off(PROMO, -30), off(PROMO, -30)],
  total: 590,
};

test('saca el resumen que repite los descuentos, y propone la cantidad que cierra', () => {
  const clean = dropRepeatedDiscounts(base);
  assert.deepEqual(clean.descuentos.map(({ importe }) => importe), [-50, -10, -20, -30]);
  const fix = likelyQuantity(clean);
  assert.deepEqual(fix, { index: 3, cantidad: 1 });
  const fixed = withQuantity(clean, fix);
  assert.equal(fixed.articulos[3].importe, 50);
  assert.equal(likelyQuantity(fixed), null);
  assert.equal(base.articulos[3].cantidad, 2);
});

test('no toca lo que ya cierra ni lo dudoso', () => {
  const right = { articulos: [item('Pan', 1, 400)], descuentos: [off(PROMO, -10), off(PROMO, -20), off(PROMO, -30)], total: 340 };
  assert.equal(dropRepeatedDiscounts(right), right);
  const two = { ...right, descuentos: [off(PROMO, -10), off(PROMO, -10)], total: 390 };
  assert.equal(dropRepeatedDiscounts(two), two); // dos iguales pueden ser dos descuentos
  assert.equal(likelyQuantity({ articulos: [item('A', 2, 50), item('B', 3, 50)], total: 200 }), null); // dos candidatos
  assert.equal(likelyQuantity({ articulos: [item('A', 2, 50)], total: 70 }), null);
  assert.equal(likelyQuantity({ articulos: [item('A', 2, 50)], total: null }), null);
});
