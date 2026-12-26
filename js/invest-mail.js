// Los avisos de brokers y exchanges: un lector por formato, sin IA. Funciones puras.
// Devuelven movimientos: { at, account, type, asset, quantity, currency, amount, detail }.
import { decode } from './mail.js';

/** «1.234,56» o «0,012» → número. En estos avisos la coma siempre es decimal. */
const es = (text) => Number(text.replaceAll('.', '').replace(',', '.'));
const QUANTITY = '([\\d.]+(?:,\\d+)?)';
const COIN = '([A-Z0-9]{2,10})';
const find = (text, pattern) => new RegExp(pattern).exec(text);

/** «22/12/2026 13:26» o «22-12-2026 13:26» → «2026-12-22 13:26». */
function when(text, fallback) {
  const match = /Fecha(?: y hora)?: (\d{2})[/-](\d{2})[/-](\d{4}) (\d{2}:\d{2})/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]} ${match[4]}` : `${fallback} 12:00`;
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const cash = (type, asset, quantity, detail = '') => ({ type, asset, quantity, currency: '', amount: 0, detail });

function fiwind(subject, text, date) {
  const at = when(text, date);
  const order = find(text, `${QUANTITY} ${COIN} Orden de (compra|venta) exitosa .*?Monto (?:pagado|a recibir|recibido): ${QUANTITY} ${COIN}`);
  if (order) return [{ at, type: order[3] === 'compra' ? 'Compra' : 'Venta', asset: order[2], quantity: es(order[1]), currency: order[5], amount: es(order[4]), detail: '' }];
  if (/^(Compraste|Vendiste) /.test(subject)) {
    const swap = find(text, `Monto pagado: ${QUANTITY} ${COIN} Monto recibido: ${QUANTITY} ${COIN}`) ?? find(text, `Convertiste ${QUANTITY} ${COIN} a ${QUANTITY} ${COIN}`);
    if (!swap) return null;
    const [paid, received] = [{ quantity: es(swap[1]), asset: swap[2] }, { quantity: es(swap[3]), asset: swap[4] }];
    const buys = subject.startsWith('Compraste');
    const [main, other] = buys ? [received, paid] : [paid, received];
    return [{ at, type: buys ? 'Compra' : 'Venta', asset: main.asset, quantity: main.quantity, currency: other.asset, amount: other.quantity, detail: '' }];
  }
  const maturity = /^Pago de letra (\S+)/.exec(subject);
  if (maturity) {
    const paid = find(text, `Monto acreditado: ${QUANTITY} ${COIN} Posición: ${QUANTITY}`);
    return paid && [{ at, type: 'Vencimiento', asset: maturity[1], quantity: es(paid[3]), currency: paid[2], amount: es(paid[1]), detail: 'Pago al vencimiento' }];
  }
  const income = /^Pago de (.+?) de (\S+)$/.exec(subject);
  if (income) {
    const paid = find(text, `Monto (?:recibido|acreditado): ${QUANTITY} ${COIN}`);
    return paid && [{ at, type: 'Renta', asset: income[2], quantity: 0, currency: paid[2], amount: es(paid[1]), detail: income[1] }];
  }
  if (/ganancias mensuales/.test(subject)) {
    const month = MONTHS.indexOf(/en el mes de ([a-z]+)/.exec(text)?.[1]);
    if (month < 0) return null;
    const year = Number(date.slice(0, 4)) - (month > Number(date.slice(5, 7)) - 1 ? 1 : 0);
    const last = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
    const lines = [...text.matchAll(new RegExp(`👉 ${QUANTITY} ${COIN}`, 'gu'))];
    return lines.length ? lines.map(([, amount, coin]) => ({ at: `${last} 23:59`, type: 'Renta', asset: coin, quantity: 0, currency: coin, amount: es(amount), detail: 'Rendimientos del mes' })) : null;
  }
  // Vale lo del asunto: en los pagos con tarjeta, «Monto» es el precio del comercio y no lo debitado.
  const amount = find(subject, `^\\S+ ${QUANTITY} ${COIN}$`) ?? find(text, `Monto: ${QUANTITY} ${COIN}`);
  const move = { Recibiste: 'Depósito', Enviaste: 'Retiro', Pagaste: 'Pago', Devolución: 'Depósito' }[subject.split(' ')[0]];
  if (move) return amount && [{ at, ...cash(move, amount[2], es(amount[1]), /Comercio: (.+?) Monto/.exec(text)?.[1] ?? '') }];
  return []; // publicidad, avisos de servicios, boletos
}

function bullMarket(subject, text, date) {
  const deposit = find(text, `Ingresaste (ARS|USD) ${QUANTITY} a tu cuenta`);
  if (deposit) return [{ at: `${date} 12:00`, ...cash('Depósito', deposit[1], es(deposit[2])) }];
  const day = /^(?:\w+: )?Operaciones del Dia: (\d{4}-\d{2}-\d{2})/i.exec(subject)?.[1];
  if (!day) return [];
  const rows = [...text.matchAll(/([A-Z0-9]{2,8}) \d{4}-\d{2}-\d{2} (Compra|Venta) ([A-Za-z]+ )?(-?[\d.]+) (-?[\d.]+) (-?[\d.]+)(?= |$)/g)];
  if (!rows.length) return null;
  return rows.map(([, ticker, side, order, quantity, , net]) => {
    // La especie terminada en D o C, y las órdenes «Paridad», se liquidan en dólares.
    const inDollars = /\d[DC]$/.test(ticker) || /paridad/i.test(order ?? '');
    return { at: `${day} 17:00`, type: side, asset: ticker.replace(/(\d)[DC]$/, '$1'), quantity: Math.abs(Number(quantity)), currency: inDollars ? 'USD' : 'ARS', amount: Math.abs(Number(net)), detail: '' };
  });
}

function binance(subject, text, date) {
  const stamp = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):\d{2} \(UTC\)/.exec(subject);
  // El aviso viene en hora universal: tres horas más que en Argentina.
  const at = stamp ? new Date(Date.parse(`${stamp[1]}T${stamp[2]}:00Z`) - 10_800_000).toISOString().slice(0, 16).replace('T', ' ') : `${date} 12:00`;
  const out = /successfully withdrawn ([\d.]+) ([A-Z0-9]+) from/.exec(text);
  if (out) return [{ at, ...cash('Retiro', out[2], Number(out[1])) }];
  const entry = /Your deposit of ([\d.]+) ([A-Z0-9]+) is now/.exec(text);
  if (entry) return [{ at, ...cash('Depósito', entry[2], Number(entry[1])) }];
  return /Withdrawal Successful|Deposit Confirmed/.test(subject) ? null : [];
}

const deposits = (pattern, order) => (subject, text, date) => {
  const match = pattern.exec(text);
  return match ? [{ at: `${date} 12:00`, ...cash('Depósito', match[order[1]], Number(match[order[0]].replaceAll(',', ''))) }] : [];
};

const READERS = [
  { account: 'Fiwind', from: /fiwind\.(io|capital)/, read: fiwind },
  { account: 'Bull Market', from: /bullmarket(brokers)?\.com/, read: bullMarket },
  { account: 'Binance', from: /binance\.com/, read: binance },
  { account: 'Nexo', from: /nexo\.com/, read: deposits(/Top-up received.*?Amount: ([A-Z0-9]+) ([\d.,]+)/, [2, 1]) },
  { account: 'Backpack', from: /backpack\.exchange/, read: deposits(/([\d.,]+) ([A-Z0-9]+) deposited to your Backpack/, [1, 2]) },
];
const readerOf = (from) => READERS.find((reader) => reader.from.test(from.toLowerCase()));

/** Si un email es de un broker o exchange. */
export const isInvestment = ({ from }) => Boolean(readerOf(from));

/** Los movimientos de un email; null si es una operación que no se pudo leer. */
export function readMovements({ id, from, subject, text, date }) {
  const reader = readerOf(from);
  const clean = decode(subject).replace(/^(?:fwd?|rv|re): */i, '');
  const found = reader.read(clean, decode(text), date);
  if (!found || found.some(({ quantity, amount }) => !Number.isFinite(quantity) || !Number.isFinite(amount) || (!quantity && !amount))) return null;
  return found.map((movement, index) => ({ ...movement, id: index ? `${id}#${index + 1}` : id, account: reader.account, monthly: movement.detail === 'Rendimientos del mes' }));
}
