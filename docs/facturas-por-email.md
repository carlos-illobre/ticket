# Cargar las facturas desde el email

Las facturas se reenvían a una cuenta de Gmail aparte, y desde ahí un script copia su texto a la planilla «Gastos». La app lo lee y carga el importe y el vencimiento. Ni la app ni el script ven el correo principal.

```
tu Gmail ──filtro──▶ cuenta aparte ──script, al tocar Actualizar──▶ planilla «Gastos» ──▶ la app
```

## 1. Reenviar solo las facturas

En el Gmail principal, desde una computadora:

1. **Settings → Forwarding and POP/IMAP → Add a forwarding address**: agregá la cuenta aparte y confirmala desde el email que le llega. Tiene que quedar marcado **Disable forwarding**: lo que se reenvía lo deciden los filtros.
2. **Filters and Blocked Addresses → Create a new filter**: en **From**, los dominios de las empresas separados por `OR`. Marcá **Forward it to** y **Never send it to Spam**.

## 2. Compartir la planilla

1. En la app, entrá una vez a **Gastos**: crea las hojas `Correo` y `Cuentas`.
2. Tocá **Servicios → Abrir planilla**.
3. En la planilla, **Compartir** → la cuenta aparte, como **Editor**.
4. Copiá el ID de la planilla: es la parte de la dirección entre `/d/` y `/edit`.

## 3. Instalar el script

Todo esto, **con la cuenta aparte** (por ejemplo, en una ventana de incógnito):

1. Entrá a [script.google.com](https://script.google.com) → **Nuevo proyecto**.
2. Borrá lo que trae y pegá el contenido de [`apps-script/facturas.gs`](../apps-script/facturas.gs).
3. Reemplazá `PEGAR_ACA_EL_ID_DE_LA_PLANILLA` por el ID, sin sacar las comillas, y guardá.
4. Arriba, elegí la función **instalar** y tocá **Ejecutar**.
5. Aceptá los permisos. Google avisa que la app no está verificada, porque es un script propio: **Configuración avanzada → Ir a … (no seguro)**. El permiso es sobre el correo de la cuenta aparte.
6. Abajo tiene que decir cuántos emails nuevos encontró.

### Conectarlo con el botón Actualizar

El script no revisa nada solo: lo hace cuando tocás **Actualizar** en la app.

1. Arriba a la derecha, **Implementar → Nueva implementación**. En la rueda, elegí **Aplicación web**.
2. **Ejecutar como**: yo. **Quién tiene acceso**: cualquier persona. Tocá **Implementar**.
3. Abrí la dirección que te da, la que termina en `/exec`. Tiene que decir «Listo». Con eso la app ya sabe cómo llamarlo.

«Cualquier persona» hace falta porque la app lo llama sin la sesión de esa cuenta. Quien no tenga la clave, que queda en la hoja `Conexión` de la planilla, no puede hacer que revise nada; y el script nunca devuelve el contenido de los emails, solo cuántos copió.

Si más adelante cambiás el código: **Implementar → Gestionar implementaciones → lápiz → Versión: Nueva → Implementar**. La dirección sigue siendo la misma.

## 4. Decir de quién es cada factura

La primera vez que llega una factura de un número de cliente, la app pregunta en **Gastos** a qué columna va. Con **No la pago** se ignoran las de ese número y las demás de esa dirección. Se puede cambiar en la hoja `Cuentas`.

## Qué hace la app con cada email

- **Factura reconocida:** carga el importe y el vencimiento, en el mes en que vence. Si la misma factura llega en varios avisos, se carga una sola vez.
- **Ya había otro importe:** no lo pisa, pregunta.
- **Una empresa conocida, con otro formato:** avisa que no la pudo leer. No adivina.
- **Una empresa sin lector:** queda en la hoja `Correo` hasta que haya uno.
- **No llegó la de este mes:** avisa tres días antes del vencimiento esperado.

| Empresa | Qué carga |
|---|---|
| AySA, Edesur, Iplan, MetroGAS, OSDE, Personal | Importe y vencimiento, por cuenta |
| Mercado Pago (tarjeta) | Primero el total en pesos del resumen; al debitarse, el definitivo, con los dólares convertidos |
| Ualá (tarjeta) | Total en pesos y vencimiento. Los dólares no |
| Claro, AGIP (ABL) | Solo el vencimiento: el email no dice el importe |

Los lectores están en [`js/mail.js`](../js/mail.js). Para sumar otra empresa se agrega ahí: el script no cambia.

## Tickets de Carrefour

Carrefour manda el ticket digital como un enlace a un PDF, que al tiempo deja de andar. El script lo baja al tocar **Actualizar** y la app lo lee, sin IA: aparece en **Supermercado** y solo falta decir con qué se pagó.

- Filtro en el Gmail principal: en **From**, `contactocarrefour.com.ar`; en **Subject**, `"ticket digital"`; y **Forward it to** la cuenta aparte.
- Si el script se instaló antes de esto, hay que reemplazarlo por el actual y volver a ejecutar **instalar**: pide un permiso más, para conectarse a un servicio externo. Después hay que publicar una versión nueva, como se explica arriba.
- Si los productos y descuentos no suman el total del ticket, no lo carga y avisa.
- Los productos se nombran como en el ticket, salvo que ya haya uno guardado con el mismo código de barras.

## Si algo falla

| Qué pasa | Qué hacer |
|---|---|
| «La planilla no tiene la hoja Correo» | Entrá una vez a **Gastos** en la app y volvé a ejecutar `instalar` |
| «You do not have permission» o «No tienes permiso» | Falta compartir la planilla con la cuenta aparte como **Editor** |
| Encuentra 0 emails | Fijate si llegaron a la cuenta aparte: la primera vez, el script mira los últimos 15 días; después, desde la última revisión |
| Dejó de cargar | En script.google.com, **Ejecuciones** muestra el error de cada revisión |
| «No pude hablar con el script» | Revisá la implementación: **Aplicación web**, ejecutar como vos y acceso para cualquier persona |
