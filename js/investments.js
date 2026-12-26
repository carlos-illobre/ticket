// La planilla «Inversiones»: tenencias, movimientos, precios a mano y cierres.
import { closeMail, data as expenses } from './expenses.js';
import { ensureTabs, SHEETS, sheetUrl, spreadsheet, update } from './files.js';
import { api, AuthError } from './google.js';
import { isInvestment, readMovements } from './invest-mail.js';
import { normalize } from './stats.js';

/** Las cuentas que se ofrecen; se pueden sumar otras. */
export const ACCOUNTS = ['Fiwind', 'Bull Market', 'Binance', 'Nexo', 'Backpack', 'Hyperliquid', 'Mercado Pago', 'Ualá'];
export const LIVE = 'Hyperliquid'; // se consulta con su dirección pública

const TABS = {
  holdings: { title: 'Tenencias', headers: ['Cuenta', 'Activo', 'Tipo', 'Cantidad', 'Costo USD', 'Rinde % anual', 'Al'] },
  movements: { title: 'Movimientos', headers: ['ID', 'Fecha', 'Cuenta', 'Operación', 'Activo', 'Cantidad', 'Moneda', 'Importe', 'Detalle'] },
  prices: { title: 'Precios', headers: ['Activo', 'Precio USD', 'Al'] },
  closes: { title: 'Cierres', headers: ['Al', 'Cuenta', 'Activo', 'Tipo', 'Cantidad', 'Precio USD', 'Valor USD', 'Valor ARS', 'Costo USD', 'Dólar'] },
  accounts: { title: 'Cuentas', headers: ['Cuenta', 'Dirección'] },
};
const NAMES = Object.keys(TABS);

let file;
let opening;
let turn = 0;
export let data = null; // { holdings, movements, prices, closes, addresses }
export const url = () => (file ? sheetUrl(file.id) : null);

export function reset() {
  turn += 1;
  file = undefined;
  opening = undefined;
  data = null;
}

async function open() {
  const id = await spreadsheet('Inversiones', 'lector-de-tickets-inversiones');
  return { id, tabs: await ensureTabs(id, Object.values(TABS)) };
}

const number = (value) => (typeof value === 'number' ? value : null);

export async function load() {
  const mine = turn;
  const check = () => { if (mine !== turn) throw new AuthError('Se cambió de cuenta.'); };
  if (!file) {
    const current = opening ??= open();
    let opened;
    try { opened = await current; } finally { if (opening === current) opening = undefined; }
    check();
    file = opened;
  }
  const ranges = NAMES.map((name) => `ranges=${encodeURIComponent(`'${TABS[name].title}'`)}`).join('&');
  let response;
  try {
    response = await api(`${SHEETS}/${file.id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE`);
  } catch (error) {
    check();
    if (error.status === 400 || error.status === 404) file = undefined; // la borraron: se busca otra vez
    throw error;
  }
  check();
  const tables = Object.fromEntries(NAMES.map((name, index) => {
    const [titles = [], ...rows] = response.valueRanges[index].values ?? [];
    const { title, headers } = TABS[name];
    if (headers.some((header, column) => titles[column] !== header)) throw new Error(`En la hoja «${title}» de Inversiones cambiaron los títulos. Tienen que ser: ${headers.join(', ')}.`);
    return [name, rows.map((cells, position) => ({ cells, row: position + 1 })).filter(({ cells }) => cells.some((cell) => cell !== ''))];
  }));
  data = {
    holdings: tables.holdings.filter(({ cells }) => cells[0] && cells[1]).map(({ cells: [account, asset, kind, quantity, cost, rate, at] }) => (
      { account: String(account), asset: String(asset), kind: kind || null, quantity: number(quantity) ?? 0, cost: number(cost), rate: number(rate), at: String(at ?? '') })),
    movements: tables.movements.map(({ cells: [id, at, account, type, asset, quantity, currency, amount, detail] }) => (
      { id: String(id), at: String(at ?? ''), account: String(account), type, asset: String(asset), quantity: number(quantity) ?? 0, currency: String(currency ?? ''), amount: number(amount) ?? 0, detail: String(detail ?? ''), monthly: detail === 'Rendimientos del mes' })),
    prices: new Map(tables.prices.map(({ cells: [asset, usd, at] }) => [String(asset), { usd: number(usd), at }])),
    closes: tables.closes.map(({ cells: [at, account, asset, kind, quantity, price, value, ars, cost, dollar] }) => ({ at: String(at), account, asset, kind, quantity, price: number(price), value: number(value), ars: number(ars), cost: number(cost), dollar: number(dollar) })),
    addresses: new Map(tables.accounts.map(({ cells: [account, address] }) => [String(account), String(address ?? '')])),
  };
  return data;
}

const cell = (value) => (value === null || value === undefined || value === '' ? {}
  : { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value) } });
const append = (name, rows) => ({ appendCells: { sheetId: file.tabs[TABS[name].title], fields: 'userEnteredValue', rows: rows.map((cells) => ({ values: cells.map(cell) })) } });
/** Reescribe una hoja entera, menos los títulos. */
const rewrite = (name, rows) => ({ updateCells: {
  range: { sheetId: file.tabs[TABS[name].title], startRowIndex: 1, startColumnIndex: 0, endColumnIndex: TABS[name].headers.length },
  fields: 'userEnteredValue', rows: rows.map((cells) => ({ values: cells.map(cell) })),
} });

/** La foto de una cuenta: reemplaza la anterior. Desde `at` la actualizan los movimientos. */
export async function saveAccount(account, assets, at, address) {
  await load();
  const others = data.holdings.filter((holding) => holding.account !== account);
  const mine = assets.map((asset) => ({ account, at, ...asset }));
  const requests = [rewrite('holdings', [...others, ...mine].map(({ account: name, asset, kind, quantity, cost, rate, at: when }) => [name, asset, kind, quantity, cost, rate, when]))];
  if (address !== undefined) requests.push(rewrite('accounts', [...new Map([...data.addresses, [account, address]])].filter(([, value]) => value)));
  await update(file.id, requests);
  await load();
}

export async function savePrice(asset, usd, at) {
  await load();
  const prices = new Map([...data.prices, [asset, { usd, at }]]);
  await update(file.id, [rewrite('prices', [...prices].filter(([, price]) => price.usd !== null).map(([name, price]) => [name, price.usd, price.at]))]);
  await load();
}

/** Guarda cómo estaba todo un día. Si ese día ya tenía cierre, lo reemplaza. */
export async function saveClose(at, rows) {
  await load();
  const toRow = ({ at: when, account, asset, kind, quantity, price, value, ars, cost, dollar }) => [when, account, asset, kind, quantity, price, value, ars, cost, dollar];
  await update(file.id, [rewrite('closes', [...data.closes.filter((close) => close.at !== at), ...rows.map((row) => ({ at, ...row }))].map(toRow))]);
  await load();
}

/**
 * Pasa a Movimientos los avisos que llegaron por email. Primero se guardan y después
 * se da por leído el email: si algo se corta, el identificador evita repetirlos.
 */
export async function applyMail() {
  const pending = (expenses?.mail ?? []).filter((mail) => !mail.state && isInvestment(mail));
  const read = pending.map((mail) => ({ mail, movements: readMovements(mail) }));
  const known = new Set(data.movements.map(({ id }) => id));
  const fresh = read.flatMap(({ movements }) => movements ?? []).filter(({ id }) => !known.has(id));
  if (fresh.length) {
    await update(file.id, [append('movements', fresh.map(({ id, at, account, type, asset, quantity, currency, amount, detail }) => [id, at, account, type, asset, quantity || '', currency, amount || '', detail]))]);
    await load();
  }
  const done = read.filter(({ movements }) => movements).map(({ mail }) => mail.row);
  if (done.length) await closeMail(done, 'Inversiones');
  unread = read.filter(({ movements }) => !movements).map(({ mail }) => mail);
  return fresh.length;
}
export let unread = []; // operaciones con un formato que no se conoce
export async function discard(mail) {
  await closeMail([mail.row], 'Descartado');
  unread = unread.filter((other) => other !== mail);
}

export const sameName = (a, b) => normalize(a) === normalize(b);
