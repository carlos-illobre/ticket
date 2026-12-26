# Inversiones

## 1. Cargar lo que hay hoy

En **Inversiones → Cargar cuenta**, una vez por cuenta: cada activo y su cantidad, como los muestra hoy su aplicación. Los bonos y las letras van en nominales; la plata sin invertir, como `ARS` o `USD`; los préstamos, con el tipo **Deuda**. El costo es opcional. Los precios los busca la app.

Hyperliquid no se carga: se consulta con la dirección pública. Nunca pongas una clave privada ni una frase de recuperación.

## 2. Que se actualice sola

Hace falta la cuenta aparte y el script de [facturas por email](facturas-por-email.md), que no cambian. En el Gmail principal se agregan dos filtros, los dos con **Forward it to** la cuenta aparte:

| | From | Subject |
|---|---|---|
| Operaciones | `no-reply@fiwind.io OR accountactivity@bullmarketbrokers.com` | `compraste OR vendiste OR recibiste OR enviaste OR pagaste OR "pago de" OR "ganancias mensuales" OR devolución OR operaciones` |
| Depósitos y retiros | `binance.com OR nexo.com OR backpack.exchange OR noreply@bullmarketbrokers.com` | `"Deposit Confirmed" OR "Withdrawal Successful" OR "Top-up received" OR "Ingreso de dinero"` |

El asunto importa: así no se reenvían avisos de inicio de sesión, códigos de acceso ni pedidos de confirmación.

Cada aviso posterior a la carga actualiza la cuenta. Los anteriores solo sirven para calcular costos y ventas. Binance y Nexo no avisan las compras y ventas ni los intereses: cada tanto hay que tocar **Actualizar**.

## 3. Traer las compras viejas (una vez)

Sirve para saber cuánto costó cada cosa. Con la cuenta donde llegaron los avisos:

1. [script.google.com](https://script.google.com) → **Nuevo proyecto**. Pegá [`apps-script/historial.gs`](../apps-script/historial.gs).
2. Reemplazá `PEGAR_ACA_EL_ID_DE_LA_PLANILLA` por el ID de la planilla **Gastos** y guardá.
3. Elegí **traerHistorial** y tocá **Ejecutar**. Si dice que faltan, ejecutala otra vez.
4. Abrí **Inversiones** en la app: los suma.
5. Borrá el proyecto y sacale el permiso en [las conexiones de tu cuenta](https://myaccount.google.com/connections). Google solo ofrece un permiso amplio sobre el correo; el script busca únicamente compras, ventas y pagos de esas dos empresas.

## El informe

**Inversiones → Informe** muestra las tenencias, el resultado de las ventas por tipo, las rentas cobradas y el detalle. Se imprime, se guarda como PDF o se baja como CSV.

- El **31/12**, al abrir la sección, guarda sola el cierre con los precios de ese momento. También se puede guardar a mano cualquier día.
- El costo es el promedio de las compras de cada activo entre todas las cuentas. Los traspasos no cambian nada.
- Cambiar una cripto por otra cuenta como venta de la primera, al valor de ese día.
- Una venta sin compra conocida se marca y no entra en los resultados.
- Los pesos se calculan con el dólar MEP de cada día. El criterio fiscal lo define el contador.

## De dónde salen los precios

Dólar: [DolarApi](https://dolarapi.com) y [ArgentinaDatos](https://argentinadatos.com). Bonos, letras, acciones y CEDEAR: [data912](https://data912.com). Cripto: Binance. Se piden listas completas, sin decir qué hay en la cuenta; la excepción es el precio de un día pasado de una cripto, que se pide por su nombre. Lo que no tenga cotización se carga a mano.
