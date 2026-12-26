// El libro diario en pantalla, con el aspecto de uno de papel: una hoja por mes.
import { button, el, empty, icon, money, monthName, notice } from './dom.js';
import { download } from './invest-view.js';
import { sheet, SOURCES } from './journal.js';

let filter = ''; // '' es todo

const capital = (text) => text[0].toUpperCase() + text.slice(1);
const titleOf = (month) => `${capital(monthName(month))} ${month.slice(0, 4)}`;
const amount = (value) => (value ? money.format(value) : '');
const day = ({ date, exact }) => (exact ? `${Number(date.slice(8))}/${Number(date.slice(5, 7))}` : 's/f');

export function renderJournal(container, entries, chosen) {
  const months = [...new Set(entries.map(({ date }) => date.slice(0, 7)))].sort();
  if (!months.length) {
    container.replaceChildren(el('h2', 'Libro diario', 't-title'), empty('book-open', 'Todavía no hay asientos', 'Se arman solos con tus tickets, gastos e inversiones.'));
    return;
  }
  const now = new Date().toLocaleDateString('sv').slice(0, 7);
  const month = months.includes(chosen) ? chosen : months.filter((one) => one <= now).at(-1) ?? months[0];
  const at = months.indexOf(month);
  const page = sheet(entries, month);
  const shown = page.rows.filter(({ source }) => !filter || source === filter);

  const step = (label, name, target) => {
    const node = el('button', undefined, 'btn btn-soft btn-icon');
    node.type = 'button';
    node.disabled = !target;
    node.setAttribute('aria-label', label);
    node.append(icon(name));
    node.addEventListener('click', () => { location.hash = `#diario/${target}`; });
    return node;
  };
  const picker = el('div', undefined, 'month-picker no-print');
  picker.append(step('Mes anterior', 'chevron-left', months[at - 1]), el('h2', titleOf(month), 't-title'), step('Mes siguiente', 'chevron-right', months[at + 1]));

  const tools = el('div', undefined, 'row journal-tools no-print');
  const segments = el('div', undefined, 'segmented grow');
  for (const [key, label] of [['', 'Todo'], ...Object.entries(SOURCES)]) {
    const option = el('button', key === 'market' ? 'Súper' : label);
    option.type = 'button';
    option.setAttribute('aria-pressed', String(filter === key));
    option.addEventListener('click', () => { filter = key; renderJournal(container, entries, month); });
    segments.append(option);
  }
  tools.append(segments, button('CSV', 'download', 'btn-soft', () => download(`libro-diario-${month}.csv`, [toTable(shown, month)])), button('Imprimir', 'printer', 'btn-soft', () => window.print()));

  const missing = shown.filter(({ incomplete }) => incomplete).length;
  const warning = missing > 0 && notice('urgent', 'triangle-alert', `${missing === 1 ? '1 asiento quedó' : `${missing} asientos quedaron`} sin importe: falta la cotización de ese día.`);
  container.replaceChildren(...[picker, tools, warning, paper(shown, page, month, at + 1),
    el('p', 'Importes en pesos; lo que fue en otra moneda, al dólar MEP o a la cotización de su día. «s/f»: se sabe el mes, pero no el día.', 'quiet plain')].filter(Boolean));
}

function paper(rows, { carried, own, total }, month, folio) {
  const book = el('section', undefined, 'ledger');
  book.setAttribute('aria-label', `Libro diario, ${titleOf(month)}`);
  const head = el('div', undefined, 'ledger-head');
  head.append(el('span', titleOf(month)), el('b', 'LIBRO DIARIO'), el('span', `Folio ${folio}`));
  const table = el('table');
  const top = table.createTHead().insertRow();
  for (const [label, name] of [['Fecha', 'when'], ['Cuentas y detalle', ''], ['Debe', 'sum'], ['Haber', 'sum']]) {
    const cell = el('th', label, name);
    cell.scope = 'col';
    top.append(cell);
  }
  const line = (cells, className) => {
    const row = body.insertRow();
    row.className = className;
    cells.forEach((content, index) => {
      const cell = el('td', undefined, ['when', 'what', 'sum', 'sum'][index]);
      cell.append(content);
      row.append(cell);
    });
  };
  const body = table.createTBody();
  // Con un filtro puesto, los totales son solo de lo que se ve.
  if (!filter && carried) line(['', 'Transporte de la hoja anterior', amount(carried), amount(carried)], 'carry');
  for (const item of rows) {
    line(['', el('span', String(item.number), 'number'), '', ''], 'cut');
    item.lines.forEach(({ account, debit, credit }, index) => line([index ? '' : day(item), debit ? account : `a ${account}`, amount(debit), amount(credit)], debit ? 'debit' : 'credit'));
    line([item.lines.length ? '' : day(item), item.memo, '', ''], 'memo');
  }
  if (!rows.length) line(['', 'Sin asientos.', '', ''], 'memo');
  const seen = filter ? rows.reduce((sum, { lines }) => sum + lines.reduce((part, { debit }) => part + debit, 0), 0) : own;
  line(['', filter ? 'Suma de lo que se ve' : 'Suma del mes', money.format(seen), money.format(seen)], 'sum-row');
  if (!filter && carried) line(['', 'Pasa a la hoja siguiente', money.format(total), money.format(total)], 'sum-row');
  book.append(head, table);
  return book;
}

const toTable = (rows, month) => ({
  title: `Libro diario, ${titleOf(month)}`, headers: ['Asiento', 'Fecha', 'Cuenta', 'Debe', 'Haber', 'Detalle'],
  rows: rows.flatMap(({ number, date, exact, lines, memo }) => (lines.length ? lines : [{ account: '', debit: 0, credit: 0 }]).map(({ account, debit, credit }) => (
    [String(number), exact ? date.split('-').reverse().join('/') : `${date.slice(5, 7)}/${date.slice(0, 4)}`, account, amount(debit), amount(credit), memo]))),
});
