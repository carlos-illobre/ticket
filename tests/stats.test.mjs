// node --test tests/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as stats from '../js/stats.js';

const item = (fecha, producto, cantidad, precio_unitario, extra = {}) => ({
  ticket: fecha, fecha, producto, cantidad, precio_unitario, unidad: 'un', importe: cantidad * precio_unitario, comercio: 'Coto', categoria: 'Almacén', ...extra,
});
const data = {
  tickets: [
    { id: '2026-10-05', fecha: '2026-10-05', comercio: 'COTO', total: 1000 },
    { id: '2026-12-01', fecha: '2026-12-01', comercio: 'Coto', total: 3000 },
    { id: '2026-12-20', fecha: '2026-12-20', comercio: 'Día', total: null },
  ],
  items: [
    item('2026-10-05', 'Leche entera', 1, 1000),
    item('2026-12-01', 'Leche Entera', 2, 1200),
    item('2026-12-20', 'leche  entera', 3, 1500),
    item('2026-12-20', 'Queso', 0.5, 9000, { unidad: 'kg' }),
  ],
};

test('los meses sin compras aparecen en cero', () => {
  assert.deepEqual(stats.monthly(data).map(({ month, total }) => [month, total]), [['2026-10', 1000], ['2026-11', 0], ['2026-12', 3000 + 9000]]);
  assert.equal(stats.shiftMonth('2026-01', -1), '2025-12');
});

test('agrupa productos sin importar mayúsculas y cuenta lo pesado como una compra', () => {
  const [milk, cheese] = stats.products(data, '2026-12');
  assert.deepEqual([milk.units, milk.spent, cheese.units, cheese.amount], [5, 6900, 1, 0.5]);
});

test('compara con la compra anterior, aunque haya meses de por medio', () => {
  assert.equal(stats.priceChanges(data, '2026-12')[0].change, 0.25);
  assert.equal(stats.priceChanges({ ...data, items: data.items.slice(0, 2) }, '2026-12')[0].change.toFixed(2), '0.20');
  assert.deepEqual(stats.priceChanges(data, '2026-11'), []);
});

test('la canasta compara solo productos de los dos meses', () => {
  assert.equal(stats.basketChange(data, '2026-12'), null);
  const items = [item('2026-11-02', 'Pan', 1, 100), item('2026-12-02', 'Pan', 4, 110), item('2026-12-02', 'Té', 1, 900)];
  const { change, count } = stats.basketChange({ tickets: [], items }, '2026-12');
  assert.deepEqual([change.toFixed(3), count], ['0.100', 1]);
});

test('une el mismo comercio escrito distinto', () => {
  assert.deepEqual(stats.breakdown({ ...data, tickets: [{ fecha: '2026-12-01', comercio: 'COTO', total: 1 }, { fecha: '2026-12-02', comercio: 'Coto', total: 2 }] }, '2026-12', 'comercio'), [{ name: 'COTO', value: 3 }]);
});
