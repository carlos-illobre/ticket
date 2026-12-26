// La grilla de gastos del mes y los formularios para cargarla.
import { $, button, el, empty, icon, isEmpty, money, monthName, notice, percent, shortDate, toast, whole } from './dom.js';
import {
  ACCOUNT, addsIn, advise, breakdown, cardsOf, discountOf, dormant, dueDate, dueSoon, grid, grossOf, groupsOf, isReserved, methodOf, parseAmount, parseTable, PAY, refundOf, SEPARATOR, services, settings, SUPERMARKET, toPay, totalOf, YIELD,
} from './expense-math.js';
import * as expenses from './expenses.js';
import { likelyColumns, missingMail, NOWHERE, planMail } from './mail.js';
import { shiftMonth } from './stats.js';
import { monthBars } from './summary-view.js';

const FIRST = 12; // meses a la vista antes de «Ver todos»
let showAll = false;
let showQuiet = false; // también los servicios sin movimiento
let shown = null; // el mes a la vista en el celular

const todayDate = () => new Date().toLocaleDateString('sv'); // AAAA-MM-DD, en la hora local
const today = () => todayDate().slice(0, 7);
const title = (month) => `${monthName(month)[0].toUpperCase()}${monthName(month).slice(1)} ${month.slice(0, 4)}`;
/** Para comparar de un vistazo, sin centavos; el importe exacto queda en el globo. */
function amountNode(value, tag = 'span') {
  const node = el(tag, value === null ? '–' : whole.format(value), 'num');
  if (value !== null) node.dataset.tip = `$ ${money.format(value)}`;
  return node;
}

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
/** Lo mismo que payPill, solo con el ícono: en la grilla el ancho lo marcan los importes. */
function payIcon(pay) {
  if (pay === 'manual') return null;
  const pill = el('span', undefined, `pill sm only-icon ${pay === 'auto' ? 'success' : 'urgent'}`);
  pill.dataset.tip = pay === 'auto' ? 'Débito automático' : 'Se puede pagar con tarjeta';
  pill.setAttribute('role', 'img');
  pill.setAttribute('aria-label', pill.dataset.tip);
  pill.append(icon(pay === 'auto' ? 'refresh-cw' : 'credit-card', 'icon-s'));
  return pill;
}

/** Títulos más cortos en la grilla; en la planilla y en el celular va el nombre completo. */
const SHORT = { supermercado: 'Súper' };
// Los logos, de los sitios de cada empresa. Lo que no está acá va con su nombre.
const LOGOS = {
  'mercado pago': 'mercado-pago', ualá: 'uala', uala: 'uala', aysa: 'aysa', afip: 'arca', arca: 'arca', netflix: 'netflix', edesur: 'edesur',
  osde: 'osde', metrogas: 'metrogas', personal: 'personal', claude: 'claude', claro: 'claro',
};
/** El logo de un servicio por su nombre o, si no, por la app que le da el reintegro («Claro Pay»). */
const logoOf = (name, via) => LOGOS[name.toLowerCase()] ?? LOGOS[String(via ?? '').toLowerCase().replace(/ pay$/, '')];

function payPill(pay) {
  if (pay === 'manual') return null;
  const pill = el('span', undefined, `pill sm ${pay === 'auto' ? 'success' : 'urgent'}`);
  pill.append(icon(pay === 'auto' ? 'refresh-cw' : 'credit-card', 'icon-s'), PAY[pay]);
  return pill;
}

const dueText = (days) => (days === 0 ? 'Vence hoy' : days === 1 ? 'Vence mañana' : `Venció hace ${plural(-days, 'día', 'días')}`);

export const countDue = (data) => dueSoon(data, todayDate()).length;

/** «Pagalo con Claro Pay y Ualá: te devuelven $ 1.500,00 y sale de tu cuenta el 9/2/27.» */
function adviceLine(data, item) {
  const advice = advise(data, item, todayDate());
  if (!advice) return null;
  const { via, percent, cap, refund, card, gain } = advice;
  const node = el('span', undefined, 'advice');
  const how = [percent && (via || 'el medio con reintegro'), card?.header].filter(Boolean).join(' y ');
  const why = [
    percent && (refund ? `te devuelven $ ${money.format(refund)}` : `te devuelven el ${percent}%${cap ? `, hasta $ ${money.format(cap)}` : ''}`),
    card && `sale de tu cuenta el ${shortDate(card.due)}`,
  ].filter(Boolean).join(' y ');
  node.append(icon('lightbulb', 'icon-s'), el('b', `Conviene ${how}:`), el('span', why));
  if (gain > refund + 0.5 && settings(data, YIELD).percent) node.append(el('span', `Te ahorra unos $ ${money.format(Math.round(gain))} en total`, 'quieter'));
  return node;
}

/** Lo que falta pagar. Sin `all`, solo lo que vence hoy o mañana (y lo vencido hace poco). null si no hay nada. */
export function dueCard(data, context, all = false) {
  const list = (all ? toPay : dueSoon)(data, todayDate());
  if (!list.length) return null;
  const node = el('section', undefined, `list due${list.some(({ days }) => days <= 1) ? ' near' : ''}`);
  node.setAttribute('aria-label', all ? 'Por pagar' : 'Vencimientos');
  for (const entry of list) {
    const { header, month, amount, days } = entry;
    const discount = discountOf(data, month, header);
    const item = el('div', undefined, 'item');
    const tile = el('span', undefined, `tile ${days < 0 ? 'danger' : days > 1 ? 'muted' : ''}`);
    tile.append(icon(days < 0 ? 'clock-alert' : 'calendar-clock'));
    const main = el('span', undefined, 'main');
    const facts = [days > 1 ? `Vence el ${shortDate(entry.due)}` : dueText(days),
      amount === null ? 'falta el importe' : discount ? `$ ${money.format(amount + discount)} − $ ${money.format(discount)} = $ ${money.format(amount)}` : `$ ${money.format(amount)}`];
    const advice = adviceLine(data, { ...entry, amount: amount === null ? null : amount + (discount ?? 0) });
    if (!advice && entry.pay === 'card') facts.push('podés pagarlo con tarjeta');
    main.append(...[el('span', header, 't-row'), el('span', facts.join(' · '), 'quiet'), advice].filter(Boolean));
    const act = (label, name, task, message, undo) => {
      const control = button(label, name, 'sm', async () => {
        control.disabled = true;
        try {
          await context.ensure();
          await task();
          context.changed();
          toast(message, undo && { label: 'Deshacer', onClick: async () => {
            try {
              await context.ensure();
              await undo();
              context.changed();
            } catch (error) { context.problem(error.message); }
          } });
        } catch (error) {
          control.disabled = false;
          context.problem(error.message);
        }
      });
      return control;
    };
    const actions = el('span', undefined, 'wrap due-actions');
    if (amount === null) actions.append(button('Cargar', 'pencil', 'sm', () => context.editMonth(month, header)));
    if (discount) {
      actions.append(act('Sin reintegro', 'x', () => expenses.saveMonth(month, { [header]: Math.round((amount + discount) * 100) / 100 }, { [header]: { discount: null } }),
        `${header}: sin descuento`, () => expenses.saveMonth(month, { [header]: amount }, { [header]: { discount } })));
    }
    // El resumen de una tarjeta se paga de la cuenta; lo demás, siempre se pregunta.
    if (cardsOf(data).length && !settings(data, header).close) {
      const advised = advise(data, { ...entry, amount: amount === null ? null : amount + (discount ?? 0) }, todayDate())?.card?.header;
      actions.append(button('Pagado', 'check', 'sm', () => askMethod(data, month, header, advised ?? ACCOUNT, context)));
    } else actions.append(act('Pagado', 'check', () => expenses.markPaid(month, header, todayDate(), ACCOUNT), `${header}: pagado`, () => expenses.markPaid(month, header, null)));
    item.append(tile, main, actions);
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
 * `context` trae { ensure, changed, problem, openSummary, editMonth }.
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
  context.editMonth = edit;
  const due = dueCard(data, context, true);
  const mail = mailCards(data, context);
  if (document.body.classList.contains('phone')) {
    const redraw = () => renderExpenses(container, data, supermarket, context);
    container.replaceChildren(...[head, issues, due, ...mail, ...monthCards(data, supermarket, { edit, redraw, openSummary: context.openSummary })].filter(Boolean));
    return;
  }

  const quiet = dormant(data, today());
  const groups = groupsOf(data).filter(({ service }) => showQuiet || !quiet.has(service));
  const rows = grid(data, supermarket, today());
  const table = el('table', undefined, 'table expenses');
  const top = table.createTHead().insertRow();
  const titled = (text, headers) => {
    const rules = headers.map((header) => settings(data, header));
    const { via } = rules[0];
    const short = SHORT[text.toLowerCase()];
    const logo = logoOf(text, via);
    const node = th(logo ? undefined : short ?? text, { scope: 'col' }, 'r start');
    if (short || logo) node.dataset.tip = text;
    if (logo) {
      const image = el('img', undefined, 'logo');
      image.src = `img/${logo}.png`;
      image.alt = text;
      node.append(image);
    }
    const marks = el('span', undefined, 'marks');
    marks.append(...[...[...new Set(rules.map(({ pay }) => pay))].map(payIcon), !rules.some(({ adds }) => adds) && el('span', 'no suma', 'quieter')].filter(Boolean));
    if (marks.childNodes.length) node.append(marks);
    return node;
  };
  top.append(th('Mes', { scope: 'col' }, 'month'), th('Total', { scope: 'col' }, 'r'),
    ...groups.map(({ service, columns }) => titled(columns.length > 1 ? service : columns[0].header, columns.map(({ header }) => header))), titled(SUPERMARKET, [SUPERMARKET]));

  const soon = new Map(dueSoon(data, todayDate()).map((item) => [`${item.month}|${item.header}`, item.days]));
  const body = table.createTBody();
  const methodMark = (month, header) => {
    const method = methodOf(data, month, header);
    return method && (addsIn(data, month, header) !== settings(data, header).adds || method !== ACCOUNT) ? el('span', method === ACCOUNT ? 'sumado' : `con ${method}`, 'quieter under') : null;
  };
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
    // Abreviado, para que la columna sea angosta: «Dic», y abajo el año.
    const open = el('button', `${title(month).slice(0, 3)} ${month.slice(0, 4)}`, 'link');
    open.setAttribute('aria-label', title(month));
    open.type = 'button';
    open.addEventListener('click', () => edit(month));
    name.append(open);
    const sum = el('td', undefined, 'r');
    if (total) sum.append(totalButton(total, () => openTotal(data, rows.find((row) => row.month === month), { edit, openSummary: context.openSummary }), whole.format(total), 'link t-row num'));
    else sum.append(el('span', '–', 't-row num'));
    if (month === today()) sum.append(el('span', 'en curso', 'quieter under'));
    else if (change !== null) sum.append(changePill(change));
    line.append(name, sum);
    for (const { service, columns } of groups) {
      const apart = columns.some(({ header }) => addsIn(data, month, header)) ? '' : ' apart';
      const cell = el('td', undefined, `r cell start${apart}`);
      const notes = (header) => {
        const days = soon.get(`${month}|${header}`);
        return [methodMark(month, header), days !== undefined && el('span', dueText(days), `pill sm ${days < 0 ? 'error' : 'urgent'}`)].filter(Boolean);
      };
      cell.addEventListener('click', () => edit(month, columns[0].header));
      line.append(cell);
      if (columns.length === 1) {
        const [{ header }] = columns;
        const { value, previous } = cells[header];
        cell.append(...[amountNode(value), compare(value, previous)].filter(Boolean), ...notes(header));
        continue;
      }
      // Varios importes: una tarjetita con uno arriba del otro y el total abajo.
      const present = columns.filter(({ header }) => cells[header].value !== null || soon.has(`${month}|${header}`));
      if (!present.length) {
        cell.append(el('span', '–', 'num'));
        continue;
      }
      const box = el('div', undefined, 'split');
      // Sin nombres, para ahorrar ancho: el orden es siempre el mismo y el globo dice cuál es cuál.
      for (const { header, part } of present.length > 1 ? columns : present) {
        const { value, previous } = cells[header];
        const row = el('div', undefined, 'split-row');
        row.append(el('span', value === null ? '–' : whole.format(value), 'num'), ...notes(header));
        row.setAttribute('aria-label', `${part || service}: ${value === null ? 'sin importe' : money.format(value)}`);
        row.setAttribute('role', 'group');
        row.dataset.tip = value === null ? `${part || service}: sin importe` : [`${part || service}: $ ${money.format(value)}`, previous > 0 && `${percent.format(value / previous - 1)}, antes $ ${money.format(previous)}`].filter(Boolean).join(' · ');
        row.addEventListener('click', (event) => { event.stopPropagation(); edit(month, header); });
        box.append(row);
      }
      if (present.length > 1) {
        const { value, previous } = sums[service];
        const row = el('div', undefined, 'split-row split-total');
        row.append(...[amountNode(value, 'b'), compare(value, previous)].filter(Boolean));
        box.append(row);
      }
      cell.append(box);
    }
    const marketCell = el('td', undefined, `r start${settings(data, SUPERMARKET).adds ? '' : ' apart'}`);
    if (market === null) marketCell.append(el('span', '–', 'num'));
    else {
      const link = el('button', whole.format(market), 'link num');
      link.dataset.tip = `$ ${money.format(market)}`;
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
  const more = rows.length > FIRST && button(showAll ? `Ver solo ${FIRST} meses` : `Ver los ${rows.length} meses`, showAll ? 'chevron-up' : 'chevron-down', 'btn-plain sm', () => {
    showAll = !showAll;
    renderExpenses(container, data, supermarket, context);
  });
  const names = [...quiet];
  const quietToggle = names.length > 0 && button(showQuiet ? 'Ocultar lo que no se usa' : `Ver también ${names.join(', ')}`, showQuiet ? 'eye-off' : 'eye', 'btn-plain sm', () => {
    showQuiet = !showQuiet;
    renderExpenses(container, data, supermarket, context);
  });
  const views = el('div', undefined, 'wrap views');
  views.append(...[more, quietToggle].filter(Boolean));
  container.replaceChildren(...[head, issues, due, ...mail, views, wrap].filter(Boolean));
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
  amount.append(el('span', '$', 'peso'), whole.format(total));
  hero.append(el('span', month === today() ? 'Total, en curso' : 'Total', 'hero-label'), amount);
  if (total) hero.append(button('De dónde sale', 'list', 'btn-soft sm origin', () => openTotal(data, rows[at], { edit, openSummary })));
  if (change !== null) {
    const versus = el('span', undefined, 'wrap quiet');
    versus.append(changePill(change), `contra ${monthName(shiftMonth(month, -1))}`);
    hero.append(versus);
  }
  body.append(hero);
  if (rows.length > 1) body.append(monthBars(rows.slice(0, 12).reverse(), month, pick));
  card.append(body);

  const quiet = dormant(data, today());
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
    end.append(el('span', value === null ? '–' : whole.format(value), 't-row num'));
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
  for (const { service, columns } of groupsOf(data)) {
    const pays = [...new Set(columns.map(({ header }) => settings(data, header).pay))];
    const adds = columns.some(({ header }) => addsIn(data, month, header));
    const methods = [...new Set(columns.map(({ header }) => methodOf(data, month, header)).filter((method) => method && method !== ACCOUNT))];
    const divided = columns.length > 1;
    const sum = divided ? sums[service] : cells[columns[0].header];
    if (sum.value === null && quiet.has(service)) continue; // ya no se usa y ese mes no hubo nada
    const dues = columns.map(({ header, part }) => {
      const days = soon.get(`${month}|${header}`);
      return days !== undefined && el('span', `${divided ? `${part}: ` : ''}${dueText(days)}`, `pill sm ${days < 0 ? 'error' : 'urgent'}`);
    });
    add(divided ? service : columns[0].header, [...pays.map(payPill), methods.length > 0 && `con ${methods.join(' y ')}`, !adds && 'no suma', ...dues], sum.value, changeText(sum), () => edit(month, columns[0].header));
    if (!divided || sum.value === null) continue;
    const parts = el('span', undefined, 'parts');
    for (const { header, part } of columns) {
      const { value } = cells[header];
      const row = el('span');
      row.append(el('span', part || '–'), el('span', value === null ? '–' : whole.format(value), 'num'));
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
  dialog.querySelector('.dialog-head .month-picker')?.remove();
  dialog.classList.remove('lg');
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

/* ---------- De dónde sale el total ---------- */

function totalButton(total, open, text, className) {
  const node = el('button', text, className);
  node.type = 'button';
  node.dataset.tip = `$ ${money.format(total)} · tocá para ver de dónde sale`;
  node.addEventListener('click', open);
  return node;
}

/** Lo que se sumó en un mes y, aparte, lo que no y por qué. Tocar un renglón lleva a su origen. */
function openTotal(data, { month, cells, supermarket: market, total }, { edit, openSummary }) {
  submit = null;
  const values = Object.fromEntries(Object.entries(cells).filter(([, { value }]) => value !== null).map(([header, { value }]) => [header, value]));
  const { added, apart } = breakdown(data, month, values, market);
  const toLine = (why) => ({ service, value, parts, method }) => {
    const row = el('button', undefined, 'item');
    row.type = 'button';
    const main = el('span', undefined, 'main');
    const discount = parts.reduce((sum, part) => sum + part.discount, 0);
    main.append(...[
      el('span', service, 't-row'),
      service === SUPERMARKET && el('span', 'De tus tickets', 'quiet'),
      parts.length > 1 && el('span', parts.map((part) => `${part.part} ${money.format(part.value)}`).join(' + '), 'quiet'),
      parts.length === 1 && parts[0].part && el('span', parts[0].part, 'quiet'),
      discount > 0 && el('span', `Factura ${money.format(value + discount)} − ${money.format(discount)} de reintegro`, 'quiet'),
      why?.(method) && el('span', why(method), 'quiet'),
    ].filter(Boolean));
    const end = el('span', undefined, 'end');
    end.append(el('span', money.format(value), 't-row num'));
    row.append(main, end);
    row.addEventListener('click', () => {
      if (service === SUPERMARKET) { dialog.close(); openSummary(month); } else edit(month, parts[0].header);
    });
    return row;
  };
  const block = (lines, why) => {
    const list = el('div', undefined, 'list');
    list.append(...lines.map(toLine(why)));
    return list;
  };
  const sum = el('div', undefined, 'row origin-total');
  sum.append(el('span', 'Total', 't-section grow'), el('b', `$ ${money.format(total)}`, 'num'));
  show(title(month), [
    el('h3', 'Se sumó', 't-section'), block(added), sum,
    apart.length > 0 && el('h3', 'No se sumó', 't-section'),
    apart.length > 0 && block(apart, (method) => (method ? `Pagado con ${method}: viene en su resumen` : 'En Servicios está marcado para no sumar')),
  ]);
}

/* ---------- Con qué se pagó ---------- */

const methodName = (method) => (method === ACCOUNT ? 'Sin tarjeta' : method);

/** Al marcar un pago que puede ir con tarjeta: de eso depende en qué mes se suma. */
function askMethod(data, month, header, advised, context) {
  submit = null;
  const list = el('div', undefined, 'list');
  const options = [...cardsOf(data), ACCOUNT].sort((a, b) => (b === advised) - (a === advised));
  for (const method of options) {
    const item = el('button', undefined, 'item');
    item.type = 'button';
    const main = el('span', undefined, 'main');
    main.append(el('span', methodName(method), 't-row'),
      el('span', method === ACCOUNT ? 'Se suma a este mes' : 'No se suma acá: ya viene en el resumen', 'quiet'));
    item.append(main, icon('chevron-right', 'icon chev'));
    item.addEventListener('click', () => run(async () => { await context.ensure(); await expenses.markPaid(month, header, todayDate(), method); }, () => {
      context.changed();
      toast(`${header}: pagado`, { label: 'Deshacer', onClick: async () => {
        try {
          await context.ensure();
          await expenses.markPaid(month, header, null);
          context.changed();
        } catch (error) { context.problem(error.message); }
      } });
    }));
    list.append(item);
  }
  show('¿Con qué lo pagaste?', [el('span', `${header}, ${title(month).toLowerCase()}`, 'quiet'), list]);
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
  const discounts = new Map(); // el descuento de cada importe; en el campo de arriba va la factura completa
  const gross = (header) => grossOf(data, month, header);
  const discounted = ([header, input]) => input.value !== written(discountOf(data, month, header) || null);
  const changedState = ([header, { due, paid, method }]) => due.value !== (dueDate(data, header, month) ?? '') || paid.checked !== Boolean(payment(header).paid) || (paid.checked && method.value !== methodOf(data, month, header));
  const dirty = () => [...inputs].some(([header, input]) => input.value !== written(gross(header))) || [...states].some(changedState) || [...discounts].some(discounted);

  const total = el('b', undefined, 'num');
  const own = el('b', undefined, 'num'); // lo que se paga de este servicio
  const steps = [];
  // El total ya refleja con qué se dice que se pagó, antes de guardar.
  const preview = () => ({ ...data, payments: new Map([...data.payments, ...[...states].map(([header, { paid, method }]) => [`${month}|${header}`, { ...payment(header), method: paid.checked ? method.value : '' }])]) });
  const refresh = () => {
    const values = { ...current };
    for (const [header, input] of inputs) {
      const amount = parseAmount(input.value);
      input.classList.toggle('is-invalid', Number.isNaN(amount));
      const less = discounts.get(header);
      // El reintegro habitual se calcula solo hasta que alguien toca ese campo.
      if (less && !less.touched) less.value = written(refundOf(settings(data, header), amount) || null);
      const off = less ? parseAmount(less.value) : 0;
      less?.classList.toggle('is-invalid', Number.isNaN(off));
      if (less) less.net.textContent = off > 0 && amount > 0 ? `Pagás ${money.format(amount - off)}` : '';
      values[header] = amount - (off || 0);
    }
    own.textContent = money.format([...inputs.keys()].reduce((sum, header) => sum + (values[header] || 0), 0));
    total.textContent = money.format(totalOf(preview(), month, values, market));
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

  const amountInput = (header, id) => {
    const input = el('input', undefined, 'input num');
    input.id = `amount-${id}`;
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.value = written(gross(header));
    input.addEventListener('input', refresh);
    input.addEventListener('change', () => {
      const amount = parseAmount(input.value);
      if (!Number.isNaN(amount)) input.value = written(amount);
      refresh();
    });
    inputs.set(header, input);
    return input;
  };
  const discountInput = (header) => {
    const noted = discountOf(data, month, header);
    const less = el('input', undefined, 'input num');
    less.id = `discount-${discounts.size}`;
    less.inputMode = 'decimal';
    less.autocomplete = 'off';
    less.value = written(noted || null);
    // Lo que ya estaba cargado no se cambia solo.
    less.touched = noted !== null || !isEmpty(current[header]);
    less.addEventListener('input', () => { less.touched = true; refresh(); });
    less.net = el('span', '', 'quieter net');
    discounts.set(header, less);
    return less;
  };
  const labelFor = (text, control, className) => {
    const label = el('label', text, className);
    label.htmlFor = control.id;
    return label;
  };

  /** Un importe con todo lo suyo: en la computadora es un renglón de una tabla; en el celular, un bloque. */
  const bill = ({ header, part }) => {
    const rule = settings(data, header);
    const name = part || groups[0].service;
    const node = el('div', undefined, `bill${rule.pay === 'auto' ? ' auto' : ''}`);
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', name);
    const cell = (caption, control, className = '', ...more) => {
      const box = el('div', undefined, `cell ${className}`);
      box.append(labelFor(caption, control, 'cap'), control, ...more);
      control.setAttribute('aria-label', `${caption}, ${name}`);
      return box;
    };
    const less = discountInput(header);
    node.append(el('b', name, 'bill-name'), cell('Importe', amountInput(header, inputs.size)), cell(rule.percent ? `Reintegro ${rule.percent}%` : 'Descuento', less, 'less', less.net));
    if (rule.pay === 'auto') return node;

    const due = el('input', undefined, 'input');
    due.type = 'date';
    due.id = `due-${states.size}`;
    due.value = dueDate(data, header, month) ?? '';
    const paid = el('input');
    paid.type = 'checkbox';
    paid.id = `paid-${states.size}`;
    paid.checked = Boolean(payment(header).paid);
    const check = el('label', undefined, 'check');
    check.append(paid, el('span', 'Pagado', 'check-text'));
    if (payment(header).paid) check.dataset.tip = `Pagado el ${shortDate(payment(header).paid)}`;
    // Con qué se pagó: de eso depende si se suma a este mes.
    const method = el('select', undefined, 'select');
    method.id = `method-${states.size}`;
    method.setAttribute('aria-label', `Con qué se pagó, ${name}`);
    for (const [value, text] of [['', '¿Con qué?'], [ACCOUNT, methodName(ACCOUNT)], ...cardsOf(data).map((card) => [card, card])]) {
      const option = el('option', text);
      option.value = value;
      method.append(option);
    }
    method.value = methodOf(data, month, header);
    method.hidden = !paid.checked;
    paid.addEventListener('input', () => { method.hidden = !paid.checked; refresh(); });
    for (const control of [due, method]) control.addEventListener('input', refresh);
    states.set(header, { due, paid, method });
    const last = el('div', undefined, 'cell paid');
    last.append(labelFor('Pagado', paid, 'cap'), check, method);
    node.append(cell('Vence', due), last);
    return node;
  };

  /** Todos los servicios del mes: solo los importes, y el reintegro de los que lo tienen. */
  const short = ({ service, columns }) => {
    const single = columns.length === 1 && !columns[0].part;
    const group = el(single ? 'div' : 'fieldset', undefined, 'service');
    if (!single) group.append(el('legend', service));
    for (const { header, part } of columns) {
      const input = amountInput(header, inputs.size);
      const row = el('div', undefined, 'amount');
      row.append(labelFor(single ? service : part || 'Sin nombre', input), input);
      group.append(row);
      const rule = settings(data, header);
      if (!rule.percent && !discountOf(data, month, header)) continue;
      const less = discountInput(header);
      const line = el('div', undefined, 'amount less');
      line.append(labelFor(rule.percent ? `Reintegro (${rule.percent}%)` : 'Descuento', less), less, less.net);
      group.append(line);
    }
    return group;
  };

  const fields = el('div', undefined, focus ? 'bills' : 'month-fields');
  if (focus) {
    const { columns } = groups[0];
    fields.classList.toggle('single', columns.length === 1);
    fields.append(...columns.map(bill));
    if (settings(data, focus).pay === 'auto') fields.append(el('span', 'Se debita solo de la tarjeta.', 'quiet'));
  } else fields.append(...groups.map(short));

  const sums = el('div', undefined, 'amounts');
  const line = (label, value) => {
    const node = el('div', undefined, 'line');
    node.append(el('span', label), value);
    return node;
  };
  if (focus && groups[0].columns.length > 1) sums.append(line(`Total ${groups[0].service}`, own));
  if (!focus) sums.append(line(settings(data, SUPERMARKET).adds ? 'Supermercado, de tus tickets' : 'Supermercado (no suma)', el('span', money.format(market ?? 0), 'num')));
  sums.append(line('Total del mes', total));

  submit = () => {
    const changes = {};
    const offs = {};
    for (const [header, input] of inputs) {
      const amount = parseAmount(input.value);
      if (Number.isNaN(amount)) {
        input.focus();
        fail(`No entiendo el importe de ${header}. Escribilo como 1.234,50.`);
        return;
      }
      const less = discounts.get(header);
      const off = less ? parseAmount(less.value) ?? 0 : 0;
      if (Number.isNaN(off) || off < 0 || (off && off > (amount ?? 0))) {
        less.focus();
        fail(`El descuento de ${header} tiene que ser un importe menor al de la factura.`);
        return;
      }
      const net = amount === null ? null : Math.round((amount - off) * 100) / 100;
      if (net !== (current[header] ?? null)) changes[header] = net;
      if (less && off !== (discountOf(data, month, header) ?? 0)) offs[header] = { discount: off || null };
    }
    const payments = { ...offs };
    for (const [header, { due, paid, method }] of [...states].filter(changedState)) {
      const before = payment(header);
      // Desde ahora todo pago dice con qué se hizo; los anotados antes quedan como están.
      if (paid.checked && !before.paid && !method.value) {
        method.focus();
        fail(`Elegí con qué pagaste ${header}.`);
        return;
      }
      const usual = due.value === (dueDate(data, header, month) ?? '');
      payments[header] = { ...payments[header], due: usual ? before.due : due.value || null, paid: paid.checked ? before.paid ?? todayDate() : null, method: paid.checked ? method.value : '' };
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
  show(focus ? groups[0].service : 'Importes', [fields, sums], el('span', undefined, 'spacer'), primary('Guardar'));
  dialog.querySelector('.dialog-head .titles').after(picker);
  dialog.classList.toggle('lg', !focus || settings(data, focus).pay !== 'auto');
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
  const rate = el('input', undefined, 'input num');
  rate.id = 'yield';
  rate.inputMode = 'decimal';
  rate.autocomplete = 'off';
  rate.placeholder = '% anual';
  rate.value = String(settings(expenses.data, YIELD).percent ?? '').replace('.', ',');
  const rateLabel = el('label', 'Rinde tu dinero');
  rateLabel.htmlFor = rate.id;
  const rateRow = el('div', undefined, 'amount');
  rateRow.append(rateLabel, rate);
  const yieldField = el('div', undefined, 'field');
  yieldField.append(rateRow, el('span', 'La tasa anual (TNA) de tu cuenta remunerada. Con ella, la app compara un descuento contra pagar más tarde. Vale si pagás el total de la tarjeta todos los meses.', 'quiet'));
  rate.addEventListener('change', () => {
    const value = rate.value.trim() ? parseAmount(rate.value.replace('%', '')) : null;
    if (Number.isNaN(value) || (value !== null && !(value > 0 && value <= 100))) {
      fail('La tasa va de 0 a 100.');
      return;
    }
    run(async () => { await context.ensure(); await expenses.saveYield(value); }, () => { context.changed(); openServices(context); });
  });
  const link = el('a', undefined, 'btn btn-plain');
  link.href = expenses.url();
  link.target = '_blank';
  link.rel = 'noopener';
  link.append(icon('file-spreadsheet', 'icon-s'), el('span', 'Abrir planilla'));
  const tools = el('div', undefined, 'wrap');
  tools.append(link, button('Pegar mi planilla', 'clipboard-list', 'btn-plain', () => openImport(context)));
  show('Servicios', [list, marketNote, yieldField, tools], el('span', undefined, 'spacer'), button('Agregar', 'plus', 'btn-primary', () => openService(null, context)));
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

  const chosen = settings(expenses.data, before[0] ?? '');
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

  // Reintegro habitual y datos de la tarjeta: plegados, porque la mayoría no los usa.
  const small = (label, value, { mode = 'decimal', placeholder = '' } = {}) => {
    const input = el('input', undefined, `input${mode === 'text' ? '' : ' num'}`);
    input.value = value ?? '';
    input.inputMode = mode;
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    const row = el('label', undefined, 'amount');
    row.append(el('span', label), input);
    return { row, input };
  };
  const fold = (heading, summary, open, ...content) => {
    const node = el('details', undefined, 'disclosure');
    node.open = open;
    const top = el('summary', heading);
    if (summary) top.append(el('span', summary, 'sum-val'));
    const inner = el('div', undefined, 'disclosure-body stack');
    inner.append(...content);
    node.append(top, inner);
    return node;
  };
  const percentField = small('Porcentaje', chosen.percent ? String(chosen.percent).replace('.', ',') : '', { placeholder: '%' });
  const capField = small('Tope por factura', chosen.cap ? money.format(chosen.cap) : '', { placeholder: 'Sin tope' });
  const viaField = small('Pagando con', chosen.via, { mode: 'text', placeholder: 'Ej.: Claro Pay' });
  viaField.input.maxLength = 40;
  const viaCard = el('input');
  viaCard.type = 'checkbox';
  viaCard.checked = chosen.viaCard;
  const viaCardLabel = el('label', undefined, 'check');
  viaCardLabel.append(viaCard, 'También vale pagando ahí con tarjeta de crédito');
  const refund = fold('Reintegro habitual', chosen.percent ? `${chosen.percent}% con ${chosen.via || 'su app'}` : '', Boolean(chosen.percent),
    el('span', 'Se descuenta solo de cada factura. Si un mes no te lo dan, lo sacás desde ese mes.', 'quiet'),
    percentField.row, capField.row, viaField.row, viaCardLabel);
  const groupField = small('Nombre de la columna', chosen.group, { mode: 'text', placeholder: 'Ej.: Internet' });
  groupField.input.maxLength = 40;
  const groupFold = fold('Juntar con otro servicio', chosen.group, Boolean(chosen.group),
    el('span', 'Los servicios que tengan el mismo nombre acá se ven juntos en una sola columna, con su total.', 'quiet'), groupField.row);
  const closeField = small('Cierra el día', chosen.close, { mode: 'numeric', placeholder: 'día' });
  const cardFold = fold('Es una tarjeta de crédito', chosen.close ? `Cierra el ${chosen.close}` : '', Boolean(chosen.close),
    el('span', 'Con el cierre y el vencimiento, la app te dice con qué tarjeta te conviene pagar cada servicio.', 'quiet'), closeField.row);
  closeField.input.addEventListener('input', () => refresh());

  const parts = el('div', undefined, 'stack');
  const warning = el('div');
  const save = primary('Guardar');
  const kept = () => [...parts.children].map((row) => row.original).filter(Boolean);
  const removed = () => before.filter((header) => !kept().includes(header));
  const refresh = () => {
    const rows = [...parts.children];
    payHelp.textContent = { manual: 'Lo pagás vos. Te aviso cuando está por vencer.', card: 'Lo pagás vos, y podés con tarjeta. Te aviso cuando está por vencer.', auto: 'Se debita solo de la tarjeta. No aviso el vencimiento.' }[pay];
    for (const row of rows) {
      row.querySelector('.day').hidden = pay === 'auto' && !closeField.input.value;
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
  const store = (list, extra = {}) => run(async () => {
    await context.ensure();
    await expenses.saveService(clean(name.value), list, before, extra);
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
    else {
      const number = (input) => (input.value.trim() ? parseAmount(input.value.replace('%', '')) : null);
      const [percent, cap, close] = [percentField, capField, closeField].map(({ input }) => number(input));
      if (Number.isNaN(percent) || (percent !== null && !(percent > 0 && percent <= 100))) fail('El porcentaje del reintegro va de 0 a 100.');
      else if (Number.isNaN(cap) || (cap !== null && cap <= 0)) fail('No entiendo el tope del reintegro.');
      else if (close !== null && !(Number.isInteger(close) && close >= 1 && close <= 31)) fail('El día de cierre va del 1 al 31.');
      else if (close !== null && !list[0].day) fail('Falta el día en que vence la tarjeta.');
      else store(list, { pay, adds: adds.checked, percent, cap, close, via: clean(viaField.input.value), viaCard: viaCard.checked, group: clean(groupField.input.value) });
    }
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
  show(existing ? existing.service : 'Nuevo servicio', [field('Nombre', name), payment, group, refund, groupFold, cardFold, warning], remove, el('span', undefined, 'spacer'), save);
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
