// Lectura del ticket con Gemini.

const MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const PROMPT = `Las imágenes son fotos de un único ticket de supermercado, en orden de arriba hacia abajo.
Transcribí TODO su contenido al esquema indicado.
- Si dos fotos se superponen, no repitas los renglones que aparecen en ambas. Si un producto figura varias veces en el ticket, conservá cada renglón.
- Copiá los textos tal como están impresos. No inventes ni completes nada: si un dato no figura o no se lee, usá null.
- Los números van como número JSON. Deducí del ticket qué separador es el decimal: "1.234,56" es 1234.56.
- articulos: un elemento por producto, en el orden del ticket. Si no se indica cantidad, es 1. "1(1) x 1000,00" es cantidad 1. Una promoción como "2x1" es un descuento, no la cantidad: el importe impreso en el renglón manda. "importe" es el total del renglón antes de descuentos impresos aparte.
- producto: nombre genérico para reconocer el mismo producto en cualquier comercio, sin abreviaturas: qué es, marca y tamaño si figuran. Ejemplo: "LECH ENT LSRNSM 1L" es "Leche entera La Serenísima 1 L". No agregues datos que no se deduzcan del renglón.
- categoria: el rubro del producto.
- fecha_iso: la fecha de la compra como AAAA-MM-DD. En los tickets argentinos el día va antes que el mes.
- descuentos: bonificaciones, promociones y ofertas, con importe negativo. Muchos tickets los imprimen debajo de cada producto y los repiten, sumados, en un resumen al final ("DESCUENTOS", "SU AHORRO"): cargá solo los de cada producto y no el resumen. Usá el resumen únicamente si no figuran junto a los productos.
- Antes de responder, comprobá que la suma de los importes menos los descuentos dé el total, y que las unidades coincidan con "Cantidad unidades" si figura. Si no da, volvé a mirar los renglones; nunca cambies un número para que cierre.
- impuestos: cada impuesto detallado, aunque esté incluido en el precio.
- pagos: cada medio de pago, y el vuelto si figura.
- otros: todo lo que no entre en los demás campos (cajero, caja, CAE, puntos, leyendas, etc.), un elemento por dato.
- es_ticket: false si las imágenes no muestran un ticket o factura de compra.`;

const text = { type: ['string', 'null'] };
const number = { type: ['number', 'null'] };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (properties) => ({ type: 'array', items: object(properties) });

const CATEGORIES = ['Almacén', 'Bebidas', 'Lácteos', 'Carnes y pescados', 'Fiambres y quesos', 'Frutas y verduras', 'Panadería',
  'Congelados', 'Limpieza', 'Perfumería e higiene', 'Bebés', 'Mascotas', 'Hogar', 'Otros'];

const SCHEMA = object({
  es_ticket: { type: 'boolean' },
  comercio: text,
  razon_social: text,
  identificacion_fiscal: text,
  direccion: text,
  telefono: text,
  tipo_comprobante: text,
  numero_comprobante: text,
  fecha: text,
  fecha_iso: text,
  hora: text,
  moneda: text,
  articulos: list({
    codigo: text, descripcion: text, producto: text, categoria: { type: 'string', enum: CATEGORIES }, cantidad: number, unidad: text, precio_unitario: number, importe: number,
  }),
  descuentos: list({ descripcion: text, importe: number }),
  subtotal: number,
  impuestos: list({ descripcion: text, importe: number }),
  total: number,
  pagos: list({ descripcion: text, importe: number }),
  otros: list({ dato: text, valor: text }),
});

/** Los nombres ya guardados: repetirlos es lo que permite comparar entre tickets. */
function vocabulary({ products = [], stores = [] }) {
  let hint = '';
  if (products.length) hint += `\n\nProductos ya registrados. Si un artículo es el mismo producto (misma marca y tamaño), usá en "producto" exactamente ese nombre; si no, uno nuevo:\n${JSON.stringify(products)}`;
  if (stores.length) hint += `\n\nComercios ya registrados. Si es uno de estos, usá en "comercio" exactamente ese nombre:\n${JSON.stringify(stores)}`;
  return hint;
}

/** Una fecha que existe y no es futura (con un día de margen por el huso horario). */
export function validDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '')) return false;
  const time = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(iso) && iso >= '2000' && time < Date.now() + 86_400_000;
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Lee las fotos (JPEG, en orden) y devuelve el ticket. */
export async function readTicket(photos, apiKey, known = {}) {
  const images = await Promise.all(photos.map(async (blob) => ({
    inlineData: { mimeType: 'image/jpeg', data: await toBase64(blob) },
  })));

  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [...images, { text: PROMPT + vocabulary(known) }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: SCHEMA },
      }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError'
      ? 'Gemini tardó demasiado en responder. Probá de nuevo.'
      : 'No se pudo conectar con Gemini. Revisá tu conexión a internet.');
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(explainError(response.status, body?.error));

  const candidate = body?.candidates?.[0];
  if (candidate?.finishReason === 'MAX_TOKENS') {
    throw new Error('El ticket es demasiado largo para leerlo de una vez. Probá con menos fotos.');
  }
  const json = (candidate?.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text ?? '').join('');
  let ticket;
  try { ticket = JSON.parse(json); } catch { /* se informa abajo */ }
  if (!ticket) {
    const reason = body?.promptFeedback?.blockReason ?? candidate?.finishReason;
    throw new Error(`Gemini no devolvió una lectura válida${reason && reason !== 'STOP' ? ` (${reason})` : ''}. Probá de nuevo o con otra foto.`);
  }
  if (ticket.es_ticket === false) throw new Error('No encontré un ticket en la imagen. Sacá otra foto, con buena luz y el ticket completo.');
  if (!validDate(ticket.fecha_iso)) ticket.fecha_iso = null;
  return ticket;
}

function explainError(status, error) {
  const reasons = (error?.details ?? []).map((detail) => detail.reason);
  if (status === 401 || reasons.includes('API_KEY_INVALID')) {
    return 'La API key no es válida. Revisala en Ajustes y probá de nuevo.';
  }
  if (status === 429) return 'Se alcanzó el límite de la capa gratuita de Gemini. Esperá un minuto y probá de nuevo; si sigue igual, se agotó el cupo del día.';
  if (status >= 500) return 'Gemini está saturado o con problemas en este momento. Probá de nuevo en un rato.';
  return `Gemini rechazó el pedido (${status}): ${error?.message ?? 'sin detalle'}`;
}
