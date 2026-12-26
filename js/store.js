// Los tickets guardados: una planilla en el Drive de la persona, con una hoja de
// tickets y otra de artículos. Las columnas se buscan por su título, así que se
// pueden reordenar o sumar otras a mano.
import { ensureTabs, fromSerial, SHEETS, sheetUrl, spreadsheet, toSerial, update } from './files.js';
import { api, AuthError } from './google.js';
import { normalize } from './stats.js';

const TICKETS = {
  title: 'Tickets',
  columns: [
    ['ID', 'id'], ['Fecha', 'fecha', 'date'], ['Hora', 'hora'], ['Comercio', 'comercio'], ['Número', 'numero'],
    ['Subtotal', 'subtotal', 'number'], ['Descuentos', 'descuentos', 'number'], ['Total', 'total', 'number'],
    ['Pago', 'pago'], ['Dirección', 'direccion'], ['Detalle', 'detalle'],
  ],
};
const ITEMS = {
  title: 'Artículos',
  columns: [
    ['ID ticket', 'ticket'], ['Fecha', 'fecha', 'date'], ['Comercio', 'comercio'], ['Producto', 'producto'],
    ['Descripción', 'descripcion'], ['Categoría', 'categoria'], ['Código', 'codigo'], ['Cantidad', 'cantidad', 'number'],
    ['Unidad', 'unidad'], ['Precio unitario', 'precio_unitario', 'number'], ['Importe', 'importe', 'number'],
  ],
};

function toIso(value) {
  if (typeof value === 'number') return fromSerial(value);
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value ?? ''); // escrita a mano como texto
  const iso = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : String(value ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

let file;    // { id, sheets: { [título]: { id, header } } }
let opening; // una sola apertura a la vez, para no crear dos planillas
let turn = 0; // cambia al salir: lo que estaba en camino era de otra cuenta y se descarta
export let data = null; // { tickets, items }

export const url = () => (file ? sheetUrl(file.id) : null);

export function reset() {
  turn += 1;
  file = undefined;
  opening = undefined;
  data = null;
}

/** Busca la planilla (o la crea) y trae todo. */
export async function load() {
  const mine = turn;
  const check = () => { if (mine !== turn) throw new AuthError('Se cambió de cuenta.'); };
  if (!file) {
    opening ??= open();
    const mineOpening = opening;
    let opened;
    try { opened = await mineOpening; } finally { if (opening === mineOpening) opening = undefined; }
    check();
    file = opened;
  }
  const ranges = [TICKETS, ITEMS].map(({ title }) => `ranges=${encodeURIComponent(`'${title}'`)}`).join('&');
  let response;
  try {
    response = await api(`${SHEETS}/${file.id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  } catch (error) {
    check();
    if (error.status === 400 || error.status === 404) file = undefined; // la borraron o le cambiaron las hojas: se busca otra vez
    throw error;
  }
  check();
  const [tickets, items] = [TICKETS, ITEMS].map((sheet, index) => parse(sheet, response.valueRanges[index].values ?? []));
  data = { tickets, items };
  return data;
}

async function open() {
  const id = await spreadsheet('Tickets', 'lector-de-tickets');
  const tabs = await ensureTabs(id, [TICKETS, ITEMS].map(({ title, columns }) => (
    { title, headers: columns.map(([header]) => header), grid: { columnCount: columns.length } })));
  return { id, sheets: Object.fromEntries([TICKETS, ITEMS].map(({ title }) => [title, { id: tabs[title] }])) };
}

function parse({ title, columns }, rows) {
  const header = (rows[0] ?? []).map(String);
  const lost = columns.filter(([name]) => !header.includes(name)).map(([name]) => name);
  if (lost.length) throw new Error(`En la hoja «${title}» de tu planilla falta la columna ${lost.map((name) => `«${name}»`).join(', ')}. Volvé a ponerle ese título.`);
  file.sheets[title].header = header;
  const records = [];
  rows.slice(1).forEach((cells, index) => {
    const record = { row: index + 1 };
    for (const [name, key, type] of columns) {
      const value = cells[header.indexOf(name)];
      if (value === undefined || value === '') record[key] = null;
      else if (type === 'date') record[key] = toIso(value);
      else if (type === 'number') record[key] = typeof value === 'number' ? value : null;
      else record[key] = String(value);
    }
    if (record[columns[0][1]]) records.push(record); // sin ID no es un renglón de la app
  });
  return records;
}

function appendRows({ title, columns }, records) {
  const { id, header } = file.sheets[title];
  const byName = new Map(columns.map(([name, key, type]) => [name, { key, type }]));
  return { appendCells: {
    sheetId: id,
    fields: 'userEnteredValue,userEnteredFormat.numberFormat',
    rows: records.map((record) => ({ values: header.map((name) => {
      const column = byName.get(name);
      const value = column && record[column.key];
      if (value === null || value === undefined || value === '') return {};
      if (column.type === 'date') return { userEnteredValue: { numberValue: toSerial(value) }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'yyyy-mm-dd' } } };
      // stringValue nunca se interpreta como fórmula, diga lo que diga el ticket.
      return { userEnteredValue: column.type === 'number' ? { numberValue: value } : { stringValue: String(value) } };
    }) })),
  } };
}

const digits = (value) => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');

/** El ticket ya guardado que es el mismo que este, si lo hay. */
export function findDuplicate(tickets, ticket) {
  const number = digits(ticket.numero_comprobante);
  const store = normalize(ticket.comercio || ticket.razon_social);
  return tickets.find((saved) => {
    if (saved.fecha !== ticket.fecha_iso) return false;
    const sameTotal = saved.total !== null && saved.total === ticket.total;
    const sameStore = normalize(saved.comercio) === store;
    const other = digits(saved.numero);
    if (number.length >= 3 && number === other) return sameStore || sameTotal;
    if (!sameTotal) return false;
    // El número puede haberse leído mal, pero entonces tiene que coincidir la hora.
    if (saved.hora && ticket.hora) return saved.hora === ticket.hora;
    return sameStore && !(number && other);
  });
}

/** El medio de pago como figura impreso. */
export const printedMethod = ({ pagos }) => (pagos ?? []).map(({ descripcion }) => descripcion).filter(Boolean).join(', ');

/**
 * Guarda un ticket leído. Devuelve { id }, o { duplicate } si ya estaba y no se
 * pidió otra cosa: `replace` es el id del que se reemplaza; `force` lo guarda igual.
 */
export async function save(ticket, { force = false, replace = null } = {}) {
  await load(); // lo último, por si se guardó algo desde otro dispositivo
  const duplicate = !force && !replace && findDuplicate(data.tickets, ticket);
  if (duplicate) return { duplicate };

  const { articulos = [], ...rest } = ticket;
  const id = crypto.randomUUID();
  const discounts = ticket.descuentos ?? [];
  const record = {
    id, fecha: ticket.fecha_iso, hora: ticket.hora, comercio: ticket.comercio || ticket.razon_social,
    numero: ticket.numero_comprobante, subtotal: ticket.subtotal, total: ticket.total, direccion: ticket.direccion,
    descuentos: discounts.length ? -discounts.reduce((sum, { importe }) => sum + Math.abs(importe ?? 0), 0) : null,
    pago: ticket.medio || printedMethod(ticket),
    detalle: JSON.stringify(rest).slice(0, 49_000), // una celda admite 50.000 caracteres
  };
  const items = articulos.map((item) => ({ ...item, ticket: id, fecha: record.fecha, comercio: record.comercio }));
  await update(file.id, [...(replace ? deleteRows(replace) : []), appendRows(TICKETS, [record]), ...(items.length ? [appendRows(ITEMS, items)] : [])]);
  await load();
  return { id };
}

/** Los pedidos para borrar un ticket y sus artículos, con las filas de la última lectura. */
function deleteRows(id) {
  const rows = (records, key, { title }) => records.filter((record) => record[key] === id)
    .map(({ row }) => row).sort((a, b) => b - a) // de abajo hacia arriba, para no correr las que faltan
    .map((row) => ({ deleteDimension: { range: { sheetId: file.sheets[title].id, dimension: 'ROWS', startIndex: row, endIndex: row + 1 } } }));
  return [...rows(data.items, 'ticket', ITEMS), ...rows(data.tickets, 'id', TICKETS)];
}

export async function remove(id) {
  await load(); // los números de fila tienen que ser los de ahora
  const requests = deleteRows(id);
  if (requests.length) await update(file.id, requests);
  await load();
}

/** Vuelve a armar el ticket tal como se leyó. */
export function restore(record) {
  let detail = {};
  try { detail = JSON.parse(record.detalle); } catch { /* lo editaron a mano: queda lo de las columnas */ }
  return {
    ...detail, medio: record.pago,
    comercio: record.comercio, fecha_iso: record.fecha, hora: record.hora, total: record.total,
    subtotal: record.subtotal, numero_comprobante: record.numero, direccion: record.direccion,
    articulos: data.items.filter(({ ticket }) => ticket === record.id),
  };
}
