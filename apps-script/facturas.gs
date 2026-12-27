// Copia a la planilla «Gastos» el texto de los emails que llegan a esta cuenta.
// No interpreta nada: los importes y vencimientos los lee la app. Por eso, para
// sumar una empresa nueva no hace falta volver a instalar este script.
// Instalación: docs/facturas-por-email.md

const PLANILLA = 'PEGAR_ACA_EL_ID_DE_LA_PLANILLA';

const DIAS = 15; // cuánto para atrás mira la primera vez
const LARGO = 6000; // caracteres de texto que guarda por email

/** Ejecutar una vez, a mano: pide los permisos y hace la primera revisión. Después solo revisa cuando lo pide la app. */
function instalar() {
  // Las versiones anteriores dejaban un temporizador.
  ScriptApp.getProjectTriggers().forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  console.log(`${revisar()} emails nuevos`);
}

/** Al abrir la dirección de la implementación: se la pasa a la app, por la planilla. No muestra ningún dato. */
function doGet() {
  try {
    const propiedades = PropertiesService.getScriptProperties();
    const clave = propiedades.getProperty('clave') || Utilities.getUuid() + Utilities.getUuid();
    propiedades.setProperty('clave', clave);
    const planilla = SpreadsheetApp.openById(PLANILLA);
    const hoja = planilla.getSheetByName('Conexión') || planilla.insertSheet('Conexión');
    hoja.getRange(1, 1, 3, 2).setValues([['Dato', 'Valor'], ['Dirección', ScriptApp.getService().getUrl()], ['Clave', clave]]);
    return ContentService.createTextOutput('Listo: ya podés usar el botón Actualizar de la app.');
  } catch (error) {
    return ContentService.createTextOutput(`Falta algo: ${error.message}`);
  }
}

/** La llama el botón «Actualizar» de la app, con la clave que quedó en la planilla. */
function doPost(pedido) {
  const responder = (datos) => ContentService.createTextOutput(JSON.stringify(datos)).setMimeType(ContentService.MimeType.JSON);
  try {
    const clave = PropertiesService.getScriptProperties().getProperty('clave');
    if (!clave || JSON.parse(pedido.postData.contents).clave !== clave) return responder({ error: 'La clave no coincide. Volvé a abrir la dirección del script.' });
    return responder({ nuevos: revisar() });
  } catch (error) {
    return responder({ error: error.message });
  }
}

/** Copia los emails que llegaron desde la última vez. Devuelve cuántos. */
function revisar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Ya hay otra revisión en curso. Probá en un minuto.');
  try {
    const hoja = SpreadsheetApp.openById(PLANILLA).getSheetByName('Correo');
    if (!hoja) throw new Error('La planilla no tiene la hoja «Correo». Abrí la sección Gastos de la app y volvé a probar.');
    const conocidos = new Set(hoja.getRange(1, 1, hoja.getLastRow(), 1).getValues().map(([id]) => String(id).replace(/^'/, '')));
    // Se mira desde tres días antes de la última vez, por si algo había quedado sin bajar.
    const propiedades = PropertiesService.getScriptProperties();
    const ahora = Date.now();
    const ultima = Number(propiedades.getProperty('ultima'));
    const desde = Math.floor((ultima ? ultima - 3 * 86400000 : ahora - DIAS * 86400000) / 1000);
    const hilos = [];
    for (let tanda; !tanda || tanda.length === 100;) {
      tanda = GmailApp.search(`after:${desde}`, hilos.length, 100);
      hilos.push(...tanda);
    }
    const filas = hilos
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
    propiedades.setProperty('ultima', String(ahora));
    return filas.length;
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
  // Durante dos días se vuelve a probar cada vez; después se avisa en la app.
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
