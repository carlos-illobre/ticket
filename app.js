const MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const KEY_STORAGE = 'ticket.gemini-api-key';
const MAX_SIDE = 3072; // px; suficiente para letra chica sin subir fotos enormes

const PROMPT = `Las imágenes son fotos de un único ticket de supermercado, en orden de arriba hacia abajo.
Transcribí TODO su contenido al esquema indicado.
- Si dos fotos se superponen, no repitas los renglones que aparecen en ambas. Si un producto figura varias veces en el ticket, conservá cada renglón.
- Copiá los textos tal como están impresos. No inventes ni completes nada: si un dato no figura o no se lee, usá null.
- Los números van como número JSON. Deducí del ticket qué separador es el decimal: "1.234,56" es 1234.56.
- articulos: un elemento por producto, en el orden del ticket. Si no se indica cantidad, es 1. "importe" es el total del renglón antes de descuentos impresos aparte.
- descuentos: bonificaciones, promociones y ofertas, con importe negativo.
- impuestos: cada impuesto detallado, aunque esté incluido en el precio.
- pagos: cada medio de pago, y el vuelto si figura.
- otros: todo lo que no entre en los demás campos (cajero, caja, CAE, puntos, leyendas, etc.), un elemento por dato.
- es_ticket: false si las imágenes no muestran un ticket o factura de compra.`;

const text = { type: ['string', 'null'] };
const number = { type: ['number', 'null'] };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (properties) => ({ type: 'array', items: object(properties) });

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
  hora: text,
  moneda: text,
  articulos: list({
    codigo: text, descripcion: text, cantidad: number, unidad: text, precio_unitario: number, importe: number,
  }),
  descuentos: list({ descripcion: text, importe: number }),
  subtotal: number,
  impuestos: list({ descripcion: text, importe: number }),
  total: number,
  pagos: list({ descripcion: text, importe: number }),
  otros: list({ dato: text, valor: text }),
});

const $ = (id) => document.getElementById(id);
let photos = []; // { blob, url }
let busy = false;

/* ---------- API key ---------- */

// Si el navegador bloquea localStorage, la key vive solo mientras la página esté abierta.
let apiKey = '';
try { apiKey = localStorage.getItem(KEY_STORAGE) || ''; } catch { /* sin almacenamiento */ }

function setKey(value) {
  apiKey = value;
  try {
    if (value) localStorage.setItem(KEY_STORAGE, value);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* sin almacenamiento */ }
  showKey();
}

function showKey() {
  $('key-status').textContent = apiKey ? '· guardada' : '· falta cargarla';
  $('key-input').value = apiKey;
  $('key-delete').hidden = !apiKey;
  $('key-panel').open = !apiKey;
}

$('key-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('key-input').value.trim();
  // Un carácter fuera de ASCII haría fallar el encabezado HTTP.
  if (!/^[\x21-\x7e]+$/.test(value)) return showError('Esa API key tiene espacios o caracteres no válidos. Copiala de nuevo.');
  showError('');
  setKey(value);
});
$('key-delete').addEventListener('click', () => setKey(''));

/* ---------- Fotos ---------- */

async function toJpeg(file) {
  const bitmap = await createImageBitmap(file); // respeta la orientación EXIF
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new Error('No se pudo convertir la imagen');
  return blob;
}

async function addPhotos(event) {
  const files = [...event.target.files];
  event.target.value = ''; // permite volver a elegir el mismo archivo
  if (!files.length) return;
  showError('');
  setBusy(true, 'Preparando la foto…');
  for (const file of files) {
    try {
      const blob = await toJpeg(file);
      photos.push({ blob, url: URL.createObjectURL(blob) });
    } catch {
      showError(`No se pudo abrir “${file.name}”. Probá con una imagen JPG o PNG.`);
    }
  }
  setBusy(false);
  showPhotos();
}
$('camera').addEventListener('change', addPhotos);
$('gallery').addEventListener('change', addPhotos);

function showPhotos() {
  $('photos').replaceChildren(...photos.map((photo, index) => {
    const remove = el('button', '×');
    remove.type = 'button';
    remove.disabled = busy;
    remove.setAttribute('aria-label', `Quitar foto ${index + 1}`);
    remove.addEventListener('click', () => {
      URL.revokeObjectURL(photo.url);
      photos = photos.filter((other) => other !== photo);
      showPhotos();
    });
    const image = el('img');
    image.src = photo.url;
    image.alt = `Foto ${index + 1} del ticket`;
    const item = el('li');
    item.append(image, remove);
    return item;
  }));
  $('read').hidden = !photos.length;
}

/* ---------- Gemini ---------- */

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function readTicket() {
  const images = await Promise.all(photos.map(async ({ blob }) => ({
    inlineData: { mimeType: 'image/jpeg', data: await toBase64(blob) },
  })));

  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [...images, { text: PROMPT }] }],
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
  return ticket;
}

function explainError(status, error) {
  const reasons = (error?.details ?? []).map((detail) => detail.reason);
  if (status === 401 || reasons.includes('API_KEY_INVALID')) {
    $('key-panel').open = true;
    return 'La API key no es válida. Revisala arriba y probá de nuevo.';
  }
  if (status === 429) return 'Se alcanzó el límite de la capa gratuita de Gemini. Esperá un minuto y probá de nuevo; si sigue igual, se agotó el cupo del día.';
  if (status >= 500) return 'Gemini está saturado o con problemas en este momento. Probá de nuevo en un rato.';
  return `Gemini rechazó el pedido (${status}): ${error?.message ?? 'sin detalle'}`;
}

$('read').addEventListener('click', async () => {
  showError('');
  if (!apiKey) {
    showError('Primero cargá tu API key de Gemini.');
    $('key-panel').open = true;
    $('key-input').focus();
    return;
  }
  $('result').hidden = true;
  setBusy(true, 'Leyendo el ticket…');
  try {
    showTicket(await readTicket());
  } catch (error) {
    showError(error.message);
  } finally {
    setBusy(false);
  }
});

/* ---------- Resultado ---------- */

const money = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quantity = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 });
const isEmpty = (value) => value === null || value === undefined || value === '';
const sum = (rows) => rows.reduce((total, row) => total + (row.importe ?? 0), 0);

function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content; // nunca innerHTML: el texto viene de afuera
  if (className) node.className = className;
  return node;
}

function card(title, table) {
  const section = el('section', undefined, 'card');
  const scroll = el('div', undefined, 'scroll');
  scroll.append(table);
  section.append(el('h2', title), scroll);
  return section;
}

/** Grilla con encabezados; omite las columnas sin ningún dato. */
function grid(title, rows, columns) {
  if (!rows.length) return null;
  const visible = columns.filter(({ key }) => rows.some((row) => !isEmpty(row[key])));
  if (!visible.length) return null;
  const table = el('table');
  const head = el('tr');
  for (const { label, format } of visible) {
    const cell = el('th', label, format && 'num');
    cell.scope = 'col';
    head.append(cell);
  }
  table.createTHead().append(head);
  const body = table.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const { key, format } of visible) {
      const value = row[key];
      line.append(el('td', isEmpty(value) ? '–' : format ? format.format(value) : value, format && 'num'));
    }
  }
  return card(title, table);
}

/** Grilla de dos columnas: dato y valor. */
function facts(title, pairs) {
  const present = pairs.filter(([, value]) => !isEmpty(value));
  if (!present.length) return null;
  const table = el('table');
  const body = table.createTBody();
  for (const [label, value] of present) {
    const line = body.insertRow();
    const heading = el('th', label || '–');
    heading.scope = 'row';
    line.append(heading, el('td', value));
  }
  return card(title, table);
}

/** Avisa si los renglones no suman el total: suele indicar un renglón mal leído. */
function checkTotal(items, discounts, taxes, total) {
  if (isEmpty(total) || !items.length) return null;
  const net = sum(items) + sum(discounts);
  const matches = [net, net + sum(taxes)].some((value) => Math.abs(value - total) <= 1);
  if (matches) return null;
  return el('p', `Los renglones suman ${money.format(net)} y el total impreso es ${money.format(total)}. Puede haber algún dato mal leído: compará con el ticket.`, 'warning');
}

function showTicket(ticket) {
  const items = ticket.articulos ?? [];
  const discounts = (ticket.descuentos ?? []).map((row) => (
    { ...row, importe: isEmpty(row.importe) ? null : -Math.abs(row.importe) }));
  const taxes = ticket.impuestos ?? [];
  const amounts = [{ key: 'descripcion', label: 'Descripción' }, { key: 'importe', label: 'Importe', format: money }];

  const sections = [
    checkTotal(items, discounts, taxes, ticket.total),
    grid(`Artículos (${items.length})`, items, [
      { key: 'descripcion', label: 'Descripción' },
      { key: 'cantidad', label: 'Cant.', format: quantity },
      { key: 'unidad', label: 'Unidad' },
      { key: 'precio_unitario', label: 'P. unitario', format: money },
      { key: 'importe', label: 'Importe', format: money },
      { key: 'codigo', label: 'Código' },
    ]),
    grid('Descuentos', discounts, amounts),
    facts('Totales', [
      ['Subtotal', isEmpty(ticket.subtotal) ? null : money.format(ticket.subtotal)],
      ['Total', isEmpty(ticket.total) ? null : money.format(ticket.total)],
      ['Moneda', ticket.moneda],
    ]),
    grid('Impuestos', taxes, amounts),
    grid('Pagos', ticket.pagos ?? [], amounts),
    facts('Datos del ticket', [
      ['Comercio', ticket.comercio],
      ['Razón social', ticket.razon_social],
      ['Identificación fiscal', ticket.identificacion_fiscal],
      ['Dirección', ticket.direccion],
      ['Teléfono', ticket.telefono],
      ['Comprobante', ticket.tipo_comprobante],
      ['Número', ticket.numero_comprobante],
      ['Fecha', ticket.fecha],
      ['Hora', ticket.hora],
    ]),
    grid('Otros datos', ticket.otros ?? [], [{ key: 'dato', label: 'Dato' }, { key: 'valor', label: 'Valor' }]),
  ].filter(Boolean);

  if (!sections.length) throw new Error('No se pudo leer ningún dato. Probá con una foto más nítida.');
  $('result').replaceChildren(...sections);
  $('result').hidden = false;
  $('result').scrollIntoView({ behavior: 'smooth' });
}

/* ---------- Estado de la página ---------- */

function setBusy(value, message = '') {
  busy = value;
  $('status').textContent = message;
  for (const id of ['camera', 'gallery', 'read']) $(id).disabled = value;
  for (const button of $('photos').querySelectorAll('button')) button.disabled = value;
}

function showError(message) {
  $('error').textContent = message;
}

showKey();
