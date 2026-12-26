// La grilla de gastos del mes y los formularios para cargarla.
import { $, button, el, empty, icon, isEmpty, money, monthName, notice, percent, shortDate, toast } from './dom.js';
import {
  dueDate, dueSoon, grid, isReserved, parseAmount, parseTable, PAY, previousAmount, SEPARATOR, services, settings, SUPERMARKET, totalOf,
} from './expense-math.js';
import * as expenses from './expenses.js';
import { likelyColumns, missingMail, NOWHERE, planMail } from './mail.js';
import { shiftMonth } from './stats.js';
import { monthBars } from './summary-view.js';

const FIRST = 12; // meses a la vista antes de «Ver todos»
let showAll = false;
let shown = null; // el mes a la vista en el celular

const todayDate = () => new Date().toLocaleDateString('sv'); // AAAA-MM-DD, en la hora local
const today = () => todayDate().slice(0, 7);
const title = (month) => `${monthName(month)[0].toUpperCase()}${monthName(month).slice(1)} ${month.slice(0, 4)}`;
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function th(text, attributes = {}, className) {
  const node = el('th', text, className);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function changePill(change) {
  const flat = Math.abs(change) < 0.0005;
  const pill = el('span', undefined, `pill sm ${flat ? '' : change > 0 ? 'error' : 'success'}`);
  pill.append(icon(flat ? 'equal' : change > 0 ? 'trending-up' : 'trending-down', 'icon-s'), percent.format(change));
  return pill;
}

/** «Automático» o «Tarjeta», con ícono: los mismos colores que la planilla de siempre. */
function payPill(pay) {
  if (pay === 'manual') return null;
  const pill = el('span', undefined, `pill sm ${pay === 'auto' ? 'success' : 'urgent'}`);
  pill.append(icon(pay === 'auto' ? 'refresh-cw' : 'credit-card', 'icon-s'), PAY[pay]);
  return pill;
}

const dueText = (days) => (days === 0 ? 'Vence hoy' : days === 1 ? 'Vence mañana' : `Venció hace ${plural(-days, 'día', 'días')}`);

export const countDue = (data) => dueSoon(data, todayDate()).length;

/** Los avisos de lo que vence hoy o mañana (y lo vencido hace poco). null si no hay nada. */
export function dueCard(data, context) {
  const list = dueSoon(data, todayDate());
  if (!list.length) return null;
  const node = el('section', undefined, 'list due');
  node.setAttribute('aria-label', 'Vencimientos');
  for (const { header, month, pay, amount, days } of list) {
    const item = el('div', undefined, 'item');
    const tile = el('span', undefined, `tile ${days < 0 ? 'danger' : ''}`);
    tile.append(icon(days < 0 ? 'clock-alert' : 'calendar-clock'));
    const main = el('span', undefined, 'main');
    main.append(el('span', header, 't-row'),
      el('span', [dueText(days), amount !== null && `$ ${money.format(amount)}`, pay === 'card' && 'podés pagarlo con tarjeta'].filter(Boolean).join(' · '), 'quiet'));
    const done = button('Pagado', 'check', 'sm', async () => {
      done.disabled = true;
      try {
        await context.ensure();
        await expenses.markPaid(month, header, todayDate());
        context.changed();
        toast(`${header}: pagado`, { label: 'Deshacer', onClick: async () => {
          try {
            await context.ensure();
            await expenses.markPaid(month, header, null);
            context.changed();
          } catch (error) { context.problem(error.message); }
        } });
      } catch (error) {
        done.disabled = false;
        context.problem(error.message);
      }
    });
    item.append(tile, main, done);
    node.append(item);
  }
  return node;
}

/** Lo que llegó por email y necesita una decisión, y lo que se esperaba y no llegó. */
function mailCards(data, context) {
  const { ask } = planMail(data);
  const missing = missingMail(data, todayDate());
  const cards = [];
  if (ask.length) {
    const list = el('section', undefined, 'list mail');
    list.setAttribute('aria-label', 'Facturas que llegaron por email');
    for (const question of ask) {
      const item = el('div', undefined, 'item');
      const main = el('div', undefined, 'main');
      const actions = el('div', undefined, 'wrap mail-actions');
      const act = async (task, message) => {
        const controls = [...item.querySelectorAll('button, select')];
        for (const node of controls) node.disabled = true;
        try {
          await context.ensure();
          await task();
          context.changed();
          toast(message);
        } catch (error) {
          for (const node of controls) node.disabled = false;
          context.problem(error.message);
        }
      };
      const { company, detail, amount, due, dueOnly } = question;
      const facts = [dueOnly ? 'Sin importe' : !isEmpty(amount) && `$ ${money.format(amount)}`, due && `vence el ${shortDate(due)}`].filter(Boolean).join(' · ');
      if (question.type === 'account') {
        main.append(el('span', `${company}: ${detail || question.account}`, 't-row'), el('span', `Llegó por email. ${facts}`, 'quiet'));
        const select = el('select', undefined, 'select');
        select.setAttribute('aria-label', `Columna para ${company}, ${detail}`);
        for (const [value, label] of [['', '¿Dónde va?'], ...data.headers.map((header) => [header, header]), [NOWHERE, 'No la pago']]) {
          const option = el('option', label);
          option.value = value;
          select.append(option);
        }
        // Se propone solo si hay una única columna posible; con varias, elige la persona.
        const like = likelyColumns(data.headers, company);
        if (like.length === 1) [select.value] = like;
        const save = button('Guardar', 'check', 'btn-soft', () => act(() => expenses.assignAccount(question, select.value),
          select.value === NOWHERE ? 'No se va a cargar' : `${select.value}: cargado`));
        const refresh = () => { save.disabled = !select.value; };
        select.addEventListener('change', refresh);
        refresh();
        actions.append(select, save);
      } else if (question.type === 'conflict') {
        main.append(el('span', question.column, 't-row'), el('span', `El email dice ${facts}. Tenés cargado $ ${money.format(question.current)}.`, 'quiet'));
        actions.append(button('Usar el del email', 'check', 'btn-soft', () => act(() => expenses.settleMail(question, amount), `${question.column}: actualizado`)),
          button('Dejar el mío', 'x', 'btn-plain', () => act(() => expenses.settleMail(question), 'Quedó como estaba')));
      } else {
        main.append(el('span', `No pude leer un email de ${company}`, 't-row'), el('span', `«${question.subject}». Cargala a mano.`, 'quiet'));
        actions.append(button('Listo', 'check', 'btn-soft', () => act(() => expenses.settleMail(question), 'Descartado')));
      }
      item.append(main, actions);
      list.append(item);
    }
    cards.push(list);
  }
  if (missing.length) cards.push(notice('urgent', 'mail', `Todavía no llegó la factura de ${missing.join(', ')}.`));
  return cards;
}

/**
 * Dibuja la sección. `supermarket` es un Map de mes → total de tickets;
 * `context` trae { ensure, changed, problem, openSummary }.
 */
export function renderExpenses(container, data, supermarket, context) {
  const edit = (month, header) => openMonth(month, data, supermarket, context, header);
  const manage = () => openServices(context);
  const head = el('div', undefined, 'row expense-head');
  head.append(el('h2', 'Gastos', 't-title grow'));

  if (!data.headers.length) {
    container.replaceChildren(head, empty('wallet', 'Agregá tus servicios', 'Luz, agua, internet… Cada uno puede tener varios importes por mes, por ejemplo uno por departamento.',
      button('Agregar servicio', 'plus', 'btn-primary', () => openService(null, context)),
      button('Pegar mi planilla', 'clipboard-list', 'btn-soft', () => openImport(context))));
    return;
  }
  head.append(button('Servicios', 'sliders-horizontal', 'btn-soft', manage), button('Cargar mes', 'plus', 'btn-primary', () => edit(today())));

  const issues = data.issues.length > 0 && notice('urgent', 'triangle-alert', `Hay datos de tu planilla que no se están sumando: ${data.issues.slice(0, 3).join('; ')}${data.issues.length > 3 ? ` y ${data.issues.length - 3} más` : ''}.`);
  const due = dueCard(data, context);
  const mail = mailCards(data, context);
  if (document.body.classList.contains('phone')) {
    const redraw = () => renderExpenses(container, data, supermarket, context);
    container.replaceChildren(...[head, issues, due, ...mail, ...monthCards(data, supermarket, { edit, redraw, openSummary: context.openSummary })].filter(Boolean));
    return;
  }

  const groups = services(data.headers);
  const divided = groups.some(({ columns }) => columns.length > 1 || columns[0].part);
  const rows = grid(data, supermarket, today());
  const table = el('table', undefined, 'table expenses');
  const top = table.createTHead().insertRow();
  const span = divided ? { rowspan: 2 } : {};
  top.append(th('Mes', { scope: 'col', ...span }, 'month'), th('Total', { scope: 'col', ...span }, 'r'));
  const titled = (text, header, attributes, className) => {
    const node = th(text, attributes, className);
    const { pay, adds } = settings(data, header);
    const marks = el('span', undefined, 'marks');
    marks.append(...[payPill(pay), !adds && el('span', 'no suma', 'quieter')].filter(Boolean));
    if (marks.childNodes.length) node.append(marks);
    return node;
  };
  const bottom = divided && table.tHead.insertRow();
  for (const { service, columns } of groups) {
    if (columns.length === 1 && !columns[0].part) {
      top.append(titled(service, columns[0].header, { scope: 'col', ...span }, 'r start'));
      continue;
    }
    top.append(titled(service, columns[0].header, { scope: 'colgroup', colspan: columns.length + (columns.length > 1 ? 1 : 0) }, 'group start'));
    columns.forEach(({ part }, index) => bottom.append(th(part || '–', { scope: 'col' }, `r part${index ? '' : ' start'}`)));
    if (columns.length > 1) bottom.append(th('Total', { scope: 'col' }, 'r part'));
  }
  top.append(titled(SUPERMARKET, SUPERMARKET, { scope: 'col', ...span }, 'r start'));

  const soon = new Map(dueSoon(data, todayDate()).map((item) => [`${item.month}|${item.header}`, item.days]));
  const starts = new Set(groups.map(({ columns }) => columns[0].header));
  const body = table.createTBody();
  const compare = (value, previous) => {
    if (value === null || !(previous > 0)) return null;
    const difference = value / previous - 1;
    const mark = el('span', Math.abs(difference) < 0.0005 ? 'igual' : percent.format(difference), 'quieter under');
    mark.dataset.tip = `Antes: ${money.format(previous)}`;
    return mark;
  };
  for (const { month, cells, sums, supermarket: market, total, change } of showAll ? rows : rows.slice(0, FIRST)) {
    const line = body.insertRow();
    const name = th(undefined, { scope: 'row' }, 'month');
    const open = el('button', title(month), 'link');
    open.type = 'button';
    open.addEventListener('click', () => edit(month));
    name.append(open);
    const sum = el('td', undefined, 'r');
    sum.append(el('span', total ? money.format(total) : '–', 't-row num'));
    if (month === today()) sum.append(el('span', 'en curso', 'quieter under'));
    else if (change !== null) sum.append(changePill(change));
    line.append(name, sum);
    for (const { service, columns } of groups) {
      for (const { header } of columns) {
        const { value, previous } = cells[header];
        const cell = el('td', undefined, `r cell${starts.has(header) ? ' start' : ''}${settings(data, header).adds ? '' : ' apart'}`);
        cell.append(...[el('span', value === null ? '–' : money.format(value), 'num'), compare(value, previous)].filter(Boolean));
        const days = soon.get(`${month}|${header}`);
        if (days !== undefined) cell.append(el('span', dueText(days), `pill sm ${days < 0 ? 'error' : 'urgent'}`));
        cell.addEventListener('click', () => edit(month, header));
        line.append(cell);
      }
      if (columns.length < 2) continue;
      const { value, previous } = sums[service];
      const cell = el('td', undefined, `r cell${settings(data, columns[0].header).adds ? '' : ' apart'}`);
      cell.append(...[el('b', value === null ? '–' : money.format(value), 'num'), compare(value, previous)].filter(Boolean));
      cell.addEventListener('click', () => edit(month, columns[0].header));
      line.append(cell);
    }
    const marketCell = el('td', undefined, `r start${settings(data, SUPERMARKET).adds ? '' : ' apart'}`);
    if (market === null) marketCell.append(el('span', '–', 'num'));
    else {
      const link = el('button', money.format(market), 'link num');
      link.type = 'button';
      link.setAttribute('aria-label', `Supermercado, ${title(month)}: ${money.format(market)}. Ver resumen`);
      link.addEventListener('click', () => context.openSummary(month));
      marketCell.append(link);
    }
    line.append(marketCell);
  }

  const wrap = el('div', undefined, 'table-wrap');
  wrap.append(table);
  const scrolled = container.querySelector('.table-wrap')?.scrollLeft ?? 0;
  const more = !showAll && rows.length > FIRST && button(`Ver los ${rows.length} meses`, 'chevron-down', 'btn-plain', () => {
    showAll = true;
    renderExpenses(container, data, supermarket, context);
  });
  container.replaceChildren(...[head, issues, due, ...mail, wrap, more].filter(Boolean));
  wrap.scrollLeft = scrolled;
}

/** En el celular, un mes a la vez: nada se desliza de costado. */
function monthCards(data, supermarket, { edit, redraw, openSummary }) {
  const rows = grid(data, supermarket, today()); // del más nuevo al más viejo
  const at = Math.max(0, rows.findIndex(({ month }) => month === shown));
  const { month, cells, sums, supermarket: market, total, change } = rows[at];
  const pick = (value) => { shown = value; redraw(); };
  const step = (label, name, target) => {
    const node = el('button', undefined, 'btn btn-soft btn-icon');
    node.type = 'button';
    node.disabled = !target;
    node.setAttribute('aria-label', label);
    node.append(icon(name));
    node.addEventListener('click', () => pick(target.month));
    return node;
  };
  const picker = el('div', undefined, 'month-picker');
  picker.append(step('Mes anterior', 'chevron-left', rows[at + 1]), el('h3', title(month), 't-section'), step('Mes siguiente', 'chevron-right', rows[at - 1]));

  const card = el('section', undefined, 'card');
  const body = el('div', undefined, 'card-body stack');
  const hero = el('div', undefined, 'hero');
  const amount = el('span', undefined, 'hero-n num');
  amount.append(el('span', '$', 'peso'), money.format(total));
  hero.append(el('span', month === today() ? 'Total, en curso' : 'Total', 'hero-label'), amount);
  if (change !== null) {
    const versus = el('span', undefined, 'wrap quiet');
    versus.append(changePill(change), `contra ${monthName(shiftMonth(month, -1))}`);
    hero.append(versus);
  }
  body.append(hero);
  if (rows.length > 1) body.append(monthBars(rows.slice(0, 12).reverse(), month, pick));
  card.append(body);

  const soon = new Map(dueSoon(data, todayDate()).map((item) => [`${item.month}|${item.header}`, item.days]));
  const list = el('div', undefined, 'list');
  const add = (name, details, value, extra, onClick) => {
    const item = el('button', undefined, 'item');
    item.type = 'button';
    const main = el('span', undefined, 'main');
    const under = el('span', undefined, 'wrap quiet');
    under.append(...details.filter(Boolean));
    main.append(el('span', name, 't-row'));
    if (under.childNodes.length) main.append(under);
    const end = el('span', undefined, 'end');
    end.append(el('span', value === null ? '–' : money.format(value), 't-row num'));
    if (extra) end.append(el('span', extra, 'quieter'));
    item.append(main, end);
    item.addEventListener('click', onClick);
    list.append(item);
  };
  const changeText = ({ value, previous }) => {
    if (value === null || !(previous > 0)) return '';
    const difference = value / previous - 1;
    return Math.abs(difference) < 0.0005 ? 'igual' : percent.format(difference);
  };
  for (const { service, columns } of services(data.headers)) {
    const { pay, adds } = settings(data, columns[0].header);
    const divided = columns.length > 1;
    const sum = divided ? sums[service] : cells[columns[0].header];
    const dues = columns.map(({ header, part }) => {
      const days = soon.get(`${month}|${header}`);
      return days !== undefined && el('span', `${divided ? `${part}: ` : ''}${dueText(days)}`, `pill sm ${days < 0 ? 'error' : 'urgent'}`);
    });
    add(divided ? service : columns[0].header, [payPill(pay), !adds && 'no suma', ...dues], sum.value, changeText(sum), () => edit(month, columns[0].header));
    if (!divided || sum.value === null) continue;
    const parts = el('span', undefined, 'parts');
    for (const { header, part } of columns) {
      const { value } = cells[header];
      const row = el('span');
      row.append(el('span', part || '–'), el('span', value === null ? '–' : money.format(value), 'num'));
      parts.append(row);
    }
    list.lastChild.append(parts);
  }
  add(SUPERMARKET, [settings(data, SUPERMARKET).adds ? 'De tus tickets' : 'De tus tickets · no suma'], market, '', () => openSummary(month));
  return [picker, card, list];
}

/* ---------- El diálogo: un formulario a la vez ---------- */

const dialog = $('expense');

function show(heading, body, ...foot) {
  $('expense-title').textContent = heading;
  $('expense-error').hidden = true;
  $('expense-body').replaceChildren(...body.filter(Boolean));
  $('expense-foot').replaceChildren(...foot.filter(Boolean));
  if (!dialog.open) dialog.showModal();
}

function fail(message) {
  $('expense-error-text').textContent = message;
  $('expense-error').hidden = false;
  $('expense-error').scrollIntoView({ block: 'nearest' });
}

let submit = null;
$('expense-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submit?.();
});

$('expense-form').addEventListener('input', () => { $('expense-error').hidden = true; });

function primary(label) {
  const node = el('button', label, 'btn btn-primary');
  node.type = 'submit';
  return node;
}

/** Corre una escritura con los botones apagados; si falla, lo dice y deja reintentar. */
async function run(task, done) {
  const controls = [...dialog.querySelectorAll('button, input, textarea')].filter((node) => !node.disabled);
  $('expense-error').hidden = true;
  for (const node of controls) node.disabled = true;
  const opened = $('expense-body').firstChild;
  try {
    const result = await task();
    for (const node of controls) node.disabled = false;
    if ($('expense-body').firstChild === opened) dialog.close();
    done(result);
  } catch (error) {
    for (const node of controls) node.disabled = false;
    if (!dialog.open && opened && $('expense-body').firstChild === opened) dialog.showModal(); // lo cerraron mientras guardaba
    fail(error.message);
  }
}

/* ---------- Cargar un mes ---------- */

/** Todos los importes del mes o, con `focus`, solo los de ese servicio, con su vencimiento. */
function openMonth(month, data, supermarket, context, focus) {
  const current = data.rows.find((row) => row.month === month)?.values ?? {};
  const market = supermarket.get(month) ?? null;
  const groups = services(data.headers).filter(({ columns }) => !focus || columns.some(({ header }) => header === focus));
  const inputs = new Map();
  const written = (value) => (isEmpty(value) ? '' : money.format(value));
  const states = new Map(); // vencimiento y pago de cada importe
  const payment = (header) => ({ due: null, paid: null, ...data.payments.get(`${month}|${header}`) });
  const changedState = ([header, { due, paid }]) => due.value !== (dueDate(data, header, month) ?? '') || paid.checked !== Boolean(payment(header).paid);
  const dirty = () => [...inputs].some(([header, input]) => input.value !== written(current[header])) || [...states].some(changedState);

  const total = el('b', undefined, 'num');
  const steps = [];
  const refresh = () => {
    const values = { ...current };
    for (const [header, input] of inputs) {
      const amount = parseAmount(input.value);
      input.classList.toggle('is-invalid', Number.isNaN(amount));
      values[header] = amount;
    }
    total.textContent = money.format(totalOf(data, values, market));
    for (const step of steps) step.disabled = step.dataset.off === 'true' || dirty(); // no se pierde lo escrito
  };

  const picker = el('div', undefined, 'month-picker');
  const step = (label, name, target, off) => {
    const node = el('button', undefined, 'btn btn-soft btn-icon');
    node.type = 'button';
    node.dataset.off = String(off);
    node.setAttribute('aria-label', label);
    node.append(icon(name));
    node.addEventListener('click', () => openMonth(target, data, supermarket, context, focus));
    steps.push(node);
    return node;
  };
  picker.append(step('Mes anterior', 'chevron-left', shiftMonth(month, -1), false), el('span', title(month), 't-section'),
    step('Mes siguiente', 'chevron-right', shiftMonth(month, 1), month >= shiftMonth(today(), 1)));

  const fields = groups.map(({ service, columns }) => {
    const single = columns.length === 1 && !columns[0].part;
    const group = el(single ? 'div' : 'fieldset', undefined, 'service');
    if (!single) group.append(el('legend', service));
    for (const { header, part } of columns) {
      const row = el('div', undefined, 'amount');
      const label = el('label', single ? service : part || 'Sin nombre');
      const input = el('input', undefined, 'input num');
      input.id = `amount-${inputs.size}`;
      label.htmlFor = input.id;
      input.inputMode = 'decimal';
      input.autocomplete = 'off';
      input.value = written(current[header]);
      input.addEventListener('input', refresh);
      input.addEventListener('change', () => {
        const amount = parseAmount(input.value);
        if (!Number.isNaN(amount)) input.value = written(amount);
        refresh();
      });
      inputs.set(header, input);
      row.append(label, input);
      const before = previousAmount(data.rows, header, month);
      if (before !== null) {
        const repeat = el('button', `Repetir ${money.format(before)}`, 'link repeat');
        repeat.type = 'button';
        repeat.setAttribute('aria-label', `Repetir ${money.format(before)} en ${header}`);
        repeat.addEventListener('click', () => { input.value = written(before); refresh(); });
        row.append(repeat);
      }
      group.append(row);
      const { pay } = settings(data, header);
      if (focus && pay === 'auto') group.append(el('span', 'Se debita solo de la tarjeta.', 'quiet'));
      else if (focus) {
        const due = el('input', undefined, 'input');
        due.type = 'date';
        due.id = `due-${states.size}`;
        due.value = dueDate(data, header, month) ?? '';
        const dueLabel = el('label', 'Vence');
        dueLabel.htmlFor = due.id;
        const paid = el('input');
        paid.type = 'checkbox';
        paid.checked = Boolean(payment(header).paid);
        const check = el('label', undefined, 'check');
        check.append(paid, payment(header).paid ? `Pagado el ${shortDate(payment(header).paid)}` : 'Pagado');
        for (const control of [due, paid]) control.addEventListener('input', refresh);
        states.set(header, { due, paid });
        const line = el('div', undefined, 'amount');
        line.append(dueLabel, due);
        group.append(line, check);
      }
    }
    return group;
  });

  const sums = el('div', undefined, 'amounts');
  const line = (label, value) => {
    const node = el('div', undefined, 'line');
    node.append(el('span', label), value);
    return node;
  };
  sums.append(line(settings(data, SUPERMARKET).adds ? 'Supermercado, de tus tickets' : 'Supermercado (no suma)', el('span', money.format(market ?? 0), 'num')), line('Total del mes', total));

  submit = () => {
    const changes = {};
    for (const [header, input] of inputs) {
      const amount = parseAmount(input.value);
      if (Number.isNaN(amount)) {
        input.focus();
        fail(`No entiendo el importe de ${header}. Escribilo como 1.234,50.`);
        return;
      }
      if (input.value !== written(current[header]) && amount !== (current[header] ?? null)) changes[header] = amount;
    }
    const payments = {};
    for (const [header, { due, paid }] of [...states].filter(changedState)) {
      const before = payment(header);
      const usual = due.value === (dueDate(data, header, month) ?? '');
      payments[header] = { due: usual ? before.due : due.value || null, paid: paid.checked ? before.paid ?? todayDate() : null };
    }
    if (!Object.keys(changes).length && !Object.keys(payments).length) {
      dialog.close();
      return;
    }
    run(async () => { await context.ensure(); await expenses.saveMonth(month, changes, payments); }, () => {
      context.changed();
      toast(`${title(month)} guardado`);
    });
  };
  show(focus ? groups[0].service : 'Cargar mes', [picker, ...fields, sums], el('span', undefined, 'spacer'), primary('Guardar'));
  refresh();
  if (focus) {
    inputs.get(focus)?.focus();
    inputs.get(focus)?.select();
  }
}

/* ---------- Servicios ---------- */

function openServices(context) {
  submit = null;
  const list = el('div', undefined, 'list');
  for (const { service, columns } of services(expenses.data.headers)) {
    const item = el('button', undefined, 'item');
    item.type = 'button';
    const main = el('span', undefined, 'main');
    main.append(el('span', service, 't-row'));
    const parts = columns.map(({ part }) => part).filter(Boolean);
    const { pay, adds } = settings(expenses.data, columns[0].header);
    const under = el('span', undefined, 'wrap quiet');
    under.append(...[parts.length ? parts.join(', ') : 'Un importe por mes', payPill(pay), !adds && 'no suma'].filter(Boolean));
    main.append(under);
    item.append(main, icon('chevron-right', 'icon chev'));
    item.addEventListener('click', () => openService({ service, columns }, context));
    list.append(item);
  }
  const marketAdds = settings(expenses.data, SUPERMARKET).adds;
  const market = el('label', undefined, 'check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = marketAdds;
  market.append(box, 'Sumar el supermercado al total');
  box.addEventListener('change', () => run(async () => { await context.ensure(); await expenses.saveSupermarket(box.checked); }, () => { context.changed(); openServices(context); }));
  const marketNote = el('div', undefined, 'field');
  marketNote.append(market, el('span', 'Dejalo sin marcar si lo pagás con tarjeta: ya viene en ese resumen.', 'quiet'));
  const link = el('a', undefined, 'btn btn-plain');
  link.href = expenses.url();
  link.target = '_blank';
  link.rel = 'noopener';
  link.append(icon('file-spreadsheet', 'icon-s'), el('span', 'Abrir planilla'));
  const tools = el('div', undefined, 'wrap');
  tools.append(link, button('Pegar mi planilla', 'clipboard-list', 'btn-plain', () => openImport(context)));
  show('Servicios', [list, marketNote, tools], el('span', undefined, 'spacer'), button('Agregar', 'plus', 'btn-primary', () => openService(null, context)));
}

/** Alta y edición. `existing` es { service, columns } o null. */
function openService(existing, context) {
  const before = existing?.columns.map(({ header }) => header) ?? [];
  const field = (label, control) => {
    const node = el('div', undefined, 'field');
    const text = el('label', label);
    control.id = `service-${label.length}`;
    text.htmlFor = control.id;
    node.append(text, control);
    return node;
  };
  const name = el('input', undefined, 'input');
  name.value = existing?.service ?? '';
  name.maxLength = 40;
  name.autocomplete = 'off';

  const chosen = existing ? settings(expenses.data, before[0]) : { pay: 'manual', adds: true };
  let { pay } = chosen;
  const adds = el('input');
  adds.type = 'checkbox';
  adds.checked = chosen.adds;
  const addsLabel = el('label', undefined, 'check');
  addsLabel.append(adds, 'Sumar al total del mes');
  const ways = el('div', undefined, 'segmented block');
  for (const key of ['manual', 'card', 'auto']) {
    const option = el('button', PAY[key]);
    option.type = 'button';
    option.setAttribute('aria-pressed', String(key === pay));
    option.addEventListener('click', () => {
      pay = key;
      adds.checked = key === 'manual'; // lo que va a la tarjeta ya se suma en su resumen
      for (const other of ways.children) other.setAttribute('aria-pressed', String(other === option));
      refresh();
    });
    ways.append(option);
  }
  const payHelp = el('span', undefined, 'quiet');
  const payment = el('div', undefined, 'field');
  payment.append(el('span', 'Cómo se paga', 'label'), ways, payHelp, addsLabel);

  const parts = el('div', undefined, 'stack');
  const warning = el('div');
  const save = primary('Guardar');
  const kept = () => [...parts.children].map((row) => row.original).filter(Boolean);
  const removed = () => before.filter((header) => !kept().includes(header));
  const refresh = () => {
    const rows = [...parts.children];
    payHelp.textContent = { manual: 'Lo pagás vos. Te aviso cuando está por vencer.', card: 'Lo pagás vos, y podés con tarjeta. Te aviso cuando está por vencer.', auto: 'Se debita solo de la tarjeta. No aviso el vencimiento.' }[pay];
    for (const row of rows) {
      row.querySelector('.day').hidden = pay === 'auto';
      row.querySelector('button').hidden = rows.length === 1;
      row.querySelector('input').placeholder = rows.length === 1 ? 'Un solo importe, sin nombre' : 'Depto 1, cochera…';
    }
    const lost = expenses.data && removed().length ? expenses.countAmounts(removed()) : 0;
    warning.replaceChildren(...(lost ? [notice('urgent', 'triangle-alert', `Al guardar se ${lost === 1 ? 'borra 1 importe ya cargado' : `borran ${lost} importes ya cargados`} en lo que quitaste.`)] : []));
    save.textContent = lost ? 'Guardar y borrar' : 'Guardar';
    save.className = lost ? 'btn btn-danger strong' : 'btn btn-primary';
  };
  const addPart = (original, part, day = null) => {
    const row = el('div', undefined, 'row');
    row.original = original;
    const input = el('input', undefined, 'input grow');
    input.value = part;
    input.maxLength = 40;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Nombre del importe');
    const when = el('label', 'Vence el', 'day quiet');
    const number = el('input', undefined, 'input num');
    number.inputMode = 'numeric';
    number.maxLength = 2;
    number.placeholder = 'día';
    number.value = day ?? '';
    when.append(number);
    const drop = el('button', undefined, 'btn btn-plain btn-icon');
    drop.type = 'button';
    drop.setAttribute('aria-label', 'Quitar este importe');
    drop.append(icon('x'));
    drop.addEventListener('click', () => { row.remove(); refresh(); });
    row.append(input, when, drop);
    parts.append(row);
    refresh();
    return input;
  };
  if (existing) for (const { header, part } of existing.columns) addPart(header, part, settings(expenses.data, header).day);
  else addPart(null, '');

  const group = el('div', undefined, 'field');
  const help = el('span', 'Si pagás varios, uno por renglón: Depto 1, Depto 2, Cochera. El vencimiento es el día habitual; después lo podés cambiar cada mes.', 'quiet');
  group.append(el('span', 'Importes por mes', 'label'), help, parts,
    button('Agregar importe', 'plus', 'btn-soft sm', () => addPart(null, '').focus()));

  const clean = (text) => text.trim().replace(/\s+/g, ' ').replaceAll(SEPARATOR.trim(), '-');
  const store = (list) => run(async () => {
    await context.ensure();
    await expenses.saveService(clean(name.value), list, before, { pay, adds: adds.checked });
  }, () => {
    context.changed();
    openServices(context);
  });
  submit = () => {
    const service = clean(name.value);
    const list = [...parts.children].map((row) => ({ original: row.original, part: clean(row.querySelector('input').value), day: Number(row.querySelector('.day input').value) || null }));
    const names = list.map(({ part }) => part.toLowerCase());
    if (!service) fail('Falta el nombre del servicio.');
    else if (isReserved(service)) fail(`«${service}» lo completa la app sola. Elegí otro nombre.`);
    else if (list.length > 1 && names.includes('')) fail('Ponele un nombre a cada importe, para distinguirlos.');
    else if (new Set(names).size < names.length) fail('Hay dos importes con el mismo nombre.');
    else if (list.some(({ day }) => day !== null && !(Number.isInteger(day) && day >= 1 && day <= 31))) fail('El día de vencimiento va del 1 al 31.');
    else store(list);
  };

  // Borrar el servicio entero: si tiene importes, primero avisa cuántos.
  const remove = existing && button('Borrar', 'trash-2', 'btn-danger', () => {
    const count = expenses.countAmounts(before);
    if (count && !remove.asked) {
      remove.asked = true;
      remove.className = 'btn btn-danger strong';
      remove.querySelector('span').textContent = `Sí, borrar ${plural(count, 'importe', 'importes')}`;
      return;
    }
    store([]);
  });
  show(existing ? existing.service : 'Nuevo servicio', [field('Nombre', name), payment, group, warning], remove, el('span', undefined, 'spacer'), save);
  if (!existing) name.focus();
}

/* ---------- Pegar una planilla ---------- */

function openImport(context) {
  const area = el('textarea', undefined, 'textarea paste');
  area.id = 'paste';
  area.spellcheck = false;
  area.placeholder = 'Pegá acá';
  const year = el('input', undefined, 'input');
  year.id = 'paste-year';
  year.type = 'number';
  year.min = 2000;
  year.max = 2100;
  year.value = today().slice(0, 4);
  const result = el('div', undefined, 'stack');
  const save = primary('Sumar a mis gastos');
  let table = null;
  const read = () => {
    table = null;
    result.replaceChildren();
    if (area.value.trim()) {
      try {
        const found = parseTable(area.value, Number(year.value));
        const count = found.rows.reduce((total, { values }) => total + Object.keys(values).length, 0);
        if (found.problems.length) result.append(notice('error', 'circle-alert', `${found.problems.slice(0, 3).join('. ')}${found.problems.length > 3 ? ` y ${found.problems.length - 3} más` : ''}. Corregilo y volvé a pegar.`));
        else if (!count) result.append(notice('error', 'circle-alert', 'No hay importes en lo que pegaste.'));
        else {
          table = found;
          result.append(notice('success', 'circle-check', `${plural(found.rows.length, 'mes', 'meses')} (${title(found.rows[0].month)} a ${title(found.rows.at(-1).month)}), ${plural(found.headers.length, 'servicio', 'servicios')} y ${plural(count, 'importe', 'importes')}.`));
          if (found.ignored.length) result.append(el('span', `No se copia: ${found.ignored.join(', ')}. La app lo calcula sola.`, 'quiet'));
        }
      } catch (error) {
        result.append(notice('error', 'circle-alert', error.message));
      }
    }
    save.disabled = !table;
  };
  area.addEventListener('input', read);
  year.addEventListener('input', read);
  const field = (label, control, help) => {
    const node = el('div', undefined, 'field');
    const text = el('label', label);
    text.htmlFor = control.id;
    node.append(text, control);
    if (help) node.append(el('span', help, 'quiet'));
    return node;
  };
  submit = () => {
    if (!table) return;
    run(async () => { await context.ensure(); return expenses.addTable(table); }, ({ saved, skipped }) => {
      context.changed();
      toast(`${plural(saved, 'importe sumado', 'importes sumados')}${skipped ? `; ${skipped} ya estaban` : ''}`);
    });
  };
  show('Pegar mi planilla', [
    el('p', 'En tu planilla, seleccioná todo desde la fila de títulos, con la columna de los meses, y copialo.', 'quiet plain'),
    field('Tabla', area), field('Año de la primera fila', year, 'Solo se usa si los meses no lo dicen.'), result,
  ], el('span', undefined, 'spacer'), save);
  read();
}
