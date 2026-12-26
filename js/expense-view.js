// La grilla de gastos del mes y los formularios para cargarla.
import { $, button, el, empty, icon, isEmpty, money, monthName, notice, percent, toast } from './dom.js';
import { grid, isReserved, parseAmount, parseTable, previousAmount, SEPARATOR, services, SUPERMARKET } from './expense-math.js';
import * as expenses from './expenses.js';
import { shiftMonth } from './stats.js';

const FIRST = 12; // meses a la vista antes de «Ver todos»
let showAll = false;

const today = () => new Date().toLocaleDateString('sv').slice(0, 7);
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

/**
 * Dibuja la sección. `supermarket` es un Map de mes → total de tickets;
 * `context` trae { ensure, openSummary }.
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

  const groups = services(data.headers);
  const divided = groups.some(({ columns }) => columns.length > 1 || columns[0].part);
  const rows = grid(data, supermarket, today());
  const table = el('table', undefined, 'table expenses');
  const top = table.createTHead().insertRow();
  const span = divided ? { rowspan: 2 } : {};
  top.append(th('Mes', { scope: 'col', ...span }, 'month'), th('Total', { scope: 'col', ...span }, 'r'));
  const bottom = divided && table.tHead.insertRow();
  for (const { service, columns } of groups) {
    if (columns.length === 1 && !columns[0].part) {
      top.append(th(service, { scope: 'col', ...span }, 'r start'));
      continue;
    }
    top.append(th(service, { scope: 'colgroup', colspan: columns.length }, 'group start'));
    columns.forEach(({ part }, index) => bottom.append(th(part || '–', { scope: 'col' }, `r part${index ? '' : ' start'}`)));
  }
  top.append(th(SUPERMARKET, { scope: 'col', ...span }, 'r start'));

  const starts = new Set(groups.map(({ columns }) => columns[0].header));
  const body = table.createTBody();
  const ordered = groups.flatMap(({ columns }) => columns.map(({ header }) => header));
  for (const { month, cells, supermarket: market, total, change } of showAll ? rows : rows.slice(0, FIRST)) {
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
    for (const header of ordered) {
      const { value, previous } = cells[header];
      const cell = el('td', undefined, `r cell${starts.has(header) ? ' start' : ''}`);
      cell.append(el('span', value === null ? '–' : money.format(value), 'num'));
      if (value !== null && previous > 0) {
        const difference = value / previous - 1;
        const text = Math.abs(difference) < 0.0005 ? 'igual' : percent.format(difference);
        const mark = el('span', text, 'quieter under');
        mark.dataset.tip = `Antes: ${money.format(previous)}`;
        cell.append(mark);
      }
      cell.addEventListener('click', () => edit(month, header));
      line.append(cell);
    }
    const marketCell = el('td', undefined, 'r start');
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
  const issues = data.issues.length > 0 && notice('urgent', 'triangle-alert', `Hay datos de tu planilla que no se están sumando: ${data.issues.slice(0, 3).join('; ')}${data.issues.length > 3 ? ` y ${data.issues.length - 3} más` : ''}.`);
  const more = !showAll && rows.length > FIRST && button(`Ver los ${rows.length} meses`, 'chevron-down', 'btn-plain', () => {
    showAll = true;
    renderExpenses(container, data, supermarket, context);
  });
  container.replaceChildren(...[head, issues, wrap, more].filter(Boolean));
  wrap.scrollLeft = scrolled;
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

function openMonth(month, data, supermarket, context, focus) {
  const current = data.rows.find((row) => row.month === month)?.values ?? {};
  const market = supermarket.get(month) ?? 0;
  const inputs = new Map();
  const written = (value) => (isEmpty(value) ? '' : money.format(value));
  const dirty = () => [...inputs].some(([header, input]) => input.value !== written(current[header]));

  const total = el('b', undefined, 'num');
  const steps = [];
  const refresh = () => {
    let sum = market;
    for (const input of inputs.values()) {
      const amount = parseAmount(input.value);
      input.classList.toggle('is-invalid', Number.isNaN(amount));
      sum += amount || 0;
    }
    total.textContent = money.format(sum);
    for (const step of steps) step.disabled = step.dataset.off === 'true' || dirty(); // no se pierde lo escrito
  };

  const picker = el('div', undefined, 'month-picker');
  const step = (label, name, target, off) => {
    const node = el('button', undefined, 'btn btn-soft btn-icon');
    node.type = 'button';
    node.dataset.off = String(off);
    node.setAttribute('aria-label', label);
    node.append(icon(name));
    node.addEventListener('click', () => openMonth(target, data, supermarket, context));
    steps.push(node);
    return node;
  };
  picker.append(step('Mes anterior', 'chevron-left', shiftMonth(month, -1), false), el('span', title(month), 't-section'),
    step('Mes siguiente', 'chevron-right', shiftMonth(month, 1), month >= shiftMonth(today(), 1)));

  const fields = services(data.headers).map(({ service, columns }) => {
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
    }
    return group;
  });

  const sums = el('div', undefined, 'amounts');
  const line = (label, value) => {
    const node = el('div', undefined, 'line');
    node.append(el('span', label), value);
    return node;
  };
  sums.append(line('Supermercado, de tus tickets', el('span', money.format(market), 'num')), line('Total del mes', total));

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
    if (!Object.keys(changes).length) {
      dialog.close();
      return;
    }
    run(async () => { await context.ensure(); await expenses.saveMonth(month, changes); }, () => {
      context.changed();
      toast(`${title(month)} guardado`);
    });
  };
  show('Cargar mes', [picker, ...fields, sums], el('span', undefined, 'spacer'), primary('Guardar'));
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
    main.append(el('span', parts.length ? parts.join(', ') : 'Un importe por mes', 'quiet'));
    item.append(main, icon('chevron-right', 'icon chev'));
    item.addEventListener('click', () => openService({ service, columns }, context));
    list.append(item);
  }
  const link = el('a', undefined, 'btn btn-plain');
  link.href = expenses.url();
  link.target = '_blank';
  link.rel = 'noopener';
  link.append(icon('file-spreadsheet', 'icon-s'), el('span', 'Abrir planilla'));
  const tools = el('div', undefined, 'wrap');
  tools.append(link, button('Pegar mi planilla', 'clipboard-list', 'btn-plain', () => openImport(context)));
  show('Servicios', [list, tools], el('span', undefined, 'spacer'), button('Agregar', 'plus', 'btn-primary', () => openService(null, context)));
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

  const parts = el('div', undefined, 'stack');
  const warning = el('div');
  const save = primary('Guardar');
  const kept = () => [...parts.children].map((row) => row.original).filter(Boolean);
  const removed = () => before.filter((header) => !kept().includes(header));
  const refresh = () => {
    const rows = [...parts.children];
    for (const row of rows) {
      row.querySelector('button').hidden = rows.length === 1;
      row.querySelector('input').placeholder = rows.length === 1 ? 'Un solo importe, sin nombre' : 'Depto 1, cochera…';
    }
    const lost = expenses.data && removed().length ? expenses.countAmounts(removed()) : 0;
    warning.replaceChildren(...(lost ? [notice('urgent', 'triangle-alert', `Al guardar se ${lost === 1 ? 'borra 1 importe ya cargado' : `borran ${lost} importes ya cargados`} en lo que quitaste.`)] : []));
    save.textContent = lost ? 'Guardar y borrar' : 'Guardar';
    save.className = lost ? 'btn btn-danger strong' : 'btn btn-primary';
  };
  const addPart = (original, part) => {
    const row = el('div', undefined, 'row');
    row.original = original;
    const input = el('input', undefined, 'input grow');
    input.value = part;
    input.maxLength = 40;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Nombre del importe');
    const drop = el('button', undefined, 'btn btn-plain btn-icon');
    drop.type = 'button';
    drop.setAttribute('aria-label', 'Quitar este importe');
    drop.append(icon('x'));
    drop.addEventListener('click', () => { row.remove(); refresh(); });
    row.append(input, drop);
    parts.append(row);
    refresh();
    return input;
  };
  if (existing) for (const { header, part } of existing.columns) addPart(header, part);
  else addPart(null, '');

  const group = el('div', undefined, 'field');
  const help = el('span', 'Si pagás varios por mes, poné uno por renglón: Depto 1, Depto 2, Cochera.', 'quiet');
  group.append(el('span', 'Importes por mes', 'label'), help, parts,
    button('Agregar importe', 'plus', 'btn-soft sm', () => addPart(null, '').focus()));

  const clean = (text) => text.trim().replace(/\s+/g, ' ').replaceAll(SEPARATOR.trim(), '-');
  const store = (list) => run(async () => {
    await context.ensure();
    await expenses.saveService(clean(name.value), list, before);
  }, () => {
    context.changed();
    openServices(context);
  });
  submit = () => {
    const service = clean(name.value);
    const list = [...parts.children].map((row) => ({ original: row.original, part: clean(row.querySelector('input').value) }));
    const names = list.map(({ part }) => part.toLowerCase());
    if (!service) fail('Falta el nombre del servicio.');
    else if (isReserved(service)) fail(`«${service}» lo completa la app sola. Elegí otro nombre.`);
    else if (list.length > 1 && names.includes('')) fail('Ponele un nombre a cada importe, para distinguirlos.');
    else if (new Set(names).size < names.length) fail('Hay dos importes con el mismo nombre.');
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
  show(existing ? existing.service : 'Nuevo servicio', [field('Nombre', name), group, warning], remove, el('span', undefined, 'spacer'), save);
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
