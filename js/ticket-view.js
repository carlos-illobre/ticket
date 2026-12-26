// Un ticket en pantalla: total, artículos y datos.
import { amounts, card, el, facts, isEmpty, money, quantity, shortDate } from './dom.js';

const sum = (rows) => rows.reduce((total, row) => total + (row.importe ?? 0), 0);

/** La grilla de artículos; omite las columnas sin ningún dato. */
function itemsCard(items) {
  if (!items.length) return null;
  const columns = [
    { key: 'descripcion', label: 'Producto' },
    { key: 'cantidad', label: 'Cant.', format: quantity },
    { key: 'unidad', label: 'Unidad', wide: true },
    { key: 'precio_unitario', label: 'Precio', format: money, wide: true },
    { key: 'importe', label: 'Importe', format: money },
    { key: 'codigo', label: 'Código', wide: true },
  ].filter(({ key }) => key === 'descripcion' || items.some((item) => !isEmpty(item[key])));
  const className = ({ format, wide }) => [format && 'r num', wide && 'wide'].filter(Boolean).join(' ');

  const table = el('table', undefined, 'table');
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const cell = el('th', column.label, className(column));
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const item of items) {
    const line = body.insertRow();
    for (const column of columns) {
      const value = item[column.key];
      const shown = isEmpty(value) ? '–' : column.format ? column.format.format(value) : value;
      const cell = el('td', undefined, className(column));
      if (column.key === 'descripcion') {
        cell.append(el('span', shown, 't-row'));
        // En el celular, lo que no entra como columna va debajo del producto.
        const price = isEmpty(item.precio_unitario) ? null
          : money.format(item.precio_unitario) + (isEmpty(item.unidad) || /^u/i.test(item.unidad) ? ' c/u' : ` por ${item.unidad}`);
        const more = [price ?? item.unidad, item.codigo].filter((part) => !isEmpty(part)).join(' · ');
        if (more) cell.append(el('span', more, 'sub quiet'));
      } else {
        cell.textContent = shown;
        if (column.key === 'importe') cell.classList.add('t-row');
      }
      line.append(cell);
    }
  }

  const section = el('section', undefined, 'card items');
  const title = el('div', undefined, 'card-head');
  title.append(el('h2', 'Artículos', 't-section'), el('span', items.length, 'pill'));
  const scroll = el('div', undefined, 'table-scroll');
  scroll.append(table);
  section.append(title, scroll);
  return section;
}

/** Si los renglones no suman el total, seguramente hay algo mal leído: devuelve el aviso. */
export function mismatch({ articulos = [], descuentos = [], impuestos = [], total }) {
  if (isEmpty(total) || !articulos.length) return null;
  const net = sum(articulos) - descuentos.reduce((all, { importe }) => all + Math.abs(importe ?? 0), 0);
  if ([net, net + sum(impuestos)].some((value) => Math.abs(value - total) <= 1)) return null;
  return `Los renglones suman ${money.format(net)}, no ${money.format(total)}. Puede haber algo mal leído: compará con el ticket.`;
}

function summaryCard(ticket, discounts, taxes, buttons) {
  const hero = el('div', undefined, 'hero');
  const total = el('span', undefined, 'hero-n num');
  if (!isEmpty(ticket.total)) {
    if (!isEmpty(ticket.moneda) && ticket.moneda.length <= 3) total.append(el('span', ticket.moneda, 'peso'), ' ');
    total.append(money.format(ticket.total));
  } else total.append('–');
  hero.append(el('span', 'Total', 'hero-label'), total);
  const when = [ticket.fecha_iso ? shortDate(ticket.fecha_iso) : ticket.fecha, ticket.hora].filter((part) => !isEmpty(part)).join(' · ');
  if (when) hero.append(el('span', when, 'quiet'));

  const actions = el('div', undefined, 'row');
  actions.append(...buttons);
  const store = ticket.comercio || ticket.razon_social;
  return card('summary', store && el('h2', store, 't-section'),
    hero,
    amounts(null, isEmpty(ticket.subtotal) ? [] : [{ descripcion: 'Subtotal', importe: ticket.subtotal }]),
    amounts('Descuentos', discounts),
    amounts('Impuestos', taxes),
    amounts('Pagos', ticket.pagos ?? []),
    actions);
}

/** Las tarjetas de un ticket; `buttons` van junto al total. Vacío si no hay nada que mostrar. */
export function ticketCards(ticket, buttons) {
  const items = ticket.articulos ?? [];
  const discounts = (ticket.descuentos ?? []).map((row) => (
    { ...row, importe: isEmpty(row.importe) ? null : -Math.abs(row.importe) }));
  const taxes = ticket.impuestos ?? [];
  const known = [
    ['Comercio', ticket.comercio],
    ['Razón social', ticket.razon_social],
    ['Id. fiscal', ticket.identificacion_fiscal],
    ['Dirección', ticket.direccion],
    ['Teléfono', ticket.telefono],
    ['Comprobante', ticket.tipo_comprobante],
    ['Número', ticket.numero_comprobante],
    ['Fecha', ticket.fecha],
    ['Hora', ticket.hora],
    ['Moneda', ticket.moneda],
  ].filter(([, value]) => !isEmpty(value));
  const others = (ticket.otros ?? []).map(({ dato, valor }) => [dato, valor]);
  const details = facts([...known, ...others]);

  if (!items.length && isEmpty(ticket.total) && !details) return [];
  return [
    summaryCard(ticket, discounts, taxes, buttons),
    itemsCard(items),
    card('details', el('h2', 'Datos', 't-section'), details),
  ].filter(Boolean);
}
