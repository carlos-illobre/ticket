// Piezas chicas para armar la página con el estilo de kit/.

export const $ = (id) => document.getElementById(id);

export const money = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const quantity = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 });
export const percent = new Intl.NumberFormat('es-AR', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
export const whole = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
export const isEmpty = (value) => value === null || value === undefined || value === '';

const utc = (iso) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00Z`);
const dateFormat = (options) => {
  const format = new Intl.DateTimeFormat('es-AR', { ...options, timeZone: 'UTC' });
  return (iso) => format.format(utc(iso));
};
export const shortDate = dateFormat({ day: 'numeric', month: 'numeric', year: '2-digit' });
export const monthName = dateFormat({ month: 'long' });
export const monthShort = (month) => dateFormat({ month: 'short' })(month).replace('.', '');

export function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content; // nunca innerHTML: el texto viene de afuera
  if (className) node.className = className;
  return node;
}

export function icon(name, className = 'icon') {
  const node = el('i', undefined, className);
  node.dataset.icon = name;
  const holder = el('span');
  holder.append(node);
  window.paintIcons(holder); // kit/icons.js
  return holder.firstChild;
}

export function button(label, iconName, className, onClick) {
  const node = el('button', undefined, `btn ${className}`);
  node.type = 'button';
  node.append(icon(iconName, 'icon-s'), el('span', label));
  node.addEventListener('click', onClick);
  return node;
}

/** Tarjeta con título opcional; null si no hay nada para mostrar. */
export function card(className, title, ...content) {
  const present = content.filter(Boolean);
  if (!present.length) return null;
  const section = el('section', undefined, `card ${className}`);
  if (title) {
    const head = el('div', undefined, 'card-head');
    head.append(title);
    section.append(head);
  }
  const body = el('div', undefined, 'card-body stack');
  body.append(...present);
  section.append(body);
  return section;
}

/** Renglones «descripción … importe», con un encabezado chico opcional. */
export function amounts(title, rows) {
  const present = rows.filter((row) => !isEmpty(row.descripcion) || !isEmpty(row.importe));
  if (!present.length) return null;
  const group = el('div', undefined, 'amounts');
  if (title) group.append(el('h3', title, 'group-head'));
  for (const row of present) {
    const line = el('div', undefined, 'line');
    line.append(el('span', row.descripcion || '–'), el('b', isEmpty(row.importe) ? '–' : money.format(row.importe), 'num'));
    group.append(line);
  }
  return group;
}

/** Pares de dato y valor. */
export function facts(pairs) {
  const present = pairs.filter(([label, value]) => !isEmpty(label) || !isEmpty(value));
  if (!present.length) return null;
  const node = el('dl', undefined, 'facts');
  for (const [label, value] of present) node.append(el('dt', label || '–'), el('dd', isEmpty(value) ? '–' : value));
  return node;
}

/** Pantalla vacía: qué falta y cómo seguir. */
export function empty(iconName, title, text, ...actions) {
  const node = el('div', undefined, 'empty');
  const badge = el('div', undefined, 'badge');
  badge.append(icon(iconName, 'icon-l'));
  node.append(badge, el('h2', title, 't-section'));
  if (text) node.append(el('p', text, 'quiet'));
  node.append(...actions.filter(Boolean));
  return node;
}

export function notice(tone, iconName, message, ...actions) {
  const node = el('div', undefined, `notice ${tone}`);
  node.append(icon(iconName), el('span', message, 'grow'), ...actions);
  return node;
}

let toastTimer;
export function toast(message, action) {
  const node = el('div', undefined, 'toast');
  const mark = el('span', undefined, 'ok');
  mark.append(icon('check', 'icon-s'));
  node.append(mark, el('span', message, 'grow'));
  if (action) {
    const act = el('button', action.label, 'btn sm');
    act.type = 'button';
    act.addEventListener('click', () => { node.remove(); action.onClick(); });
    node.append(act);
  }
  $('toasts').replaceChildren(node);
  requestAnimationFrame(() => node.classList.add('is-in'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.remove(), action ? 6000 : 3000);
}
