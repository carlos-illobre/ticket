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

/**
 * Las filas de la grilla, de la más nueva a la más vieja. Entran los meses con
 * algún gasto cargado, los que tienen tickets y el mes en curso.
 */
export function grid({ headers, rows }, supermarket, today) {
  const byMonth = new Map(rows.map((row) => [row.month, row.values]));
  const months = [...new Set([...byMonth.keys(), ...supermarket.keys(), today])].sort();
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
    const market = supermarket.get(month) ?? null;
    const total = headers.reduce((sum, header) => sum + (values[header] ?? 0), market ?? 0);
    totals.set(month, total);
    const before = totals.get(shiftMonth(month, -1));
    return { month, cells, supermarket: market, total, change: month < today && before > 0 ? total / before - 1 : null };
  });
  return result.reverse();
}

/** El último importe de una columna antes de un mes. */
export function previousAmount(rows, header, month) {
  return rows.filter((row) => row.month < month && (row.values[header] ?? null) !== null)
    .sort((a, b) => b.month.localeCompare(a.month))[0]?.values[header] ?? null;
}
