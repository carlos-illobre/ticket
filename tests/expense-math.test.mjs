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

test('reintegro con porcentaje y tope', () => {
  assert.equal(math.refundOf({ percent: 10, cap: 750 }, 70000), 750);
  assert.equal(math.refundOf({ percent: 15, cap: 3500 }, 10000.1), 1500.02);
  assert.equal(math.refundOf({ percent: 15, cap: null }, 100000), 15000);
  assert.equal(math.refundOf({ percent: null, cap: 5 }, 100), 0);
});

const cards = (extra = {}) => ({
  headers: ['Tarjeta A', 'Tarjeta B', 'Gas', 'Celular', 'Contador'], rows: [], payments: new Map(),
  config: new Map([
    ['Tarjeta A', { pay: 'auto', close: 18, day: 23 }], ['Tarjeta B', { pay: 'manual', close: 30, day: 9 }],
    ['Gas', { pay: 'card' }], ['Celular', { pay: 'card', percent: 15, cap: 3500, via: 'App', viaCard: true }], ['Contador', { pay: 'manual' }],
  ]), ...extra,
});

test('elige la tarjeta que vence más tarde según el cierre', () => {
  const data = cards();
  assert.deepEqual(math.bestCard(data, '2027-01-15'), { header: 'Tarjeta B', due: '2027-02-09' }); // la otra: 23/1
  assert.deepEqual(math.bestCard(data, '2027-01-19'), { header: 'Tarjeta A', due: '2027-02-23' }); // recién cerró
  assert.deepEqual(math.bestCard(data, '2027-01-31'), { header: 'Tarjeta B', due: '2027-03-09' });
  assert.deepEqual(math.bestCard(data, '2027-02-28'), { header: 'Tarjeta A', due: '2027-03-23' }); // febrero no tiene 30
  assert.equal(math.bestCard({ ...data, payments: new Map([['2027-02|Tarjeta B', { due: '2027-02-11' }]]) }, '2027-01-15').due, '2027-02-11');
});

test('aconseja: sin tasa, primero el descuento y después los días', () => {
  const data = cards();
  const ask = (header, amount, due) => math.advise(data, { header, amount, due }, '2027-01-05');
  assert.deepEqual(ask('Celular', 10000, '2027-01-11'), { via: 'App', percent: 15, cap: 3500, refund: 1500, card: { header: 'Tarjeta B', due: '2027-02-09' }, gain: 1500 });
  assert.deepEqual(ask('Gas', 500, '2027-01-20').card, { header: 'Tarjeta A', due: '2027-02-23' });
  assert.equal(ask('Contador', 500, '2027-01-20'), null);
});

test('con tasa, elige lo más barato en plata de hoy', () => {
  const data = cards();
  data.config.set('Rendimiento', { percent: 36.5 }); // 0,1% por día
  data.config.set('Gas', { pay: 'card', percent: 10, cap: 750, via: 'Otra app' });
  const ask = (amount) => math.advise(data, { header: 'Gas', amount, due: '2027-01-10' }, '2027-01-05');
  const big = ask(100000); // 30 días más con la tarjeta valen 2.913; el reintegro, 750
  assert.deepEqual([big.via, big.card.due, big.gain], ['', '2027-02-09', 2912.62]);
  assert.deepEqual([ask(5000).via, ask(5000).gain], ['Otra app', 500]);
});

test('lo pagado con tarjeta no se suma ese mes; lo pagado de la cuenta, sí', () => {
  const data = { headers: ['Agua', 'Gas', 'Visa'], rows: [{ month: '2027-01', values: { Agua: 100, Gas: 10, Visa: 1000 } }, { month: '2027-02', values: { Agua: 100, Gas: 10, Visa: 1110 } }],
    config: new Map([['Agua', { pay: 'card', adds: true }], ['Gas', { pay: 'card', adds: false }], ['Visa', { close: 20, day: 5 }]]),
    payments: new Map([['2027-01|Agua', { method: 'Visa' }], ['2027-01|Gas', { method: 'Cuenta' }]]) };
  const [february, january] = math.grid(data, new Map(), '2027-02');
  assert.deepEqual([january.total, february.total], [1010, 1210]);
});

test('reconoce los servicios que ya no se usan', () => {
  const data = { headers: ['Agua · 1', 'Agua · 2', 'Viejo', 'Nuevo'], rows: [
    { month: '2026-09', values: { Viejo: 5, 'Agua · 1': 1 } }, { month: '2026-10', values: { 'Agua · 2': 1 } }] };
  assert.deepEqual([...math.dormant(data, '2026-11')], []);
  assert.deepEqual([...math.dormant(data, '2026-12')], ['Viejo']);
});

test('explica de dónde sale el total de un mes', () => {
  const data = { headers: ['Agua · 1', 'Agua · 2', 'Gas', 'Luz', 'Visa'], rows: [],
    config: new Map([['Gas', { pay: 'card', adds: false }], ['Visa', { close: 20, day: 5 }]]),
    payments: new Map([['2027-01|Agua · 2', { method: 'Visa' }], ['2027-01|Luz', { discount: 5 }]]) };
  const values = { 'Agua · 1': 10, 'Agua · 2': 20, Gas: 30, Luz: 40 };
  const { added, apart } = math.breakdown(data, '2027-01', values, 7);
  assert.deepEqual(added.map(({ service, value }) => [service, value]), [['Luz', 40], ['Agua', 10], ...(math.settings(data, math.SUPERMARKET).adds ? [['Supermercado', 7]] : [])]);
  assert.equal(added[0].parts[0].discount, 5);
  assert.deepEqual(apart.filter(({ service }) => service !== 'Supermercado').map(({ service, method }) => [service, method]), [['Gas', ''], ['Agua', 'Visa']]);
  assert.equal(added.reduce((sum, { value }) => sum + value, 0), math.totalOf(data, '2027-01', values, 7));
});

test('junta en una columna los servicios del mismo grupo', () => {
  const data = { headers: ['Fibra', 'Luz · 1', 'Luz · 2', 'Cable'], rows: [{ month: '2027-01', values: { Fibra: 10, Cable: 5 } }],
    config: new Map([['Fibra', { group: 'Internet', pay: 'auto', adds: false }], ['Cable', { group: 'internet' }]]) };
  assert.deepEqual(math.groupsOf(data), [
    { service: 'Internet', columns: [{ header: 'Fibra', part: 'Fibra' }, { header: 'Cable', part: 'Cable' }] },
    { service: 'Luz', columns: [{ header: 'Luz · 1', part: '1' }, { header: 'Luz · 2', part: '2' }] }]);
  const [january] = math.grid(data, new Map(), '2027-01');
  assert.equal(january.sums.Internet.value, 15);
  assert.equal(january.total, 5); // cada uno conserva si suma o no
});

test('propone el medio que dice el ticket, solo si no hay dudas', () => {
  const one = math.ticketMethods({ headers: ['Visa', 'Agua'], config: new Map([['Visa', { close: 20 }]]) });
  assert.deepEqual(one, ['Visa', 'Débito o transferencia', 'Efectivo']);
  assert.equal(math.guessMethod('TARJETA CRÉDITO 1234', one), 'Visa');
  assert.equal(math.guessMethod('Débito Maestro', one), 'Débito o transferencia');
  assert.equal(math.guessMethod('Efectivo, Débito', one), '');
  assert.equal(math.guessMethod('Mercado Pago', one), '');
  assert.equal(math.guessMethod('Crédito', ['Visa', 'Master', 'Débito o transferencia', 'Efectivo']), '');
});
