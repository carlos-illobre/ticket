// Copia a la planilla «Gastos» el texto de los emails que llegan a esta cuenta.
// No interpreta nada: los importes y vencimientos los lee la app. Por eso, para
// sumar una empresa nueva no hace falta volver a instalar este script.
// Instalación: docs/facturas-por-email.md

const PLANILLA = 'PEGAR_ACA_EL_ID_DE_LA_PLANILLA';

const DIAS = 15; // cuánto para atrás mira en cada pasada
const LARGO = 6000; // caracteres de texto que guarda por email

/** Ejecutar una sola vez, a mano: pide los permisos, deja el temporizador y hace la primera pasada. */
function instalar() {
  ScriptApp.getProjectTriggers().forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('revisar').timeBased().everyHours(1).create();
  revisar();
}

/** La corre el temporizador, una vez por hora. */
function revisar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // ya hay otra pasada en curso
  try {
    const hoja = SpreadsheetApp.openById(PLANILLA).getSheetByName('Correo');
    if (!hoja) throw new Error('La planilla no tiene la hoja «Correo». Abrí la sección Gastos de la app y volvé a probar.');
    const conocidos = new Set(hoja.getRange(1, 1, hoja.getLastRow(), 1).getValues().map(([id]) => String(id).replace(/^'/, '')));
    const filas = GmailApp.search(`newer_than:${DIAS}d`, 0, 200)
      .flatMap((hilo) => hilo.getMessages())
      .filter((mensaje) => !conocidos.has(mensaje.getId()))
      .sort((a, b) => a.getDate() - b.getDate())
      .map((mensaje) => ({ mensaje, contenido: contenido(mensaje) }))
      .filter((uno) => uno.contenido !== null)
      .map(({ mensaje, contenido: copia }) => [
        mensaje.getId(),
        Utilities.formatDate(mensaje.getDate(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd'),
        mensaje.getFrom(), mensaje.getSubject(), copia, '',
      ].map(comoTexto));
    if (filas.length) hoja.getRange(hoja.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
    console.log(`${filas.length} emails nuevos`);
  } finally {
    lock.releaseLock();
  }
}

/** Lo que se guarda de un email: su texto o, si es un ticket de Carrefour, el PDF. null: todavía no se pudo bajar. */
function contenido(mensaje) {
  if (!/contactocarrefour\.com\.ar/i.test(mensaje.getFrom())) return texto(mensaje.getBody());
  // El ticket no viene en el email, sino en su primer enlace, que al tiempo deja de andar.
  const enlace = /href="(https:\/\/m\.contactocarrefour\.com\.ar\/x\/c\/[^"]+)"[^>]*>\s*<img/i.exec(mensaje.getBody());
  if (enlace) {
    try {
      const respuesta = UrlFetchApp.fetch(enlace[1].replace(/&amp;/g, '&'), { muteHttpExceptions: true });
      const bytes = respuesta.getContent();
      const archivo = `PDF ${Utilities.base64Encode(bytes)}`;
      if (respuesta.getResponseCode() === 200 && bytes[0] === 37 && bytes[1] === 80 && archivo.length < 49000) return archivo; // «%P»
    } catch (error) {
      console.warn(`No se pudo bajar un ticket: ${error.message}`);
    }
  }
  // Durante dos días se vuelve a probar en cada pasada; después se avisa en la app.
  return Date.now() - mensaje.getDate().getTime() < 2 * 86400000 ? null : 'No se pudo bajar el ticket.';
}

/** El apóstrofo hace que la planilla no interprete nada como fórmula, diga lo que diga el email. */
function comoTexto(valor) {
  return valor ? `'${valor}` : '';
}

function texto(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(style|script|title)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/(&nbsp;|\s)+/g, ' ')
    .trim()
    .slice(0, LARGO);
}
