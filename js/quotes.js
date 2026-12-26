// Cotizaciones públicas, sin clave. Se piden listas completas: ningún sitio se
// entera de qué activos hay en la cuenta.
const get = async (url, options) => {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
};
const LISTS = [['arg_bonds', 'Bono', 100], ['arg_notes', 'Letra', 100], ['arg_stocks', 'Acción', 1], ['arg_cedears', 'Acción', 1]];

let kept;
let keptAt = 0;

/** { dollar, official, crypto, market, history, failed }. Lo que no responde queda vacío y se avisa en `failed`. */
export async function loadQuotes() {
  if (kept && !kept.failed.length && Date.now() - keptAt < 300_000) return kept;
  const failed = [];
  const attempt = (name, task, empty) => task().catch(() => { failed.push(name); return empty; });
  const [dollars, coins, history, ...lists] = await Promise.all([
    attempt('el dólar', () => get('https://dolarapi.com/v1/dolares'), []),
    attempt('las criptomonedas', () => get('https://data-api.binance.vision/api/v3/ticker/price'), []),
    attempt('el dólar de otros días', () => get('https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa'), []),
    ...LISTS.map(([name, kind]) => attempt(`${kind === 'Acción' ? 'las acciones' : `los ${kind === 'Bono' ? 'bonos' : 'precios de letras'}`}`, () => get(`https://data912.com/live/${name}`), [])),
  ]);
  const rate = (house) => dollars.find(({ casa }) => casa === house);
  const crypto = new Map([['USDT', 1], ['USDC', 1], ['DAI', 1]]);
  for (const { symbol, price } of coins) if (symbol.endsWith('USDT') && Number(price) > 0) crypto.set(symbol.slice(0, -4), Number(price));
  const market = new Map();
  lists.forEach((list, index) => {
    const [, kind, per] = LISTS[index];
    for (const { symbol, c } of list) if (c > 0 && !market.has(symbol)) market.set(symbol, { price: c / per, kind });
  });
  kept = {
    dollar: rate('bolsa')?.venta ?? null, official: rate('oficial')?.compra ?? null, crypto, market,
    history: history.map(({ fecha, venta }) => ({ date: fecha, value: venta })).filter(({ value }) => value > 0).sort((a, b) => a.date.localeCompare(b.date)),
    failed: [...new Set(failed)],
  };
  keptAt = Date.now();
  return kept;
}

const past = new Map();
/** El cierre de cada cripto en cada día pedido: Map «BTC|2026-05-04» → dólares. */
export async function pastPrices(wanted) {
  const missing = [...new Map(wanted.map((item) => [`${item.asset}|${item.date}`, item]))].filter(([key]) => !past.has(key));
  await Promise.all(missing.map(async ([key, { asset, date }]) => {
    try {
      const [day] = await get(`https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(asset)}USDT&interval=1d&startTime=${Date.parse(`${date}T00:00:00Z`)}&limit=1`);
      if (day) past.set(key, Number(day[4]));
    } catch { /* sin precio, esa operación queda marcada como incompleta */ }
  }));
  return past;
}

/** Lo que hay en una dirección de Hyperliquid. Es información pública: no usa claves. */
export async function hyperliquid(address) {
  const ask = (type) => get('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, user: address }) });
  const [spot, perps] = await Promise.all([ask('spotClearinghouseState'), ask('clearinghouseState')]);
  const assets = new Map();
  const put = (asset, quantity) => { if (quantity) assets.set(asset, (assets.get(asset) ?? 0) + quantity); };
  for (const { coin, total } of spot.balances) put(coin.replace(/^U(BTC|ETH|SOL)$/, '$1'), Number(total));
  put('USDC', Number(perps.marginSummary.accountValue));
  return [...assets].map(([asset, quantity]) => ({ asset, quantity, kind: null, cost: null, rate: null }));
}
