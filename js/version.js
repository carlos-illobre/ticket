// Avisa cuando se publicó una versión nueva de la app. GitHub Pages informa la fecha
// de publicación en cada archivo: se compara con la de la página que está abierta.
import { $ } from './dom.js';

const HERE = location.pathname;
const loaded = Date.parse(document.lastModified);
const EVERY = 5 * 60_000;
let checkedAt = 0;

/** Mira si hay algo más nuevo. Sin conexión no pasa nada: se prueba la próxima vez. */
export async function checkVersion() {
  if (!$('new-version').hidden || Date.now() - checkedAt < EVERY) return;
  checkedAt = Date.now();
  try {
    const response = await fetch(HERE, { method: 'HEAD', cache: 'no-store' });
    const published = Date.parse(response.headers.get('last-modified'));
    // Un minuto de margen: los servidores de GitHub pueden no coincidir por segundos.
    if (response.ok && published - loaded > 60_000) $('new-version').hidden = false;
  } catch { /* sin conexión */ }
}

/** Baja todo de nuevo, salteando la copia que guarda el navegador, y recarga. */
async function reload() {
  $('new-version-button').disabled = true;
  $('new-version-button').textContent = 'Bajando…';
  const files = performance.getEntriesByType('resource').map(({ name }) => name.split('#')[0]).filter((name) => name.startsWith(`${location.origin}${HERE}`));
  await Promise.allSettled([HERE, ...new Set(files)].map((file) => fetch(file, { cache: 'reload', signal: AbortSignal.timeout(15_000) })));
  location.reload();
}

$('new-version-button').addEventListener('click', reload);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
setTimeout(checkVersion, 3000); // después de lo importante
