# Lector de tickets

App web que lee la foto de un ticket de supermercado con Gemini y muestra todo su contenido en grillas.

**https://carlos-illobre.github.io/ticket/**

## Uso

1. Conseguí una API key gratis en [Google AI Studio](https://aistudio.google.com/apikey) y pegala en **Ajustes** (la rueda de arriba).
2. Sacá una foto del ticket o elegí una imagen. Si es largo, usá varias fotos de arriba hacia abajo.
3. Tocá **Leer ticket**.

## Cómo funciona

- Es HTML, CSS y JavaScript estático: sin servidor, dependencias ni compilación.
- El navegador llama directamente a la API con el modelo `gemini-3.5-flash-lite` (constante `MODEL` en `app.js`).
- La API key se guarda en el `localStorage` del navegador. No la escribas nunca en el código: el repositorio es público.
- En la capa gratuita, Google puede usar las imágenes y las respuestas para mejorar sus productos.
- El estilo sale de `kit/` (letras, colores, modo oscuro y componentes, copiado de la skill pancake-mockup); lo propio de la app está en `styles.css`.
- Los tickets leídos no se guardan: al recargar la página se pierden.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Se activa una sola vez en **Settings → Pages → Deploy from a branch → `main` / `(root)`**. Después, cada push a `main` se publica solo.

## Probar en local

```sh
python3 -m http.server 8000
```

Y abrí http://localhost:8000.
