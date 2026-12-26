// El libro diario: cada movimiento registrado, como un asiento por partida doble
// y en pesos. Funciones puras. Lo que no se sabe va a «Sin identificar»: así el
// asiento cierra sin inventar nada.
import { ACCOUNT, cardsOf, PAY, settings } from './expense-math.js';
import { dollarAt, ledger, transfers, valueOf, worth } from './invest-math.js';
import { normalize } from './stats.js';

export const UNKNOWN = 'Sin identificar';
const CASH = 'Caja y bancos';
const CARDS = 'Tarjetas a pagar';
export const SOURCES = { market: 'Supermercado', expense: 'Gastos', invest: 'Inversiones' };

const cents = (value) => Math.round(value * 100) / 100;
const lastDay = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const NAMES = { ARS: 'Pesos', USD: 'Dólares' };
const place = (asset, account) => `${NAMES[asset] ?? asset} en ${account}`;

/** Arma un asiento. Los renglones en cero no van; un importe negativo pasa a la otra columna. */
function entry(source, date, memo, lines, { exact = true, order = '' } = {}) {
  const all = lines.map(([account, debit, credit]) => ({ account, amount: cents((debit ?? 0) - (credit ?? 0)) })).filter(({ amount }) => amount);
  // El redondeo de los centavos se corrige en el último renglón, para que cierre justo.
  const rest = cents(all.reduce((sum, { amount }) => sum + amount, 0));
  if (rest && Math.abs(rest) < 0.05) all.at(-1).amount = cents(all.at(-1).amount - rest);
  return { source, date, exact, memo, order: `${date} ${order}`,
    lines: all.map(({ account, amount }) => ({ account, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) })).sort((a, b) => (b.debit > 0) - (a.debit > 0)) };
}

/** De dónde salió la plata de un ticket, por el medio de pago impreso. */
function paidWith(text, cards) {
  const words = normalize(text ?? '');
  const card = cards.find((name) => normalize(name) === words);
  if (card) return `Tarjeta ${card} a pagar`;
  if (/credito|cuota/.test(words)) return CARDS;
  if (/debito|efectivo|transferencia|contado|qr|billetera/.test(words)) return CASH;
  return UNKNOWN;
}

const marketEntries = (tickets, cards) => tickets.filter(({ fecha, total }) => fecha && total).map(({ fecha, hora, comercio, numero, pago, total }) => (
  entry('market', fecha, `s/ticket ${[numero, comercio].filter(Boolean).join(' de ')}`.trim(), [['Supermercado', total], [paidWith(pago, cards), 0, total]], { order: hora ?? '' })));

function expenseEntries(data) {
  return data.rows.flatMap(({ month, values }) => Object.entries(values).filter(([, value]) => value).map(([header, value]) => {
    const { paid, due, discount, method } = data.payments.get(`${month}|${header}`) ?? {};
    const rule = settings(data, header);
    const [year, number] = month.split('-');
    const memo = `${rule.close ? 'Pago del resumen' : 's/factura'} ${number}/${year}${rule.pay === 'auto' ? `, ${PAY.auto.toLowerCase()}` : ''}`;
    // El resumen de una tarjeta cancela lo que se compró con ella.
    const account = rule.close ? `Tarjeta ${header} a pagar` : header;
    let from = UNKNOWN;
    if (method === ACCOUNT) from = CASH;
    else if (method) from = `Tarjeta ${method} a pagar`;
    else if (!rule.close && (rule.pay === 'auto' || !rule.adds)) from = CARDS;
    return entry('expense', paid ?? due ?? lastDay(month), memo, [[account, value + (discount || 0)], ['Descuentos obtenidos', 0, discount || 0], [from, 0, value]], { exact: Boolean(paid ?? due), order: '98' });
  }));
}

function investEntries(data, quotes) {
  const sold = new Map(ledger(data, quotes).sales.map((sale) => [sale.id, sale]));
  const pairs = transfers(data.movements);
  const byId = new Map(data.movements.map((movement) => [movement.id, movement]));
  return data.movements.map((movement) => {
    const { id, at, account, type, asset, quantity, currency, amount, detail } = movement;
    const date = at.slice(0, 10);
    const units = (count, name) => `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 8 }).format(count)} ${name}`;
    const make = (memo, value, lines) => (Number.isFinite(value) && value !== null
      ? entry('invest', date, memo, lines(value), { order: at.slice(11) })
      : { ...entry('invest', date, `${memo}. Falta la cotización de ese día`, [], { order: at.slice(11) }), incomplete: true });
    if (['Compra', 'Venta', 'Vencimiento'].includes(type)) {
      const value = valueOf(movement, quotes).ars;
      const buys = type === 'Compra';
      const sale = sold.get(id);
      const [enters, leaves] = buys ? [asset, currency] : [currency, asset];
      const memo = `${{ Compra: 'Compra de', Venta: 'Venta de', Vencimiento: 'Vencimiento de' }[type]} ${units(quantity, asset)}${sale && !sale.cost ? ', sin costo conocido' : ''}`;
      return make(memo, value, (total) => {
        // Lo que sale, sale por lo que costó; la diferencia es el resultado.
        const cost = sale?.cost ? sale.cost.ars : total;
        return [[place(enters, account), total], [place(leaves, account), 0, cost], ['Resultado por ventas de inversiones', 0, total - cost]];
      });
    }
    const coin = type === 'Renta' ? currency : asset;
    const count = type === 'Renta' ? amount : quantity;
    const known = worth(count, coin, date, quotes).ars;
    const price = quotes?.past?.get(`${coin}|${date}`);
    const dollar = dollarAt(quotes, date);
    const value = known ?? (price && dollar ? count * price * dollar : null);
    const here = place(coin, account);
    if (type === 'Renta') return make(detail === 'Rendimientos del mes' ? `Rendimientos del mes en ${account}` : `Cobro de ${detail || 'renta'} de ${asset}`, value, (total) => [[here, total], ['Rentas de inversiones', 0, total]]);
    if (type === 'Pago') return make(`Pago${detail ? ` a ${detail}` : ''} desde ${account}`, value, (total) => [[`Pagos desde ${account}`, total], [here, 0, total]]);
    const other = pairs.has(id) ? byId.get(pairs.get(id)) : null;
    if (type === 'Depósito') {
      return other ? null // el traspaso se asienta una sola vez, con el retiro
        : make(`Ingreso de ${units(count, coin)}`, value, (total) => [[here, total], [UNKNOWN, 0, total]]);
    }
    if (!other) return make(`Retiro de ${units(count, coin)}`, value, (total) => [[UNKNOWN, total], [here, 0, total]]);
    return make(`Traspaso de ${units(count, coin)}`, value, (total) => {
      const arrived = total * Math.min(1, other.quantity / quantity);
      return [[place(coin, other.account), arrived], ['Comisiones', total - arrived], [here, 0, total]];
    });
  }).filter(Boolean);
}

/** Todos los asientos, en orden y numerados desde 1 cada año. */
export function journal({ tickets, expenses, investments, quotes }) {
  const all = [...marketEntries(tickets, cardsOf(expenses)), ...expenseEntries(expenses), ...investEntries(investments, quotes)]
    .filter(({ lines, incomplete }) => lines.length || incomplete).sort((a, b) => a.order.localeCompare(b.order));
  const counters = new Map();
  return all.map((item) => {
    const year = item.date.slice(0, 4);
    counters.set(year, (counters.get(year) ?? 0) + 1);
    return { ...item, number: counters.get(year) };
  });
}

/** La hoja de un mes, con lo que se trae de las anteriores del mismo año. */
export function sheet(entries, month) {
  const sum = (list) => cents(list.reduce((total, { lines }) => total + lines.reduce((part, { debit }) => part + debit, 0), 0));
  const carried = sum(entries.filter(({ date }) => date.slice(0, 4) === month.slice(0, 4) && date.slice(0, 7) < month));
  const rows = entries.filter(({ date }) => date.startsWith(month));
  const own = sum(rows);
  return { rows, carried, own, total: cents(carried + own) };
}
