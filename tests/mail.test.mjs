// Emails inventados con la misma forma que los reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { likelyColumns, missingMail, parseDate, planMail, readMail } from '../js/mail.js';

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

const sent = { date: '2026-12-19' };
const one = (mail) => { const { kind, invoices } = readMail({ ...sent, ...mail }); assert.equal(kind, 'invoice'); return invoices.map(({ account, detail, amount, due, month }) => [account, detail, amount, due, month]); };

test('lee cada formato', () => {
  const metrogas = [['40000000001', 'Mitre 100 1 A', 1234.56, '2026-12-18', '2026-12']];
  assert.deepEqual(one(invoice('40000000001', '1.234,56', '18/12/2026')), metrogas);
  assert.deepEqual(one(reminder('40000000001', '1.234,56', '18/12/2026')), metrogas);
  assert.deepEqual(one(card), [['tarjeta', 'Tarjeta de crédito', 123456.78, '2026-12-09', '2026-12']]);
  const edesur = { from: 'Facturas Edesur <noresponder@facturas.edesur.com.ar>', subject: 'Edesur informa Emisión de Factura' };
  const place = 'Cliente N&ordm;: 111222 Direcci&oacute;n: MITRE AV 100 piso 5 Loc. CAPITAL FEDERAL Part. CAPITAL FEDERAL';
  for (const text of [`ten&eacute;s disponible tu factura con fecha de vencimiento el d&iacute;a 14/12/2026, por un importe de $ 14.000,65. ${place}`, `con vencimiento el día 14/12/2026, cuyo monto es de $14.000,65. ${place}`]) {
    assert.deepEqual(one({ ...edesur, text }), [['111222', 'MITRE AV 100 piso 5', 14000.65, '2026-12-14', '2026-12']]);
  }
  assert.deepEqual(one({ from: 'noreply@iplan.com.ar', subject: 'Tu factura de Iplan* Hogar 12/2026 está disponible', text: 'El valor de tus servicios este mes es $88000.79 y su 1er vencimiento es el 16/12/2026 .' })[0].slice(2, 4), [88000.79, '2026-12-16']);
  assert.deepEqual(one({ from: 'Tu Factura <facturacion@email.personal.com.ar>', subject: 'El saldo total es $76.000,43 y vence el 10/12/2026', text: 'Tu servicio: Fibra Total a pagar $76.000,43 Vencimiento 10/12/2026 Referente de pago 1000000001' }), [['1000000001', 'Fibra', 76000.43, '2026-12-10', '2026-12']]);
  assert.deepEqual(one({ from: 'facturacion@osde.com.ar', subject: 'Facturación electrónica de OSDE', text: 'Hola: Socio N&deg; 600001 Período facturado 11/2026 Vencimiento 15/12/2026 Importe $ 480.000,00' }), [['600001', 'Cuota', 480000, '2026-12-15', '2026-12']]);
  assert.deepEqual(one({ from: 'cobranzas@email.claro.com.ar', subject: '⚠️Tu Factura está por vencer', text: 'Te recordamos que tu factura está por vencer el 11/12/2026. Pagar' })[0].slice(2, 4), [null, '2026-12-11']);
  assert.deepEqual(one({ from: 'no-responder@agip.gob.ar', subject: 'Emisión de boleta digital | ABL', text: 'cuota 11 del impuesto Inmobiliario/ABL, con fecha de vencimiento el 13/11/2026. Para' })[0].slice(2, 4), [null, '2026-11-13']);
});

const aysaRow = (account, place, amount, due) => `${account} 0111B1 ${place} CAPITAL FEDERAL $ ${amount} ${due} Descargar `;
const aysa = (...rows) => ({ from: 'AySA Digital <avisos@aysadigital.com.ar>', subject: 'Aviso de Factura Digital Disponible (Sin Papel) [1]',
  text: `haciendo clic en el botón "descargar". Cuenta: Factura N° Domicilio Localidad Importe Vencimiento ${rows.join('')}Consultá` });

test('AySA trae varias cuentas en un email', () => {
  const mail = aysa(aysaRow('000000000001', 'MITRE AV 00100 3S COC 035', '1111,22', '23/12/2026'), aysaRow('000000000002', 'MITRE AV 00100 04 A 253', '33333,44', '24/12/2026'));
  assert.deepEqual(one(mail).map(([account, , amount, due]) => [account, amount, due]), [['000000000001', 1111.22, '2026-12-23'], ['000000000002', 33333.44, '2026-12-24']]);
  assert.equal(readMail({ ...mail, text: mail.text.replace('$ 33333,44', 'a confirmar') }).kind, 'unreadable'); // o están todas o ninguna
  // Queda abierto hasta que se resuelva cada una.
  const accounts = new Map([['AySA|000000000001', { column: 'Ualá', detail: '' }]]);
  const plan = planMail(base([mail], { accounts }));
  assert.deepEqual([plan.write.get('2026-12').values, plan.states, plan.ask.length], [{ Ualá: 1111.22 }, [], 1]);
});

const mp = (subject, text, date) => ({ from: 'Mercado Pago <no-responder@mercadopago.com.ar>', subject, text, date });
const statement = mp('Debitaremos el total de tu tarjeta el 4 de enero', 'El 4 de enero haremos el débito automático $ 500.000,00 US$ 94,12', '2026-12-30');
const debit = mp('Hicimos el débito automático para pagar tu tarjeta', 'Debitamos de tu dinero disponible $ 650.000,84 Incluye los consumos en dólares', '2027-01-05');

test('Mercado Pago: el débito definitivo corrige al resumen, pero no a lo cargado a mano', () => {
  assert.deepEqual(one(statement)[0].slice(2), [500000, '2027-01-04', '2027-01']);
  const accounts = new Map([['Mercado Pago|tarjeta', { column: 'Ualá', detail: '' }]]);
  const first = planMail(base([statement], { accounts }));
  const loaded = { ...statement, text: '', state: first.states[0].state };
  const rows = [{ month: '2027-01', values: { Ualá: 500000 } }];
  const second = planMail(base([loaded, debit], { accounts, rows, payments: new Map([['2027-01|Ualá', { due: '2027-01-04', paid: null }]]) }));
  assert.deepEqual([...second.write], [['2027-01', { values: { Ualá: 650000.84 }, payments: { Ualá: { due: '2027-01-04', paid: '2027-01-05', discount: null, method: 'Cuenta' } } }]]);
  assert.equal(planMail(base([debit], { accounts, rows })).ask[0].type, 'conflict');
  const both = planMail(base([statement, debit], { accounts }));
  assert.deepEqual(both.write.get('2027-01'), { values: { Ualá: 650000.84 }, payments: { Ualá: { due: '2027-01-04', paid: '2027-01-05', discount: null, method: 'Cuenta' } } });
});

test('sin importe, carga solo el vencimiento', () => {
  const claro = { from: 'cobranzas@email.claro.com.ar', subject: 'Tu Factura está por vencer', text: 'tu factura está por vencer el 11/12/2026.' };
  const plan = planMail(base([claro], { accounts: new Map([['Claro|celular', { column: 'Ualá', detail: '' }]]), rows: [{ month: '2026-12', values: { Ualá: 7 } }] }));
  assert.deepEqual([...plan.write], [['2026-12', { values: {}, payments: { Ualá: { due: '2026-12-11', paid: null, discount: null } } }]]);
  assert.deepEqual(likelyColumns(['Celular', 'mercadopago', 'ABL'], 'Claro'), ['Celular']);
  assert.deepEqual(likelyColumns(['Celular', 'mercadopago', 'ABL'], 'Mercado Pago'), ['mercadopago']);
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
  accounts: new Map([['MetroGAS|40000000001', { column: 'Metrogas · Depto 1', detail: '' }]]),
  mail: mail.map((one, index) => ({ row: index + 1, state: '', ...one })), ...extra,
});

test('carga una sola vez aunque lleguen la factura y sus avisos', () => {
  const plan = planMail(base([invoice('40000000001', '1.234,56', '18/12/2026'), reminder('40000000001', '1.234,56', '18/12/2026')]));
  assert.deepEqual([...plan.write], [['2026-12', { values: { 'Metrogas · Depto 1': 1234.56 }, payments: { 'Metrogas · Depto 1': { due: '2026-12-18', paid: null, discount: null } } }]]);
  assert.deepEqual(plan.states.map(({ state }) => state), ['Cargado MetroGAS 40000000001 2026-12 1234.56', 'Cargado MetroGAS 40000000001 2026-12 1234.56']);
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
    accounts: new Map([['MetroGAS|40000000001', { column: 'Ualá', detail: '' }], ['MetroGAS|40000000002', { column: 'Ualá', detail: '' }]]) }));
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

test('la factura se carga con el reintegro descontado, y no choca con lo que ya estaba descontado', () => {
  const config = new Map([['Metrogas · Depto 1', { pay: 'card', percent: 10, cap: 750 }]]);
  const plan = planMail(base([invoice('40000000001', '10.000,00', '18/12/2026')], { config }));
  assert.deepEqual(plan.write.get('2026-12'), { values: { 'Metrogas · Depto 1': 9250 }, payments: { 'Metrogas · Depto 1': { due: '2026-12-18', paid: null, discount: 750 } } });
  const again = (value, payment) => planMail(base([invoice('40000000001', '10.000,00', '18/12/2026')], { config,
    rows: [{ month: '2026-12', values: { 'Metrogas · Depto 1': value } }], payments: new Map([['2026-12|Metrogas · Depto 1', payment]]) })).ask.length;
  assert.equal(again(9250, { due: '2026-12-18', discount: 750 }), 0);
  assert.equal(again(9250, { due: '2026-12-18', discount: null }), 0); // descontado a mano, sin anotarlo
  assert.equal(again(10000, { due: '2026-12-18', discount: null }), 0); // se pagó sin reintegro
  assert.equal(again(8000, { due: '2026-12-18', discount: null }), 1);
});
