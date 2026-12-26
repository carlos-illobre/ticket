// Lectura de las facturas que llegan por email: un lector por formato, sin IA.
// Funciones puras. Si un email no tiene exactamente la forma esperada se avisa;
// nunca se adivina un importe.
import { ACCOUNT, discountOf, dueDate, grossOf, parseAmount, refundOf, settings, shiftDay } from './expense-math.js';
import { normalize, shiftMonth } from './stats.js';

const ENTITIES = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', iexcl: '¡', amp: '&', nbsp: ' ', quot: '"', deg: '°', ordm: 'º', lt: '<', gt: '>' };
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
const DATE = '(\\d{2}/\\d{2}/\\d{4})';
const pick = (text, pattern) => new RegExp(pattern, 'i').exec(text)?.[1]?.trim() ?? null;

/** «23 de diciembre», sin año: el primero que venga después del email. */
function nextDate(day, month, sent) {
  const year = Number(sent.slice(0, 4));
  const due = parseDate(`${day} ${month} ${year}`);
  return due && due < shiftDay(sent, -7) ? parseDate(`${day} ${month} ${year + 1}`) : due;
}

/**
 * Cada lector: `from` reconoce al remitente; `isInvoice`, por el asunto, si es una
 * factura; `read` devuelve sus facturas: { account, detail, amount, due }, con null en
 * lo que no encontró. `dueOnly`: esos emails dicen el vencimiento pero no el importe.
 * `like`: cómo puede llamarse su columna, además del nombre de la empresa.
 */
const READERS = [
  {
    company: 'MetroGAS',
    from: 'metrogas.com.ar',
    isInvoice: (subject) => /factura.*\d{8,}/i.test(subject),
    read(text) {
      // En «Factura MetroGAS» los rótulos son imágenes: el total va pegado al vencimiento.
      // En los avisos de vencimiento, los dos tienen su rótulo.
      const pair = new RegExp(`${AMOUNT} ${DATE} \\$`).exec(text);
      return [{
        account: pick(text, 'Número de cliente ?: ?(\\d+)'),
        detail: pick(text, 'Dirección(?: del suministro)? ?: ?(.+?) ?(?:PTA:|/)'),
        amount: pair?.[1] ?? pick(text, `Total a pagar ${AMOUNT}`),
        due: pair?.[2] ?? pick(text, `Fecha de vencimiento ?: ?${DATE}`),
      }];
    },
  },
  {
    company: 'Edesur',
    from: 'edesur.com.ar',
    isInvoice: (subject) => /factura/i.test(subject),
    read: (text) => [{
      account: pick(text, 'Cliente n\\S{0,3} ?: ?(\\d+)'),
      detail: pick(text, 'Dirección ?: ?(.+?) ?Loc\\.'),
      amount: pick(text, `(?:por un importe|cuyo monto es) de ${AMOUNT}`),
      due: pick(text, `vencimiento el día ${DATE}`),
    }],
  },
  {
    company: 'AySA',
    from: 'aysadigital.com.ar',
    isInvoice: (subject) => /factura/i.test(subject),
    read(text) {
      // Una tabla con un renglón por cuenta, cada uno con su enlace «Descargar».
      const rows = [...text.matchAll(new RegExp(`(\\d{12}) \\S+ (.+?) ${AMOUNT} ${DATE}`, 'g'))]
        .map(([, account, detail, amount, due]) => ({ account, detail, amount, due }));
      return rows.length === text.split('Descargar').length - 1 ? rows : [];
    },
  },
  {
    company: 'Iplan',
    from: 'iplan.com.ar',
    isInvoice: (subject) => /^tu factura de iplan/i.test(subject),
    read: (text) => [{
      account: 'hogar',
      detail: 'Internet',
      amount: pick(text, 'servicios este mes es \\$ ?(\\d[\\d.,]*\\d)'),
      due: pick(text, `1er vencimiento es el ${DATE}`),
    }],
  },
  {
    company: 'Personal',
    from: 'personal.com.ar',
    isInvoice: (subject) => /saldo total es .* vence el/i.test(subject),
    read: (text, { subject }) => [{
      account: pick(text, 'Referente de pago ?:? ?(\\d+)'),
      detail: pick(text, 'Tu servicio ?: ?(.+?) ?Total a pagar'),
      amount: pick(subject, `saldo total es ${AMOUNT}`),
      due: pick(subject, `vence el ${DATE}`),
    }],
  },
  {
    company: 'OSDE',
    from: 'osde.com.ar',
    isInvoice: (subject) => /^facturación electrónica/i.test(subject),
    read(text) {
      const pair = new RegExp(`Vencimiento ${DATE} Importe ${AMOUNT}`, 'i').exec(text);
      return [{ account: pick(text, 'Socio n\\S{0,3} ?(\\d+)'), detail: 'Cuota', amount: pair?.[2] ?? null, due: pair?.[1] ?? null }];
    },
  },
  {
    company: 'Claro',
    from: 'claro.com.ar',
    like: ['celular'],
    dueOnly: true,
    isInvoice: (subject) => /factura está por vencer/i.test(subject),
    read: (text) => [{ account: 'celular', detail: 'Celular', amount: null, due: pick(text, `factura está por vencer el ${DATE}`) }],
  },
  {
    company: 'AGIP',
    from: 'agip.gob.ar',
    like: ['abl', 'inmobiliario'],
    dueOnly: true,
    isInvoice: (subject) => /boleta digital.*ABL/i.test(subject),
    read: (text) => [{ account: 'ABL', detail: 'ABL', amount: null, due: pick(text, `fecha de vencimiento el ${DATE}`) }],
  },
  {
    company: 'Ualá',
    from: 'uala.com.ar',
    isInvoice: (subject) => /resumen.*tarjeta de crédito/i.test(subject),
    read: (text) => [{
      account: 'tarjeta',
      detail: 'Tarjeta de crédito',
      amount: pick(text, `Total en pesos ?: ?${AMOUNT}`),
      due: pick(text, 'Fecha de vencimiento ?: ?(\\d{1,2} [a-z]{3,}\\.? \\d{4})'),
    }],
  },
  {
    company: 'Mercado Pago',
    from: 'mercadopago.com.ar',
    isInvoice: (subject) => /(debitaremos el total|hicimos el débito).* tarjeta/i.test(subject),
    read(text, { date }) {
      const card = { account: 'tarjeta', detail: 'Tarjeta de crédito' };
      // El débito ya hecho trae el total definitivo, con los dólares convertidos, pero no dice el vencimiento.
      const paid = pick(text, `Debitamos de tu dinero disponible ${AMOUNT}`);
      if (paid) return [{ ...card, amount: paid, due: null, paid: date, final: true }];
      const found = new RegExp(`(\\d{1,2}) de ([a-z]+),? haremos el débito automático ${AMOUNT}`, 'i').exec(text);
      return [{ ...card, amount: found?.[3] ?? null, dueIso: found && nextDate(found[1], found[2], date) }];
    },
  },
  { company: 'Anthropic', from: 'mail.anthropic.com', isInvoice: () => false }, // en dólares: ya viene en la tarjeta
];

const domainOf = (from) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase().split('@').at(-1);

/** { kind: 'unknown' | 'other' | 'unreadable' | 'invoice', company, invoices }. */
export function readMail(mail) {
  const domain = domainOf(mail.from);
  const reader = READERS.find((one) => domain === one.from || domain.endsWith(`.${one.from}`));
  if (!reader) return { kind: 'unknown' }; // todavía no hay lector: queda guardado para cuando lo haya
  const { company, dueOnly = false } = reader;
  if (!reader.isInvoice(mail.subject)) return { kind: 'other', company };
  const invoices = reader.read(decode(mail.text), mail).map((found) => {
    const due = found.dueIso ?? (found.due && parseDate(found.due));
    const { final = false, paid = null } = found;
    return {
      company, account: found.account, detail: found.detail ?? '', amount: parseAmount(found.amount), due, dueOnly, final, paid,
      // Lo debitado se avisa el mismo día o el siguiente.
      month: (due ?? (paid && shiftDay(paid, -1)))?.slice(0, 7),
    };
  });
  const complete = invoices.length && invoices.every(({ account, amount, month }) => account && month && (dueOnly || (amount !== null && amount >= 0)));
  return complete ? { kind: 'invoice', company, invoices } : { kind: 'unreadable', company };
}

export const accountKey = ({ company, account }) => `${company}|${account}`;
/** Lo que se anota de cada factura resuelta. */
const mark = (verb, { company, account, month, amount }) => [verb, company, account, month, amount].filter((part) => part !== null).join(' ');
export const keptState = (invoice) => mark('Descartado', invoice); // para no volver a preguntar con cada aviso de la misma
const loadedState = (invoice) => mark('Cargado', invoice); // para saber si un importe lo puso la app
export const NOWHERE = '-'; // cuenta que se eligió no cargar

/** Calle y número en común: cada empresa escribe la dirección a su manera. */
function sameAddress(one, other) {
  const [a, b] = [one, other].map((text) => normalize(text).split(' ').map((word) => word.replace(/^0+(?=\d)/, '')));
  const shared = a.filter((word) => b.includes(word));
  return shared.some((word) => /^\d{3,}$/.test(word)) && shared.some((word) => /^[a-z]{5,}$/.test(word));
}

/** Una propiedad que no se paga: ya se dijo en otra cuenta, y ninguna que sí se paga está ahí. */
function isUnpaidAddress(accounts, detail) {
  const at = [...accounts.values()].filter((account) => sameAddress(account.detail, detail));
  return at.length > 0 && at.every(({ column }) => column === NOWHERE);
}

/**
 * Qué hacer con los emails sin cerrar (al cerrarlos se les borra el texto):
 *   write   Map de mes → { values, payments }: lo que se carga solo
 *   states  [{ row, state }]: los que ya quedan resueltos
 *   ask     lo que tiene que decidir la persona: { type: 'account' | 'conflict' | 'unreadable', rows, … }
 */
export function planMail(data) {
  const marks = new Set(data.mail.flatMap(({ state }) => state.split('; ')));
  const write = new Map();
  const ask = [];
  const unreadable = [];
  const invoices = new Map(); // una factura puede llegar en varios emails, y un email traer varias facturas
  const results = new Map(); // fila → lo que se anota; null si le falta algo
  for (const mail of data.mail) {
    if (mail.state && !mail.text) continue;
    const { kind, company, invoices: found = [] } = readMail(mail);
    if (kind === 'other') results.set(mail.row, ['Ignorado']);
    if (kind === 'unreadable') unreadable.push({ type: 'unreadable', rows: [mail.row], company, subject: mail.subject });
    for (const invoice of found) {
      results.set(mail.row, []);
      const key = `${accountKey(invoice)}|${invoice.month}`;
      const before = invoices.get(key);
      // Vale el último email, sin perder lo que solo decía uno anterior.
      invoices.set(key, { ...invoice, due: invoice.due ?? before?.due ?? null, rows: [...(before?.rows ?? []), mail.row] });
    }
  }
  const settle = (invoice, note) => { for (const row of invoice.rows) results.get(row)?.push(note); };
  const wait = (invoice, question) => {
    for (const row of invoice.rows) results.set(row, null);
    ask.push({ ...invoice, ...question });
  };

  const taken = new Map();
  for (const invoice of invoices.values()) {
    const column = data.accounts.get(accountKey(invoice))?.column;
    if (column === NOWHERE || (!column && isUnpaidAddress(data.accounts, invoice.detail))) {
      settle(invoice, 'Ignorado');
      continue;
    }
    if (!column || !data.headers.includes(column)) {
      wait(invoice, { type: 'account' });
      continue;
    }
    const place = `${invoice.month}|${column}`;
    // Se compara la factura completa: en la grilla va lo que se paga, ya con el descuento.
    const refund = refundOf(settings(data, column), invoice.amount);
    const net = data.rows.find(({ month }) => month === invoice.month)?.values[column];
    const noted = discountOf(data, invoice.month, column) !== null;
    // Lo cargado a mano puede estar ya descontado, sin decirlo.
    const already = net !== undefined && !noted && Math.abs(net + refund - invoice.amount) < 0.01;
    const current = taken.get(place) ?? (already ? invoice.amount : grossOf(data, invoice.month, column) ?? undefined);
    if (!invoice.dueOnly && current !== undefined && current !== invoice.amount) {
      if (marks.has(keptState(invoice))) {
        settle(invoice, 'Ignorado');
        continue;
      }
      // El total definitivo reemplaza al del resumen, si ese lo había puesto la app.
      if (!invoice.final || taken.has(place) || !marks.has(loadedState({ ...invoice, amount: current }))) {
        wait(invoice, { type: 'conflict', column, current });
        continue;
      }
    }
    if (!write.has(invoice.month)) write.set(invoice.month, { values: {}, payments: {} });
    const target = write.get(invoice.month);
    if (!invoice.dueOnly) {
      if (current !== invoice.amount) target.values[column] = Math.round((invoice.amount - refund) * 100) / 100;
      taken.set(place, invoice.amount);
    }
    const payment = { due: null, paid: null, discount: null, ...data.payments.get(place) };
    const next = { due: payment.due ?? invoice.due, paid: payment.paid ?? invoice.paid, discount: refund && target.values[column] !== undefined ? refund : payment.discount };
    // Lo que avisa el débito de una tarjeta salió de la cuenta.
    if (!payment.paid && invoice.paid) next.method = ACCOUNT;
    if (next.due !== payment.due || next.paid !== payment.paid || next.discount !== payment.discount) target.payments[column] = next;
    settle(invoice, loadedState(invoice));
  }
  for (const [month, { values, payments }] of write) {
    if (!Object.keys(values).length && !Object.keys(payments).length) write.delete(month);
  }
  const states = [...results].filter(([, notes]) => notes)
    .map(([row, notes]) => ({ row, state: [...new Set([data.mail.find((mail) => mail.row === row).state, ...notes])].filter(Boolean).join('; ') }));
  return { write, states, ask: [...ask, ...unreadable] };
}

const EARLY = 3; // días antes del vencimiento esperado para extrañar una factura

/** Columnas que se cargan por email y este mes no llegaron, aunque el mes pasado sí. */
export function missingMail(data, today) {
  const month = today.slice(0, 7);
  const before = shiftMonth(month, -1);
  const value = (which, header) => data.rows.find((row) => row.month === which)?.values[header];
  return [...data.accounts.values()].map(({ column }) => column).filter((column) => {
    if (!data.headers.includes(column) || value(month, column) !== undefined || value(before, column) === undefined
      || data.payments.get(`${month}|${column}`)?.due) return false;
    const last = data.payments.get(`${before}|${column}`)?.due;
    if (!last) return false;
    const expected = dueDate({ config: new Map([[column, { day: Number(last.slice(8)) }]]) }, column, month);
    return today >= shiftDay(expected, -EARLY);
  });
}

/** Las columnas que se llaman como la empresa. */
export function likelyColumns(headers, company) {
  const plain = (text) => normalize(text).replaceAll(' ', '');
  const names = [company, ...(READERS.find((reader) => reader.company === company)?.like ?? [])].map(plain);
  return headers.filter((header) => names.some((name) => plain(header).startsWith(name)));
}
