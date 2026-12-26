// Copia una sola vez, a la hoja «Correo» de «Gastos», los avisos viejos de compras,
// ventas y vencimientos. Con eso la app calcula cuánto costó cada inversión.
// Se corre en la cuenta donde llegaron los avisos. No modifica ningún email.
// Instalación: docs/inversiones.md

const PLANILLA = 'PEGAR_ACA_EL_ID_DE_LA_PLANILLA';

const BUSQUEDA = '(from:no-reply@fiwind.io subject:(compraste OR vendiste OR "pago de")) OR (from:accountactivity@bullmarketbrokers.com subject:operaciones)';
const LARGO = 6000;
const LIMITE = 5 * 60 * 1000; // Google corta a los seis minutos

/** Ejecutar a mano. Si avisa que faltan, ejecutarla otra vez: sigue donde quedó. */
function traerHistorial() {
  const inicio = Date.now();
  const hoja = SpreadsheetApp.openById(PLANILLA).getSheetByName('Correo');
  const conocidos = new Set(hoja.getRange(1, 1, hoja.getLastRow(), 1).getValues().map(([id]) => String(id).replace(/^'/, '')));
  let nuevos = 0;
  for (let desde = 0; ; desde += 50) {
    const hilos = GmailApp.search(BUSQUEDA, desde, 50);
    if (!hilos.length) break;
    const filas = GmailApp.getMessagesForThreads(hilos).flat()
      .filter((mensaje) => !conocidos.has(mensaje.getId()) && /fiwind\.io|bullmarketbrokers\.com/.test(mensaje.getFrom()))
      .map((mensaje) => [
        mensaje.getId(),
        Utilities.formatDate(mensaje.getDate(), 'America/Argentina/Buenos_Aires', 'yyyy-MM-dd'),
        mensaje.getFrom(), mensaje.getSubject(), texto(mensaje.getBody()), '',
      ].map((valor) => (valor ? `'${valor}` : '')));
    if (filas.length) hoja.getRange(hoja.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
    nuevos += filas.length;
    if (Date.now() - inicio > LIMITE) {
      console.log(`${nuevos} avisos copiados. Todavía faltan: ejecutá traerHistorial otra vez.`);
      return;
    }
  }
  console.log(`${nuevos} avisos copiados. Listo: ya podés borrar este proyecto.`);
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
