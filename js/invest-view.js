// La sección Inversiones: cuánto hay, cuánto rinde y el informe para el contador.
import { $, button, card, el, empty, icon, money, monthName, notice, percent, quantity, shortDate, toast, whole } from './dom.js';
import { parseAmount } from './expense-math.js';
import * as store from './investments.js';
import { incomeByMonth, KINDS, kindOf, portfolio, report } from './invest-math.js';

const today = () => new Date().toLocaleDateString('sv');
const now = () => new Date().toLocaleString('sv').slice(0, 16);
const dollars = (value) => `US$ ${whole.format(value)}`;
const exact = (value) => (value === null || value === undefined || Number.isNaN(value) ? '–' : money.format(value));
const units = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 8 });
const amountOf = (value) => (Math.abs(value) >= 1000 ? quantity : units).format(value);

const dialog = $('invest');
let submit = null;
$('invest-form').addEventListener('submit', (event) => { event.preventDefault(); submit?.(); });
$('invest-form').addEventListener('input', () => { $('invest-error').hidden = true; });
function show(title, body, ...foot) {
  submit = null;
  $('invest-title').textContent = title;
  $('invest-error').hidden = true;
  $('invest-body').replaceChildren(...body.filter(Boolean));
  $('invest-foot').replaceChildren(...foot.filter(Boolean));
  if (!dialog.open) dialog.showModal();
}
function fail(message) {
  $('invest-error-text').textContent = message;
  $('invest-error').hidden = false;
}
async function run(task, context, done) {
  const controls = [...dialog.querySelectorAll('button, input, select')].filter((node) => !node.disabled);
  for (const node of controls) node.disabled = true;
  try {
    await context.ensure();
    await task();
    dialog.close();
    context.changed();
    toast(done);
  } catch (error) {
    fail(error.message);
  } finally {
    for (const node of controls) node.disabled = false;
  }
}

/** Dibuja la sección. `context`: { ensure, changed, quotes, live, expenses, report }. */
export function renderInvestments(container, data, context) {
  const { quotes, live } = context;
  const totals = portfolio(data, quotes, live);
  const head = el('div', undefined, 'row expense-head');
  head.append(el('h2', 'Inversiones', 't-title grow'),
    button('Informe', 'file-text', 'btn-soft', () => { location.hash = '#informe'; }),
    button('Cargar cuenta', 'plus', 'btn-primary', () => chooseAccount(data, context)));
  const warnings = [];
  if (quotes.failed.length) warnings.push(notice('urgent', 'circle-alert', `No se pudo actualizar: ${quotes.failed.join(', ')}. Puede faltar algún valor.`));
  for (const mail of store.unread) {
    warnings.push(notice('urgent', 'mail', `No pude leer un aviso: ${mail.subject}. Cargalo a mano en la cuenta.`, button('Listo', 'check', 'sm', async () => {
      try { await context.ensure(); await store.discard(mail); context.changed(); } catch (error) { context.problem(error.message); }
    })));
  }
  if (!totals.accounts.length) {
    container.replaceChildren(head, ...warnings, empty('wallet', 'Cargá lo que tenés hoy',
      'Una vez por cuenta: qué activos y qué cantidad. Los precios los busca la app, y las operaciones que llegan por email la actualizan.'));
    return;
  }

  const hero = el('div', undefined, 'hero');
  const total = el('span', undefined, 'hero-n num');
  total.append(el('span', 'US$', 'peso'), whole.format(totals.total));
  hero.append(el('span', 'Tenés', 'hero-label'), total);
  if (quotes.dollar) hero.append(el('span', `$ ${whole.format(totals.total * quotes.dollar)} · dólar MEP $ ${whole.format(quotes.dollar)}`, 'quiet'));

  const columns = el('div', undefined, 'columns');
  const left = el('div', undefined, 'column');
  const right = el('div', undefined, 'column');
  left.append(...[card('', null, hero), passiveCard(data, totals, context)].filter(Boolean));
  const positive = totals.kinds.filter(({ value }) => value > 0);
  const kinds = card('part', el('h2', 'Por tipo', 't-section'), positive.length > 0 && bars(positive));
  if (kinds) left.append(kinds);
  right.append(...totals.accounts.map((account) => accountCard(account, data, context)));
  columns.append(left, right);
  container.replaceChildren(head, ...warnings, columns);
}

function bars(rows) {
  const total = rows.reduce((sum, { value }) => sum + value, 0);
  const node = el('div', undefined, 'shares');
  for (const { name, value } of rows) {
    const line = el('div', undefined, 'share');
    const track = el('span', undefined, 'share-track');
    const fill = el('span');
    fill.style.width = `${(value / rows[0].value) * 100}%`;
    track.append(fill);
    line.append(el('span', name, 'share-name'), el('span', `${dollars(value)} · ${Math.round((value / total) * 100)} %`, 'num quiet'), track);
    node.append(line);
  }
  return node;
}

/** El ingreso pasivo: lo que rinde, contra los gastos, y lo que de verdad se cobró. */
function passiveCard(data, { monthly }, { quotes, expenses }) {
  const hero = el('div', undefined, 'hero');
  const amount = el('span', undefined, 'hero-n num');
  amount.append(el('span', 'US$', 'peso'), whole.format(monthly));
  hero.append(el('span', 'Rinde por mes', 'hero-label'), amount);
  if (!monthly) hero.append(el('span', 'Poné cuánto rinde por año cada activo que paga intereses, dividendos o cupones.', 'quiet'));
  const parts = [hero];
  const spent = expenses && quotes.dollar ? expenses.average / quotes.dollar : 0;
  if (spent > 0 && monthly > 0) {
    const cover = monthly / spent;
    const line = el('div', undefined, 'share');
    const track = el('span', undefined, 'share-track');
    const fill = el('span');
    fill.style.width = `${Math.min(100, cover * 100)}%`;
    track.append(fill);
    line.append(el('span', `Cubre el ${Math.round(cover * 100)} % de tus gastos`, 'share-name'), el('span', `${dollars(spent)} por mes`, 'num quiet'), track);
    parts.push(line, el('span', `Contra el promedio de ${expenses.months === 1 ? 'el último mes completo' : `los últimos ${expenses.months} meses completos`}. No cuenta la suba o baja de precio.`, 'quieter'));
  }
  const income = incomeByMonth(data, quotes, today().slice(0, 7)).filter(({ total }) => total > 0).slice(-3).reverse();
  if (income.length) {
    const list = el('div', undefined, 'amounts');
    list.append(el('h3', 'Cobrado', 'group-head'));
    for (const { month, total } of income) {
      const line = el('div', undefined, 'line');
      line.append(el('span', monthName(month)), el('b', `US$ ${money.format(total)}`, 'num'));
      list.append(line);
    }
    parts.push(list);
  }
  return card('', null, ...parts);
}

function accountCard(account, data, context) {
  const list = el('div', undefined, 'list');
  for (const { asset, quantity: held, value, gain, rate, kind } of account.assets) {
    const item = el('button', undefined, 'item');
    item.type = 'button';
    const main = el('span', undefined, 'main');
    main.append(el('span', asset, 't-row'), el('span', [amountOf(held), kind !== 'Dinero' && kind, rate && `rinde ${units.format(rate)} %`].filter(Boolean).join(' · '), 'quiet'));
    const end = el('span', undefined, 'end');
    end.append(el('span', value === null ? 'Sin precio' : dollars(value), value === null ? 'pill sm urgent' : 't-row num'));
    if (gain !== null) end.append(el('span', percent.format(gain), 'quieter'));
    item.append(main, end);
    item.addEventListener('click', () => (value === null ? openPrice(asset, data, context) : openAccount(account.name, data, context)));
    list.append(item);
  }
  const title = el('h2', account.name, 't-section');
  const node = card('account', title, account.assets.length ? list : el('p', 'Sin activos.', 'quiet plain'));
  const amount = el('b', dollars(account.value), 'num');
  title.after(el('span', undefined, 'grow'), amount);
  const foot = el('div', undefined, 'row');
  foot.append(el('span', account.live ? 'Consultada recién' : `Actualizada el ${shortDate(account.at.slice(0, 10))}, más los avisos`, 'quieter grow'), button('Actualizar', 'pencil', 'btn-plain sm', () => openAccount(account.name, data, context)));
  node.lastChild.append(foot);
  return node;
}

function chooseAccount(data, context) {
  const loaded = new Set([...data.holdings.map(({ account }) => account), ...data.addresses.keys()]);
  const list = el('div', undefined, 'list');
  const names = [...new Set([...store.ACCOUNTS, ...loaded])].sort((a, b) => loaded.has(a) - loaded.has(b));
  for (const name of names) {
    const item = el('button', undefined, 'item');
    item.type = 'button';
    const main = el('span', undefined, 'main');
    main.append(el('span', name, 't-row'), el('span', loaded.has(name) ? 'Ya cargada' : 'Falta cargar', 'quiet'));
    item.append(main, icon('chevron-right', 'icon chev'));
    item.addEventListener('click', () => openAccount(name, data, context));
    list.append(item);
  }
  const other = el('input', undefined, 'input');
  other.placeholder = 'Otra cuenta';
  other.maxLength = 40;
  other.setAttribute('aria-label', 'Otra cuenta');
  const next = el('button', 'Seguir', 'btn');
  next.type = 'submit';
  const row = el('div', undefined, 'row');
  row.append(other, next);
  show('¿Qué cuenta?', [list, row]);
  submit = () => (other.value.trim() ? openAccount(names.find((name) => store.sameName(name, other.value)) ?? other.value.trim(), data, context) : fail('Escribí el nombre de la cuenta.'));
}

/** La foto de una cuenta: lo que muestra hoy su aplicación. */
function openAccount(name, data, context) {
  if (name === store.LIVE) return openAddress(name, data, context);
  const { quotes } = context;
  const account = portfolio(data, quotes).accounts.find((one) => one.name === name);
  const rows = el('div', undefined, 'bills assets');
  const add = (entry = {}) => {
    const row = el('div', undefined, 'asset');
    const input = (label, value, { mode = 'decimal', placeholder = '', className = 'input num' } = {}) => {
      const node = el('input', undefined, className);
      node.value = value;
      node.inputMode = mode;
      node.placeholder = placeholder;
      node.autocomplete = 'off';
      const box = el('label', undefined, 'cell');
      box.append(el('span', label, 'cap'), node);
      row.append(box);
      return node;
    };
    const asset = input('Activo', entry.asset ?? '', { mode: 'text', placeholder: 'BTC, AL30…', className: 'input' });
    asset.maxLength = 20;
    const kind = el('select', undefined, 'select');
    for (const option of KINDS) kind.append(el('option', option));
    kind.value = entry.kind ?? 'Cripto';
    kind.touched = Boolean(entry.kind);
    kind.addEventListener('change', () => { kind.touched = true; });
    asset.addEventListener('change', () => {
      asset.value = asset.value.trim().toUpperCase();
      if (!kind.touched && asset.value) kind.value = kindOf(asset.value, quotes);
    });
    const kindBox = el('label', undefined, 'cell');
    kindBox.append(el('span', 'Tipo', 'cap'), kind);
    row.append(kindBox);
    const text = (value) => (value === null || value === undefined ? '' : units.format(value));
    const count = input('Cantidad', text(entry.quantity));
    const cost = input('Costó US$', entry.cost ? money.format(entry.cost) : '', { placeholder: 'si sabés' });
    const rate = input('Rinde % anual', text(entry.rate), { placeholder: '0' });
    // Lo que no se toca se guarda como estaba, con todos sus decimales.
    row.read = () => ({ asset: asset.value.trim().toUpperCase(), kind: kind.value,
      quantity: count.value === text(entry.quantity) ? entry.quantity ?? null : decimal(count.value), cost: cost.value ? decimal(cost.value) : null, rate: rate.value ? decimal(rate.value) : null });
    const drop = el('button', undefined, 'btn btn-plain btn-icon');
    drop.type = 'button';
    drop.setAttribute('aria-label', 'Quitar este activo');
    drop.append(icon('x'));
    drop.addEventListener('click', () => row.remove());
    row.append(drop);
    rows.append(row);
    return asset;
  };
  for (const entry of account?.assets ?? []) add(entry);
  if (!account) add();
  const save = el('button', 'Guardar', 'btn btn-primary');
  save.type = 'submit';
  show(name, [
    el('p', 'Copiá lo que muestra hoy la cuenta. Bonos y letras, en nominales. La plata sin invertir va como ARS o USD, y lo que debés, con el tipo Deuda.', 'quiet plain'),
    rows, button('Agregar activo', 'plus', 'btn-soft sm', () => add().focus()),
  ], el('span', undefined, 'spacer'), save);
  dialog.classList.add('lg');
  submit = () => {
    const assets = [...rows.children].map((row) => row.read()).filter(({ asset, quantity: count }) => asset || count);
    const names = assets.map(({ asset }) => asset);
    if (assets.some(({ asset }) => !asset)) return fail('A una cantidad le falta el activo.');
    if (assets.some(({ quantity: count }) => !Number.isFinite(count))) return fail('Falta una cantidad, o no la entiendo. Escribila como 1.234,56.');
    if (assets.some(({ cost, rate }) => Number.isNaN(cost) || Number.isNaN(rate))) return fail('No entiendo un costo o un rendimiento.');
    if (new Set(names).size < names.length) return fail('Hay un activo repetido: sumalos en un solo renglón.');
    return run(() => store.saveAccount(name, assets, now()), context, `${name}: guardado`);
  };
}

/** Acá la coma siempre es decimal: «0,012» no son doce. El punto solo, si no separa miles, también. */
function decimal(text) {
  const clean = text.replace(/[\s$%]/g, '');
  if (clean.includes(',')) return Number(clean.replaceAll('.', '').replace(',', '.'));
  if (/^0\.\d+$/.test(clean)) return Number(clean);
  return parseAmount(clean) ?? NaN;
}

function openAddress(name, data, context) {
  const input = el('input', undefined, 'input');
  input.value = data.addresses.get(name) ?? '';
  input.placeholder = '0x…';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Dirección pública');
  const save = el('button', 'Guardar', 'btn btn-primary');
  save.type = 'submit';
  show(name, [el('p', 'Pegá la dirección pública de tu cuenta. Solo sirve para mirar: nunca pongas la frase de recuperación ni una clave privada.', 'quiet plain'), input], el('span', undefined, 'spacer'), save);
  submit = () => {
    const address = input.value.trim();
    if (address && !/^0x[0-9a-f]{40}$/i.test(address)) return fail('Una dirección empieza con 0x y tiene 42 caracteres.');
    return run(() => store.saveAccount(name, [], now(), address), context, `${name}: guardado`);
  };
}

function openPrice(asset, data, context) {
  const input = el('input', undefined, 'input num');
  input.inputMode = 'decimal';
  input.value = data.prices.get(asset)?.usd ? units.format(data.prices.get(asset).usd) : '';
  input.setAttribute('aria-label', 'Precio en dólares');
  const save = el('button', 'Guardar', 'btn btn-primary');
  save.type = 'submit';
  show(asset, [el('p', 'No encontré su cotización. ¿Cuánto vale una unidad, en dólares?', 'quiet plain'), input], el('span', undefined, 'spacer'), save);
  input.focus();
  submit = () => {
    const price = decimal(input.value);
    if (!(price > 0)) return fail('Escribí el precio de una unidad, en dólares.');
    return run(() => store.savePrice(asset, price, today()), context, `${asset}: guardado`);
  };
}

/* ---------- Informe ---------- */

/** Las tenencias de hoy, como se guardan en un cierre. */
export function closing(data, { quotes, live }) {
  return portfolio(data, quotes, live).accounts.flatMap(({ name, assets }) => assets.map(({ asset, kind, quantity: held, price, value, cost }) => (
    { account: name, asset, kind, quantity: held, price, value, ars: value !== null && quotes.dollar ? value * quotes.dollar : null, cost, dollar: quotes.dollar })));
}

export function renderReport(container, data, context, chosen) {
  const { quotes } = context;
  const current = Number(today().slice(0, 4));
  const year = chosen || (today().slice(5) < '07-01' ? current - 1 : current); // hasta junio se mira el año que cerró
  const end = `${year}-12-31`;
  // El cierre más cercano al 31/12 que no sea posterior; si no hay, lo de hoy.
  const saved = data.closes.map(({ at }) => at).filter((at) => at.startsWith(String(year))).sort().at(-1);
  const rows = saved ? data.closes.filter(({ at }) => at === saved) : year === current ? closing(data, context) : [];
  const at = saved ?? today();
  const { sales, income } = report(data, quotes, year);

  const head = el('div', undefined, 'row expense-head no-print');
  head.append(button('Inversiones', 'arrow-left', 'btn-plain sm', () => { location.hash = '#inversiones'; }), el('span', undefined, 'grow'));
  for (const other of [year - 1, year + 1].filter((one) => one <= current)) head.append(button(String(other), 'calendar', 'btn-plain sm', () => { location.hash = `#informe/${other}`; }));
  head.append(button('CSV', 'download', 'btn-soft', () => download(`inversiones-${year}.csv`, tables)), button('Imprimir o PDF', 'printer', 'btn-primary', () => window.print()));

  const notes = [];
  if (at !== end) notes.push(notice('info', 'calendar', rows.length ? `Estas son las tenencias al ${shortDate(at)}, no al 31/12.` : `No hay un cierre guardado de ${year}.`));
  const missing = sales.reduce((sum, { unknown }) => sum + unknown, 0);
  if (missing) notes.push(notice('urgent', 'triangle-alert', `${missing === 1 ? 'De 1 venta no se conoce' : `De ${missing} ventas no se conoce`} el costo completo: no ${missing === 1 ? 'está' : 'están'} en los resultados.`));
  if (year === current) {
    const done = saved === today();
    const keep = button(done ? 'Guardar de nuevo' : 'Guardar el cierre de hoy', 'save', 'btn-soft sm', async () => {
      keep.disabled = true;
      try {
        await context.ensure();
        await store.saveClose(today(), closing(data, context));
        context.changed();
        toast('Cierre guardado');
      } catch (error) { context.problem(error.message); keep.disabled = false; }
    });
    const text = done ? 'El cierre de hoy está guardado.' : 'El 31/12 la app guarda sola el cierre si la abrís ese día.';
    const line = notice('info', 'save', text, keep);
    line.classList.add('no-print');
    notes.push(line);
  }

  const total = (key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
  const tables = [
    { title: `Tenencias al ${shortDate(at)}`, headers: ['Cuenta', 'Activo', 'Tipo', 'Cantidad', 'Precio US$', 'Valor US$', 'Valor $', 'Costo US$'],
      rows: rows.map((row) => [row.account, row.asset, row.kind, amountOf(row.quantity), row.price === null ? '–' : units.format(Number(row.price.toPrecision(6))), exact(row.value), exact(row.ars), exact(row.cost)]),
      foot: rows.length ? ['Total', '', '', '', '', exact(total('value')), exact(total('ars')), ''] : null },
    { title: `Resultado de las ventas de ${year}, en pesos`, headers: ['Tipo', 'Ventas', 'Ganancias $', 'Pérdidas $', 'Resultado $', 'Sin costo conocido'],
      rows: sales.map(({ kind, sales: list, gains, losses, unknown }) => [kind, String(list.length), exact(gains), exact(losses), exact(gains + losses), String(unknown)]) },
    { title: `Rentas cobradas en ${year}`, headers: ['Origen', 'Moneda', 'Cobrado', 'En pesos'], rows: income.map(({ asset, currency, amount, ars }) => [asset, currency, amountOf(amount), exact(ars)]) },
    { title: `Detalle de ventas de ${year}`, headers: ['Fecha', 'Cuenta', 'Activo', 'Cantidad', 'Cobrado', 'Vendido $', 'Costo $', 'Resultado $'],
      rows: sales.flatMap(({ sales: list }) => list).sort((a, b) => a.at.localeCompare(b.at)).map((sale) => [shortDate(sale.at.slice(0, 10)), sale.account, sale.asset, amountOf(sale.quantity), `${amountOf(sale.amount)} ${sale.currency}`, exact(sale.value.ars), exact(sale.cost?.ars), exact(sale.gain?.ars)]) },
  ];
  const dollar = rows[0]?.dollar ?? quotes.dollar;
  const method = el('p', `Dólar MEP usado para valuar: $ ${exact(dollar)}. Dólar oficial comprador de hoy: $ ${exact(quotes.official)}. Cada operación se pasó a pesos con el MEP de su día. El costo es el promedio de las compras de cada activo; cambiar una cripto por otra cuenta como venta. Las deudas restan. Es un resumen para revisar: el criterio y la valuación fiscal los define el contador.`, 'quiet plain');
  container.replaceChildren(head, el('h2', `Inversiones ${year}`, 't-title'), ...notes, ...tables.map(tableCard), method);
}

function tableCard({ title, headers, rows, foot }) {
  if (!rows.length) return card('', el('h3', title, 't-section'), el('p', 'Sin datos.', 'quiet plain'));
  const table = el('table', undefined, 'table report');
  const top = table.createTHead().insertRow();
  const isText = (index) => rows.every((row) => !/^[-–\d]/.test(row[index])) || /^(Fecha|Activo|Origen)$/.test(headers[index]);
  const right = headers.map((_, index) => !isText(index));
  headers.forEach((header, index) => { const node = el('th', header, right[index] ? 'r' : undefined); node.scope = 'col'; top.append(node); });
  const body = table.createTBody();
  for (const row of [...rows, ...(foot ? [foot] : [])]) {
    const line = body.insertRow();
    row.forEach((text, index) => {
      const cell = el('td', undefined, right[index] ? 'r num' : undefined);
      cell.append(row === foot ? el('b', text) : text);
      cell.dataset.label = headers[index];
      if (!text) cell.classList.add('blank');
      line.append(cell);
    });
  }
  return card('report-card', el('h3', title, 't-section'), table);
}

/** Para abrir en una planilla. El BOM hace que se vean los acentos. */
export function download(name, tables) {
  const quote = (text) => `"${(/^[=+@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  const text = tables.map(({ title, headers, rows, foot }) => [[title], headers, ...rows, ...(foot ? [foot] : [])].map((row) => row.map(quote).join(';')).join('\r\n')).join('\r\n\r\n');
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: 'text/csv' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

