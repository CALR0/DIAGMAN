# Envío masivo de manifiestos — RNDC (extensión de Chrome)

Extensión para **enviar una lista de manifiestos al ministerio** (RNDC / Silogtran)
en lote y exportar los resultados. Reutiliza la misma lógica de verificación/envío
del proyecto **elogia-tickets** (`lib/ministerio.ts`), portada a JavaScript puro.

Por cada manifiesto muestra su **Estado**:

- **COMPLETADO** — ya tenía radicado en el RNDC, o el envío ingresó con éxito.
- **PENDIENTE** — presentó un error en algún apartado, no se encontró, o falló técnicamente.

Los resultados se pueden **exportar a CSV o JSON**, o **copiar la tabla** (se pega en
Excel/Sheets).

---

## Instalar (modo desarrollador)

1. Abre Chrome y entra a `chrome://extensions`.
2. Activa el **Modo de desarrollador** (arriba a la derecha).
3. Clic en **Cargar extensión sin empaquetar** (*Load unpacked*) y selecciona esta
   carpeta (`Extension_MANRNDC`).
4. Aparece el ícono en la barra. Al hacer **clic** se abre un **popup funcional
   compacto** (no abre pestañas): ahí puedes configurar, pegar la lista, procesar,
   ver el resultado (Manifiesto · Estado · Detalle) y copiar/exportar.
   - El botón **⤢ Abrir en ventana** abre la misma vista en una ventana propia,
     resizable, que **no se cierra** al cambiar de foco (recomendado para lotes
     grandes, ya que el popup sí se cierra al perder el foco).

> Funciona en cualquier Chrome/Edge (Chromium). No necesita servidor.

---

## Configurar (una vez)

Al abrirla, ve a **⚙ Configuración** y completa:

| Campo | Qué es |
|---|---|
| **Usuario / Clave RNDC** | Credenciales del webservice del RNDC (cuenta de servicio). |
| **NIT transportadora** | NIT de la empresa (viene con el default de Elogia). |
| **Base (Silogtran)** | Base de datos de Silogtran (default `bd_construproyec`). |
| **URL webservice RNDC** / **Endpoint Silogtran** | Vienen con los valores por defecto; normalmente no se tocan. |
| **Concurrencia** | Cuántos manifiestos se procesan en paralelo (1–8). |
| **Timeout** | Segundos máximos por manifiesto. |
| **Verificar radicado en el RNDC** | Si está activo, primero consulta si ya está radicado (y lo marca COMPLETADO sin reenviar). Si lo apagas, va directo al envío ("solo enviar"), sin credenciales. |

La configuración se guarda **solo en tu navegador** (`chrome.storage.local`). Las
credenciales **no se comparten ni salen de tu equipo**, y **no están escritas en el
código** (por eso es seguro compartir/subir esta carpeta a un repo).

> Si cambias las URLs por hosts distintos a los del `manifest.json`, tendrás que
> agregar esos hosts a `host_permissions` en el manifest.

---

## Usar

1. Pega los manifiestos en el cuadro de texto — separados por **coma, espacio, tab o
   salto de línea**, como sea. Se ignoran duplicados y todo lo que no sea número.
2. (Opcional) **Modo prueba**: simula resultados sin enviar nada, para ver cómo se
   comporta la interfaz y la exportación.
3. Clic en **Procesar**. En modo real pide **confirmación** (es un envío formal).
4. La tabla se llena en vivo (Manifiesto · Estado · Detalle) con contadores de
   Total / Completados / Pendientes.
5. Exporta con **CSV**, **JSON** o **Copiar tabla**. La casilla *Ver solo pendientes*
   filtra los que hay que revisar.

---

## ⚠️ Importante

- **Hace envíos reales al ministerio** (salvo en Modo prueba). Enviar es un **acto
  formal**, no una consulta. Revisa la lista antes de procesar.
- El **Detalle** de un PENDIENTE trae el mensaje del apartado que falló (ej.
  `Remesa (55501): MAN275: El adquirente no se encuentra registrado`), útil para
  corregir y reintentar.
- Si activas *Verificar radicado* pero faltan las credenciales del RNDC, la
  herramienta te avisa. Sin credenciales puedes usar el modo **solo enviar**
  (apaga esa casilla).

---

## Estructura

```
Extension_MANRNDC/
├── manifest.json     MV3 + host_permissions (RNDC y Silogtran). El popup es app.html.
├── app.html/.css     interfaz (compacta como popup; más ancha con ?full=1)
├── app.js            UI: modo popup/ventana, parseo, pool, tabla, exportación
├── ministerio.js     lógica portada de lib/ministerio.ts (RNDC + Silogtran)
└── icons/            16 / 48 / 128
```

El **popup** carga `app.html` en modo compacto (incluye la columna Detalle). El
botón **⤢ Abrir en ventana** abre `app.html?full=1`, la misma vista en una ventana
propia y resizable.
