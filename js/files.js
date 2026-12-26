// Los archivos de la app en el Drive de la persona: una carpeta con sus planillas.
import { api, AuthError } from './google.js';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
export const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
// Marca que solo ve esta app: así encuentra sus archivos aunque les cambien el nombre.
const FOLDER_MARK = 'lector-de-tickets-carpeta';

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30); // el día 0 de las planillas
export const toSerial = (iso) => (Date.parse(`${iso}T00:00:00Z`) - EPOCH) / DAY;
export const fromSerial = (value) => new Date(EPOCH + Math.floor(value) * DAY).toISOString().slice(0, 10);

export const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

/** Todo va en un solo pedido: o se aplica entero o no se aplica nada. */
export const update = (id, requests) => api(`${SHEETS}/${id}:batchUpdate`, { method: 'POST', body: { requests } });

const find = async (mark) => (await api(`${DRIVE}?q=${encodeURIComponent(`appProperties has { key='app' and value='${mark}' } and trashed=false`)}&orderBy=createdTime&pageSize=1&fields=files(id,parents,appProperties)`)).files[0];

let opening; // una sola búsqueda a la vez, para no crear dos carpetas
export const reset = () => { opening = undefined; };

/** La carpeta de la app; la crea si no está. */
function folder() {
  const mine = opening ??= (async () => {
    const found = await find(FOLDER_MARK) ?? await api(`${DRIVE}?fields=id`, {
      method: 'POST',
      body: { name: 'Lector de tickets', mimeType: 'application/vnd.google-apps.folder', appProperties: { app: FOLDER_MARK } },
    });
    return found.id;
  })().finally(() => { if (opening === mine) opening = undefined; });
  return mine;
}

/** El id de la planilla con esa marca; la crea en la carpeta si no está. */
export async function spreadsheet(name, mark) {
  const found = await find(mark);
  if (!found) {
    const parent = await folder();
    return (await api(`${DRIVE}?fields=id`, {
      method: 'POST',
      body: { name, mimeType: 'application/vnd.google-apps.spreadsheet', parents: [parent], appProperties: { app: mark, carpeta: parent } },
    })).id;
  }
  // Las primeras planillas quedaban sueltas: se mudan una sola vez. Si después
  // la persona la lleva a otro lado, se queda donde la puso.
  if (!found.appProperties?.carpeta) {
    try {
      const parent = await folder();
      const from = found.parents?.length ? `&removeParents=${found.parents.join(',')}` : '';
      await api(`${DRIVE}/${found.id}?addParents=${parent}${from}&fields=id`, { method: 'PATCH', body: { appProperties: { carpeta: parent } } });
    } catch (error) {
      if (error instanceof AuthError) throw error;
      console.warn('No se pudo mudar la planilla a su carpeta; se reintenta la próxima vez.', error);
    }
  }
  return found.id;
}

/** Crea las hojas que falten, con sus títulos. Devuelve { [título]: id de la hoja }. */
export async function ensureTabs(id, tabs) {
  const { sheets } = await api(`${SHEETS}/${id}?fields=sheets.properties(sheetId,title)`);
  const found = Object.fromEntries(sheets.map(({ properties }) => [properties.title, properties.sheetId]));
  const missing = tabs.filter(({ title }) => found[title] === undefined);
  if (!missing.length) return found;
  let next = Math.max(...sheets.map(({ properties }) => properties.sheetId)) + 1;
  const requests = missing.flatMap(({ title, headers, grid }) => {
    const sheetId = next++;
    found[title] = sheetId;
    return [
      { addSheet: { properties: { sheetId, title, gridProperties: { frozenRowCount: 1, ...grid } } } },
      { appendCells: { sheetId, fields: HEADER_FIELDS, rows: [{ values: headers.map(headerCell) }] } },
    ];
  });
  // La hoja que trae toda planilla nueva se saca, pero solo si está vacía.
  if (missing.length === tabs.length && sheets.length === 1) {
    const { sheetId, title } = sheets[0].properties;
    const { values } = await api(`${SHEETS}/${id}/values/${encodeURIComponent(`'${title}'`)}`);
    if (!values) requests.push({ deleteSheet: { sheetId } });
  }
  await update(id, requests);
  return found;
}

export const HEADER_FIELDS = 'userEnteredValue,userEnteredFormat.textFormat.bold';
export const headerCell = (text) => ({ userEnteredValue: { stringValue: text }, userEnteredFormat: { textFormat: { bold: true } } });
