// Acceso con Google desde el navegador, sin servidor. El permiso drive.file deja
// tocar solamente los archivos que creó esta app, no el resto del Drive.
import { GOOGLE_CLIENT_ID } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const STORAGE = 'ticket.google';

/** Falta entrar (o volver a entrar: el permiso dura una hora). */
export class AuthError extends Error {}

let session = {}; // { token, expires, email }
try { session = JSON.parse(localStorage.getItem(STORAGE)) ?? {}; } catch { /* sin almacenamiento */ }

function remember(value) {
  session = value;
  try {
    if (value.email || value.token) localStorage.setItem(STORAGE, JSON.stringify(value));
    else localStorage.removeItem(STORAGE);
  } catch { /* sin almacenamiento */ }
}

export const email = () => session.email ?? '';
export const signedIn = () => Boolean(session.token) && Date.now() < session.expires;
export const signOut = () => remember({});

/** Avisa si en otra pestaña se salió o se entró con otra cuenta. */
export function onAccountChange(callback) {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE && event.key !== null) return;
    let other = {};
    try { other = JSON.parse(event.newValue) ?? {}; } catch { /* nada guardado */ }
    if ((other.email ?? '') !== email()) callback();
  });
}

let library;
/** Carga la biblioteca de Google; conviene llamarla antes del clic, para que no bloqueen la ventana. */
export function prepare() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => {
      library = undefined;
      script.remove();
      reject(new AuthError('No se pudo cargar el acceso de Google. Revisá tu conexión.'));
    };
    document.head.append(script);
  });
  return library;
}

/** Entra con Google. Hay que llamarla desde un clic: puede abrir su ventana. */
export async function signIn() {
  if (!signedIn()) await askPermission(); // si antes falló solo lo de abajo, el permiso sigue sirviendo
  const about = await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
  remember({ ...session, email: about.user.emailAddress });
}

async function askPermission() {
  if (!window.google?.accounts?.oauth2) await prepare();
  const response = await new Promise((resolve, reject) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: resolve,
      error_callback: ({ type }) => reject(new AuthError(type === 'popup_failed_to_open'
        ? 'El navegador bloqueó la ventana de Google. Permití las ventanas emergentes y probá de nuevo.'
        : 'No se completó el acceso con Google.')),
    }).requestAccessToken(session.email ? { prompt: '', login_hint: session.email } : { prompt: 'select_account' });
  });
  if (response.error) throw new AuthError('Google no dio el permiso para guardar en tu Drive.');
  if (!window.google.accounts.oauth2.hasGrantedAllScopes(response, SCOPE)) {
    throw new AuthError('Falta el permiso de Drive: sin él no se puede guardar la planilla.');
  }
  remember({ token: response.access_token, expires: Date.now() + (Number(response.expires_in) - 60) * 1000 });
}

export async function api(url, { method = 'GET', body } = {}) {
  if (!signedIn()) throw new AuthError('Volvé a entrar con Google.');
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${session.token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new Error('No se pudo conectar con Google. Revisá tu conexión a internet.');
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (response.status === 401) {
    remember({ email: session.email });
    throw new AuthError('Volvé a entrar con Google.');
  }
  if ((data?.error?.details ?? []).some(({ reason }) => reason === 'SERVICE_DISABLED') || data?.error?.errors?.[0]?.reason === 'accessNotConfigured') {
    throw new Error(`Falta activar la API de Google ${url.startsWith('https://sheets.') ? 'Sheets' : 'Drive'} en el proyecto de Google Cloud. Si la acabás de activar, esperá unos minutos.`);
  }
  if (response.status === 429 || response.status >= 500) throw new Error('Google está saturado en este momento. Probá de nuevo en un rato.');
  const error = new Error(`Google rechazó el pedido (${response.status}): ${data?.error?.message ?? 'sin detalle'}`);
  error.status = response.status;
  throw error;
}
