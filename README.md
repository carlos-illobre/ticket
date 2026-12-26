# Lector de tickets

App web que lee la foto de un ticket de supermercado con Gemini, lo guarda en una Google Sheet de tu Drive y muestra en qué se va la plata: gasto por mes, productos más comprados, variación de precios, rubros y comercios.

**https://carlos-illobre.github.io/ticket/**

## Uso

1. Entrá con tu cuenta de Google. Sin entrar no se ve nada, y cada cuenta ve solo su propia planilla.
2. Conseguí una API key gratis en [Google AI Studio](https://aistudio.google.com/apikey) y pegala en **Ajustes** (la rueda de arriba).
3. Sacá una foto del ticket o elegí una imagen. Si es largo, usá varias fotos de arriba hacia abajo.
4. Tocá **Leer ticket**.

## Cómo funciona

- Es HTML, CSS y JavaScript estático: sin servidor, dependencias ni compilación.
- El navegador llama directamente a la API con el modelo `gemini-3.5-flash-lite` (constante `MODEL` en `js/gemini.js`).
- La API key se guarda en el `localStorage` del navegador, una por cuenta. No la escribas nunca en el código: el repositorio es público.
- En la capa gratuita, Google puede usar las imágenes y las respuestas para mejorar sus productos.
- El estilo sale de `kit/` (letras, colores, modo oscuro y componentes, copiado de la skill pancake-mockup); lo propio de la app está en `styles.css`.
- Los tickets se guardan en la planilla «Lector de tickets», en el Drive de la cuenta con la que se entra. Tiene dos hojas, **Tickets** y **Artículos**. Se puede editar a mano, sumar columnas y reordenarlas, pero no cambiar los títulos de las que trae.
- El permiso que se pide (`drive.file`) alcanza solo a los archivos que creó la app, no al resto del Drive.
- Las fotos no se guardan: se descartan al guardar el ticket.

## Acceso con Google (una sola vez)

Para entrar hace falta un ID de cliente de OAuth en `js/config.js`.

1. En [Google Cloud](https://console.cloud.google.com/projectcreate) creá un proyecto.
2. Activá la [API de Google Sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) y la [API de Google Drive](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. En [Google Auth Platform](https://console.cloud.google.com/auth/overview) completá los datos de la app, con público **External**. En **Audience**, tocá **Publish app**.
4. En [Clients](https://console.cloud.google.com/auth/clients) creá un cliente de tipo **Web application**, con `https://carlos-illobre.github.io` en **Authorized JavaScript origins**.
5. Copiá el **Client ID** en `js/config.js`. Es público; el *client secret* no se usa.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Se activa una sola vez en **Settings → Pages → Deploy from a branch → `main` / `(root)`**. Después, cada push a `main` se publica solo.

## Probar en local

```sh
python3 -m http.server 8000
```

Y abrí http://localhost:8000 (para entrar con Google, sumá `http://localhost` y `http://localhost:8000` a los orígenes del cliente).

Las pruebas de los indicadores: `node --test tests/*.mjs`.
