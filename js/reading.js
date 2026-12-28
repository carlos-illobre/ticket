// Arreglos a lo que se leyó de la foto, con cuentas. Funciones puras.
import { normalize } from './stats.js';

const cents = (value) => Math.round(Math.abs(value ?? 0) * 100);
const sum = (rows) => rows.reduce((total, { importe }) => total + cents(importe), 0);

/** Cuánto sobra (o falta, en negativo) entre los renglones y el total impreso, en centavos. */
const excess = ({ articulos = [], descuentos = [], total }) => (
  articulos.reduce((all, { importe }) => all + Math.round((importe ?? 0) * 100), 0) - sum(descuentos) - Math.round(total * 100));

/**
 * Hay tickets que descuentan en cada producto y al final repiten los descuentos ya
 * sumados. Si los últimos de una misma promoción suman lo mismo que los anteriores,
 * son ese resumen y sobran. Solo se tocan si así el ticket queda más cerca del total,
 * o a una cantidad mal leída de cerrar.
 */
export function dropRepeatedDiscounts(ticket) {
  const { descuentos = [], total } = ticket;
  if (!(total > 0) || Math.abs(excess(ticket)) <= 5) return ticket;
  const groups = new Map();
  descuentos.forEach((row, index) => {
    const key = normalize(row.descripcion ?? '');
    groups.set(key, [...(groups.get(key) ?? []), { ...row, index }]);
  });
  const extra = new Set();
  for (const rows of groups.values()) {
    for (let count = 1; count * 2 < rows.length; count += 1) {
      const [parts, summary] = [rows.slice(0, -count), rows.slice(-count)];
      if (Math.abs(sum(parts) - sum(summary)) <= 2) {
        summary.forEach(({ index }) => extra.add(index));
        break;
      }
    }
  }
  if (!extra.size) return ticket;
  const clean = { ...ticket, descuentos: descuentos.filter((_, index) => !extra.has(index)) };
  return Math.abs(excess(clean)) < Math.abs(excess(ticket)) || likelyQuantity(clean) ? clean : ticket;
}

/**
 * Si lo que sobra es justo el precio de unidades de más de un único producto, cuál es
 * y cuántas serían: { index, cantidad }. No lo cambia: hay que mirarlo en el ticket.
 */
export function likelyQuantity(ticket) {
  if (!(ticket.total > 0)) return null;
  const extra = excess(ticket);
  if (extra <= 5) return null;
  const found = (ticket.articulos ?? []).flatMap(({ cantidad, precio_unitario: price }, index) => {
    if (!Number.isInteger(cantidad) || cantidad < 2 || !(price > 0)) return [];
    const units = Math.round(extra / cents(price));
    return units >= 1 && units < cantidad && Math.abs(extra - units * cents(price)) <= 5 ? [{ index, cantidad: cantidad - units }] : [];
  });
  return found.length === 1 ? found[0] : null;
}

/** El ticket con esa cantidad corregida. */
export const withQuantity = (ticket, { index, cantidad }) => ({
  ...ticket, articulos: ticket.articulos.map((item, at) => (at === index ? { ...item, cantidad, importe: Math.round(cantidad * item.precio_unitario * 100) / 100 } : item)),
});
