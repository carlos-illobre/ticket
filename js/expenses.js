// Los gastos del mes, en su propia planilla: una fila por mes y una columna por
// importe. Un servicio con varios importes usa una columna para cada uno,
// titulada «Metrogas · Depto 1». Otras dos hojas guardan cómo se paga cada
// columna y los vencimientos; en esas, el orden de las columnas es fijo.
import {
  joinHeader, isReserved, monthId, parseAmount, parseMonth, PAY, refundOf, services, settings, splitHeader, SUPERMARKET, YIELD,
} from './expense-math.js';
import { accountKey, keptState, planMail } from './mail.js';
import { ensureTabs, fromSerial, HEADER_FIELDS, headerCell, SHEETS, sheetUrl, spreadsheet, toSerial, update } from './files.js';
import { api, AuthError } from './google.js';
import { normalize } from './stats.js';

const TAB = 'Gastos';
const MONTH = 'Mes';
const CONFIG = { title: 'Servicios', headers: ['Columna', 'Pago', 'Suma al total', 'Vence el día', 'Cierra el día', 'Reintegro %', 'Tope', 'Reintegro con', 'Acepta tarjeta', 'Grupo'] };
// «Correo» la llena apps-script/facturas.gs, en este orden; la app escribe solo el estado.
const MAIL = { title: 'Correo', headers: ['ID', 'Fecha', 'De', 'Asunto', 'Texto', 'Estado'] };
const ACCOUNTS = { title: 'Cuentas', headers: ['Empresa', 'Cuenta', 'Detalle', 'Columna'] };
// Cómo pedirle al script que revise los emails: lo escribe el script al conectarse.
const CONNECTION = { title: 'Conexión', headers: ['Dato', 'Valor'] };
const PAYMENTS = { title: 'Pagos', headers: ['Mes', 'Columna', 'Vence', 'Pagado', 'Descuento', 'Medio'] };

let file; // { id, sheetId, configId, paymentsId, mailId, accountsId }
let opening;
let turn = 0; // cambia al salir: lo que estaba en camino era de otra cuenta
export let data = null; // { headers, rows: [{ month, values }], config, payments, accounts, mail, issues }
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
  const tabs = await ensureTabs(id, [{ title: TAB, headers: [MONTH], grid: { frozenColumnCount: 1 } }, CONFIG, PAYMENTS, MAIL, ACCOUNTS, CONNECTION]);
  return { id, sheetId: tabs[TAB], configId: tabs[CONFIG.title], paymentsId: tabs[PAYMENTS.title], mailId: tabs[MAIL.title], accountsId: tabs[ACCOUNTS.title] };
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
    const ranges = [TAB, CONFIG, PAYMENTS, MAIL, ACCOUNTS, CONNECTION].map((tab) => tab.title ?? tab).map((title) => `ranges=${encodeURIComponent(`'${title}'`)}`).join('&');
    response = await api(`${SHEETS}/${file.id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  } catch (error) {
    check();
    if (error.status === 400 || error.status === 404) file = undefined; // la borraron: se busca otra vez
    throw error;
  }
  check();
  if (await addTitles(response.valueRanges)) return load();
  const [amounts, config, payments, mail, accounts, connection] = response.valueRanges.map(({ values }) => values ?? []);
  parse(amounts);
  parseConfig(config);
  parsePayments(payments);
  parseMail(mail);
  parseAccounts(accounts);
  data.connection = Object.fromEntries(connection.map(([name, value]) => [name, String(value ?? '')]));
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

/** Las planillas de una versión anterior tienen menos columnas: les agrega los títulos que faltan. */
async function addTitles([, config, payments]) {
  const requests = [[CONFIG, config, file.configId], [PAYMENTS, payments, file.paymentsId]].flatMap(([{ headers }, { values: [titles = []] = [] }, sheetId]) => (
    titles.length && titles.length < headers.length && titles.every((title, index) => title === headers[index])
      ? [{ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: titles.length }, fields: HEADER_FIELDS, rows: [{ values: headers.slice(titles.length).map(headerCell) }] } }] : []));
  if (requests.length) await update(file.id, requests);
  return requests.length > 0;
}

function checkTitles({ title, headers }, [titles = []]) {
  if (headers.some((header, index) => titles[index] !== header)) throw new Error(`En la hoja «${title}» de tu planilla de gastos, los títulos tienen que ser, en este orden: ${headers.join(', ')}.`);
}

const dayOf = (value) => (value >= 1 && value <= 31 ? Math.floor(value) : null);

function parseConfig(table) {
  checkTitles(CONFIG, table);
  data.config = new Map(table.slice(1).filter(([header]) => header).map(([header, pay, adds, day, close, percent, cap, via, viaCard, group]) => [String(header), {
    pay: Object.keys(PAY).find((key) => normalize(PAY[key]) === normalize(String(pay ?? ''))) ?? 'manual',
    adds: normalize(String(adds ?? '')) !== 'no',
    day: dayOf(day),
    close: dayOf(close),
    percent: percent > 0 && percent <= 100 ? Number(percent) : null,
    cap: cap > 0 ? Number(cap) : null,
    via: String(via ?? ''),
    viaCard: normalize(String(viaCard ?? '')) === 'si',
    group: String(group ?? '').trim(),
  }]));
}

const dateOf = (value) => (typeof value === 'number' ? fromSerial(value) : /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value : null);

function parsePayments(table) {
  checkTitles(PAYMENTS, table);
  data.payments = new Map();
  table.slice(1).forEach(([month, header, due, paid, discount, method], index) => {
    if (dateOf(month) && header) data.payments.set(`${dateOf(month).slice(0, 7)}|${header}`, { row: index + 1, due: dateOf(due), paid: dateOf(paid), discount: typeof discount === 'number' ? discount : null, method: String(method ?? '') });
  });
}

function parseMail(table) {
  checkTitles(MAIL, table);
  data.mail = table.slice(1).map(([id, date, from, subject, text, state], index) => (
    { row: index + 1, id, date, from: String(from ?? ''), subject: String(subject ?? ''), text: String(text ?? ''), state: String(state ?? '') }))
    .filter(({ id }) => id);
}

function parseAccounts(table) {
  checkTitles(ACCOUNTS, table);
  data.accounts = new Map();
  table.slice(1).forEach(([company, account, detail, column], index) => {
    if (company && account) data.accounts.set(accountKey({ company, account }), { row: index + 1, detail: String(detail ?? ''), column: String(column ?? '') });
  });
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

const textCell = (value) => ({ userEnteredValue: { stringValue: value } });
const dateCell = (value) => (value ? { userEnteredValue: { numberValue: toSerial(value) }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } } : {});

const numberCell = (value) => (value ? { userEnteredValue: { numberValue: value } } : {});

/** Reescribe la hoja de servicios entera: son pocas filas. */
const writeConfig = (config) => ({ updateCells: {
  range: { sheetId: file.configId, startRowIndex: 1, startColumnIndex: 0, endColumnIndex: CONFIG.headers.length },
  fields: 'userEnteredValue',
  rows: [...config].map(([header, { pay, adds, day, close, percent, cap, via, viaCard, group }]) => ({ values: [
    textCell(header), textCell(PAY[pay]), textCell(adds ? 'Sí' : 'No'), numberCell(day), numberCell(close),
    numberCell(percent), numberCell(cap), textCell(via ?? ''), textCell(viaCard ? 'Sí' : ''), textCell(group ?? ''),
  ] })),
} });

/** Vencimientos, pagos y descuentos de un mes: { [título]: { due, paid, discount, method } }. Lo que no se nombra queda como estaba. */
function writePayments(month, payments) {
  return Object.entries(payments).map(([header, change]) => {
    const { row, due = null, paid = null, discount = null, method = '' } = { ...data.payments.get(`${month}|${header}`), ...change };
    const rows = [{ values: [monthCell(month), textCell(header), dateCell(due), dateCell(paid), discount ? amountCell(discount) : {}, method ? textCell(method) : {}] }];
    return row
      ? { updateCells: { start: { sheetId: file.paymentsId, rowIndex: row, columnIndex: 0 }, fields: CELL_FIELDS, rows } }
      : { appendCells: { sheetId: file.paymentsId, fields: CELL_FIELDS, rows } };
  });
}

/** Un email resuelto queda con su estado y sin el texto, que ya no hace falta. */
const writeStates = (states) => states.map(({ row, state }) => ({ updateCells: {
  start: { sheetId: file.mailId, rowIndex: row, columnIndex: 4 }, fields: 'userEnteredValue', rows: [{ values: [{}, textCell(state)] }],
} }));

/** Da por leídos emails que no son facturas. */
export async function closeMail(rows, state) {
  await update(file.id, writeStates(rows.map((row) => ({ row, state }))));
  await load();
}

function writeAccount({ company, account, detail }, column) {
  const rows = [{ values: [textCell(company), textCell(account), textCell(detail), textCell(column)] }];
  const row = data.accounts.get(accountKey({ company, account }))?.row;
  return row
    ? { updateCells: { start: { sheetId: file.accountsId, rowIndex: row, columnIndex: 0 }, fields: 'userEnteredValue', rows } }
    : { appendCells: { sheetId: file.accountsId, fields: 'userEnteredValue', rows } };
}

/** Carga las facturas que llegaron por email y no dejan dudas. Devuelve cuántos importes sumó. */
export async function applyMail() {
  const { write, states } = planMail(data);
  if (!states.length) return 0;
  const requests = [...write].flatMap(([month, { values, payments }]) => [
    ...(Object.keys(values).length ? writeMonth(month, values, places) : []), ...writePayments(month, payments)]);
  await update(file.id, [...requests, ...writeStates(states)]);
  await load();
  return [...write.values()].reduce((total, { values }) => total + Object.keys(values).length, 0);
}

/** Recuerda a qué columna va una cuenta (o que no se paga) y carga lo que estaba esperando. */
export async function assignAccount(invoice, column) {
  await load();
  await update(file.id, [writeAccount(invoice, column)]);
  await load();
  return applyMail();
}

/** Responde una pregunta. Con `amount`, reemplaza el importe que había; sin él, queda el que estaba. */
export async function settleMail(question, amount = null) {
  await load();
  const { type, rows, month, column } = question;
  if (type === 'unreadable') await update(file.id, writeStates(rows.map((row) => ({ row, state: 'Descartado' }))));
  else if (amount !== null) {
    const discount = refundOf(settings(data, column), amount) || null;
    await update(file.id, [...writeMonth(month, { [column]: Math.round((amount - (discount ?? 0)) * 100) / 100 }, places), ...writePayments(month, { [column]: { discount } })]);
  }
  else {
    // El email no se cierra acá: puede traer otras facturas sin resolver.
    await update(file.id, rows.map((row) => {
      const state = [data.mail.find((mail) => mail.row === row)?.state, keptState(question)].filter(Boolean).join('; ');
      return { updateCells: { start: { sheetId: file.mailId, rowIndex: row, columnIndex: 5 }, fields: 'userEnteredValue', rows: [{ values: [textCell(state)] }] } };
    }));
  }
  await load();
  await applyMail();
}

/** `method`: la tarjeta con la que se pagó, o ACCOUNT. */
export async function markPaid(month, header, paid, method = '') {
  await load();
  await update(file.id, writePayments(month, { [header]: { paid, method } }));
  await load();
}

export async function saveSupermarket(adds) {
  await load();
  await update(file.id, [writeConfig(new Map([...data.config, [SUPERMARKET, { ...settings(data, SUPERMARKET), adds }]]))]);
  await load();
}

/** Cuánto rinde por año la plata, para comparar formas de pago. null la saca. */
export async function saveYield(percent) {
  await load();
  const config = new Map(data.config);
  config.delete(YIELD);
  if (percent) config.set(YIELD, { ...settings(data, YIELD), percent });
  await update(file.id, [writeConfig(config)]);
  await load();
}

export async function saveMonth(month, values, payments = {}) {
  await load(); // lo último, por si se cambió algo desde otro dispositivo
  const lost = Object.keys({ ...values, ...payments }).find((header) => !places.columns.has(header));
  if (lost) throw new Error(`La columna «${lost}» ya no está en la planilla. Cerrá y volvé a abrir el mes.`);
  const requests = [...(Object.keys(values).length ? writeMonth(month, values, places) : []), ...writePayments(month, payments)];
  if (requests.length) await update(file.id, requests);
  await load();
}

/** Cuántos importes hay cargados en esas columnas. */
export const countAmounts = (headers) => data.rows.reduce((total, { values }) => total + headers.filter((header) => values[header] !== undefined).length, 0);

/**
 * Crea o cambia un servicio. `parts` son sus importes: { original, part, day }, donde
 * `original` es el título que ya tenía la columna (o null si es nueva).
 * Las columnas de `before` que no estén en `parts` se borran con sus importes.
 */
export async function saveService(service, parts, before, chosen) {
  await load();
  if (before.some((header) => !places.columns.has(header))) throw new Error('La planilla cambió mientras editabas. Cerrá y volvé a intentar.');
  const next = parts.map(({ original, part, day }) => ({ original, day, header: joinHeader(service, part) }));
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
  // Lo elegido y los vencimientos siguen a la columna cuando cambia de nombre.
  requests.push(writeConfig(new Map([
    ...[...data.config].filter(([header]) => !before.includes(header)),
    ...next.map(({ header, day }) => [header, { ...chosen, day }]),
  ])));
  const renamed = new Map(next.filter(({ original }) => original).map(({ original, header }) => [original, header]));
  for (const { row, column } of data.accounts.values()) {
    if (renamed.has(column) && renamed.get(column) !== column) requests.push({ updateCells: { start: { sheetId: file.accountsId, rowIndex: row, columnIndex: 3 }, fields: 'userEnteredValue', rows: [{ values: [textCell(renamed.get(column))] }] } });
  }
  for (const { row, method } of data.payments.values()) {
    if (renamed.has(method) && renamed.get(method) !== method) requests.push({ updateCells: { start: { sheetId: file.paymentsId, rowIndex: row, columnIndex: 5 }, fields: 'userEnteredValue', rows: [{ values: [textCell(renamed.get(method))] }] } });
  }
  const gone = [];
  for (const [key, { row }] of data.payments) {
    const header = key.slice(8);
    if (!before.includes(header)) continue;
    if (!renamed.has(header)) gone.push(row);
    else if (renamed.get(header) !== header) requests.push({ updateCells: { start: { sheetId: file.paymentsId, rowIndex: row, columnIndex: 1 }, fields: 'userEnteredValue', rows: [{ values: [textCell(renamed.get(header))] }] } });
  }
  requests.push(...gone.sort((a, b) => b - a).map((row) => ({ deleteDimension: { range: { sheetId: file.paymentsId, dimension: 'ROWS', startIndex: row, endIndex: row + 1 } } })));
  await update(file.id, requests);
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

/** Si ya se conectó el script que revisa los emails. */
export const connected = () => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(data?.connection['Dirección'] ?? '');

/** Le pide al script que copie los emails nuevos a la hoja «Correo». Devuelve cuántos copió. */
export async function askForMail() {
  let answer;
  try {
    // Sin encabezados propios: así el navegador no pregunta antes, que el script no sabe contestar.
    const response = await fetch(data.connection['Dirección'], { method: 'POST', body: JSON.stringify({ clave: data.connection.Clave }) });
    answer = await response.json();
  } catch {
    throw new Error('No pude hablar con el script de los emails. Fijate que esté implementado como aplicación web, con acceso para cualquier persona.');
  }
  if (answer.error) throw new Error(`El script de los emails avisó: ${answer.error}`);
  return answer.nuevos;
}
