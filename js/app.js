import { $, button, el, empty, icon, isEmpty, money, notice, shortDate, toast } from './dom.js';
import * as expenses from './expenses.js';
import { countDue, dueCard, renderExpenses } from './expense-view.js';
import * as files from './files.js';
import { readTicket, validDate } from './gemini.js';
import * as google from './google.js';
import { startSample, stopSample } from './login.js';
import { knownNames, monthly } from './stats.js';
import { isCarrefour, pdfText, readCarrefour } from './carrefour.js';
import { closing, renderInvestments, renderReport } from './invest-view.js';
import { movesToPrice } from './invest-math.js';
import { journal } from './journal.js';
import { renderJournal } from './journal-view.js';
import * as investments from './investments.js';
import { grid, guessMethod, ticketMethods } from './expense-math.js';
import { hyperliquid, loadQuotes, pastPrices } from './quotes.js';
import { dropRepeatedDiscounts, likelyQuantity, withQuantity } from './reading.js';
import * as settings from './settings.js';
import * as store from './store.js';
import { checkVersion } from './version.js';
import { renderProduct, renderSummary, selectMonth } from './summary-view.js';
import { mismatch, ticketCards } from './ticket-view.js';

const KEY_STORAGE = 'ticket.gemini-api-key';
const MAX_SIDE = 3072; // px; suficiente para letra chica sin subir fotos enormes

let photos = []; // { blob, url }; solo en memoria, nunca se guardan
let busy = false;
let startNew = false; // la próxima foto es de otro ticket
let inside = false; // sin entrar con Google no se muestra nada
let scan = null; // el ticket recién leído: { ticket, id, notice }

/* ---------- API key ---------- */

// Está en la planilla «Ajustes» del Drive de la cuenta, así sirve en todos sus
// dispositivos. Acá vive solo en memoria, mientras la página está abierta.
let apiKey = '';
let keyLoad;       // la búsqueda en curso o terminada
let keyKnown = false; // ya se sabe si hay o no

/** Trae la API key una sola vez. */
function loadKey() {
  if (!google.signedIn()) return Promise.resolve();
  const mine = keyLoad ??= (async () => {
    let key = await settings.loadKey();
    if (keyLoad !== mine) return; // se salió, o se guardó otra mientras tanto
    const local = localKey();
    if (!key && local) {
      await settings.saveKey(local);
      if (keyLoad !== mine) return;
      key = local;
    }
    forgetLocalKey();
    apiKey = key;
    keyKnown = true;
    showKey();
  })();
  mine.catch(() => { if (keyLoad === mine) keyLoad = undefined; });
  return mine;
}

/** La que quedó en este navegador de cuando se guardaba acá: se pasa a la planilla. */
function localKey() {
  try { return localStorage.getItem(keyName()) || localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; }
}
const keyName = () => `${KEY_STORAGE}:${google.email()}`;
function forgetLocalKey() {
  try {
    localStorage.removeItem(keyName());
    localStorage.removeItem(KEY_STORAGE);
  } catch { /* sin almacenamiento */ }
}

/** Guarda en la planilla y recién después la da por buena. */
async function changeKey(value, done) {
  const buttons = $('key-form').querySelectorAll('button');
  for (const node of buttons) node.disabled = true;
  try {
    await ensure();
    await settings.saveKey(value);
    forgetLocalKey();
    apiKey = value;
    keyKnown = true;
    keyLoad = Promise.resolve();
    showKey();
    $('settings').close();
    toast(done);
  } catch (error) {
    showProblem(error.message);
  } finally {
    for (const node of buttons) node.disabled = false;
  }
}

function showKey() {
  $('key-input').value = apiKey;
  $('key-saved').hidden = !apiKey;
  $('key-delete').hidden = !apiKey;
  $('key-missing').hidden = !keyKnown || Boolean(apiKey);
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
  showError('');
  changeKey(value, 'API key guardada');
});
$('key-delete').addEventListener('click', () => changeKey('', 'API key borrada'));
for (const id of ['open-settings', 'add-key']) $(id).addEventListener('click', openSettings);
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('.close-x')) dialog.close(); // la cruz o el fondo
  });
}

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
  if (startNew) newTicket(); // desde la pantalla principal siempre es otro ticket
  startNew = false;
  location.hash = '#escanear';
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
for (const id of ['camera', 'gallery']) {
  $(id).addEventListener('change', addPhotos);
  $(id).addEventListener('click', () => { startNew = false; });
  $(`scan-${id}`).addEventListener('click', () => {
    if (busy) return;
    // Un solo toque: la cámara en el celular; en la computadora, los archivos (que pueden ser varios).
    $(document.body.classList.contains('phone') ? id : 'gallery').click();
    startNew = true;
  });
}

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
  $('share-photos').hidden = !canShare(photos.map(({ blob }) => blob));
  $('camera-button').classList.toggle('btn-primary', !some);
  $('camera-button').classList.toggle('btn-soft', some);
  $('camera-button').parentElement.classList.toggle('compact', some);
}

/* ---------- Compartir las fotos, solo en el celular ---------- */

const toFiles = (blobs) => blobs.map((blob, index) => new File([blob], blobs.length > 1 ? `ticket-${index + 1}.jpg` : 'ticket.jpg', { type: 'image/jpeg' }));
const canShare = (blobs) => blobs.length > 0 && Boolean(navigator.canShare?.({ files: toFiles(blobs) }));

/** Abre el menú de compartir del celular. `text` acompaña a las fotos en las aplicaciones que lo aceptan. */
async function sharePhotos(blobs, text) {
  const content = { files: toFiles(blobs), ...(text && { text }) };
  try {
    await navigator.share(text && !navigator.canShare(content) ? { files: content.files } : content);
  } catch (error) {
    if (error.name !== 'AbortError') showProblem('El celular no dejó compartir la foto. Probá otra vez.'); // AbortError: se cerró el menú
  }
}
$('share-photos').addEventListener('click', () => sharePhotos(photos.map(({ blob }) => blob)));

/** Lo que leyó la app, para comparar con la foto. */
function readingText({ comercio, fecha_iso: date, total, articulos = [], descuentos = [] }) {
  const amount = (value) => (isEmpty(value) ? '?' : money.format(value));
  return ['Foto de un ticket de supermercado y lo que leyó mi app. ¿Hay algún error?', '',
    [comercio ?? 'Sin comercio', date ?? 'sin fecha', `total ${amount(total)}`].join(', '),
    ...articulos.map((item) => `- ${item.descripcion ?? item.producto ?? '?'} (${item.producto ?? 'sin nombre'}): ${item.cantidad ?? '?'} x ${amount(item.precio_unitario)} = ${amount(item.importe)}`),
    ...descuentos.map(({ descripcion, importe }) => `- Descuento ${descripcion ?? ''}: ${amount(importe)}`)].join('\n');
}

function dropPhotos() {
  for (const { url } of photos) URL.revokeObjectURL(url);
  photos = [];
  showPhotos();
}

/* ---------- Leer y guardar ---------- */

$('read').addEventListener('click', async () => {
  if (busy) return;
  showError('');
  if (!apiKey) {
    setBusy(true, 'Buscando tu API key…');
    try {
      await ensure();
      await loadKey();
    } catch (error) {
      showError(error.message);
      return;
    } finally { setBusy(false); }
    if (!apiKey) {
      openSettings();
      return;
    }
  }
  setBusy(true, 'Leyendo el ticket…');
  $('read').classList.add('is-busy');
  $('read').append(el('span', undefined, 'spinner'));
  try {
    // El clic permite renovar el acceso; si la ventana queda abierta, no frena la lectura.
    if (google.email() && !google.signedIn()) await Promise.race([connect(), new Promise((resolve) => { setTimeout(resolve, 8000); })]);
    const known = store.data
      ? { products: knownNames(store.data.items, 'producto', 400), stores: knownNames(store.data.tickets, 'comercio', 50) } : {};
    const blobs = photos.map(({ blob }) => blob);
    const ticket = dropRepeatedDiscounts(await readTicket(blobs, apiKey, known));
    if (!ticketCards(ticket, []).length) throw new Error('No se pudo leer ningún dato. Probá con una foto más nítida.');
    // Las fotos siguen a mano, para compartirlas, hasta pasar a otro ticket. No se guardan.
    scan = { ticket, id: null, notice: null, blobs };
    window.scrollTo(0, 0);
    saveScan();
  } catch (error) {
    showError(error.message);
  } finally {
    $('read').classList.remove('is-busy');
    $('read').querySelector('.spinner').remove();
    setBusy(false);
  }
});

/** Guarda el ticket leído; si algo no cierra, lo explica y deja decidir. */
async function saveScan({ checked = false, replace = null } = {}) {
  const current = scan;
  const { ticket } = current;
  const say = (...content) => {
    current.notice = content.length ? notice(...content) : null;
    if (scan === current) showScan();
  };
  const problem = checked ? null : mismatch(ticket);
  if (!google.signedIn()) return say('info', 'cloud-upload', 'Volvé a entrar con Google para guardarlo', small('Entrar', connect));
  if (!ticket.fecha_iso) return say('urgent', 'calendar', 'No se leyó la fecha. ¿De qué día es?', dateForm(ticket, { checked }));
  if (problem) {
    const keep = small('Guardar igual', () => saveScan({ checked: true }));
    const fix = likelyQuantity(ticket);
    if (!fix) return say('urgent', 'triangle-alert', problem, keep);
    const item = ticket.articulos[fix.index];
    return say('urgent', 'triangle-alert', `Leí ${item.cantidad} de «${item.descripcion ?? item.producto}», pero el total cierra justo si es ${fix.cantidad}. ¿Qué dice el ticket?`,
      small(`Es ${fix.cantidad}`, () => { current.ticket = withQuantity(ticket, fix); saveScan(); }), small(`Son ${item.cantidad}`, () => saveScan({ checked: true })));
  }

  // Si ya estaba guardado, primero se pregunta por eso.
  const repeated = !replace && store.data && store.findDuplicate(store.data.tickets, ticket);
  if (!ticket.medio && !repeated) return say('urgent', 'wallet', '¿Con qué lo pagaste?', methodForm(ticket, { checked: true, replace }));

  say('', 'cloud-upload', 'Guardando…');
  current.saving = true;
  try {
    const { id, duplicate } = await store.save(ticket, { replace });
    if (duplicate) {
      say('urgent', 'copy', 'Ya estaba guardado');
      askDuplicate(duplicate, ticket, (accepted) => {
        if (accepted) {
          scan = current;
          saveScan({ checked: true, replace: duplicate.id });
        } else if (scan === current) {
          scan = null; // queda el que ya estaba
          newTicket();
          toast('Quedó el que ya tenías');
        }
      });
      return undefined;
    }
    current.id = id;
    if (scan === current) dropPhotos();
    say('success', 'circle-check', replace ? 'Reemplazado en tu planilla' : 'Guardado en tu planilla');
    renderData();
  } catch (error) {
    if (error instanceof google.AuthError) say('info', 'cloud-upload', 'Volvé a entrar con Google para guardarlo', small('Entrar', connect));
    else say('error', 'circle-alert', `No se guardó. ${error.message}`, small('Reintentar', () => saveScan({ checked, replace })));
  } finally {
    current.saving = false;
    if (scan === current) showScan();
  }
  return undefined;
}

/** Avisa que el ticket ya estaba y pregunta. Cerrar el mensaje es cancelar. */
function askDuplicate(saved, ticket, answer) {
  const dialog = $('duplicate');
  const describe = ({ comercio, fecha, hora, numero, total }) => [
    comercio, fecha && shortDate(fecha), hora, numero && `N.º ${numero}`, !isEmpty(total) && `$ ${money.format(total)}`,
  ].filter(Boolean).join(' · ');
  $('duplicate-saved').textContent = describe(saved);
  $('duplicate-new').textContent = describe({ ...ticket, fecha: ticket.fecha_iso, numero: ticket.numero_comprobante });
  dialog.returnValue = '';
  dialog.addEventListener('close', () => answer(dialog.returnValue === 'replace'), { once: true });
  dialog.showModal();
}
$('duplicate-replace').addEventListener('click', () => $('duplicate').close('replace'));
$('duplicate-cancel').addEventListener('click', () => $('duplicate').close());

function small(label, onClick) {
  const node = el('button', label, 'btn sm');
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** `done` reemplaza lo que se hace al elegir. */
function methodForm(ticket, options, done = () => saveScan(options)) {
  const form = el('form', undefined, 'row method-form');
  const select = el('select', undefined, 'select');
  select.required = true;
  select.setAttribute('aria-label', 'Con qué lo pagaste');
  const methods = ticketMethods(expenses.data);
  for (const [value, text] of [['', 'Elegí'], ...methods.map((method) => [method, method])]) {
    const option = el('option', text);
    option.value = value;
    select.append(option);
  }
  select.value = guessMethod(store.printedMethod(ticket), methods);
  const submit = el('button', 'Guardar', 'btn sm');
  form.append(select, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!select.value) return;
    ticket.medio = select.value;
    submit.disabled = true;
    Promise.resolve(done()).finally(() => { submit.disabled = false; });
  });
  return form;
}

/* ---------- Tickets que llegan por email ---------- */

let mailTickets = []; // { mail, ticket }; ticket null si no se pudo leer

async function readMailTickets() {
  const mails = (expenses.data?.mail ?? []).filter((mail) => !mail.state && isCarrefour(mail));
  const known = store.data?.items ?? [];
  mailTickets = await Promise.all(mails.map(async (mail) => ({ mail, ticket: readCarrefour(await pdfText(mail.text), known) })));
}

/** Los que esperan que se diga con qué se pagaron. */
function showMailTickets() {
  // Si son los mismos no se vuelven a dibujar: se perdería lo que se está eligiendo.
  const key = mailTickets.map(({ mail }) => mail.id).join();
  if ($('mail-tickets').dataset.key === key) return;
  $('mail-tickets').dataset.key = key;
  $('mail-tickets').replaceChildren(...mailTickets.map((pending) => {
    const { mail, ticket } = pending;
    const close = async (state) => {
      await expenses.closeMail([mail.row], state);
      mailTickets = mailTickets.filter((other) => other !== pending);
    };
    const attempt = (task) => async () => {
      try {
        await ensure();
        await task();
        renderData();
      } catch (error) { showProblem(error.message); }
    };
    if (!ticket) {
      return notice('urgent', 'mail', `Llegó un ticket de Carrefour del ${shortDate(mail.date)}, pero no lo pude leer. Escaneá el de papel.`, small('Listo', attempt(() => close('Descartado'))));
    }
    const save = async (options) => {
      const { duplicate } = await store.save(ticket, options);
      if (duplicate) {
        askDuplicate(duplicate, ticket, attempt2);
        return;
      }
      await close('Ticket');
      toast('Ticket guardado');
    };
    // Si ya estaba (por una foto, por ejemplo): se reemplaza, o queda el que había.
    const attempt2 = (accepted) => attempt(async () => {
      if (accepted) await save({ replace: store.findDuplicate(store.data.tickets, ticket)?.id ?? null });
      else { await close('Repetido'); toast('Quedó el que ya tenías'); }
    })();
    const count = ticket.articulos.length;
    const text = `Ticket de Carrefour del ${shortDate(ticket.fecha_iso)}: $ ${money.format(ticket.total)}, ${count} ${count === 1 ? 'producto' : 'productos'}. ¿Con qué lo pagaste?`;
    return notice('info', 'receipt', text, methodForm(ticket, null, attempt(() => save({}))), small('No guardar', attempt(() => close('Descartado'))));
  }));
}

function dateForm(ticket, options) {
  const form = el('form', undefined, 'row');
  const input = el('input', undefined, 'input');
  input.type = 'date';
  input.required = true;
  input.setAttribute('aria-label', 'Fecha de la compra');
  const submit = el('button', 'Guardar', 'btn sm');
  form.append(input, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validDate(input.value)) return;
    ticket.fecha_iso = input.value;
    saveScan(options);
  });
  return form;
}

function showScan() {
  $('capture').hidden = Boolean(scan);
  $('result').hidden = !scan;
  if (!scan) return;
  const other = button('Otro ticket', 'camera', 'btn-primary', newTicket);
  const first = scan.id
    ? button('Borrar', 'trash-2', 'btn-danger', () => deleteTicket(scan.id, scan.ticket))
    : button('Fotos', 'images', 'btn-soft', () => { scan = null; showScan(); });
  first.disabled = Boolean(scan.saving);
  const { blobs = [], ticket } = scan;
  const share = canShare(blobs) && button('Compartir foto y lectura', 'share-2', 'btn-soft block only-phone', () => sharePhotos(blobs, readingText(ticket)));
  const [summary, ...cards] = ticketCards(scan.ticket, [first, other]);
  $('result').replaceChildren(...[scan.notice, summary, share, ...cards].filter(Boolean));
}

function newTicket() {
  const left = scan;
  scan = null;
  dropPhotos();
  showScan();
  window.scrollTo(0, 0);
  if (left && !left.id && !left.saving) {
    toast('Quedó sin guardar', { label: 'Volver', onClick: () => { scan = left; location.hash = '#escanear'; showScan(); } });
  }
}

async function deleteTicket(id, ticket) {
  try {
    await ensure();
    await store.remove(id);
  } catch (error) {
    showProblem(error.message);
    return;
  }
  if (scan?.id === id) {
    scan = null;
    showScan();
  }
  if (location.hash === `#ticket/${id}` || location.hash === '#escanear') location.replace('#');
  renderData();
  toast('Ticket borrado', { label: 'Deshacer', onClick: async () => {
    try {
      await store.save(ticket, { force: true });
      renderData();
    } catch (error) { showProblem(error.message); }
  } });
}

/* ---------- Cuenta de Google ---------- */

let connecting = null;
let loadError = '';
let loadedAt = 0;

/** Entra (si hace falta) y trae la planilla. Llamarla desde un clic: abre la ventana de Google. */
function connect() {
  connecting ??= (async () => {
    try {
      if (!google.signedIn() || !google.email()) {
        const before = google.email();
        await google.signIn();
        if (inside && google.email() !== before) leave(); // renovó el acceso con otra cuenta
      }
      enter();
      loadKey().catch(() => {}); // al leer un ticket se reintenta
      await refresh();
      refreshExpenses(); // para avisar los vencimientos
      if (scan && !scan.id && !scan.saving) saveScan();
    } catch (error) {
      if (inside) showProblem(error.message);
      else showLogin(error.message);
    } finally {
      connecting = null;
      if (inside) {
        showAccount();
        renderData();
      }
    }
  })();
  return connecting;
}

/** Renueva el acceso si venció. Falla si no se pudo o si se entró con otra cuenta. */
async function ensure() {
  if (google.signedIn()) return;
  const account = google.email();
  await connect();
  if (!google.signedIn()) throw new Error('Volvé a entrar con Google para guardar.');
  if (google.email() !== account) throw new Error('Entraste con otra cuenta: no se guardó nada.');
}

/** Muestra la app con los datos de la cuenta que entró. */
function enter() {
  if (inside) return;
  inside = true;
  stopSample();
  showKey();
  showAccount();
  showInside();
  route();
}

/** Olvida todo lo de la cuenta: no queda nada a la vista ni pasa a la siguiente. */
function leave() {
  inside = false;
  store.reset();
  expenses.reset();
  investments.reset();
  market = null;
  investError = '';
  investAt = 0;
  files.reset();
  expensesError = '';
  expensesAt = 0;
  loadError = '';
  loadedAt = 0;
  mailTickets = [];
  delete $('mail-tickets').dataset.key;
  scan = null;
  apiKey = '';
  keyLoad = undefined;
  keyKnown = false;
  dropPhotos();
  showScan();
  showError('');
  $('key-input').value = '';
  for (const id of ['summary', 'gastos', 'inversiones', 'informe', 'diario', 'invest-body', 'mail-tickets', 'ticket-detail', 'due', 'toasts', 'product-body', 'expense-body', 'expense-foot']) $(id).replaceChildren();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if (location.hash) history.replaceState(null, '', location.pathname);
}

function showInside() {
  $('login').hidden = inside;
  $('nav').hidden = !inside;
  $('open-settings').hidden = !inside;
  $('update').hidden = !inside;
  document.body.classList.toggle('with-nav', inside);
}

function showLogin(message = '') {
  const known = google.email();
  $('login-known').hidden = !known;
  $('login-known').textContent = known;
  $('login-label').textContent = known ? 'Continuar' : 'Entrar con Google';
  $('login-other').hidden = !known;
  $('login-error').hidden = !message;
  $('login-error-text').textContent = message;
  showInside();
  for (const id of VIEWS) $(id).hidden = true;
  startSample();
}

async function login() {
  if (connecting) return;
  $('login-error').hidden = true;
  $('login-button').classList.add('is-busy');
  $('login-button').append(el('span', undefined, 'spinner'));
  try {
    await connect();
  } finally {
    $('login-button').classList.remove('is-busy');
    $('login-button').querySelector('.spinner').remove();
  }
}
$('login-button').addEventListener('click', login);
$('login-other').addEventListener('click', () => {
  if (connecting) return;
  google.signOut(); // sin cuenta recordada, Google deja elegir
  showLogin();
  login();
});

async function refresh() {
  try {
    await store.load();
    loadError = '';
    loadedAt = Date.now();
  } catch (error) {
    loadError = error instanceof google.AuthError ? '' : error.message;
  }
  if (!inside) return;
  renderData();
  showAccount();
}

/** El botón «Actualizar»: pide que se revisen los emails y vuelve a traer todo. */
$('update').addEventListener('click', async () => {
  const control = $('update');
  if (control.classList.contains('is-busy')) return;
  control.classList.add('is-busy');
  checkVersion();
  let problem = '';
  try {
    await ensure();
    await expenses.load();
    if (expenses.connected()) {
      const count = await expenses.askForMail();
      toast(count ? `${count} ${count === 1 ? 'email nuevo' : 'emails nuevos'}` : 'No hay emails nuevos');
    } else problem = 'Actualicé lo que ya estaba en tus planillas. Para que también revise los emails falta conectar el script: los pasos están en la guía «Cargar las facturas desde el email».';
  } catch (error) { problem = error.message; }
  // Aunque los emails fallen, se trae lo último de las planillas.
  if (google.signedIn()) {
    await refresh();
    await refreshExpenses();
    if (investments.data || INVESTING.includes(place().view)) await refreshInvestments();
  }
  control.classList.remove('is-busy');
  if (problem && inside) showProblem(problem);
});

let expensesError = '';
let expensesAt = 0;

async function refreshExpenses() {
  expensesAt = Date.now(); // no se pide dos veces a la vez
  try {
    await expenses.load();
    const added = await expenses.applyMail();
    if (added) toast(added === 1 ? 'Se cargó 1 factura de tu email' : `Se cargaron ${added} facturas de tu email`);
    await readMailTickets();
    expensesError = '';
  } catch (error) {
    expensesAt = 0;
    expensesError = error instanceof google.AuthError ? '' : error.message;
  }
  renderData();
}

/* ---------- Inversiones ---------- */

let investError = '';
let investAt = 0;
let market = null; // { quotes, live }

async function refreshInvestments() {
  investAt = Date.now();
  try {
    // Los avisos llegan a la hoja «Correo», que está en Gastos.
    const [quotes] = await Promise.all([loadQuotes(), investments.load(), expenses.data ? null : expenses.load()]);
    const added = await investments.applyMail();
    if (added) toast(added === 1 ? 'Se sumó 1 movimiento de tu email' : `Se sumaron ${added} movimientos de tu email`);
    quotes.past = await pastPrices(movesToPrice(investments.data.movements));
    const live = [];
    const address = investments.data.addresses.get(investments.LIVE);
    if (address) {
      try { live.push({ name: investments.LIVE, at: '', live: true, assets: await hyperliquid(address) }); } catch { quotes.failed = [...new Set([...quotes.failed, investments.LIVE])]; }
    }
    market = { quotes, live };
    // El 31 de diciembre el cierre se guarda solo, una vez y con todos los precios a la vista.
    const today = new Date().toLocaleDateString('sv');
    if (today.endsWith('-12-31') && !quotes.failed.length && !investments.data.closes.some(({ at }) => at === today)) {
      const rows = closing(investments.data, market);
      if (rows.length) await investments.saveClose(today, rows);
    }
    investError = '';
  } catch (error) {
    investAt = 0;
    investError = error instanceof google.AuthError ? '' : error.message;
  }
  renderData();
}

/** Cuánto se gastó por mes, en promedio, en los últimos tres meses completos con gastos. */
function averageExpense() {
  if (!expenses.data || !store.data) return null;
  const month = new Date().toLocaleDateString('sv').slice(0, 7);
  const supermarket = new Map(monthly(store.data, Infinity).map((row) => [row.month, row.total]));
  const full = grid(expenses.data, supermarket, month).filter((row) => row.month < month && row.total > 0).slice(0, 3);
  return full.length ? { months: full.length, average: full.reduce((sum, { total }) => sum + total, 0) / full.length } : null;
}

const investContext = () => ({
  ...market, ensure, problem: showProblem, expenses: averageExpense(),
  // Al cambiar una dirección hay que volver a consultarla.
  changed: () => { renderData(); refreshInvestments(); },
});

function showAccount() {
  $('account-email').textContent = google.email();
  $('sheet-link').hidden = !store.url();
  if (store.url()) $('sheet-link').href = store.url();
}

$('account-out').addEventListener('click', () => {
  google.signOut();
  leave();
  $('due-count').hidden = true;
  showLogin();
  window.scrollTo(0, 0);
});

/* ---------- Resumen y tickets ---------- */

function renderData() {
  if (!inside) return;
  showDue();
  const { view, id } = place();
  if (view === 'escanear') return;
  const container = $({ super: 'summary', ticket: 'ticket-detail', gastos: 'gastos', inversiones: 'inversiones', informe: 'informe', diario: 'diario' }[view]);
  const invests = INVESTING.includes(view);
  const problem = invests ? investError || (view === 'diario' ? loadError : '') : loadError || (view === 'gastos' ? expensesError : '');
  if (invests ? !investments.data || !market || (view === 'diario' && (!store.data || !expenses.data)) : !store.data || (view === 'gastos' && !expenses.data)) {
    container.replaceChildren(connecting || (google.signedIn() && !problem)
      ? empty('refresh-cw', 'Cargando…')
      : problem
        ? empty('circle-alert', 'No se pudo abrir tu planilla', problem, button('Reintentar', 'refresh-cw', 'btn-soft', retry))
        : empty('cloud-upload', 'Volvé a entrar', 'Por seguridad, el acceso de Google dura una hora.', button('Entrar', 'log-in', 'btn-primary', retry)));
    return;
  }
  if (view === 'super') renderSummary(container, store.data, { openProduct });
  else if (view === 'gastos') {
    const supermarket = new Map(monthly(store.data, Infinity).filter(({ total }) => total > 0).map(({ month, total }) => [month, total]));
    renderExpenses(container, expenses.data, supermarket, expenseContext);
  } else if (view === 'inversiones') renderInvestments(container, investments.data, investContext());
  else if (view === 'informe') renderReport(container, investments.data, investContext(), Number(id) || 0);
  else if (view === 'diario') renderJournal(container, journal({ tickets: store.data.tickets, expenses: expenses.data, investments: investments.data, quotes: market.quotes }), id);
  else renderTicket(container, id);
}

const expenseContext = {
  ensure,
  changed: () => { expensesAt = Date.now(); renderData(); },
  problem: showProblem,
  openSummary: (month) => { selectMonth(month); location.hash = ''; },
  editMonth: () => { location.hash = '#gastos'; }, // la sección de gastos lo reemplaza por el formulario
};

/** Los vencimientos, también al abrir la app y como número en el menú. */
function showDue() {
  const count = expenses.data ? countDue(expenses.data) : 0;
  $('due-count').textContent = count || '';
  $('due-count').hidden = !count;
  showMailTickets();
  $('due').replaceChildren(...(count ? [dueCard(expenses.data, expenseContext)] : []));
}

/** Entra si hace falta y vuelve a traer lo que muestra la sección. */
async function retry() {
  await connect();
  if (location.hash === '#gastos' && google.signedIn()) await refreshExpenses();
  if (INVESTING.includes(place().view) && google.signedIn()) await refreshInvestments();
}

/** Un ticket guardado, completo. */
function renderTicket(container, id) {
  const record = store.data.tickets.find((ticket) => ticket.id === id);
  if (!record) {
    container.replaceChildren(empty('receipt', 'Ese ticket ya no está'));
    return;
  }
  const ticket = store.restore(record);
  const cards = el('div', undefined, 'ticket');
  cards.append(...ticketCards(ticket, [button('Borrar', 'trash-2', 'btn-danger', () => deleteTicket(id, ticket))]));
  container.replaceChildren(cards);
}

function openProduct(key, name) {
  $('product-title').textContent = name;
  $('product').showModal(); // primero se abre: el gráfico se dibuja al ancho real
  renderProduct($('product-body'), store.data, key);
}

/* ---------- Navegación ---------- */

// Supermercado (el resumen con los tickets), leer un ticket, un ticket guardado y los gastos.
const VIEWS = ['super', 'escanear', 'ticket', 'gastos', 'inversiones', 'informe', 'diario'];
const INVESTING = ['inversiones', 'informe', 'diario']; // necesitan las inversiones y sus cotizaciones

/** La vista según la dirección. Las viejas (#resumen, #tickets) llevan a Supermercado. */
function place() {
  const [name, id] = location.hash.slice(1).split('/');
  if (name === 'tickets' && id) return { view: 'ticket', id };
  return { view: VIEWS.includes(name) && name !== 'super' ? name : 'super', id };
}

function route() {
  if (!inside) return;
  const { view: active } = place();
  for (const id of VIEWS) $(id).hidden = id !== active;
  for (const link of $('nav').children) {
    if (link.dataset.view === ({ gastos: 'gastos', inversiones: 'inversiones', informe: 'inversiones', diario: 'diario' }[active] ?? 'super')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  renderData();
  if (active !== 'escanear' && google.signedIn() && !connecting && Date.now() - loadedAt > 60_000) refresh();
  if (active === 'gastos' && google.signedIn() && Date.now() - expensesAt > 60_000) refreshExpenses();
  if (INVESTING.includes(active) && google.signedIn() && !connecting && Date.now() - investAt > 60_000) refreshInvestments();
}
window.addEventListener('hashchange', route);
$('nav').addEventListener('click', (event) => {
  // Si ya había entrado, este clic alcanza para renovar el permiso.
  const view = event.target.closest('a')?.dataset.view;
  if (view && google.email() && !google.signedIn() && (!store.data || (view === 'gastos' && !expenses.data) || (INVESTING.includes(view) && !investments.data))) retry();
});

/* ---------- Estado de la página ---------- */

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

/** Un problema fuera de la pantalla de escanear. */
function showProblem(message) {
  $('problem-text').textContent = message;
  if (!$('problem').open) $('problem').showModal();
}

/* ---------- Modo, colores y tamaño ---------- */

const showTheme = () => {
  $('theme').setAttribute('aria-pressed', String(window.MockTheme.get() === 'dark'));
  // La barra del celular, del mismo color que la página cuando se usa como aplicación.
  const background = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
  if (background) document.querySelector('meta[name=theme-color]').content = background;
};
$('theme').addEventListener('click', () => window.MockTheme.toggle());
document.addEventListener('themechange', showTheme);
document.addEventListener('palettechange', showTheme);
showTheme();
window.MockPalette.mount($('palettes'));

// El kit agranda lo que se toca con body.phone.
const narrow = window.matchMedia('(max-width: 760px)');
const showSize = () => {
  document.body.classList.toggle('phone', narrow.matches);
  renderData(); // los gastos se arman distinto en cada tamaño
};
narrow.addEventListener('change', showSize);
showSize();

showPhotos();

// Globo con el dato exacto de un gráfico: al pasar el mouse o al tocar.
let tip;
let tipTimer;
function hideTip() {
  clearTimeout(tipTimer);
  tip?.remove();
}
function showTip(event) {
  const target = event.target.closest?.('[data-tip]');
  hideTip();
  if (!target) return;
  tip = el('div', target.dataset.tip, 'tip is-in');
  (target.closest('dialog') ?? document.body).append(tip);
  const box = target.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - tip.offsetWidth / 2, document.documentElement.clientWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 6)}px`;
  if (event.type === 'click') tipTimer = setTimeout(hideTip, 2500);
}
document.addEventListener('pointerover', (event) => { if (event.pointerType === 'mouse') showTip(event); });
document.addEventListener('click', showTip);
window.addEventListener('scroll', hideTip, { passive: true });

google.prepare().catch(() => {}); // si falla, se reintenta al entrar
google.onAccountChange(() => location.reload());
if (google.signedIn() && google.email()) {
  enter();
  loadKey().catch(() => {});
  refresh().then(refreshExpenses);
} else showLogin();
