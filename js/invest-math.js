// Las inversiones: tenencias, costos, ganancias y rentas. Funciones puras.
import { shiftMonth } from './stats.js';

export const KINDS = ['Dinero', 'Cripto', 'Acción', 'Bono', 'Letra', 'Fondo', 'Deuda'];
const DOLLARS = ['USD', 'USDT', 'USDC', 'DAI']; // a los fines del costo, valen un dólar
const isCash = (asset) => asset === 'ARS' || asset === 'USD';

/** Qué es un activo, por su sigla y las listas de cotizaciones. */
export function kindOf(asset, quotes) {
  if (isCash(asset)) return 'Dinero';
  if (quotes?.market.has(asset)) return quotes.market.get(asset).kind;
  if (/^[STD]\d{1,2}[A-Z]\d$/.test(asset)) return 'Letra';
  if (/^[A-Z]{2,3}\d{2}$/.test(asset)) return 'Bono';
  return 'Cripto';
}

/** El dólar de un día; si no hubo rueda, el anterior. null si no se sabe. */
export function dollarAt(quotes, date) {
  const history = quotes?.history ?? [];
  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (history[middle].date <= date) low = middle + 1; else high = middle;
  }
  return low ? history[low - 1].value : null;
}

/** Un importe en dólares y en pesos del día en que se hizo la operación. */
export function worth(amount, currency, date, quotes) {
  const dollar = dollarAt(quotes, date);
  if (currency === 'ARS') return { usd: dollar ? amount / dollar : null, ars: amount };
  if (DOLLARS.includes(currency)) return { usd: amount, ars: dollar ? amount * dollar : null };
  return { usd: null, ars: null };
}

/** Cuánto vale hoy una unidad, en dólares. null si no hay cotización. */
export function priceOf(asset, data, quotes) {
  if (asset === 'USD') return 1;
  if (asset === 'ARS') return quotes?.dollar ? 1 / quotes.dollar : null;
  const market = quotes?.market.get(asset);
  if (market && quotes.dollar) return market.price / quotes.dollar;
  return quotes?.crypto.get(asset) ?? data.prices.get(asset)?.usd ?? null;
}

/** Los movimientos en orden, sin repetidos. */
const inOrder = (movements) => [...movements].sort((a, b) => a.at.localeCompare(b.at));

/**
 * Los retiros que aparecen como depósito en otra cuenta propia: Map id → id del otro.
 * Mismo activo, hasta dos días de diferencia y hasta 1 % menos, por la comisión.
 */
export function transfers(movements) {
  const pairs = new Map();
  const days = (a, b) => (Date.parse(b.at.slice(0, 10)) - Date.parse(a.at.slice(0, 10))) / 86_400_000;
  const deposits = inOrder(movements).filter(({ type }) => type === 'Depósito');
  for (const out of inOrder(movements).filter(({ type }) => type === 'Retiro')) {
    const match = deposits.filter((entry) => !pairs.has(entry.id) && entry.account !== out.account && entry.asset === out.asset
      && Math.abs(days(out, entry)) <= 2 && entry.quantity <= out.quantity * 1.0001 && entry.quantity >= out.quantity * 0.99)
      .sort((a, b) => Math.abs(a.quantity - out.quantity) - Math.abs(b.quantity - out.quantity))[0];
    if (match) pairs.set(match.id, out.id).set(out.id, match.id);
  }
  return pairs;
}

/** Cómo cambia lo que hay en una cuenta: [[activo, cantidad]]. */
function effects({ type, asset, quantity, currency, amount }) {
  if (type === 'Compra') return [[asset, quantity], [currency, -amount]];
  if (type === 'Venta' || type === 'Vencimiento') return [[asset, -quantity], [currency, amount]];
  if (type === 'Depósito') return [[asset, quantity]];
  if (type === 'Retiro' || type === 'Pago') return [[asset, -quantity]];
  return [[currency, amount]]; // Renta
}

/**
 * Lo que hay en cada cuenta: la última foto más los movimientos posteriores.
 * Sin foto no se puede saber, y la cuenta no aparece.
 */
export function positions(data) {
  const accounts = new Map();
  for (const { account, at, asset, kind, quantity, cost, rate } of data.holdings) {
    if (!accounts.has(account)) accounts.set(account, { at, assets: new Map() });
    accounts.get(account).assets.set(asset, { asset, kind, quantity, cost, rate });
  }
  for (const movement of inOrder(data.movements)) {
    const account = accounts.get(movement.account);
    if (!account || movement.at <= account.at) continue;
    // Los intereses del mes llegan juntos: de los días anteriores a la foto ya están contados.
    let part = 1;
    if (movement.monthly && account.at.slice(0, 7) === movement.at.slice(0, 7)) {
      const last = Number(movement.at.slice(8, 10));
      part = (last - Number(account.at.slice(8, 10))) / last;
    }
    for (const [asset, change] of effects(movement)) {
      const held = account.assets.get(asset) ?? { asset, kind: null, quantity: 0, cost: null, rate: null };
      // El costo escrito a mano acompaña a la cantidad: una venta se lleva su parte.
      const cost = held.cost !== null && change < 0 && held.quantity > 0 ? held.cost * Math.max(0, 1 + change / held.quantity) : held.cost;
      account.assets.set(asset, { ...held, quantity: held.quantity + change * part, cost, touched: held.touched || (change > 0 && movement.type === 'Compra') });
    }
  }
  return accounts;
}

/** Los cambios entre dos criptos necesitan la cotización de ese día: [{ asset, date }]. */
export function swapsToPrice(movements) {
  const isMoney = (asset) => asset === 'ARS' || DOLLARS.includes(asset);
  return movements.filter(({ type, asset, currency }) => ['Compra', 'Venta'].includes(type) && !isMoney(currency) && !DOLLARS.includes(asset))
    .map(({ currency, at }) => ({ asset: currency, date: at.slice(0, 10) }));
}

/** Para el libro diario: además, las criptos que entraron o salieron sin comprarse ni venderse. */
export const movesToPrice = (movements) => [...swapsToPrice(movements), ...movements
  .filter(({ type }) => ['Depósito', 'Retiro', 'Pago', 'Renta'].includes(type))
  .map(({ type, asset, currency, at }) => ({ asset: type === 'Renta' ? currency : asset, date: at.slice(0, 10) }))
  .filter(({ asset }) => asset !== 'ARS' && !DOLLARS.includes(asset))];

/** Cuánto valió una operación, por lo que se pagó o cobró. */
export function valueOf({ asset, quantity, currency, amount, at }, quotes) {
  const date = at.slice(0, 10);
  const direct = worth(amount, currency, date, quotes);
  if (direct.usd !== null || direct.ars !== null) return direct;
  if (DOLLARS.includes(asset)) return worth(quantity, asset, date, quotes);
  const price = quotes?.past?.get(`${currency}|${date}`);
  return price ? worth(amount * price, 'USD', date, quotes) : direct;
}

/**
 * El costo promedio de cada activo y lo ganado en cada venta. Un solo promedio por
 * activo entre todas las cuentas: así los traspasos no cambian nada.
 * Cambiar una cripto por otra es vender una y comprar la otra.
 * En una venta, `missing` es la parte de la que no se conoce la compra.
 */
export function ledger(data, quotes) {
  const pools = new Map();
  const sales = [];
  const poolOf = (asset) => {
    if (!pools.has(asset)) pools.set(asset, { quantity: 0, usd: 0, ars: 0 });
    return pools.get(asset);
  };
  const enter = (asset, quantity, value) => {
    if (isCash(asset)) return;
    const pool = poolOf(asset);
    pool.quantity += quantity;
    pool.usd += value.usd ?? NaN;
    pool.ars += value.ars ?? NaN;
  };
  const leave = ({ id, at, account, type }, asset, quantity, currency, amount, value) => {
    if (isCash(asset)) return;
    const pool = poolOf(asset);
    const known = Math.min(quantity, pool.quantity);
    const part = pool.quantity > 0 ? known / pool.quantity : 0;
    const cost = { usd: pool.usd * part, ars: pool.ars * part };
    if (part >= 1) pools.delete(asset); // se vendió todo: el próximo promedio arranca limpio
    else {
      pool.quantity -= known;
      pool.usd -= cost.usd;
      pool.ars -= cost.ars;
    }
    const missing = 1 - known / quantity;
    const complete = missing < 0.001 && Number.isFinite(cost.ars) && value.ars !== null;
    sales.push({
      id, at, account, type, asset, quantity, currency, amount, missing: missing < 0.001 ? 0 : missing, value,
      cost: complete ? cost : null, gain: complete ? { usd: value.usd - cost.usd, ars: value.ars - cost.ars } : null,
    });
  };
  for (const movement of inOrder(data.movements)) {
    const { type, asset, quantity, currency, amount } = movement;
    if (!['Compra', 'Venta', 'Vencimiento'].includes(type) || !(quantity > 0)) continue;
    const value = valueOf(movement, quotes);
    if (type === 'Compra') {
      leave({ ...movement, type: 'Cambio' }, currency, amount, asset, quantity, value);
      enter(asset, quantity, value);
    } else {
      leave(movement, asset, quantity, currency, amount, value);
      enter(currency, amount, value);
    }
  }
  return { pools, sales };
}

/** Todo lo que hace falta para mostrar: cuentas con sus activos valuados, totales y renta. */
export function portfolio(data, quotes, live = []) {
  const { pools } = ledger(data, quotes);
  const accounts = [...positions(data)].map(([name, { at, assets }]) => ({ name, at, assets: [...assets.values()] }));
  accounts.push(...live); // las que se consultan en el momento
  const held = new Map();
  for (const { assets } of accounts) for (const { asset, quantity } of assets) held.set(asset, (held.get(asset) ?? 0) + quantity);
  let unpriced = 0;
  const valued = accounts.map((account) => {
    const assets = account.assets.map((entry) => {
      const kind = entry.kind ?? kindOf(entry.asset, quotes);
      const price = priceOf(entry.asset, data, quotes);
      const sign = kind === 'Deuda' ? -1 : 1;
      const value = price === null ? null : entry.quantity * price * sign;
      const pool = pools.get(entry.asset);
      let cost = entry.cost !== null && entry.cost !== undefined && !entry.touched ? entry.cost : null;
      if (cost === null && pool && pool.quantity >= held.get(entry.asset) * 0.999 && pool.quantity > 0) cost = (pool.usd / pool.quantity) * entry.quantity;
      if (!(cost >= 0) || kind === 'Dinero' || kind === 'Deuda') cost = null;
      return { ...entry, kind, price, value, cost, gain: cost > 0 && value !== null ? value / cost - 1 : null, monthly: value !== null && entry.rate ? (value * entry.rate) / 1200 : 0 };
    }).filter(({ quantity, value }) => Math.abs(quantity) > 1e-9 && (value === null || Math.abs(value) >= 0.005));
    unpriced += assets.filter(({ value }) => value === null).length;
    assets.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    return { ...account, assets, value: add(assets, 'value'), monthly: add(assets, 'monthly') };
  }).sort((a, b) => b.value - a.value);
  const kinds = new Map();
  for (const { assets } of valued) for (const { kind, value } of assets) kinds.set(kind, (kinds.get(kind) ?? 0) + (value ?? 0));
  return {
    accounts: valued, total: add(valued, 'value'), monthly: add(valued, 'monthly'), unpriced,
    kinds: [...kinds].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
  };
}
const add = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);

/** Lo cobrado (dividendos, intereses, cupones) entre dos fechas, en dólares, por mes. */
export function incomeByMonth(data, quotes, today, count = 12) {
  const months = Array.from({ length: count }, (_, index) => shiftMonth(today, index - count + 1));
  return months.map((month) => ({ month, total: data.movements.filter(({ type, at }) => type === 'Renta' && at.startsWith(month))
    .reduce((sum, { amount, currency, at }) => sum + (incomeUsd(amount, currency, at, quotes) ?? 0), 0) }));
}
const incomeUsd = (amount, currency, at, quotes) => worth(amount, currency, at.slice(0, 10), quotes).usd ?? (quotes?.crypto.has(currency) ? amount * quotes.crypto.get(currency) : null);

/** El informe de un año para el contador. `close`: el cierre guardado, si hay. */
export function report(data, quotes, year) {
  const inYear = ({ at }) => at.startsWith(String(year));
  const sales = ledger(data, quotes).sales.filter(inYear);
  const byKind = new Map();
  for (const sale of sales) {
    const kind = kindOf(sale.asset, quotes);
    if (!byKind.has(kind)) byKind.set(kind, { kind, sales: [], gains: 0, losses: 0, unknown: 0 });
    const group = byKind.get(kind);
    group.sales.push(sale);
    if (!sale.gain) group.unknown += 1;
    else if (sale.gain.ars >= 0) group.gains += sale.gain.ars;
    else group.losses += sale.gain.ars;
  }
  const income = new Map();
  for (const { type, asset, currency, amount, at } of data.movements.filter(inYear)) {
    if (type !== 'Renta') continue;
    const key = `${asset}|${currency}`;
    const row = income.get(key) ?? { asset, currency, amount: 0, ars: 0 };
    const usd = incomeUsd(amount, currency, at, quotes);
    const dollar = dollarAt(quotes, at.slice(0, 10));
    row.amount += amount;
    row.ars += currency === 'ARS' ? amount : usd !== null && dollar ? usd * dollar : NaN;
    income.set(key, row);
  }
  return { sales: [...byKind.values()], income: [...income.values()].sort((a, b) => b.ars - a.ars) };
}
