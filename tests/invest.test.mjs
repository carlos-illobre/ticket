import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isInvestment, readMovements } from '../js/invest-mail.js';
import * as math from '../js/invest-math.js';

const mail = (from, subject, text, date = '2027-03-10') => ({ id: 'm', from, subject, text, date });
const read = (...parts) => readMovements(mail(...parts))?.map(({ id, account, monthly, detail, ...rest }) => rest);
const FIWIND = 'fiwind <no-reply@fiwind.io>';

test('Fiwind: compras, ventas, conversiones, letras, rentas y traspasos', () => {
  assert.deepEqual(read(FIWIND, 'Compraste AO99', '100 AO99 Orden de compra exitosa Fecha y hora: 09/03/2027 13:26 Monto pagado: 150.000,50 ARS Precio: 150.000,50 ARS Plazo: 10 días'),
    [{ at: '2027-03-09 13:26', type: 'Compra', asset: 'AO99', quantity: 100, currency: 'ARS', amount: 150000.5 }]);
  assert.deepEqual(read(FIWIND, 'Fwd: Vendiste ZZZ', '3 ZZZ Orden de venta exitosa Fecha y hora: 09/03/2027 13:26 Monto a recibir: 30,00 USD Precio: 10,00 USD'),
    [{ at: '2027-03-09 13:26', type: 'Venta', asset: 'ZZZ', quantity: 3, currency: 'USD', amount: 30 }]);
  assert.deepEqual(read(FIWIND, 'Vendiste 0,012 BTC', '1.000,00 ARS Conversión exitosa Fecha y hora: 09/03/2027 13:26 Monto pagado: 0,012 BTC Monto recibido: 1.000,00 ARS Tipo de cambio'),
    [{ at: '2027-03-09 13:26', type: 'Venta', asset: 'BTC', quantity: 0.012, currency: 'ARS', amount: 1000 }]);
  assert.deepEqual(read(FIWIND, 'Vendiste 0,5 BNB', '¡Hola! Convertiste 0,5 BNB a 7.000,00 ARS. Ante'),
    [{ at: '2027-03-10 12:00', type: 'Venta', asset: 'BNB', quantity: 0.5, currency: 'ARS', amount: 7000 }]);
  assert.deepEqual(read(FIWIND, 'Pago de letra S30N9', '110,00 ARS Pago por vencimiento de S30N9 acreditado Fecha y hora: 09/03/2027 11:13 Monto acreditado: 110,00 ARS Posición: 100 nominales'),
    [{ at: '2027-03-09 11:13', type: 'Vencimiento', asset: 'S30N9', quantity: 100, currency: 'ARS', amount: 110 }]);
  assert.deepEqual(read(FIWIND, 'Pago de dividendos de ZZZ', 'Fecha y hora: 09/03/2027 09:01 Monto recibido: 0,25 USD Posición: 3 nominales'),
    [{ at: '2027-03-09 09:01', type: 'Renta', asset: 'ZZZ', quantity: 0, currency: 'USD', amount: 0.25 }]);
  assert.deepEqual(read(FIWIND, '¡Resumen de tus ganancias mensuales!', '9 ARS Generados en total en el mes de diciembre Tus rendimientos 👉 5,6 ARS Tus 👉 0,0003 BTC (≈ 4 ARS)', '2027-01-04'),
    [{ at: '2026-12-31 23:59', type: 'Renta', asset: 'ARS', quantity: 0, currency: 'ARS', amount: 5.6 }, { at: '2026-12-31 23:59', type: 'Renta', asset: 'BTC', quantity: 0, currency: 'BTC', amount: 0.0003 }]);
  assert.equal(read(FIWIND, 'Recibiste 8,25 USDT', 'Depósito Fecha: 09-03-2027 15:34 Operación: Depósito Monto: 8,25 USDT Red')[0].type, 'Depósito');
  assert.deepEqual(read(FIWIND, 'Pagaste 1.500,50 ARS', '1.500,50 ARS Pago con tarjeta Fecha: 09/03/2027 18:44 Comercio: TIENDA Monto: 1,00 USD / 1.000,00 ARS Tipo de cambio'),
    [{ at: '2027-03-09 18:44', type: 'Pago', asset: 'ARS', quantity: 1500.5, currency: '', amount: 0 }]);
  assert.deepEqual(read(FIWIND, 'Tenés un servicio a pagar', 'algo'), []);
  assert.equal(readMovements(mail(FIWIND, 'Compraste AO99', 'otro formato')), null);
});

test('Bull Market, Binance, Nexo y Backpack', () => {
  const bmb = 'Bull <a@bullmarketbrokers.com>';
  assert.deepEqual(read(bmb, 'Operaciones del Dia: 2027-03-09', 'Neto AO99 2027-03-10 Compra Normal 20.00 1000.00 20100.50 AO99 2027-03-10 Compra Paridad 10.00 0.50 5.05 *'), [
    { at: '2027-03-09 17:00', type: 'Compra', asset: 'AO99', quantity: 20, currency: 'ARS', amount: 20100.5 },
    { at: '2027-03-09 17:00', type: 'Compra', asset: 'AO99', quantity: 10, currency: 'USD', amount: 5.05 }]);
  assert.deepEqual(read(bmb, 'Operaciones del Dia: 2027-03-09', 'Neto YYYD 2027-03-10 Venta -4.00 50.00 -200.10 *S.E.U.O.')[0], { at: '2027-03-09 17:00', type: 'Venta', asset: 'YYYD', quantity: 4, currency: 'ARS', amount: 200.1 });
  const binance = 'Binance <do-not-reply@ses.binance.com>';
  assert.deepEqual(read(binance, '[Binance] USDC Withdrawal Successful - 2027-03-10 01:51:06 (UTC)', 'You have successfully withdrawn 19.5 USDC from your account.')[0], { at: '2027-03-09 22:51', type: 'Retiro', asset: 'USDC', quantity: 19.5, currency: '', amount: 0 });
  assert.equal(read('Nexo <noreply@nexo.com>', 'Top-up received', 'Top-up received Dear X, Amount: USDT 1,234 Transfer')[0].quantity, 1234);
  assert.equal(read('no-reply@backpack.exchange', 'Deposit confirmed', '3.5 USDT deposited to your Backpack account.')[0].quantity, 3.5);
  assert.ok(!isInvestment({ from: 'x@otra.com' }));
});

const quotes = {
  dollar: 1000, crypto: new Map([['USDT', 1], ['BTC', 200], ['BNB', 30]]), market: new Map([['ZZZ', { price: 5000, kind: 'Acción' }]]),
  history: [{ date: '2027-01-01', value: 500 }, { date: '2027-02-01', value: 800 }, { date: '2027-03-01', value: 1000 }], past: new Map([['BTC|2027-02-02', 150]]),
};
const move = (id, at, account, type, asset, quantity, currency = '', amount = 0) => ({ id, at, account, type, asset, quantity, currency, amount });
const base = { holdings: [], movements: [], prices: new Map(), closes: [], addresses: new Map() };

test('la foto se actualiza con los movimientos posteriores', () => {
  const data = { ...base, holdings: [
    { account: 'A', at: '2027-03-01 10:00', asset: 'ZZZ', kind: 'Acción', quantity: 10, cost: 40, rate: 12 },
    { account: 'A', at: '2027-03-01 10:00', asset: 'ARS', kind: 'Dinero', quantity: 10000, cost: null, rate: null }], movements: [
    move('1', '2027-02-28 10:00', 'A', 'Compra', 'ZZZ', 99, 'ARS', 1), move('2', '2027-03-02 10:00', 'A', 'Venta', 'ZZZ', 5, 'ARS', 25000), move('3', '2027-03-02 10:00', 'B', 'Compra', 'ZZZ', 1, 'ARS', 1)] };
  const { accounts, total, monthly } = math.portfolio(data, quotes);
  assert.deepEqual(accounts.map(({ name }) => name), ['A']);
  assert.deepEqual(accounts[0].assets.map(({ asset, quantity, value, cost }) => [asset, quantity, value, cost]), [['ARS', 35000, 35, null], ['ZZZ', 5, 25, 20]]);
  assert.equal(total, 60);
  assert.equal(monthly, 0.25);
});

test('cambiar una cripto por otra es una venta, y las pérdidas quedan aparte', () => {
  const data = { ...base, movements: [
    move('1', '2027-01-02 10:00', 'A', 'Compra', 'BTC', 1, 'USD', 100), // cuesta 50.000 pesos
    move('2', '2027-02-02 10:00', 'A', 'Compra', 'BNB', 5, 'BTC', 1), // BTC a 150 dólares: 120.000 pesos
    move('3', '2027-03-02 10:00', 'A', 'Venta', 'BNB', 5, 'ARS', 100000), // costó 120.000
    move('4', '2027-03-03 10:00', 'A', 'Venta', 'ZZZ', 1, 'ARS', 5000)] }; // sin compra conocida
  const { sales } = math.ledger(data, quotes);
  assert.deepEqual(sales.map(({ asset, gain }) => [asset, gain?.ars ?? null]), [['BTC', 70000], ['BNB', -20000], ['ZZZ', null]]);
  const [crypto, stocks] = math.report(data, quotes, 2027).sales;
  assert.deepEqual([crypto.kind, crypto.gains, crypto.losses, stocks.unknown], ['Cripto', 70000, -20000, 1]);
  assert.deepEqual(math.swapsToPrice(data.movements), [{ asset: 'BTC', date: '2027-02-02' }]);
});

test('reconoce los traspasos entre cuentas propias', () => {
  const pairs = math.transfers([move('a', '2027-03-01 10:00', 'A', 'Retiro', 'USDT', 100), move('b', '2027-03-01 10:05', 'B', 'Depósito', 'USDT', 99.9), move('c', '2027-03-01 10:05', 'B', 'Depósito', 'USDT', 50)]);
  assert.deepEqual([...pairs], [['b', 'a'], ['a', 'b']]);
});

test('intereses del mes de la foto: solo los días que faltaban', () => {
  const data = { ...base, holdings: [{ account: 'A', at: '2027-03-21 10:00', asset: 'USD', kind: 'Dinero', quantity: 0, cost: null, rate: null }],
    movements: [{ ...move('1', '2027-03-31 23:59', 'A', 'Renta', 'USD', 0, 'USD', 31), monthly: true }] };
  assert.equal(Math.round(math.positions(data).get('A').assets.get('USD').quantity), 10);
  assert.equal(math.incomeByMonth(data, quotes, '2027-03', 1)[0].total, 31);
});
