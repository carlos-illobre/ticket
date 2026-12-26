// Emails inventados con la misma forma que los reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingMail, parseDate, planMail, readMail } from '../js/mail.js';

const invoice = (account, amount, due, address = 'Mitre 100 1 A') => ({
  from: 'MetroGAS Factura Digital <facturadigital@metrogas.com.ar>', subject: `Factura MetroGAS ${account}`,
  text: `&iexcl;HOLA! USUARIO DE PRUEBA N&uacute;mero de cliente: ${account} Direcci&oacute;n del suministro: ${address} PTA: 95 Avda. C&#243;rdoba / 1004 Capital Federal Fecha de emisi&oacute;n: 07/12/2026 Per&iacute;odo de liquidaci&oacute;n: 08/10/2026 A 05/11/2026 N&uacute;mero de medidor: 123 D&eacute;bito Autom&aacute;tico: NO $ ${amount} ${due} $ 99,00 0,00 m 3 Te enviamos`,
});
const reminder = (account, amount, due) => ({
  from: 'MetroGAS <no-reply@metrogas.com.ar>', subject: `MetroGAS - Pr\u00f3ximo Vencimiento Factura ${account}`,
  text: `&iexcl;Hola! USUARIO DE PRUEBA Te queremos informar que tu factura est&aacute; pr&oacute;xima a vencer. N&uacute;mero de cliente: ${account} Direcci&oacute;n: Mitre 100 1 A / 1004 San Nicolas Total a pagar $ ${amount} Periodo de Facturaci&oacute;n 12/2026 Fecha de vencimiento: ${due} Pagar tu factura`,
});
const card = {
  from: '"Ualá" <no-reply@uala.com.ar>', subject: 'Resumen tarjeta de crédito Noviembre',
  text: '¡Hola! Ya está disponible el último resumen. Fecha de vencimiento: 09 Dic 2026 Total en pesos: $ 123.456,78 Total en dólares: USD 20,00 ¿Por qué',
};

test('lee los tres formatos', () => {
  const expected = { kind: 'invoice', company: 'MetroGAS', account: '40000000001', detail: 'Mitre 100 1 A', amount: 1234.56, due: '2026-12-18', month: '2026-12' };
  assert.deepEqual(readMail(invoice('40000000001', '1.234,56', '18/12/2026')), expected);
  assert.deepEqual(readMail(reminder('40000000001', '1.234,56', '18/12/2026')), expected);
  const { amount, due, account } = readMail(card);
  assert.deepEqual([amount, due, account], [123456.78, '2026-12-09', 'tarjeta']);
});

test('no adivina: si cambia el formato, avisa', () => {
  const changed = invoice('40000000001', '1.234,56', '18/12/2026');
  assert.equal(readMail({ ...changed, text: changed.text.replace('1.234,56 18/12/2026', '1.234,56 total 18/12/2026') }).kind, 'unreadable');
  assert.equal(readMail({ ...card, text: card.text.replace('Total en pesos', 'Saldo') }).kind, 'unreadable');
  assert.equal(readMail({ ...card, subject: 'Promo' }).kind, 'other');
  assert.equal(readMail({ ...card, from: 'x@fakeuala.com.ar' }).kind, 'unknown');
  assert.equal(parseDate('31/02/2026'), null);
});

const base = (mail, extra = {}) => ({
  headers: ['Metrogas · Depto 1', 'Metrogas · Depto 2', 'Ualá'], rows: [], payments: new Map(),
  accounts: new Map([['MetroGAS|40000000001', { column: 'Metrogas · Depto 1' }]]),
  mail: mail.map((one, index) => ({ row: index + 1, state: '', ...one })), ...extra,
});

test('carga una sola vez aunque lleguen la factura y sus avisos', () => {
  const plan = planMail(base([invoice('40000000001', '1.234,56', '18/12/2026'), reminder('40000000001', '1.234,56', '18/12/2026')]));
  assert.deepEqual([...plan.write], [['2026-12', { values: { 'Metrogas · Depto 1': 1234.56 }, payments: { 'Metrogas · Depto 1': { due: '2026-12-18', paid: null } } }]]);
  assert.deepEqual(plan.states.map(({ state }) => state), ['Cargado', 'Cargado']);
  assert.equal(plan.ask.length, 0);
});

test('pregunta por una cuenta nueva y no pisa lo cargado a mano', () => {
  const plan = planMail(base([invoice('40000000001', '10,00', '18/12/2026'), invoice('40000000002', '20,00', '18/12/2026')], {
    rows: [{ month: '2026-12', values: { 'Metrogas · Depto 1': 15 } }] }));
  assert.deepEqual(plan.ask.map(({ type, account }) => [type, account]), [['conflict', '40000000001'], ['account', '40000000002']]);
  assert.equal(plan.write.size + plan.states.length, 0);
});

test('si se dejó el importe propio, no vuelve a preguntar por la misma factura', () => {
  const rows = [{ month: '2026-12', values: { 'Metrogas · Depto 1': 15 } }];
  const kept = { from: '', subject: '', text: '', state: 'Descartado MetroGAS 40000000001 2026-12 10' };
  assert.deepEqual(planMail(base([kept, reminder('40000000001', '10,00', '18/12/2026')], { rows })).ask, []);
  assert.equal(planMail(base([kept, reminder('40000000001', '12,00', '18/12/2026')], { rows })).ask.length, 1);
});

test('dos cuentas en la misma columna no se pisan entre sí', () => {
  const plan = planMail(base([invoice('40000000001', '10,00', '18/12/2026'), invoice('40000000002', '20,00', '18/12/2026')], {
    accounts: new Map([['MetroGAS|40000000001', { column: 'Ualá' }], ['MetroGAS|40000000002', { column: 'Ualá' }]]) }));
  assert.equal(plan.ask[0].type, 'conflict');
});

test('lo que no se paga se ignora, también en otra cuenta de la misma dirección', () => {
  const accounts = new Map([
    ['MetroGAS|40000000009', { column: '-', detail: 'Avenida Belgrano 4000 4 A' }],
    ['MetroGAS|40000000001', { column: 'Metrogas · Depto 1', detail: 'Mitre 100 1 A' }],
    ['MetroGAS|40000000008', { column: '-', detail: 'Mitre 100 COCHERA' }]]);
  const plan = planMail(base([invoice('40000000009', '1,00', '18/12/2026'), invoice('40000000007', '1,00', '18/12/2026', 'BELGRANO AV. 4000 4 A'), invoice('40000000006', '1,00', '18/12/2026', 'Mitre 100 2 B')], { accounts }));
  assert.deepEqual(plan.states.map(({ state }) => state), ['Ignorado', 'Ignorado']);
  assert.deepEqual(plan.ask.map(({ account }) => account), ['40000000006']); // en esa dirección hay algo que sí se paga
});

test('extraña una factura que el mes pasado llegó', () => {
  const data = base([], { rows: [{ month: '2026-11', values: { 'Metrogas · Depto 1': 1 } }], payments: new Map([['2026-11|Metrogas · Depto 1', { due: '2026-11-18' }]]) });
  assert.deepEqual(missingMail(data, '2026-12-14'), []);
  assert.deepEqual(missingMail(data, '2026-12-15'), ['Metrogas · Depto 1']);
});
