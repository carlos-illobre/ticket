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
  $('key-input').value = apiKey;
  $('key-saved').hidden = !apiKey;
  $('key-delete').hidden = !apiKey;
  $('key-missing').hidden = Boolean(apiKey);
  showKeyError(false);
}

function showKeyError(invalid) {
  $('key-error').hidden = !invalid;
  $('key-input').classList.toggle('is-invalid', invalid);
  $('key-input').setAttribute('aria-invalid', String(invalid));
}

function openSettings() {
  showKey(); // descarta lo que haya quedado escrito sin guardar
  $('settings').showModal();
}

$('key-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('key-input').value.trim();
  // Un carácter fuera de ASCII haría fallar el encabezado HTTP.
  if (!/^[\x21-\x7e]+$/.test(value)) {
    showKeyError(true);
    $('key-input').focus();
    return;
  }
  setKey(value);
  showError('');
  $('settings').close();
  toast('API key guardada');
});
$('key-delete').addEventListener('click', () => {
  setKey('');
  $('settings').close();
  toast('API key borrada');
});
for (const id of ['open-settings', 'add-key']) $(id).addEventListener('click', openSettings);
$('close-settings').addEventListener('click', () => $('settings').close());
$('settings').addEventListener('click', (event) => {
  if (event.target === $('settings')) $('settings').close(); // tocó el fondo
});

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
    const remove = el('button');
    remove.type = 'button';
    remove.disabled = busy;
    remove.setAttribute('aria-label', `Quitar foto ${index + 1}`);
    const cross = el('span');
    cross.append(icon('x', 'icon-s'));
    remove.append(cross);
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
    if (photos.length > 1) item.append(el('span', index + 1, 'n pill outline'));
    return item;
  }));
  // Una sola acción fuerte: sacar la foto y, cuando ya hay una, leerla.
  const some = photos.length > 0;
  $('intro').hidden = some;
  $('read').hidden = !some;
  $('camera-button').classList.toggle('btn-primary', !some);
  $('camera-button').classList.toggle('btn-soft', some);
  $('camera-button').parentElement.classList.toggle('compact', some);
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
    return 'La API key no es válida. Revisala en Ajustes y probá de nuevo.';
  }
  if (status === 429) return 'Se alcanzó el límite de la capa gratuita de Gemini. Esperá un minuto y probá de nuevo; si sigue igual, se agotó el cupo del día.';
  if (status >= 500) return 'Gemini está saturado o con problemas en este momento. Probá de nuevo en un rato.';
  return `Gemini rechazó el pedido (${status}): ${error?.message ?? 'sin detalle'}`;
}

$('read').addEventListener('click', async () => {
  if (busy) return;
  showError('');
  if (!apiKey) {
    openSettings();
    return;
  }
  setBusy(true, 'Leyendo el ticket…');
  $('read').classList.add('is-busy');
  $('read').append(el('span', undefined, 'spinner'));
  try {
    showTicket(await readTicket());
  } catch (error) {
    showError(error.message);
  } finally {
    $('read').classList.remove('is-busy');
    $('read').querySelector('.spinner').remove();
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

function icon(name, className = 'icon') {
  const node = el('i', undefined, className);
  node.dataset.icon = name;
  const holder = el('span');
  holder.append(node);
  window.paintIcons(holder); // kit/icons.js
  return holder.firstChild;
}

function button(label, iconName, className, onClick) {
  const node = el('button', undefined, `btn ${className}`);
  node.type = 'button';
  node.append(icon(iconName, 'icon-s'), el('span', label));
  node.addEventListener('click', onClick);
  return node;
}

/** Tarjeta con título opcional; null si no hay nada para mostrar. */
function card(className, title, ...content) {
  const present = content.filter(Boolean);
  if (!present.length) return null;
  const section = el('section', undefined, `card ${className}`);
  if (title) {
    const head = el('div', undefined, 'card-head');
    head.append(title);
    section.append(head);
  }
  const body = el('div', undefined, 'card-body stack');
  body.append(...present);
  section.append(body);
  return section;
}

/** Renglones «descripción … importe», con un encabezado chico opcional. */
function amounts(title, rows) {
  const present = rows.filter((row) => !isEmpty(row.descripcion) || !isEmpty(row.importe));
  if (!present.length) return null;
  const group = el('div', undefined, 'amounts');
  if (title) group.append(el('h3', title, 'group-head'));
  for (const row of present) {
    const line = el('div', undefined, 'line');
    line.append(el('span', row.descripcion || '–'), el('b', isEmpty(row.importe) ? '–' : money.format(row.importe), 'num'));
    group.append(line);
  }
  return group;
}

/** Pares de dato y valor. */
function facts(pairs) {
  const present = pairs.filter(([label, value]) => !isEmpty(label) || !isEmpty(value));
  if (!present.length) return null;
  const node = el('dl', undefined, 'facts');
  for (const [label, value] of present) node.append(el('dt', label || '–'), el('dd', isEmpty(value) ? '–' : value));
  return node;
}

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

/** Avisa si los renglones no suman el total: suele indicar un renglón mal leído. */
function checkTotal(items, discounts, taxes, total) {
  if (isEmpty(total) || !items.length) return null;
  const net = sum(items) + sum(discounts);
  const matches = [net, net + sum(taxes)].some((value) => Math.abs(value - total) <= 1);
  if (matches) return null;
  const notice = el('div', undefined, 'notice urgent');
  notice.append(icon('triangle-alert'), el('span', `Los renglones suman ${money.format(net)}, no ${money.format(total)}. Puede haber algo mal leído: compará con el ticket.`, 'grow'));
  return notice;
}

function summaryCard(ticket, discounts, taxes) {
  const hero = el('div', undefined, 'hero');
  const total = el('span', undefined, 'hero-n num');
  if (!isEmpty(ticket.total)) {
    if (!isEmpty(ticket.moneda) && ticket.moneda.length <= 3) total.append(el('span', ticket.moneda, 'peso'), ' ');
    total.append(money.format(ticket.total));
  } else total.append('–');
  hero.append(el('span', 'Total', 'hero-label'), total);
  const when = [ticket.fecha, ticket.hora].filter((part) => !isEmpty(part)).join(' · ');
  if (when) hero.append(el('span', when, 'quiet'));

  const actions = el('div', undefined, 'row');
  actions.append(
    button('Fotos', 'images', 'btn-soft', () => showView('capture')),
    button('Otro ticket', 'camera', 'btn-primary', newTicket),
  );
  const store = ticket.comercio || ticket.razon_social;
  return card('summary', store && el('h2', store, 't-section'),
    hero,
    amounts(null, isEmpty(ticket.subtotal) ? [] : [{ descripcion: 'Subtotal', importe: ticket.subtotal }]),
    amounts('Descuentos', discounts),
    amounts('Impuestos', taxes),
    amounts('Pagos', ticket.pagos ?? []),
    actions);
}

function showTicket(ticket) {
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

  if (!items.length && isEmpty(ticket.total) && !details) {
    throw new Error('No se pudo leer ningún dato. Probá con una foto más nítida.');
  }
  $('result').replaceChildren(...[
    checkTotal(items, discounts, taxes, ticket.total),
    summaryCard(ticket, discounts, taxes),
    itemsCard(items),
    card('details', el('h2', 'Datos', 't-section'), details),
  ].filter(Boolean));
  showView('result');
}

/* ---------- Estado de la página ---------- */

function showView(view) {
  $('capture').hidden = view !== 'capture';
  $('result').hidden = view !== 'result';
  window.scrollTo(0, 0);
  if (view === 'result') $('result').focus({ preventScroll: true });
}

function newTicket() {
  for (const { url } of photos) URL.revokeObjectURL(url);
  photos = [];
  showPhotos();
  showView('capture');
}

function setBusy(value, message = '') {
  busy = value;
  $('status').textContent = message;
  for (const id of ['camera', 'gallery']) {
    $(id).disabled = value;
    $(`${id}-button`).classList.toggle('is-disabled', value);
  }
  for (const node of $('photos').querySelectorAll('button')) node.disabled = value;
}

function showError(message) {
  $('error-text').textContent = message;
  $('error').hidden = !message;
}

function toast(message) {
  const node = el('div', undefined, 'toast');
  const mark = el('span', undefined, 'ok');
  mark.append(icon('check', 'icon-s'));
  node.append(mark, el('span', message, 'grow'));
  $('toasts').replaceChildren(node);
  requestAnimationFrame(() => node.classList.add('is-in'));
  setTimeout(() => node.remove(), 3000);
}

/* ---------- Modo, colores y tamaño ---------- */

const showTheme = () => $('theme').setAttribute('aria-pressed', String(window.MockTheme.get() === 'dark'));
$('theme').addEventListener('click', () => window.MockTheme.toggle());
document.addEventListener('themechange', showTheme);
showTheme();
window.MockPalette.mount($('palettes'));

// El kit agranda lo que se toca con body.phone.
const narrow = window.matchMedia('(max-width: 760px)');
const showSize = () => document.body.classList.toggle('phone', narrow.matches);
narrow.addEventListener('change', showSize);
showSize();

showKey();
showPhotos();
