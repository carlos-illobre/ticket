// El ticket digital de Carrefour: un PDF con texto que llega por email. Sin IA.
// Si algo no cierra con el total impreso, no se carga: nunca se adivina.

export const isCarrefour = ({ from }) => /@(?:[\w-]+\.)*contactocarrefour\.com\.ar/i.test(from);

/** El texto del PDF, un renglón por línea. `packed`: «PDF » y el archivo en base64. */
export async function pdfText(packed) {
  if (!packed.startsWith('PDF ')) return '';
  const binary = atob(packed.slice(4));
  const lines = [];
  for (const [, start] of [...binary.matchAll(/stream\r?\n/g)].map((match) => [0, match.index + match[0].length]).filter(([, at]) => !binary.slice(at - 12, at).startsWith('end'))) {
    const end = binary.indexOf('endstream', start);
    if (end < 0) continue;
    const bytes = Uint8Array.from(binary.slice(start, end).replace(/\r?\n$/, ''), (char) => char.charCodeAt(0));
    let content;
    try {
      content = new TextDecoder('latin1').decode(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    } catch { continue; } // una imagen, por ejemplo
    for (const [, hex, plain] of content.matchAll(/(?:<([0-9A-Fa-f]+)>|\(((?:\\.|[^)\\])*)\)) ?Tj/g)) {
      const line = hex ? hex.match(/../g).map((pair) => String.fromCharCode(parseInt(pair, 16))).join('') : plain.replace(/\\(.)/g, '$1');
      lines.push(line.replaceAll('\u00a0', ' ').replaceAll('\u00ad', '-').trimEnd());
    }
  }
  return lines.join('\n');
}

/** «2200,00» o «4400.00»: acá los dos signos separan decimales, y no hay separador de miles. */
const number = (text) => Number(text.replace(',', '.'));
const cents = (value) => Math.round(value * 100);
const AMOUNT = '(-?\\d+[.,]\\d{2})';
const sentence = (text) => text.toLowerCase().replace(/^\p{L}/u, (letter) => letter.toUpperCase());

/**
 * El ticket, con la misma forma que devuelve la lectura de una foto; null si no se
 * entiende o si los importes no suman el total. `known`: artículos ya guardados,
 * para usar el mismo nombre de producto cuando coincide el código de barras.
 */
export function readCarrefour(text, known = []) {
  const lines = text.split('\n').map((line) => line.trim());
  const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
  const date = find(/^Fecha (\d{2})\/(\d{2})\/(\d{2})\s+Hora (\d{2}:\d{2})/);
  const number_ = find(/^P\.V\. Nro\.: ?(\d+)\s+Nro T\. (\d+)/);
  const total = find(new RegExp(`^TOTAL\\s+\\$\\s*${AMOUNT}$`));
  const cashier = lines.findIndex((line) => line.startsWith('Caja '));
  const end = lines.findIndex((line) => line.startsWith('SUBTOTAL'));
  if (!date || !total || cashier < 0) return null;

  const names = new Map(known.filter(({ codigo, producto }) => codigo && producto).map((item) => [String(item.codigo), item]));
  const articulos = [];
  const inside = []; // los descuentos, como figuran al lado de cada producto
  const last = end > 0 ? end : lines.findIndex((line) => line.startsWith('TOTAL'));
  let category = null;
  let title = null;
  for (const line of lines.slice(cashier + 1, last)) {
    const sale = new RegExp(`^(-?\\d+(?:[.,]\\d+)?) x (\\d+[.,]\\d{2}).*?\\s${AMOUNT}$`).exec(line);
    const less = new RegExp(`^(.+?)\\s+(-\\d+[.,]\\d{2})$`).exec(line);
    if (/^-+$/.test(line) || !line) continue;
    if (sale) {
      if (!title) return null;
      const cantidad = number(sale[1]);
      articulos.push({ codigo: null, descripcion: title, producto: sentence(title), categoria: category, cantidad, unidad: Number.isInteger(cantidad) ? 'un' : 'kg', precio_unitario: number(sale[2]), importe: number(sale[3]) });
      title = null;
    } else if (less) inside.push({ descripcion: less[1], importe: number(less[2]) });
    else if (/^\d{6,14}$/.test(line)) {
      const item = articulos.at(-1);
      if (!item) return null;
      item.codigo = line;
      const same = names.get(line);
      if (same) Object.assign(item, { producto: same.producto, categoria: same.categoria ?? item.categoria });
    } else {
      // Dos títulos seguidos: el primero era el del sector.
      if (title) category = sentence(title);
      title = line;
    }
  }
  if (title || !articulos.length) return null;
  const sum = [...articulos, ...inside].reduce((all, { importe }) => all + cents(importe), 0);
  if (sum !== cents(number(total[1]))) return null;

  const paid = lines.map((line) => new RegExp(`^Pago (.+?)\\s+\\$\\s*${AMOUNT}$`).exec(line)).filter(Boolean);
  const vat = find(new RegExp(`^IVA Contenido\\s+${AMOUNT}$`));
  const subtotal = find(new RegExp(`^SUBTOTAL.*?\\$\\s*${AMOUNT}$`));
  return {
    es_ticket: true, comercio: 'Carrefour', razon_social: 'INC SA', direccion: lines[1] || null, tipo_comprobante: find(/^(FACTURA [A-C])/)?.[1] ?? null,
    numero_comprobante: number_ ? `${number_[1]}-${number_[2]}` : null, fecha: `${date[1]}/${date[2]}/20${date[3]}`, fecha_iso: `20${date[3]}-${date[2]}-${date[1]}`, hora: date[4], moneda: '$',
    articulos, descuentos: inside, subtotal: subtotal ? number(subtotal[1]) : null, impuestos: vat ? [{ descripcion: 'IVA contenido', importe: number(vat[1]) }] : [],
    total: number(total[1]), pagos: paid.map(([, descripcion, importe]) => ({ descripcion, importe: number(importe) })), otros: [],
  };
}
