import test from 'node:test';
import assert from 'node:assert/strict';
import * as math from '../js/expense-math.js';

test('importes en los dos formatos', () => {
  const cases = { '$12,345.67': 12345.67, '1.234,50': 1234.5, '9876.54': 9876.54, '$12,000.00': 12000, '12.000': 12000, '1.234.567': 1234567, '999': 999, '-50,5': -50.5, '$ 8.000': 8000, '1,234,567.89': 1234567.89 };
  for (const [text, value] of Object.entries(cases)) assert.equal(math.parseAmount(text), value, text);
  assert.equal(math.parseAmount(' '), null);
  assert.ok(Number.isNaN(math.parseAmount('pagado')));
});

test('meses escritos de distintas maneras', () => {
  for (const text of ['marzo 2026', 'Mar-26', '3/2026', '2026-03', '01/03/2026']) assert.deepEqual(math.parseMonth(text), { month: 3, year: 2026 }, text);
  assert.deepEqual(math.parseMonth('Setiembre'), { month: 9, year: null });
  assert.equal(math.parseMonth('total'), null);
});

test('tabla pegada: cambia de año, ignora el total y lo que se calcula solo', () => {
  const table = math.parseTable('\tAysa\tNetflix\tsupermercado\t\ndiciembre\t$1,111.11\t\t\t$1,111.11\nenero\t$3,500.00\t$999.00\t\t$4,499.00\n', 2025);
  assert.deepEqual(table.headers, ['Aysa', 'Netflix']);
  assert.deepEqual(table.rows, [{ month: '2025-12', values: { Aysa: 1111.11 } }, { month: '2026-01', values: { Aysa: 3500, Netflix: 999 } }]);
  assert.deepEqual(table.problems, []);
  assert.throws(() => math.parseTable('hola', 2025));
});

test('la grilla suma lo que corresponde y compara con el último importe cargado', () => {
  const data = { config: new Map([['Supermercado', { adds: true }]]), headers: ['ABL', 'Metrogas · Depto 1', 'Metrogas · Depto 2'], rows: [
    { month: '2026-01', values: { ABL: 100, 'Metrogas · Depto 1': 10, 'Metrogas · Depto 2': 20 } },
    { month: '2026-02', values: { 'Metrogas · Depto 1': 15 } },
    { month: '2026-03', values: { ABL: 120 } },
  ] };
  const [march, february] = math.grid(data, new Map([['2026-02', 115]]), '2026-03');
  assert.deepEqual([february.total, february.change], [130, 0]);
  assert.deepEqual(march.cells.ABL, { value: 120, previous: 100 });
  assert.deepEqual(february.sums.Metrogas, { value: 15, previous: 30 });
  assert.equal(march.sums.Metrogas.value, null);
  assert.equal(march.change, null); // el mes en curso no está completo
  assert.deepEqual(math.services(data.headers).map(({ service, columns }) => [service, columns.length]), [['ABL', 1], ['Metrogas', 2]]);
});

test('lo que viene en la tarjeta no se suma otra vez', () => {
  const values = { Tarjeta: 1000.5, Luz: 20, Gas: 30, Contador: 400.25, Expensas: 500 };
  const config = new Map(['Luz', 'Gas'].map((header) => [header, { pay: 'auto', adds: false, day: null }]));
  const [row] = math.grid({ headers: Object.keys(values), rows: [{ month: '2026-01', values }], config }, new Map([['2026-01', 9999]]), '2026-01');
  assert.equal(row.total, 1900.75);
});

test('vencimientos de hoy, mañana y vencidos, sin automáticos ni pagados', () => {
  const manual = (day) => ({ pay: 'manual', adds: true, day });
  const data = {
    headers: ['Hoy', 'Mañana', 'Pasado', 'Vencido', 'Auto', 'Pagado', 'Con fecha', 'Fin de mes'],
    rows: [{ month: '2026-02', values: { Hoy: 50 } }],
    config: new Map([['Hoy', manual(27)], ['Mañana', manual(28)], ['Pasado', manual(1)], ['Vencido', manual(20)], ['Auto', { ...manual(27), pay: 'auto' }], ['Pagado', manual(27)], ['Con fecha', manual(5)], ['Fin de mes', manual(31)]]),
    payments: new Map([['2026-02|Pagado', { paid: '2026-02-20' }], ['2026-02|Con fecha', { due: '2026-02-27' }]]),
  };
  assert.deepEqual(math.dueSoon(data, '2026-02-27').map(({ header, days, amount }) => [header, days, amount]), [
    ['Vencido', -7, null], ['Con fecha', 0, null], ['Hoy', 0, 50], ['Fin de mes', 1, null], ['Mañana', 1, null]]);
  assert.deepEqual(math.dueSoon(data, '2026-02-28').filter(({ month }) => month === '2026-03').map(({ header }) => header), ['Pasado']); // el 1 del mes que viene
});
