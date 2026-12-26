// El resumen del mes: gasto, productos más comprados y precios.
import { button, card, el, empty, icon, money, monthName, monthShort, notice, percent, quantity, shortDate, whole } from './dom.js';
import * as stats from './stats.js';

const TOP = 8;
let month = null;

/** Para llegar al resumen de un mes desde otra sección. */
export function selectMonth(value) { month = value; }

const capital = (text) => text[0].toUpperCase() + text.slice(1);
const pesos = (value) => `$ ${whole.format(value)}`;
const plural = (count, one, many) => `${whole.format(count)} ${count === 1 ? one : many}`;

/** Suba o baja, con ícono y signo: nunca solo color. */
function changePill(change) {
  const flat = Math.abs(change) < 0.0005;
  const pill = el('span', undefined, `pill ${flat ? '' : change > 0 ? 'error' : 'success'}`);
  pill.append(icon(flat ? 'equal' : change > 0 ? 'trending-up' : 'trending-down', 'icon-s'), percent.format(change));
  return pill;
}

function heading(title, extra) {
  const node = el('div', undefined, 'row grow');
  node.append(el('h2', title, 't-section grow'));
  if (extra) node.append(extra);
  return node;
}

/** Barras de gasto por mes; tocar una elige el mes. */
export function monthBars(rows, current, pick) {
  const top = Math.max(...rows.map(({ total }) => total), 1);
  const node = el('div', undefined, 'bars');
  for (const row of rows) {
    const selected = row.month === current;
    const bar = el('button', undefined, 'bar');
    bar.type = 'button';
    bar.setAttribute('aria-pressed', String(selected));
    bar.setAttribute('aria-label', `${monthName(row.month)} ${row.month.slice(0, 4)}: ${pesos(row.total)}`);
    bar.dataset.tip = `${capital(monthName(row.month))} · ${pesos(row.total)}`;
    const track = el('span', undefined, 'bar-track');
    const fill = el('span', undefined, 'bar-fill');
    fill.style.height = `${(row.total / top) * 100}%`;
    track.append(fill);
    bar.append(track, el('span', monthShort(row.month), 'bar-label'));
    bar.addEventListener('click', () => pick(row.month));
    node.append(bar);
  }
  return node;
}

/** Renglones con barra horizontal, para comparar partes del gasto. Con `open`, tocar uno lo abre. */
function shares(rows, open) {
  const total = rows.reduce((sum, { value }) => sum + value, 0);
  const node = el('div', undefined, 'shares');
  const toShare = (row) => {
    const line = el(open ? 'button' : 'div', undefined, 'share');
    if (open) {
      line.type = 'button';
      line.addEventListener('click', () => open(row));
    }
    const meter = el('span', undefined, 'share-track');
    const fill = el('span');
    fill.style.width = `${(row.value / rows[0].value) * 100}%`;
    meter.append(fill);
    line.append(el('span', row.name, 'share-name'), el('span', `${pesos(row.value)} · ${Math.round((row.value / total) * 100)} %`, 'num quiet'), meter);
    return line;
  };
  node.append(...rows.slice(0, TOP).map(toShare));
  if (rows.length > TOP) {
    const more = button(`Ver los ${rows.length}`, 'chevron-down', 'btn-plain sm', () => more.replaceWith(...rows.slice(TOP).map(toShare)));
    node.append(more);
  }
  return node;
}

/** Lista que muestra los primeros y despliega el resto. */
function list(rows, toItem) {
  const node = el('div', undefined, 'rows');
  node.append(...rows.slice(0, TOP).map(toItem));
  if (rows.length > TOP) {
    const more = button(`Ver los ${rows.length}`, 'chevron-down', 'btn-plain sm', () => more.replaceWith(...rows.slice(TOP).map(toItem)));
    node.append(more);
  }
  return node;
}

function productItem(key, name, detail, end, openProduct) {
  const node = el('button', undefined, 'item');
  node.type = 'button';
  const main = el('span', undefined, 'main');
  main.append(el('span', name, 't-row'), el('span', detail, 'quiet'));
  const side = el('span', undefined, 'end');
  side.append(end);
  node.append(main, side);
  node.addEventListener('click', () => openProduct(key, name));
  return node;
}

function amountOf({ units, weighed, amount, unit }) {
  if (!weighed) return `${quantity.format(units)} un.`;
  return `${quantity.format(amount)} ${unit ?? 'kg'}`;
}

/** Los tickets del mes, del más nuevo al más viejo. Los que no tienen fecha están en todos, para poder encontrarlos. */
function ticketsCard(data) {
  const tickets = data.tickets.filter(({ fecha }) => !fecha || stats.monthOf(fecha) === month)
    .sort((a, b) => `${b.fecha ?? ''}${b.hora ?? ''}`.localeCompare(`${a.fecha ?? ''}${a.hora ?? ''}`));
  return card('tickets', heading('Tickets', el('span', tickets.length, 'pill')), list(tickets, (ticket) => {
    const item = el('a', undefined, 'item');
    item.href = `#ticket/${ticket.id}`;
    const main = el('span', undefined, 'main');
    main.append(el('span', ticket.comercio ?? 'Sin nombre', 't-row'), el('span', [ticket.fecha ? shortDate(ticket.fecha) : 'Sin fecha', ticket.hora].filter(Boolean).join(' · '), 'quiet'));
    const end = el('span', undefined, 'end');
    end.append(el('span', ticket.total === null ? '–' : `$ ${money.format(ticket.total)}`, 't-row num'));
    item.append(main, end);
    return item;
  }));
}

export function renderSummary(container, data, { openProduct }) {
  const months = stats.monthly(data, Infinity);
  if (!months.length) {
    container.replaceChildren(empty('receipt', 'Todavía no hay tickets', 'Escaneá el primero y acá vas a ver tus gastos.'));
    return;
  }
  if (!months.some((row) => row.month === month)) month = months.at(-1).month;
  const redraw = () => renderSummary(container, data, { openProduct });
  const pick = (value) => { month = value; redraw(); };

  const index = months.findIndex((row) => row.month === month);
  const step = (label, iconName, target) => {
    const node = el('button', undefined, 'btn btn-soft btn-icon');
    node.type = 'button';
    node.disabled = !target;
    node.setAttribute('aria-label', label);
    node.append(icon(iconName));
    node.addEventListener('click', () => pick(target.month));
    return node;
  };
  const picker = el('div', undefined, 'month-picker');
  picker.append(step('Mes anterior', 'chevron-left', months[index - 1]), el('h2', `${capital(monthName(month))} ${month.slice(0, 4)}`, 't-title'), step('Mes siguiente', 'chevron-right', months[index + 1]));

  // Gasto del mes. Un mes sin terminar no se compara en porcentaje con uno completo.
  const { total, tickets, average, previous } = stats.overview(data, month);
  const before = capital(monthName(stats.shiftMonth(month, -1)));
  const running = month >= new Date().toLocaleDateString('sv').slice(0, 7);
  const hero = el('div', undefined, 'hero');
  const amount = el('span', undefined, 'hero-n num');
  amount.append(el('span', '$', 'peso'), whole.format(total));
  hero.append(el('span', running ? 'Llevás gastado' : 'Gastaste', 'hero-label'), amount);
  if (previous > 0) {
    const versus = el('span', undefined, 'wrap quiet');
    if (!running) versus.append(changePill(total / previous - 1));
    versus.append(running ? `${before} cerró en ${pesos(previous)}` : `contra ${before.toLowerCase()} (${pesos(previous)})`);
    hero.append(versus);
  }
  hero.append(el('span', `${plural(tickets, 'ticket', 'tickets')} · ${pesos(average)} en promedio`, 'quiet'));
  const spending = card('spending', null, hero, months.length > 1 && monthBars(stats.monthly(data), month, pick));

  // Los productos: cuántos se compraron y en qué se fue la plata
  const ranked = stats.products(data, month);
  const ranking = card('ranking', heading('Más comprados'), ranked.length > 0 && list(ranked, (product) => (
    productItem(product.key, product.name, pesos(product.spent), el('b', amountOf(product), 'num'), openProduct))));
  const costly = stats.products(data, month, 'spent').filter(({ spent }) => spent > 0).map(({ key, name, spent }) => ({ key, name, value: spent }));
  const spentOn = costly.length > 0 && card('part', heading('Por producto'), shares(costly, ({ key, name }) => openProduct(key, name)));

  // Precios
  const changes = stats.priceChanges(data, month).filter(({ change }) => Math.abs(change) >= 0.0005);
  const basket = stats.basketChange(data, month);
  const basketLine = basket && el('div', undefined, 'row');
  basketLine?.append(changePill(basket.change), el('span', `en ${plural(basket.count, 'producto que', 'productos que')} también compraste en ${before.toLowerCase()}`, 'quiet'));
  const prices = card('prices', heading('Precios'), basketLine, changes.length
    ? list(changes, ({ key, name, from, to, since, change }) => (
      productItem(key, name, `${money.format(from)} → ${money.format(to)} · desde el ${shortDate(since)}`, changePill(change), openProduct)))
    : el('p', 'Cuando vuelvas a comprar un producto a otro precio, vas a ver acá cuánto cambió.', 'quiet plain'));

  const stores = stats.byStore(data, month);
  const spentAt = stores.length > 0 && card('part', heading('Por comercio'), shares(stores));
  const left = el('div', undefined, 'column');
  left.append(...[spending, ranking, ticketsCard(data)].filter(Boolean));
  const right = el('div', undefined, 'column');
  right.append(...[spentOn, prices, spentAt].filter(Boolean));
  const columns = el('div', undefined, 'columns');
  columns.append(left, right);

  const undated = data.tickets.filter(({ fecha }) => !fecha).length;
  container.replaceChildren(...[
    undated > 0 && notice('urgent', 'triangle-alert', `${plural(undated, 'ticket no entra', 'tickets no entran')} en el resumen: su fecha en la planilla no se entiende.`),
    picker, columns,
  ].filter(Boolean));
}

const SVG = 'http://www.w3.org/2000/svg';
function shape(tag, attributes, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  return node;
}

/** Línea de precio en el tiempo. Los valores exactos están en la tabla de abajo. */
function priceLine(points, width) {
  const height = 170;
  const [left, right, top, bottom] = [14, 14, 30, 26];
  const times = points.map(({ date }) => Date.parse(date));
  const prices = points.map(({ price }) => price);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const x = (time) => left + ((time - times[0]) / (times.at(-1) - times[0])) * (width - left - right);
  const y = (price) => (high === low ? (top + height - bottom) / 2 : top + ((high - price) / (high - low)) * (height - top - bottom - 10));
  const svg = shape('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'line-chart', role: 'img', 'aria-label': `Precio desde ${money.format(prices[0])} hasta ${money.format(prices.at(-1))}` });
  svg.append(shape('line', { x1: 0, x2: width, y1: height - bottom, y2: height - bottom, class: 'axis' }));
  svg.append(shape('polyline', { points: points.map(({ price }, i) => `${x(times[i])},${y(price)}`).join(' '), class: 'line' }));
  points.forEach(({ price, date, store }, i) => {
    const group = shape('g', { class: 'point' });
    group.dataset.tip = [money.format(price), shortDate(date), store].filter(Boolean).join(' · ');
    group.append(shape('circle', { cx: x(times[i]), cy: y(price), r: 14, class: 'hit' }), shape('circle', { cx: x(times[i]), cy: y(price), r: 4.5, class: 'mark' }));
    svg.append(group);
  });
  for (const [i, anchor, edge] of [[0, 'start', 0], [points.length - 1, 'end', width]]) {
    svg.append(shape('text', { x: edge, y: y(prices[i]) - 12, 'text-anchor': anchor, class: 'value' }, money.format(prices[i])));
    svg.append(shape('text', { x: edge, y: height - 6, 'text-anchor': anchor, class: 'tick' }, shortDate(points[i].date)));
  }
  return svg;
}

export function renderProduct(container, data, key) {
  const points = stats.priceHistory(data, key);
  if (!points.length) {
    container.replaceChildren(el('p', 'No hay precios guardados de este producto.', 'quiet plain'));
    return;
  }
  const parts = [];
  if (points[0].date !== points.at(-1).date) {
    const line = el('div', undefined, 'row');
    line.append(changePill(points.at(-1).price / points[0].price - 1), el('span', `desde el ${shortDate(points[0].date)}`, 'quiet'));
    const style = getComputedStyle(container);
    parts.push(line, priceLine(points, container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
  }
  const table = el('table', undefined, 'table');
  const head = table.createTHead().insertRow();
  for (const [label, className] of [['Fecha'], ['Comercio'], ['Precio', 'r']]) {
    const cell = el('th', label, className);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const { date, store, price } of [...points].reverse()) {
    body.insertRow().append(el('td', shortDate(date), 'num'), el('td', store ?? '–'), el('td', money.format(price), 'r num t-row'));
  }
  parts.push(table);
  container.replaceChildren(...parts);
}
