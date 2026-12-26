# Configurar Google Cloud

La app guarda los tickets en el Drive de cada persona. Para que Google la deje pedir ese permiso hay que registrarla una sola vez. Es gratis y no hace falta cargar una tarjeta.

Al terminar vas a tener un **Client ID**, que va en [`js/config.js`](../js/config.js).

> Si copiaste este repositorio, reemplazá `https://carlos-illobre.github.io` por la dirección de tu propia página.

## 1. Crear el proyecto

1. Entrá a [Crear proyecto](https://console.cloud.google.com/projectcreate) con tu cuenta de Google.
2. Ponele un nombre, por ejemplo `lector-de-tickets`, y tocá **Create**.
3. Fijate de que quede elegido en el selector de arriba. Los pasos que siguen van todos en ese proyecto.

## 2. Activar las dos API

Abrí cada una y tocá **Enable**. Cuando está lista dice **API Enabled**.

| API | Para qué la usa la app |
|---|---|
| [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com) | Leer y escribir adentro de la planilla |
| [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) | Crear la carpeta y la planilla, encontrarlas y saber con qué cuenta se entró |

## 3. Registrar la app

1. Abrí [Google Auth Platform](https://console.cloud.google.com/auth/overview) y tocá **Get started**.
2. Completá el nombre de la app y un correo de soporte.
3. En **Audience** elegí **External**.
4. Dejá un correo de contacto, aceptá las condiciones y tocá **Create**.
5. En [Audience](https://console.cloud.google.com/auth/audience) tocá **Publish app**. Si queda en *Testing*, solo entran las cuentas que agregues a mano y el permiso vence a los siete días.

El permiso que pide la app, `drive.file`, está entre los que Google considera no sensibles.

## 4. Crear el Client ID

1. En [Clients](https://console.cloud.google.com/auth/clients) tocá **Create client**.
2. En **Application type** elegí **Web application**.
3. En **Authorized JavaScript origins** tocá **Add URI** y poné la dirección **sin** `/ticket` ni barra al final:

   ```
   https://carlos-illobre.github.io
   ```

4. Dejá vacía **Authorized redirect URIs**, que es otra lista, más abajo. La app no la usa.
5. Tocá **Create** y copiá el **Client ID**, que termina en `.apps.googleusercontent.com`.

Los cambios en un cliente pueden tardar entre cinco minutos y unas horas en aplicarse.

## 5. Ponerlo en la app

En [`js/config.js`](../js/config.js):

```js
export const GOOGLE_CLIENT_ID = 'tu-id.apps.googleusercontent.com';
```

Al subirlo a `main`, GitHub Pages publica la página sola.

**El Client ID es público**: identifica a la app, no da acceso a nada. **El *client secret* sí es secreto**: la app no lo usa, no lo subas al repositorio.

## 6. Comprobar

1. Abrí la página y tocá **Entrar con Google**.
2. Elegí tu cuenta y aceptá el permiso de Drive.
3. En **Resumen** tiene que decir «Todavía no hay tickets». En tu Drive aparece la carpeta **Lector de tickets** con la planilla **Tickets** adentro.

Para leer tickets falta la API key de Gemini, que cada persona carga en **Ajustes**. Se consigue gratis en [Google AI Studio](https://aistudio.google.com/apikey).

## Si algo falla

| Qué aparece | Qué hacer |
|---|---|
| `no registered origin` o `Error 401: invalid_client` | Falta la dirección en **Authorized JavaScript origins**, o quedó en **Authorized redirect URIs** (paso 4) |
| `origin_mismatch` | La dirección no es exactamente la de la página: revisá `https://`, que no tenga barra al final ni `/ticket` (paso 4) |
| Google dice que la app está en prueba | Falta **Publish app** (paso 3) |
| «Falta activar la API de Google Sheets» o «… Drive» | Activala en el mismo proyecto y esperá unos minutos (paso 2) |
| «Falta el permiso de Drive» | Volvé a entrar y aceptá el permiso que pide Google |
| «El navegador bloqueó la ventana de Google» | Permití las ventanas emergentes para la página |

## Qué puede ver la app

Solamente los archivos que ella misma creó: su carpeta y su planilla. El resto del Drive queda fuera de su alcance. Cada persona puede quitarle el permiso desde [las conexiones de su cuenta](https://myaccount.google.com/connections); sus archivos no se borran.

**No borres el proyecto de Google Cloud ni cambies de Client ID a uno de otro proyecto:** la app dejaría de encontrar las planillas ya creadas, aunque sigan en el Drive de cada persona.
