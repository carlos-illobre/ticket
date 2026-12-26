// Los gastos del mes: columnas, importes y meses. Funciones puras.
import { normalize, shiftMonth } from './stats.js';

export const SEPARATOR = ' · '; // «Metrogas · Depto 1»: servicio y parte en el título de la columna
export const SUPERMARKET = 'Supermercado';
/** Títulos que no son servicios: el mes, y lo que la app calcula sola. */
export const isReserved = (header) => ['mes', 'total', 'supermercado'].includes(normalize(header));

export const splitHeader = (header) => {
  const at = header.indexOf(SEPARATOR);
  return at < 0 ? { service: header, part: '' } : { service: header.slice(0, at), part: header.slice(at + SEPARATOR.length) };
};
export const joinHeader = (service, part) => (part ? service + SEPARATOR + part : service);

/** Agrupa las columnas por servicio, en el orden de la planilla. */
export function services(headers) {
  const groups = new Map();
  for (const header of headers) {
    const { service, part } = splitHeader(header);
    const key = normalize(service) || service;
    if (!groups.has(key)) groups.set(key, { service, columns: [] });
    groups.get(key).columns.push({ header, part });
  }
  return [...groups.values()];
}

/** «$1,234.50», «1.234,50» o «1234.5» → 1234.5. null si está vacío, NaN si no se entiende. */
export function parseAmount(value) {
  if (typeof value === 'number') return value;
  const text = String(value ?? '').replace(/ars|[$\s\u00a0]/gi, '');
  if (!text || text === '-' || text === '–') return null;
  if (!/^-?\d[\d.,]*$/.test(text)) return NaN;
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  if (last < 0) return Number(text);
  const mark = text[last];
  const decimals = text.length - last - 1;
  const mixed = text.includes('.') && text.includes(',');
  // Un solo separador seguido de tres cifras es de miles: 12.000 son doce mil.
  const isDecimal = mixed ? text.indexOf(mark) === last : text.indexOf(mark) === last && decimals !== 3;
  const digits = (part) => part.replace(/[.,]/g, '');
  return isDecimal ? Number(`${digits(text.slice(0, last))}.${text.slice(last + 1) || 0}`) : Number(digits(text));
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «marzo», «Marzo 2026», «mar-26», «3/2026» o «2026-03» → { month: 3, year: 2026 | null }. */
export function parseMonth(value) {
  const text = normalize(String(value ?? '')).replace('setiembre', 'septiembre');
  const result = (month, year) => (month >= 1 && month <= 12 ? { month, year: year ? Number(year.length === 2 ? `20${year}` : year) : null } : null);
  let match = /^(\d{4}) (\d{1,2})(?: \d{1,2})?$/.exec(text);
  if (match) return result(Number(match[2]), match[1]);
  match = /^(?:\d{1,2} )?(\d{1,2}) (\d{4}|\d{2})$/.exec(text);
  if (match) return result(Number(match[1]), match[2]);
  match = /^([a-z]{3,10})(?: (?:de )?(\d{4}|\d{2}))?$/.exec(text);
  return match ? result(MONTHS.findIndex((name) => match[1].startsWith(name)) + 1, match[2]) : null;
}

export const monthId = ({ month, year }) => `${year}-${String(month).padStart(2, '0')}`;

/** Lee una tabla copiada de una planilla: títulos arriba, un mes por fila. `year` es el de la primera fila. */
export function parseTable(text, year) {
  const lines = text.replace(/\r/g, '').split('\n').filter((line) => line.trim());
  const [titles = [], ...body] = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  if (titles.length < 2 || !body.length || parseMonth(titles[0])) {
    throw new Error('No encuentro la tabla. Copiá las celdas desde la planilla, con la fila de títulos y la columna de los meses.');
  }
  const headers = [];
  const ignored = [];
  const problems = [];
  titles.forEach((title, index) => {
    if (!index) return;
    if (!title || isReserved(title)) ignored.push(title || 'columnas sin título');
    else if (headers.some((other) => normalize(other.header) === normalize(title))) problems.push(`Hay dos columnas «${title}»`);
    else headers.push({ header: title, index });
  });
  const rows = [];
  let previous = null;
  let current = year;
  for (const cells of body) {
    const found = parseMonth(cells[0]);
    if (!found) {
      problems.push(`No entiendo el mes «${cells[0]}»`);
      continue;
    }
    if (found.year) current = found.year;
    else if (previous && found.month < previous) current += 1; // después de diciembre viene enero
    previous = found.month;
    const month = monthId({ month: found.month, year: current });
    if (rows.some((row) => row.month === month)) problems.push(`El mes «${cells[0]}» está dos veces`);
    const values = {};
    for (const { header, index } of headers) {
      const amount = parseAmount(cells[index]);
      if (Number.isNaN(amount)) problems.push(`No entiendo «${cells[index]}» (${header}, ${cells[0]})`);
      else if (amount !== null) values[header] = amount;
    }
    rows.push({ month, values });
  }
  return { headers: headers.map(({ header }) => header), rows, ignored: [...new Set(ignored)], problems };
}

/** Cómo se paga un servicio. */
export const PAY = {
  auto: 'Automático', // se debita solo de la tarjeta
  card: 'Tarjeta', // se paga a mano, y se puede con tarjeta
  manual: 'Manual',
};

/** Lo elegido para una columna. Sin elegir: se paga a mano y suma; el supermercado no, porque viene en la tarjeta. */
export const settings = (data, header) => data.config?.get(header) ?? { pay: 'manual', adds: header !== SUPERMARKET, day: null };

/**
 * Las filas de la grilla, de la más nueva a la más vieja. Entran los meses con
 * algún gasto cargado, los que tienen tickets y el mes en curso. Al total van
 * solo las columnas que suman: las otras ya están en el resumen de la tarjeta.
 */
export function grid(data, supermarket, today) {
  const { headers, rows } = data;
  const byMonth = new Map(rows.map((row) => [row.month, row.values]));
  const months = [...new Set([...byMonth.keys(), ...supermarket.keys(), today])].sort();
  const divided = services(headers).filter(({ columns }) => columns.length > 1);
  const lastSum = {};
  const last = {}; // el último importe de cada columna: hay servicios que no vienen todos los meses
  const totals = new Map();
  const result = months.map((month) => {
    const values = byMonth.get(month) ?? {};
    const cells = Object.fromEntries(headers.map((header) => {
      const value = values[header] ?? null;
      const cell = { value, previous: last[header] ?? null };
      if (value !== null) last[header] = value;
      return [header, cell];
    }));
    // El total de cada servicio con varios importes.
    const sums = Object.fromEntries(divided.map(({ service, columns }) => {
      const present = columns.map(({ header }) => values[header] ?? null).filter((value) => value !== null);
      const value = present.length ? present.reduce((sum, amount) => sum + amount, 0) : null;
      const sum = { value, previous: lastSum[service] ?? null };
      if (value !== null) lastSum[service] = value;
      return [service, sum];
    }));
    const market = supermarket.get(month) ?? null;
    const total = totalOf(data, values, market);
    totals.set(month, total);
    const before = totals.get(shiftMonth(month, -1));
    return { month, cells, sums, supermarket: market, total, change: month < today && before > 0 ? total / before - 1 : null };
  });
  return result.reverse();
}

export const totalOf = (data, values, market) => data.headers.reduce(
  (sum, header) => sum + (settings(data, header).adds ? values[header] || 0 : 0), settings(data, SUPERMARKET).adds ? market ?? 0 : 0);

const DAY = 86_400_000;
export const shiftDay = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** El vencimiento de un mes: la fecha cargada o, si no, el día habitual (el 31 cae en el último día del mes). */
export function dueDate(data, header, month) {
  const own = data.payments?.get(`${month}|${header}`)?.due;
  if (own) return own;
  const { day } = settings(data, header);
  if (!day) return null;
  const last = Number(shiftDay(`${shiftMonth(month, 1)}-01`, -1).slice(8));
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

const OVERDUE = 10; // días que un vencido sigue a la vista

/** Lo que hay que pagar a mano y vence hoy, mañana o venció hace poco. */
export function dueSoon(data, today) {
  const month = today.slice(0, 7);
  const months = new Set([shiftMonth(month, -1), month, shiftMonth(month, 1), ...[...(data.payments?.keys() ?? [])].map((key) => key.slice(0, 7))]);
  const result = [];
  for (const header of data.headers) {
    const { pay } = settings(data, header);
    if (pay === 'auto') continue;
    for (const which of months) {
      const due = dueDate(data, header, which);
      if (!due || data.payments?.get(`${which}|${header}`)?.paid) continue;
      if (due < shiftDay(today, -OVERDUE) || due > shiftDay(today, 1)) continue;
      const amount = data.rows.find((row) => row.month === which)?.values[header] ?? null;
      result.push({ header, month: which, due, pay, amount, days: (Date.parse(due) - Date.parse(today)) / DAY });
    }
  }
  return result.sort((a, b) => a.due.localeCompare(b.due) || a.header.localeCompare(b.header));
}

/** El último importe de una columna antes de un mes. */
export function previousAmount(rows, header, month) {
  return rows.filter((row) => row.month < month && (row.values[header] ?? null) !== null)
    .sort((a, b) => b.month.localeCompare(a.month))[0]?.values[header] ?? null;
}
