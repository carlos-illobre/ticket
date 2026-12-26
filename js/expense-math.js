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

/**
 * Lo mismo, pero juntando los servicios que comparten grupo (dos proveedores de
 * internet, por ejemplo): así se muestran, aunque cada uno conserva lo suyo.
 */
export function groupsOf(data) {
  const groups = new Map();
  for (const { service, columns } of services(data.headers)) {
    const { group } = settings(data, columns[0].header);
    const name = group || service;
    const key = normalize(name) || name;
    if (!groups.has(key)) groups.set(key, { service: name, columns: [] });
    groups.get(key).columns.push(...(group ? columns.map(({ header, part }) => ({ header, part: part ? `${service} ${part}` : service })) : columns));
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
const DEFAULTS = {
  pay: 'manual', adds: true, day: null,
  close: null, // si es una tarjeta de crédito, el día que cierra
  percent: null, cap: null, via: '', viaCard: false, group: '', // el reintegro habitual: cuánto, hasta cuánto y con qué se paga
};
export const settings = (data, header) => ({ ...DEFAULTS, adds: header !== SUPERMARKET, ...data.config?.get(header) });

const cents = (value) => Math.round(value * 100) / 100;

/** Lo que devuelven por una factura, según la regla de ese servicio. */
export const refundOf = ({ percent, cap }, amount) => (percent > 0 && amount > 0 ? cents(Math.min((amount * percent) / 100, cap ?? Infinity)) : 0);

/** El descuento anotado ese mes; null si no hay nada anotado. En la grilla va lo que se paga, ya descontado. */
export const discountOf = (data, month, header) => data.payments?.get(`${month}|${header}`)?.discount ?? null;

/** Con qué se pagó sin usar una tarjeta: sale directo de la cuenta. */
export const ACCOUNT = 'Cuenta';
/** Las columnas que son tarjetas de crédito. */
export const cardsOf = (data) => data.headers.filter((header) => settings(data, header).close);
/** Con qué se puede pagar un ticket: las tarjetas cargadas en Gastos y lo que sale en el momento. */
export const ticketMethods = (data) => [...(data ? cardsOf(data) : []), ...(data && cardsOf(data).length ? [] : ['Tarjeta de crédito']), 'Débito o transferencia', 'Efectivo'];

/** El medio que dice el ticket, si no deja dudas; si no, ''. */
export function guessMethod(printed, methods) {
  const text = normalize(printed);
  const [cards, debit, cash] = [methods.slice(0, -2), ...methods.slice(-2)];
  const found = new Set();
  if (/credito|cuota/.test(text)) found.add(cards.find((card) => text.includes(normalize(card))) ?? (cards.length === 1 ? cards[0] : ''));
  if (/debito|transferencia/.test(text)) found.add(debit);
  if (/efectivo|contado/.test(text)) found.add(cash);
  return found.size === 1 ? [...found][0] : '';
}

/** Con qué se pagó ese mes: una tarjeta, ACCOUNT o '' si no se anotó. */
export const methodOf = (data, month, header) => data.payments?.get(`${month}|${header}`)?.method ?? '';

/**
 * Si el importe de ese mes va al total. Lo pagado con tarjeta no, porque ya viene
 * en su resumen; lo pagado de la cuenta, sí. Sin anotar, lo elegido para el servicio.
 */
export function addsIn(data, month, header) {
  const method = methodOf(data, month, header);
  return method ? method === ACCOUNT : settings(data, header).adds;
}

/** El importe de la factura, sin descontar. */
export function grossOf(data, month, header) {
  const value = data.rows.find((row) => row.month === month)?.values[header];
  return value === undefined ? null : cents(value + (discountOf(data, month, header) ?? 0));
}

/**
 * De dónde sale el total de un mes: { added, apart }, cada uno con renglones
 * { service, value, parts: [{ header, part, value, discount }], method }, de mayor a menor.
 * `method` es la tarjeta con que se pagó lo que quedó aparte, o '' si el servicio no suma.
 */
export function breakdown(data, month, values, market) {
  const added = [];
  const apart = [];
  const put = (list, service, method, part) => {
    let line = list.find((other) => other.service === service && other.method === method);
    if (!line) list.push(line = { service, method, value: 0, parts: [] });
    line.value += part.value;
    line.parts.push(part);
  };
  for (const { service, columns } of services(data.headers)) {
    for (const { header, part } of columns) {
      const value = values[header];
      if (!value) continue;
      const discount = data.payments?.get(`${month}|${header}`)?.discount || 0;
      const adds = addsIn(data, month, header);
      const method = methodOf(data, month, header);
      put(adds ? added : apart, service, adds || method === ACCOUNT ? '' : method, { header, part, value, discount });
    }
  }
  if (market) put(settings(data, SUPERMARKET).adds ? added : apart, SUPERMARKET, '', { header: SUPERMARKET, part: '', value: market, discount: 0 });
  for (const list of [added, apart]) list.sort((a, b) => b.value - a.value);
  return { added, apart };
}

/**
 * Las filas de la grilla, de la más nueva a la más vieja. Entran los meses con
 * algún gasto cargado, los que tienen tickets y el mes en curso. Al total van
 * solo las columnas que suman: las otras ya están en el resumen de la tarjeta.
 */
export function grid(data, supermarket, today) {
  const { headers, rows } = data;
  const byMonth = new Map(rows.map((row) => [row.month, row.values]));
  const months = [...new Set([...byMonth.keys(), ...supermarket.keys(), today])].sort();
  const divided = groupsOf(data).filter(({ columns }) => columns.length > 1);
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
    const total = totalOf(data, month, values, market);
    totals.set(month, total);
    const before = totals.get(shiftMonth(month, -1));
    return { month, cells, sums, supermarket: market, total, change: month < today && before > 0 ? total / before - 1 : null };
  });
  return result.reverse();
}

export const totalOf = (data, month, values, market) => data.headers.reduce(
  (sum, header) => sum + (addsIn(data, month, header) ? values[header] || 0 : 0), settings(data, SUPERMARKET).adds ? market ?? 0 : 0);

const DAY = 86_400_000;
export const shiftDay = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** El vencimiento de un mes: la fecha cargada o, si no, el día habitual (el 31 cae en el último día del mes). */
export function dueDate(data, header, month) {
  const own = data.payments?.get(`${month}|${header}`)?.due;
  if (own) return own;
  const { day } = settings(data, header);
  if (!day) return null;
  return dayIn(month, day);
}

const dayIn = (month, day) => {
  const last = Number(shiftDay(`${shiftMonth(month, 1)}-01`, -1).slice(8));
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
};

/** Pagando ese día, qué tarjeta vence más tarde: { header, due }. null si no hay tarjetas con cierre y vencimiento. */
export function bestCard(data, date) {
  const options = data.headers.map((header) => ({ header, ...settings(data, header) })).filter(({ close, day }) => close && day)
    .map(({ header, close, day }) => {
      const month = date.slice(0, 7);
      // Lo que se paga el mismo día del cierre se cuenta en el resumen que cierra: es lo menos favorable.
      const closing = date <= dayIn(month, close) ? month : shiftMonth(month, 1);
      return { header, due: dueDate(data, header, day > close ? closing : shiftMonth(closing, 1)) };
    });
  return options.sort((a, b) => b.due.localeCompare(a.due))[0] ?? null;
}

/** Fila de la hoja de servicios donde se guarda cuánto rinde por año la plata sin gastar. */
export const YIELD = 'Rendimiento';

/**
 * Con qué conviene pagar una factura: { via, percent, cap, refund, card, gain } o
 * null si no hay nada que elegir. Con una tasa de rendimiento, gana la opción más
 * barata en plata de hoy: un descuento chico puede valer menos que un mes más de
 * plazo. Sin tasa, primero el descuento y después los días. `gain` es lo que se
 * ahorra contra pagar todo el día del vencimiento.
 */
export function advise(data, { header, due, amount }, today) {
  const rule = settings(data, header);
  const rate = (settings(data, YIELD).percent ?? 0) / 100;
  const date = due && due > today ? due : today; // conviene esperar al vencimiento
  const card = bestCard(data, date);
  const worth = (refund, paidOn) => {
    const days = (Date.parse(paidOn) - Date.parse(date)) / DAY;
    return cents(amount - (amount - refund) / (1 + (rate * days) / 365));
  };
  const none = { via: '', percent: null, cap: null, refund: 0, card: null };
  const options = [];
  if (rule.percent > 0) options.push({ ...none, via: rule.via, percent: rule.percent, cap: rule.cap, refund: refundOf(rule, amount), card: rule.viaCard ? card : null });
  if (rule.pay === 'card' && card) options.push({ ...none, card });
  if (!options.length) return null;
  const valued = options.map((option) => ({ ...option, gain: amount > 0 ? worth(option.refund, option.card?.due ?? date) : 0 }));
  // Orden estable: si empatan, o si no hay tasa o importe para comparar, queda primero el descuento.
  return rate > 0 && amount > 0 ? valued.sort((a, b) => b.gain - a.gain)[0] : valued[0];
}

const OVERDUE = 10; // días que un vencido sigue a la vista

/** Lo que hay que pagar a mano y vence hoy, mañana o venció hace poco. */
export const dueSoon = (data, today) => toPay(data, today).filter(({ days }) => days <= 1);

/** Todo lo que falta pagar a mano y tiene vencimiento, hasta el del mes que viene. */
export function toPay(data, today) {
  const month = today.slice(0, 7);
  const months = new Set([shiftMonth(month, -1), month, shiftMonth(month, 1), ...[...(data.payments?.keys() ?? [])].map((key) => key.slice(0, 7))]);
  const result = [];
  for (const header of data.headers) {
    const { pay } = settings(data, header);
    if (pay === 'auto') continue;
    for (const which of months) {
      const due = dueDate(data, header, which);
      if (!due || data.payments?.get(`${which}|${header}`)?.paid) continue;
      if (due < shiftDay(today, -OVERDUE)) continue;
      const loaded = data.rows.some((row) => row.month === which && row.values[header] !== undefined) || data.payments?.get(`${which}|${header}`)?.due;
      if (which > month && !loaded && due > shiftDay(today, 1)) continue; // la del mes que viene, recién cuando llega
      const amount = data.rows.find((row) => row.month === which)?.values[header] ?? null;
      result.push({ header, month: which, due, pay, amount, days: (Date.parse(due) - Date.parse(today)) / DAY });
    }
  }
  return result.sort((a, b) => a.due.localeCompare(b.due) || a.header.localeCompare(b.header));
}

const QUIET = 3; // meses sin importes para considerar que un servicio ya no se usa

/** Los servicios que tuvieron importes, pero ninguno en los últimos meses. Los recién creados no cuentan. */
export function dormant(data, today) {
  const since = shiftMonth(today, 1 - QUIET);
  const months = (columns, test) => data.rows.some(({ month, values }) => test(month) && columns.some(({ header }) => values[header] !== undefined));
  return new Set(groupsOf(data).filter(({ columns }) => (
    months(columns, () => true) && !months(columns, (month) => month >= since))).map(({ service }) => service));
}

