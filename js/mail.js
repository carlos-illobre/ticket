// Lectura de las facturas que llegan por email: un lector por formato, sin IA.
// Funciones puras. Si un email no tiene exactamente la forma esperada se avisa;
// nunca se adivina un importe.
import { dueDate, parseAmount, shiftDay } from './expense-math.js';
import { normalize, shiftMonth } from './stats.js';

const ENTITIES = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', iexcl: '¡', amp: '&', nbsp: ' ', quot: '"', lt: '<', gt: '>' };
const LETTER = { Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ' };

export const decode = (text) => text
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&([a-zA-Z]+);/g, (all, name) => ENTITIES[name] ?? LETTER[name] ?? all)
  .replace(/[\s\u00a0]+/g, ' ').trim();

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «18/12/2026» o «09 Dic 2026» → «2026-12-18». null si no es una fecha que exista. */
export function parseDate(text) {
  const match = /^(\d{1,2})[/ ](\d{1,2}|[a-z]{3,})\.?[/ ](\d{4})$/i.exec(text.trim());
  if (!match) return null;
  const month = /^\d/.test(match[2]) ? Number(match[2]) : MONTHS.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
  const iso = `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  const time = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(iso) ? iso : null;
}

const AMOUNT = '\\$ ?(\\d[\\d.]*,\\d{2})';
const pick = (text, pattern) => new RegExp(pattern, 'i').exec(text)?.[1]?.trim() ?? null;

/**
 * Cada lector: `from` reconoce al remitente; `isInvoice`, por el asunto, si es una
 * factura; `read` devuelve { account, detail, amount, due } con textos o null.
 */
const READERS = [
  {
    company: 'MetroGAS',
    from: 'metrogas.com.ar',
    isInvoice: (subject) => /factura.*\d{8,}/i.test(subject),
    read(text) {
      // En «Factura MetroGAS» los rótulos son imágenes: el total va pegado al vencimiento.
      // En los avisos de vencimiento, los dos tienen su rótulo.
      const pair = new RegExp(`${AMOUNT} (\\d{2}/\\d{2}/\\d{4}) \\$`).exec(text);
      return {
        account: pick(text, 'Número de cliente ?: ?(\\d+)'),
        detail: pick(text, 'Dirección(?: del suministro)? ?: ?(.+?) ?(?:PTA:|/)'),
        amount: pair?.[1] ?? pick(text, `Total a pagar ${AMOUNT}`),
        due: pair?.[2] ?? pick(text, 'Fecha de vencimiento ?: ?(\\d{2}/\\d{2}/\\d{4})'),
      };
    },
  },
  {
    company: 'Ualá',
    from: 'uala.com.ar',
    isInvoice: (subject) => /resumen.*tarjeta de crédito/i.test(subject),
    read: (text) => ({
      account: 'tarjeta',
      detail: 'Tarjeta de crédito',
      amount: pick(text, `Total en pesos ?: ?${AMOUNT}`),
      due: pick(text, 'Fecha de vencimiento ?: ?(\\d{1,2} [a-z]{3,}\\.? \\d{4})'),
    }),
  },
];

const domainOf = (from) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase().split('@').at(-1);

/** { kind: 'unknown' | 'other' | 'unreadable' | 'invoice', company, … }. */
export function readMail({ from, subject, text }) {
  const domain = domainOf(from);
  const reader = READERS.find((one) => domain === one.from || domain.endsWith(`.${one.from}`));
  if (!reader) return { kind: 'unknown' }; // todavía no hay lector: queda guardado para cuando lo haya
  const { company } = reader;
  if (!reader.isInvoice(subject)) return { kind: 'other', company };
  const found = reader.read(decode(text));
  const amount = parseAmount(found.amount);
  const due = found.due && parseDate(found.due);
  if (!found.account || !due || amount === null || !(amount >= 0)) return { kind: 'unreadable', company, subject };
  return { kind: 'invoice', company, account: found.account, detail: found.detail ?? '', amount, due, month: due.slice(0, 7) };
}

export const accountKey = ({ company, account }) => `${company}|${account}`;
/** Lo que se anota al dejar el importe propio, para no volver a preguntar con cada aviso de la misma factura. */
export const keptState = ({ company, account, month, amount }) => `Descartado ${company} ${account} ${month} ${amount}`;
export const NOWHERE = '-'; // cuenta que se eligió no cargar

/** Calle y número en común: cada empresa escribe la dirección a su manera. */
function sameAddress(one, other) {
  const [a, b] = [one, other].map((text) => normalize(text).split(' '));
  const shared = a.filter((word) => b.includes(word));
  return shared.some((word) => /^\d{3,}$/.test(word)) && shared.some((word) => /^[a-z]{5,}$/.test(word));
}

/** Una propiedad que no se paga: ya se dijo en otra cuenta, y ninguna que sí se paga está ahí. */
function isUnpaidAddress(accounts, detail) {
  const at = [...accounts.values()].filter((account) => sameAddress(account.detail, detail));
  return at.length > 0 && at.every(({ column }) => column === NOWHERE);
}

/**
 * Qué hacer con los emails sin procesar:
 *   write   Map de mes → { values, payments }: lo que se carga solo
 *   states  [{ row, state }]: los que ya quedan resueltos
 *   ask     lo que tiene que decidir la persona: { type: 'account' | 'conflict' | 'unreadable', rows, … }
 */
export function planMail(data) {
  const write = new Map();
  const states = [];
  const unreadable = [];
  const invoices = new Map(); // una factura puede llegar en varios emails: factura, aviso y vencimiento
  for (const mail of data.mail) {
    if (mail.state) continue;
    const found = readMail(mail);
    if (found.kind === 'other') states.push({ row: mail.row, state: 'Ignorado' });
    else if (found.kind === 'unreadable') unreadable.push({ type: 'unreadable', rows: [mail.row], company: found.company, subject: found.subject });
    else if (found.kind === 'invoice') {
      const key = `${accountKey(found)}|${found.month}`;
      invoices.set(key, { ...found, rows: [...(invoices.get(key)?.rows ?? []), mail.row] }); // vale el último
    }
  }
  const ask = [];
  const taken = new Map();
  for (const invoice of invoices.values()) {
    const column = data.accounts.get(accountKey(invoice))?.column;
    if (column === NOWHERE || (!column && isUnpaidAddress(data.accounts, invoice.detail))) {
      states.push(...invoice.rows.map((row) => ({ row, state: 'Ignorado' })));
      continue;
    }
    if (!column || !data.headers.includes(column)) {
      ask.push({ type: 'account', ...invoice });
      continue;
    }
    const place = `${invoice.month}|${column}`;
    const current = taken.get(place) ?? data.rows.find(({ month }) => month === invoice.month)?.values[column];
    if (current !== undefined && current !== invoice.amount) {
      if (data.mail.some(({ state }) => state === keptState(invoice))) {
        states.push(...invoice.rows.map((row) => ({ row, state: 'Ignorado' })));
        continue;
      }
      ask.push({ type: 'conflict', ...invoice, column, current });
      continue;
    }
    if (!write.has(invoice.month)) write.set(invoice.month, { values: {}, payments: {} });
    const target = write.get(invoice.month);
    if (current === undefined) target.values[column] = invoice.amount;
    const payment = data.payments.get(place);
    if (!payment?.due) target.payments[column] = { due: invoice.due, paid: payment?.paid ?? null };
    taken.set(place, invoice.amount);
    states.push(...invoice.rows.map((row) => ({ row, state: 'Cargado' })));
  }
  for (const [month, { values, payments }] of write) {
    if (!Object.keys(values).length && !Object.keys(payments).length) write.delete(month);
  }
  return { write, states, ask: [...ask, ...unreadable] };
}

const EARLY = 3; // días antes del vencimiento esperado para extrañar una factura

/** Columnas que se cargan por email y este mes no llegaron, aunque el mes pasado sí. */
export function missingMail(data, today) {
  const month = today.slice(0, 7);
  const before = shiftMonth(month, -1);
  const value = (which, header) => data.rows.find((row) => row.month === which)?.values[header];
  return [...data.accounts.values()].map(({ column }) => column).filter((column) => {
    if (!data.headers.includes(column) || value(month, column) !== undefined || value(before, column) === undefined) return false;
    const last = data.payments.get(`${before}|${column}`)?.due;
    if (!last) return false;
    const expected = dueDate({ config: new Map([[column, { day: Number(last.slice(8)) }]]) }, column, month);
    return today >= shiftDay(expected, -EARLY);
  });
}

/** Las columnas que se llaman como la empresa. */
export const likelyColumns = (headers, company) => headers.filter((header) => normalize(header).startsWith(normalize(company)));
