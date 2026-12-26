// Los indicadores, calculados sobre los tickets guardados. Funciones puras.

export const normalize = (text) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Lo que se vende por peso: 0,455 kg es una compra, no 0,455 productos. */
export const isWeighed = ({ unidad, cantidad }) => /^(kg|kgs|kilos?|gr?|grs|gramos?)$/.test(normalize(unidad))
  || (cantidad !== null && !Number.isInteger(cantidad));

const units = (item) => (isWeighed(item) ? 1 : Math.abs(item.cantidad ?? 1));
const nameOf = (item) => item.producto || item.descripcion;
export const productKey = (item) => `${normalize(nameOf(item))}|${isWeighed(item) ? 'peso' : 'un'}`;

export function unitPrice(item) {
  if (item.precio_unitario > 0) return item.precio_unitario;
  return item.importe > 0 && item.cantidad > 0 ? item.importe / item.cantidad : null;
}

export const monthOf = (iso) => iso?.slice(0, 7) ?? null;

export function shiftMonth(month, step) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7);
}

const add = (rows, pick) => rows.reduce((total, row) => total + (pick(row) ?? 0), 0);

function groupBy(rows, pick) {
  const groups = new Map();
  for (const row of rows) {
    const key = pick(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

/** Lo gastado: el total del ticket o, si no se leyó, la suma de sus artículos. */
function spent({ tickets, items }, month) {
  return add(tickets.filter((ticket) => monthOf(ticket.fecha) === month), (ticket) => (
    ticket.total ?? add(items.filter((item) => item.ticket === ticket.id), ({ importe }) => importe)));
}

/** Gasto de cada mes, sin huecos, hasta `count` meses terminando en el último con datos. */
export function monthly(data, count = 12) {
  const months = data.tickets.map(({ fecha }) => monthOf(fecha)).filter(Boolean).sort();
  if (!months.length) return [];
  const result = [];
  for (let month = months.at(-1); month >= months[0] && result.length < count; month = shiftMonth(month, -1)) {
    result.unshift({ month, total: spent(data, month) });
  }
  return result;
}

/** Productos del mes, por cantidad (`units`) o por gasto (`spent`), de mayor a menor. */
export function products(data, month, order = 'units') {
  const rows = data.items.filter((item) => monthOf(item.fecha) === month && nameOf(item));
  return [...groupBy(rows, productKey)].map(([key, group]) => ({
    key,
    name: nameOf(group.at(-1)),
    weighed: isWeighed(group[0]),
    units: add(group, units),
    amount: add(group, ({ cantidad }) => cantidad ?? 1),
    unit: group.find(({ unidad }) => unidad)?.unidad ?? null,
    spent: add(group, ({ importe }) => importe),
  })).sort((a, b) => b[order] - a[order] || b.spent - a.spent);
}

/** Gasto del mes por rubro o por comercio. */
export function breakdown(data, month, field) {
  const inMonth = (row) => monthOf(row.fecha) === month;
  const rows = field === 'categoria'
    ? data.items.filter(inMonth).map((item) => ({ name: item.categoria || 'Otros', value: item.importe ?? 0 }))
    : data.tickets.filter(inMonth).map((ticket) => ({ name: ticket.comercio || 'Sin nombre', value: ticket.total ?? 0 }));
  return [...groupBy(rows, ({ name }) => normalize(name))]
    .map(([, group]) => ({ name: group[0].name, value: add(group, ({ value }) => value) }))
    .filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
}

/** Todas las compras de un producto con precio, de la más vieja a la más nueva. */
export function priceHistory(data, key) {
  return data.items.filter((item) => item.fecha && productKey(item) === key)
    .map((item) => ({ date: item.fecha, store: item.comercio, price: unitPrice(item), name: nameOf(item) }))
    .filter(({ price }) => price !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Última compra del mes contra la compra anterior del mismo producto, de mayor suba a mayor baja. */
export function priceChanges(data, month) {
  const end = shiftMonth(month, 1);
  const rows = data.items.filter((item) => item.fecha && item.fecha < end && nameOf(item) && unitPrice(item) !== null);
  const changes = [];
  for (const [key, group] of groupBy(rows, productKey)) {
    group.sort((a, b) => a.fecha.localeCompare(b.fecha));
    const last = group.at(-1);
    const previous = group.findLast(({ fecha }) => fecha < last.fecha);
    if (!previous || monthOf(last.fecha) !== month) continue;
    changes.push({ key, name: nameOf(last), from: unitPrice(previous), to: unitPrice(last), since: previous.fecha, change: unitPrice(last) / unitPrice(previous) - 1 });
  }
  return changes.sort((a, b) => b.change - a.change);
}

/** Cuánto más (o menos) cuestan los productos del mes que también se compraron el mes anterior. */
export function basketChange(data, month) {
  const average = (which) => new Map([...groupBy(
    data.items.filter((item) => monthOf(item.fecha) === which && nameOf(item) && unitPrice(item) !== null), productKey,
  )].map(([key, group]) => {
    const amount = add(group, ({ cantidad }) => cantidad ?? 1);
    return [key, { amount, price: add(group, (item) => unitPrice(item) * (item.cantidad ?? 1)) / amount }];
  }));
  const before = average(shiftMonth(month, -1));
  let now = 0; let then = 0; let count = 0;
  for (const [key, { amount, price }] of average(month)) {
    if (!before.has(key)) continue;
    now += amount * price;
    then += amount * before.get(key).price;
    count += 1;
  }
  return then > 0 ? { change: now / then - 1, count } : null;
}

export function overview(data, month) {
  const tickets = data.tickets.filter((ticket) => monthOf(ticket.fecha) === month);
  const total = spent(data, month);
  return { total, tickets: tickets.length, average: tickets.length ? total / tickets.length : 0, previous: spent(data, shiftMonth(month, -1)) };
}

/** Nombres ya usados, los más frecuentes primero, para que la IA los repita. */
export function knownNames(records, field, limit) {
  return [...groupBy(records.filter((record) => record[field]), (record) => normalize(record[field]))]
    .sort((a, b) => b[1].length - a[1].length).slice(0, limit).map(([, group]) => group.at(-1)[field]);
}
