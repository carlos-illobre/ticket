# Lector de tickets

App web que lee la foto de un ticket de supermercado con Gemini, lo guarda en una Google Sheet de tu Drive y muestra en qué se va la plata: gasto por mes, productos más comprados, variación de precios, productos y comercios.

**https://carlos-illobre.github.io/ticket/**

## Uso

1. Entrá con tu cuenta de Google. Sin entrar no se ve nada, y cada cuenta ve solo su propia planilla.
2. Conseguí una API key gratis en [Google AI Studio](https://aistudio.google.com/apikey) y pegala en **Ajustes** (la rueda de arriba).
3. Sacá una foto del ticket o elegí una imagen. Si es largo, usá varias fotos de arriba hacia abajo.
4. Tocá **Leer ticket**.

### Instalarla en el celular

En Android, con Chrome: menú **⋮ → Agregar a la pantalla principal → Instalar**. En iPhone, con Safari: **Compartir → Agregar a inicio**. Necesita conexión. Cuando se publica una versión nueva, la app avisa y se recarga con un toque.

## Cómo funciona

- Es HTML, CSS y JavaScript estático: sin servidor, dependencias ni compilación.
- El navegador llama directamente a la API con el modelo `gemini-3.5-flash-lite` (constante `MODEL` en `js/gemini.js`).
- La API key se guarda en la planilla «Ajustes» del Drive de la cuenta, en la misma carpeta que las demás; el navegador la tiene solo en memoria. Quien pueda ver esa planilla o la carpeta ve la key: para compartir los gastos, compartí solo «Gastos». No la escribas nunca en el código: el repositorio es público.
- En la capa gratuita, Google puede usar las imágenes y las respuestas para mejorar sus productos.
- El estilo sale de `kit/` (letras, colores, modo oscuro y componentes, copiado de la skill pancake-mockup); lo propio de la app está en `styles.css`.
- Los tickets se guardan en la planilla «Tickets», dentro de la carpeta «Lector de tickets» del Drive de la cuenta con la que se entra. La carpeta se puede renombrar o mover; las planillas, renombrar (si se mueven, la app las vuelve a poner en la carpeta). Tiene dos hojas, **Tickets** y **Artículos**. Se puede editar a mano, sumar columnas y reordenarlas, pero no cambiar los títulos de las que trae.
- Los gastos del mes van en otra planilla, «Gastos», en la misma carpeta: una fila por mes y una columna por importe. Un servicio con varios importes usa una columna para cada uno, titulada `Metrogas · Depto 1`. Las columnas se pueden reordenar en la planilla. «Supermercado» y «Total» los calcula la app. Las hojas `Servicios` (cómo se paga cada columna, si suma, qué día vence, su reintegro habitual, si es una tarjeta, qué día cierra, y el grupo de los servicios que se muestran en una misma columna) y `Pagos` (vencimientos, pagos, descuentos y con qué se pagó cada mes; en la grilla va el importe ya descontado) tienen que conservar el orden de sus columnas.
- Las inversiones van en la planilla «Inversiones», en la misma carpeta: lo que hay en cada cuenta, los movimientos, los precios cargados a mano y los cierres. Cómo se carga y se actualiza: **[docs/inversiones.md](docs/inversiones.md)**.
- El **Diario** arma un asiento por cada ticket, gasto y movimiento de inversiones, en pesos y por partida doble. No se guarda aparte: sale de las otras planillas. Lo que no tiene anotado con qué se pagó va a «Sin identificar».
- El ticket digital de Carrefour se puede cargar solo desde el email: [cómo](docs/facturas-por-email.md#tickets-de-carrefour).
- Todo ticket nuevo y todo gasto que se marca como pagado piden el medio de pago. En los tickets queda en la columna `Pago`.
- El permiso que se pide (`drive.file`) alcanza solo a los archivos que creó la app, no al resto del Drive.
- Las fotos no se guardan: quedan en memoria hasta pasar a otro ticket. En el celular se pueden compartir a otra aplicación, por ejemplo para revisar la lectura.

## Instalación

Para entrar hace falta un ID de cliente de Google en `js/config.js`. El paso a paso está en **[docs/google-cloud.md](docs/google-cloud.md)**.

Para que las facturas de servicios se carguen solas desde el email: **[docs/facturas-por-email.md](docs/facturas-por-email.md)**.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Se activa una sola vez en **Settings → Pages → Deploy from a branch → `main` / `(root)`**. Después, cada push a `main` se publica solo.

## Probar en local

```sh
python3 -m http.server 8000
```

Y abrí http://localhost:8000 (para entrar con Google, sumá `http://localhost` y `http://localhost:8000` a los orígenes del cliente).

Las pruebas de los indicadores: `node --test tests/*.mjs`.
