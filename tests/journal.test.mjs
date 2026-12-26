import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journal, sheet, UNKNOWN } from '../js/journal.js';

const quotes = { dollar: 1000, crypto: new Map(), market: new Map(), history: [{ date: '2027-01-01', value: 1000 }], past: new Map([['BTC|2027-01-20', 100]]) };
const move = (id, at, account, type, asset, quantity, currency = '', amount = 0, detail = '') => ({ id, at, account, type, asset, quantity, currency, amount, detail });
const base = { tickets: [], expenses: { headers: [], rows: [], config: new Map(), payments: new Map() }, investments: { movements: [] }, quotes };
const lines = (entry) => entry.lines.map(({ account, debit, credit }) => [account, debit, credit]);

test('todos los asientos cierran, y van numerados por fecha', () => {
  const entries = journal({ ...base,
    tickets: [{ fecha: '2027-01-15', hora: '10:00', comercio: 'Almacén', numero: '1', pago: 'Tarjeta de crédito', total: 100.1 }, { fecha: '2027-01-16', comercio: 'Feria', pago: null, total: 50 }],
    expenses: { headers: ['Agua', 'Visa', 'Cable'], rows: [{ month: '2027-01', values: { Agua: 90, Visa: 500, Cable: 7 } }],
      config: new Map([['Visa', { close: 20, day: 5 }], ['Cable', { pay: 'auto', adds: false }]]),
      payments: new Map([['2027-01|Agua', { paid: '2027-01-10', due: null, discount: 10, method: 'Visa' }], ['2027-01|Visa', { paid: '2027-01-11', due: null, discount: null, method: 'Cuenta' }]]) },
    investments: { movements: [
      move('1', '2027-01-17 10:00', 'A', 'Compra', 'ZZZ', 3, 'ARS', 100), move('2', '2027-01-18 10:00', 'A', 'Venta', 'ZZZ', 1, 'ARS', 20),
      move('3', '2027-01-19 10:00', 'A', 'Retiro', 'USDT', 100), move('4', '2027-01-19 11:00', 'B', 'Depósito', 'USDT', 99.5),
      move('5', '2027-01-20 10:00', 'B', 'Renta', 'BTC', 0, 'BTC', 0.01, 'intereses'), move('6', '2027-01-21 10:00', 'B', 'Retiro', 'RARA', 1)] } });
  for (const entry of entries) assert.ok(Math.abs(entry.lines.reduce((sum, { debit, credit }) => sum + debit - credit, 0)) < 0.001, entry.memo);
  assert.deepEqual(entries.map(({ number }) => number), entries.map((_, index) => index + 1));
  assert.deepEqual(entries.map(lines), [
    [['Agua', 100, 0], ['Descuentos obtenidos', 0, 10], ['Tarjeta Visa a pagar', 0, 90]],
    [['Tarjeta Visa a pagar', 500, 0], ['Caja y bancos', 0, 500]],
    [['Supermercado', 100.1, 0], ['Tarjetas a pagar', 0, 100.1]],
    [['Supermercado', 50, 0], [UNKNOWN, 0, 50]],
    [['ZZZ en A', 100, 0], ['Pesos en A', 0, 100]],
    [['Pesos en A', 20, 0], ['Resultado por ventas de inversiones', 13.33, 0], ['ZZZ en A', 0, 33.33]],
    [['USDT en B', 99500, 0], ['Comisiones', 500, 0], ['USDT en A', 0, 100000]],
    [['BTC en B', 1000, 0], ['Rentas de inversiones', 0, 1000]],
    [],
    [['Cable', 7, 0], ['Tarjetas a pagar', 0, 7]],
  ]);
  assert.ok(entries[8].incomplete);
  assert.ok(!entries[9].exact);
});

test('cada hoja trae el total de las anteriores del año', () => {
  const entries = journal({ ...base, tickets: ['2026-12-31', '2027-01-15', '2027-02-15'].map((fecha) => ({ fecha, total: 10 })) });
  assert.deepEqual(entries.map(({ number }) => number), [1, 1, 2]);
  const { carried, own, total } = sheet(entries, '2027-02');
  assert.deepEqual([carried, own, total], [10, 10, 20]);
});
