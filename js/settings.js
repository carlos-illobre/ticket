// Los ajustes de la cuenta: una planilla propia, aparte de los datos, para poder
// compartir los gastos sin compartir la API key. En el navegador no queda nada.
import { ensureTabs, SHEETS, spreadsheet, update } from './files.js';
import { api } from './google.js';

const TAB = 'Ajustes';
const KEY = 'API key de Gemini';
const MARK = 'lector-de-tickets-ajustes';

async function read(id) {
  const { values = [] } = await api(`${SHEETS}/${id}/values/${encodeURIComponent(`'${TAB}'`)}`);
  const row = values.findIndex(([name]) => String(name ?? '').trim() === KEY);
  return { row, key: String(values[row]?.[1] ?? '').trim() };
}

/** La API key guardada, o '' si no hay. No crea la planilla. */
export async function loadKey() {
  const id = await spreadsheet(TAB, MARK, { create: false });
  if (!id) return '';
  await ensureTabs(id, [{ title: TAB, headers: ['Ajuste', 'Valor'] }]);
  return (await read(id)).key;
}

/** Guarda la API key; vacía, la borra. */
export async function saveKey(key) {
  const id = await spreadsheet(TAB, MARK, { create: Boolean(key) });
  if (!id) return;
  const sheetId = (await ensureTabs(id, [{ title: TAB, headers: ['Ajuste', 'Valor'] }]))[TAB];
  const { row } = await read(id);
  const text = (value) => ({ userEnteredValue: { stringValue: value } });
  if (row >= 0) await update(id, [{ updateCells: { start: { sheetId, rowIndex: row, columnIndex: 1 }, fields: 'userEnteredValue', rows: [{ values: [key ? text(key) : {}] }] } }]);
  else if (key) await update(id, [{ appendCells: { sheetId, fields: 'userEnteredValue', rows: [{ values: [text(KEY), text(key)] }] } }]);
}
