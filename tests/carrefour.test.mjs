import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { isCarrefour, pdfText, readCarrefour } from '../js/carrefour.js';

const LINES = ['999 SUCURSAL', 'CALLE FALSA 123', '', 'FACTURA B (Cod.006)', '------', 'P.V. Nro.:01234                    Nro T. 00005678', 'Fecha 03/02/27                       Hora 10:11:12', 'Caja 0001                    Cajero/a: Nadie', '------',
  'Almacen', 'ARROZ DE PRUEBA X 1 KG', '2 x 1000,00 (21.00%)                       2000.00', '7790000000001', 'FIDEOS DE PRUEBA', '1 x 500,50 (21.00%)-[10.00%]             500.50', '2do50%-PRUEBA                        -100.50', '7790000000002',
  'Frutas Y Verduras', 'TOMATE X KG', '0,455 x 2000,00 (10.50%)                       910.00', '2000000000003', '------', 'SUBTOTAL SIN DESCUENTOS                $ 3410,50', '------', 'DESCUENTOS', '2do50%-PRUEBA                    -100.50', 'AHORRO                                $ 100.50', '======',
  'TOTAL                    $       3310.00', '======', 'IVA Contenido                            500.00', 'Pago EFECTIVO                     $ 3310,00'];
const hex = (line) => `<${[...line.replaceAll(' ', '\u00a0').replaceAll('-', '\u00ad')].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('')}> Tj`;
const pack = (lines) => {
  const content = lines.map((line) => (/^\d+$/.test(line) ? `(${line}) Tj` : line && hex(line))).join('\n0 -12 Td\n');
  return `PDF ${Buffer.concat([Buffer.from('%PDF-1.4\n4 0 obj\n<</Filter /FlateDecode>>\nstream\n'), deflateSync(Buffer.from(content, 'latin1')), Buffer.from('\nendstream\nendobj\n')]).toString('base64')}`;
};

test('Carrefour: del PDF al ticket', async () => {
  const text = await pdfText(pack(LINES));
  const ticket = readCarrefour(text, [{ codigo: '7790000000001', producto: 'Arroz Prueba 1 kg', categoria: 'Almacén' }]);
  assert.deepEqual([ticket.fecha_iso, ticket.hora, ticket.numero_comprobante, ticket.total, ticket.direccion], ['2027-02-03', '10:11', '01234-00005678', 3310, 'CALLE FALSA 123']);
  assert.deepEqual(ticket.articulos.map(({ codigo, producto, categoria, cantidad, unidad, importe }) => [codigo, producto, categoria, cantidad, unidad, importe]), [
    ['7790000000001', 'Arroz Prueba 1 kg', 'Almacén', 2, 'un', 2000], ['7790000000002', 'Fideos de prueba', 'Almacen', 1, 'un', 500.5], ['2000000000003', 'Tomate x kg', 'Frutas y verduras', 0.455, 'kg', 910]]);
  assert.deepEqual(ticket.descuentos, [{ descripcion: '2do50%-PRUEBA', importe: -100.5 }]);
  assert.deepEqual(ticket.pagos, [{ descripcion: 'EFECTIVO', importe: 3310 }]);
});

test('Carrefour: si no suma el total o cambia el formato, no se carga', async () => {
  assert.equal(readCarrefour(await pdfText(pack(LINES.map((line) => line.replace('2000.00', '2100.00'))))), null);
  assert.equal(readCarrefour(await pdfText(pack(LINES.filter((line) => !line.startsWith('Fecha'))))), null);
  assert.equal(readCarrefour(await pdfText('No se pudo bajar el ticket.')), null);
  assert.ok(isCarrefour({ from: 'Carrefour Ticket Digital <atencion_clientes@m.contactocarrefour.com.ar>' }));
  assert.ok(!isCarrefour({ from: 'Ofertas <x@experiencia.carrefour.com.ar>' }));
});
