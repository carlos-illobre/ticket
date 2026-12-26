import { $, button, el, empty, icon, isEmpty, money, monthName, notice, shortDate, toast } from './dom.js';
import * as expenses from './expenses.js';
import { countDue, dueCard, renderExpenses } from './expense-view.js';
import * as files from './files.js';
import { readTicket, validDate } from './gemini.js';
import * as google from './google.js';
import { startSample, stopSample } from './login.js';
import { knownNames, monthly, monthOf } from './stats.js';
import * as store from './store.js';
import { renderProduct, renderSummary, selectMonth } from './summary-view.js';
import { mismatch, ticketCards } from './ticket-view.js';

const KEY_STORAGE = 'ticket.gemini-api-key';
const MAX_SIDE = 3072; // px; suficiente para letra chica sin subir fotos enormes

let photos = []; // { blob, url }; solo en memoria, se descartan al guardar el ticket
let busy = false;
let inside = false; // sin entrar con Google no se muestra nada
let scan = null; // el ticket recién leído: { ticket, id, notice }

/* ---------- API key ---------- */

// Cada cuenta tiene su API key en este navegador. Si se bloquea localStorage,
// vive solo mientras la página esté abierta.
let apiKey = '';
const keyName = () => `${KEY_STORAGE}:${google.email()}`;

function loadKey() {
  apiKey = '';
  try {
    const old = localStorage.getItem(KEY_STORAGE); // de cuando no había cuentas: queda para la primera que entre
    if (old && !localStorage.getItem(keyName())) localStorage.setItem(keyName(), old);
    localStorage.removeItem(KEY_STORAGE);
    apiKey = localStorage.getItem(keyName()) || '';
  } catch { /* sin almacenamiento */ }
  showKey();
}

function setKey(value) {
  apiKey = value;
  try {
    if (value) localStorage.setItem(keyName(), value);
    else localStorage.removeItem(keyName());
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
    openSettings();
    return;
  }
  setBusy(true, 'Leyendo el ticket…');
  $('read').classList.add('is-busy');
  $('read').append(el('span', undefined, 'spinner'));
  try {
    // El clic permite renovar el acceso; si la ventana queda abierta, no frena la lectura.
    if (google.email() && !google.signedIn()) await Promise.race([connect(), new Promise((resolve) => { setTimeout(resolve, 8000); })]);
    const known = store.data
      ? { products: knownNames(store.data.items, 'producto', 400), stores: knownNames(store.data.tickets, 'comercio', 50) } : {};
    const ticket = await readTicket(photos.map(({ blob }) => blob), apiKey, known);
    if (!ticketCards(ticket, []).length) throw new Error('No se pudo leer ningún dato. Probá con una foto más nítida.');
    scan = { ticket, id: null, notice: null };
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
  if (problem) return say('urgent', 'triangle-alert', problem, small('Guardar igual', () => saveScan({ checked: true })));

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
  $('result').replaceChildren(...[scan.notice, ...ticketCards(scan.ticket, [first, other])].filter(Boolean));
}

function newTicket() {
  const left = scan;
  scan = null;
  dropPhotos();
  showScan();
  window.scrollTo(0, 0);
  if (left && !left.id && !left.saving) {
    toast('Quedó sin guardar', { label: 'Volver', onClick: () => { scan = left; location.hash = ''; showScan(); } });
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
  if (location.hash === `#tickets/${id}`) location.replace('#tickets');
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
  loadKey();
  showAccount();
  showInside();
  route();
}

/** Olvida todo lo de la cuenta: no queda nada a la vista ni pasa a la siguiente. */
function leave() {
  inside = false;
  store.reset();
  expenses.reset();
  files.reset();
  expensesError = '';
  expensesAt = 0;
  loadError = '';
  loadedAt = 0;
  scan = null;
  apiKey = '';
  dropPhotos();
  showScan();
  showError('');
  $('key-input').value = '';
  for (const id of ['resumen', 'gastos', 'tickets', 'due', 'toasts', 'product-body', 'expense-body', 'expense-foot']) $(id).replaceChildren();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if (location.hash) history.replaceState(null, '', location.pathname);
}

function showInside() {
  $('login').hidden = inside;
  $('nav').hidden = !inside;
  $('open-settings').hidden = !inside;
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

let expensesError = '';
let expensesAt = 0;

async function refreshExpenses() {
  expensesAt = Date.now(); // no se pide dos veces a la vez
  try {
    await expenses.load();
    const added = await expenses.applyMail();
    if (added) toast(added === 1 ? 'Se cargó 1 factura de tu email' : `Se cargaron ${added} facturas de tu email`);
    expensesError = '';
  } catch (error) {
    expensesAt = 0;
    expensesError = error instanceof google.AuthError ? '' : error.message;
  }
  renderData();
}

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
  const [view, id] = location.hash.slice(1).split('/');
  if (!VIEWS.slice(1).includes(view)) return;
  const container = $(view);
  const problem = loadError || (view === 'gastos' ? expensesError : '');
  if (!store.data || (view === 'gastos' && !expenses.data)) {
    container.replaceChildren(connecting || (google.signedIn() && !problem)
      ? empty('refresh-cw', 'Cargando…')
      : problem
        ? empty('circle-alert', 'No se pudo abrir tu planilla', problem, button('Reintentar', 'refresh-cw', 'btn-soft', retry))
        : empty('cloud-upload', 'Volvé a entrar', 'Por seguridad, el acceso de Google dura una hora.', button('Entrar', 'log-in', 'btn-primary', retry)));
    return;
  }
  if (view === 'resumen') renderSummary(container, store.data, { openProduct, scan: () => { location.hash = ''; } });
  else if (view === 'gastos') {
    const supermarket = new Map(monthly(store.data, Infinity).filter(({ total }) => total > 0).map(({ month, total }) => [month, total]));
    renderExpenses(container, expenses.data, supermarket, expenseContext);
  } else renderTickets(container, id);
}

const expenseContext = {
  ensure,
  changed: () => { expensesAt = Date.now(); renderData(); },
  problem: showProblem,
  openSummary: (month) => { selectMonth(month); location.hash = '#resumen'; },
  editMonth: () => { location.hash = '#gastos'; }, // la sección de gastos lo reemplaza por el formulario
};

/** Los vencimientos, también al abrir la app y como número en el menú. */
function showDue() {
  const count = expenses.data ? countDue(expenses.data) : 0;
  $('due-count').textContent = count || '';
  $('due-count').hidden = !count;
  $('due').replaceChildren(...(count ? [dueCard(expenses.data, expenseContext)] : []));
}

/** Entra si hace falta y vuelve a traer lo que muestra la sección. */
async function retry() {
  await connect();
  if (location.hash === '#gastos' && google.signedIn()) await refreshExpenses();
}

function renderTickets(container, id) {
  const record = id && store.data.tickets.find((ticket) => ticket.id === id);
  if (record) {
    const ticket = store.restore(record);
    const cards = el('div', undefined, 'ticket');
    cards.append(...ticketCards(ticket, [
      button('Volver', 'arrow-left', 'btn-soft', () => { location.hash = '#tickets'; }),
      button('Borrar', 'trash-2', 'btn-danger', () => deleteTicket(id, ticket)),
    ]));
    container.replaceChildren(cards);
    return;
  }
  const tickets = [...store.data.tickets].sort((a, b) => `${b.fecha ?? ''}${b.hora ?? ''}`.localeCompare(`${a.fecha ?? ''}${a.hora ?? ''}`));
  if (!tickets.length) {
    container.replaceChildren(empty('receipt', 'Todavía no hay tickets', 'Los que escanees van a quedar acá.', button('Escanear', 'camera', 'btn-primary', () => { location.hash = ''; })));
    return;
  }
  const head = el('div', undefined, 'row');
  const link = el('a', undefined, 'btn btn-soft sm');
  link.href = store.url();
  link.target = '_blank';
  link.rel = 'noopener';
  link.append(icon('file-spreadsheet', 'icon-s'), el('span', 'Abrir planilla'));
  head.append(el('h2', 'Tickets', 't-title grow'), link);
  const groups = [];
  let month;
  for (const ticket of tickets) {
    if (!groups.length || monthOf(ticket.fecha) !== month) {
      month = monthOf(ticket.fecha);
      const group = el('section');
      group.append(el('h3', month ? `${monthName(month)} ${month.slice(0, 4)}` : 'Sin fecha', 'group-head'), el('div', undefined, 'list'));
      groups.push(group);
    }
    const item = el('a', undefined, 'item');
    item.href = `#tickets/${ticket.id}`;
    const tile = el('span', undefined, 'tile');
    tile.append(icon('receipt'));
    const main = el('span', undefined, 'main');
    main.append(el('span', ticket.comercio ?? 'Sin nombre', 't-row'), el('span', [ticket.fecha && shortDate(ticket.fecha), ticket.hora].filter(Boolean).join(' · '), 'quiet'));
    const end = el('span', undefined, 'end');
    end.append(el('span', isEmpty(ticket.total) ? '–' : `$ ${money.format(ticket.total)}`, 't-row num'));
    item.append(tile, main, end);
    groups.at(-1).lastChild.append(item);
  }
  container.replaceChildren(head, ...groups);
}

function openProduct(key, name) {
  $('product-title').textContent = name;
  $('product').showModal(); // primero se abre: el gráfico se dibuja al ancho real
  renderProduct($('product-body'), store.data, key);
}

/* ---------- Navegación ---------- */

const VIEWS = ['escanear', 'resumen', 'gastos', 'tickets'];

function route() {
  if (!inside) return;
  const view = location.hash.slice(1).split('/')[0];
  const active = VIEWS.includes(view) ? view : VIEWS[0];
  for (const id of VIEWS) $(id).hidden = id !== active;
  for (const link of $('nav').children) {
    if (link.dataset.view === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  renderData();
  if (active !== 'escanear' && google.signedIn() && !connecting && Date.now() - loadedAt > 60_000) refresh();
  if (active === 'gastos' && google.signedIn() && Date.now() - expensesAt > 60_000) refreshExpenses();
}
window.addEventListener('hashchange', route);
$('nav').addEventListener('click', (event) => {
  // Si ya había entrado, este clic alcanza para renovar el permiso.
  const view = event.target.closest('a')?.dataset.view;
  if (view && view !== 'escanear' && google.email() && !google.signedIn() && (!store.data || (view === 'gastos' && !expenses.data))) retry();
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

const showTheme = () => $('theme').setAttribute('aria-pressed', String(window.MockTheme.get() === 'dark'));
$('theme').addEventListener('click', () => window.MockTheme.toggle());
document.addEventListener('themechange', showTheme);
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
  refresh().then(refreshExpenses);
} else showLogin();
