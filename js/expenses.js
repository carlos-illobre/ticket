// Los gastos del mes, en su propia planilla: una fila por mes y una columna por
// importe. Un servicio con varios importes usa una columna para cada uno,
// titulada «Metrogas · Depto 1».
import { joinHeader, isReserved, monthId, parseAmount, parseMonth, services, splitHeader } from './expense-math.js';
import { ensureTabs, fromSerial, HEADER_FIELDS, headerCell, SHEETS, sheetUrl, spreadsheet, toSerial, update } from './files.js';
import { api, AuthError } from './google.js';
import { normalize } from './stats.js';

const TAB = 'Gastos';
const MONTH = 'Mes';

let file; // { id, sheetId }
let opening;
let turn = 0; // cambia al salir: lo que estaba en camino era de otra cuenta
export let data = null; // { headers, rows: [{ month, values }], issues }
let places = null; // dónde está cada cosa en la hoja: { width, month, columns, rows }

export const url = () => (file ? sheetUrl(file.id) : null);

export function reset() {
  turn += 1;
  file = undefined;
  opening = undefined;
  data = null;
  places = null;
}

async function open() {
  const id = await spreadsheet('Gastos', 'lector-de-tickets-gastos');
  const tabs = await ensureTabs(id, [{ title: TAB, headers: [MONTH], grid: { frozenColumnCount: 1 } }]);
  return { id, sheetId: tabs[TAB] };
}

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
  let response;
  try {
    response = await api(`${SHEETS}/${file.id}/values/${encodeURIComponent(`'${TAB}'`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  } catch (error) {
    check();
    if (error.status === 400 || error.status === 404) file = undefined; // la borraron: se busca otra vez
    throw error;
  }
  check();
  parse(response.values ?? []);
  return data;
}

function parse([titles = [], ...body]) {
  const headers = titles.map((title) => String(title).trim());
  const month = headers.findIndex((header) => normalize(header) === 'mes');
  if (month < 0) throw new Error(`En la hoja «${TAB}» de tu planilla falta la columna «${MONTH}». Volvé a ponerle ese título.`);
  const issues = [];
  const columns = new Map();
  headers.forEach((header, index) => {
    if (!header || isReserved(header)) return;
    if (columns.has(header)) issues.push(`hay dos columnas «${header}» y solo se usa la primera`);
    else columns.set(header, index);
  });
  const rows = new Map();
  const records = [];
  body.forEach((cells, index) => {
    const cell = cells[month] ?? '';
    const filled = [...columns.values()].some((column) => (cells[column] ?? '') !== '');
    if (cell === '' && !filled) return;
    const found = typeof cell === 'number' ? { id: fromSerial(cell).slice(0, 7) } : parseMonth(cell);
    if (!found || (!found.id && !found.year)) {
      issues.push(`en la fila ${index + 2} no se entiende el mes (tiene que decir, por ejemplo, 2026-03)`);
      return;
    }
    const id = found.id ?? monthId(found);
    if (rows.has(id)) {
      issues.push(`${id} está en dos filas y solo se usa la primera`);
      return;
    }
    rows.set(id, index + 1);
    const values = {};
    for (const [header, column] of columns) {
      const amount = parseAmount(cells[column]);
      if (Number.isNaN(amount)) issues.push(`no se entiende «${cells[column]}» en ${header}, ${id}`);
      else if (amount !== null) values[header] = amount;
    }
    records.push({ month: id, values });
  });
  data = { headers: [...columns.keys()], rows: records, issues };
  places = { width: headers.length, month, columns, rows };
}

const amountCell = (value) => (value === null ? {} : { userEnteredValue: { numberValue: value }, userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '"$"#,##0.00' } } });
const monthCell = (month) => ({ userEnteredValue: { numberValue: toSerial(`${month}-01`) }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'mmmm yyyy' } } });
const CELL_FIELDS = 'userEnteredValue,userEnteredFormat.numberFormat';

const put = (rowIndex, columnIndex, cell, fields = CELL_FIELDS) => ({ updateCells: {
  start: { sheetId: file.sheetId, rowIndex, columnIndex }, fields, rows: [{ values: [cell] }],
} });

/** Escribe importes en un mes, que puede no existir todavía. `columns` dice en qué columna va cada título. */
function writeMonth(month, values, { columns, width }) {
  const entries = Object.entries(values);
  if (places.rows.has(month)) return entries.map(([header, value]) => put(places.rows.get(month), columns.get(header), amountCell(value)));
  const cells = Array.from({ length: width }, () => ({}));
  cells[places.month] = monthCell(month);
  for (const [header, value] of entries) cells[columns.get(header)] = amountCell(value);
  return [{ appendCells: { sheetId: file.sheetId, fields: CELL_FIELDS, rows: [{ values: cells }] } }];
}

/** Agrega columnas a partir de una posición. */
const insertColumns = (index, headers) => [
  { insertDimension: { range: { sheetId: file.sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + headers.length }, inheritFromBefore: false } },
  ...headers.map((header, offset) => put(0, index + offset, headerCell(header), HEADER_FIELDS)),
];

export async function saveMonth(month, values) {
  await load(); // lo último, por si se cambió algo desde otro dispositivo
  const lost = Object.keys(values).find((header) => !places.columns.has(header));
  if (lost) throw new Error(`La columna «${lost}» ya no está en la planilla. Cerrá y volvé a abrir el mes.`);
  if (Object.keys(values).length) await update(file.id, writeMonth(month, values, places));
  await load();
}

/** Cuántos importes hay cargados en esas columnas. */
export const countAmounts = (headers) => data.rows.reduce((total, { values }) => total + headers.filter((header) => values[header] !== undefined).length, 0);

/**
 * Crea o cambia un servicio. `parts` son sus importes: { original, part }, donde
 * `original` es el título que ya tenía la columna (o null si es nueva).
 * Las columnas de `before` que no estén en `parts` se borran con sus importes.
 */
export async function saveService(service, parts, before = []) {
  await load();
  if (before.some((header) => !places.columns.has(header))) throw new Error('La planilla cambió mientras editabas. Cerrá y volvé a intentar.');
  const next = parts.map(({ original, part }) => ({ original, header: joinHeader(service, part) }));
  const others = data.headers.filter((header) => !before.includes(header));
  const known = new Set(others.map((header) => normalize(splitHeader(header).service)));
  if (known.has(normalize(service))) throw new Error(`Ya hay un servicio «${service}».`);

  const requests = next.filter(({ original, header }) => original && original !== header)
    .map(({ original, header }) => put(0, places.columns.get(original), headerCell(header), HEADER_FIELDS));
  // Las nuevas van a la derecha de las suyas, así que no corren a las que se borran.
  const added = next.filter(({ original }) => !original).map(({ header }) => header);
  const last = before.length ? Math.max(...before.map((header) => places.columns.get(header))) + 1 : places.width;
  if (added.length) requests.push(...insertColumns(last, added));
  const kept = new Set(next.map(({ original }) => original));
  requests.push(...before.filter((header) => !kept.has(header)).map((header) => places.columns.get(header)).sort((a, b) => b - a)
    .map((index) => ({ deleteDimension: { range: { sheetId: file.sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 } } })));
  if (requests.length) await update(file.id, requests);
  await load();
}

/** Suma una tabla pegada. No pisa importes que ya estén cargados; devuelve cuántos sumó y cuántos dejó como estaban. */
export async function addTable({ headers, rows }) {
  await load();
  const groups = services(data.headers);
  // Si el servicio ya existe dividido, el importe único va a su primera parte.
  const target = new Map(headers.map((header) => [header,
    data.headers.find((other) => normalize(other) === normalize(header))
    ?? groups.find(({ service }) => normalize(service) === normalize(header))?.columns[0].header
    ?? header]));
  const added = [...new Set(target.values())].filter((header) => !places.columns.has(header));
  const columns = new Map([...places.columns, ...added.map((header, offset) => [header, places.width + offset])]);
  const requests = added.length ? insertColumns(places.width, added) : [];
  let saved = 0;
  let skipped = 0;
  for (const { month, values } of rows) {
    const current = data.rows.find((row) => row.month === month)?.values ?? {};
    const fresh = {};
    for (const [header, value] of Object.entries(values)) {
      const column = target.get(header);
      if (current[column] !== undefined) skipped += 1;
      else { fresh[column] = value; saved += 1; }
    }
    if (Object.keys(fresh).length) requests.push(...writeMonth(month, fresh, { columns, width: places.width + added.length }));
  }
  if (requests.length) await update(file.id, requests);
  await load();
  return { saved, skipped };
}
