# InjectContext v0.1.0 — documentación detallada de desarrollo

> Resumen rápido del proyecto en [`README.md`](../README.md). Este documento amplía la arquitectura, el contrato en disco, las decisiones tomadas, la evidencia de los selectores y las pruebas.

Extensión de Chrome (Manifest V3) que **lee tus chats de `chat.deepseek.com` directamente del DOM**, los guarda en la carpeta local que elijas y deja la extensión activada para la Fase 2 (HUD + inyección de contexto).

- 100 % en el navegador: sin backend, sin cuentas, sin telemetría, sin peticiones de red propias.
- Único proveedor: `chat.deepseek.com`.
- Único formato de navegador: Chrome MV3 (no Firefox, no Safari).
- Selección de carpeta con File System Access API (`showDirectoryPicker({ mode: 'readwrite' })`).

> **Estado de esta entrega (Fase 1):** el asistente de 6 pasos, el escaneo del sidebar, la lectura de conversaciones, el guardado en disco, el popup y la activación están implementados y cubiertos por tests unitarios y por una prueba de humo E2E en Chrome real. **El HUD, el cálculo/truncado de contexto, la inyección en el composer y la detección de chats nuevos son Fase 2 y NO están implementados** (solo quedan puntos de extensión y TODOs).

---

## 1. Requisitos

- Node.js 20 o superior (desarrollado con Node 20.19.0 / npm 10.8.2).
- Chrome de escritorio (versión con Manifest V3 y File System Access API).
- Para el E2E opcional: Chrome instalado y el módulo `ws` (ya llega como dependencia transitiva de las herramientas de desarrollo).

## 2. Instalación, compilación y tests

```powershell
npm install        # instala dependencias y ejecuta `wxt prepare`
npm run compile    # TypeScript estricto (tsc --noEmit)
npm test           # tests unitarios (Vitest + happy-dom)
npm run build      # genera la extensión cargable directamente en dist/
npm run test:e2e   # (opcional) prueba de humo en Chrome real; ver sección 11
```

`dist/` es la extensión ya montada: `manifest.json`, `background.js`, `popup.html`, `wizard.html`, `chunks/`, `assets/`, `content-scripts/content.js` e `icons/`. No hay subcarpeta `chrome-mv3` (`outDirTemplate: '.'` en `wxt.config.ts`).

### Cargar en Chrome

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona la carpeta `dist/`.
4. Fija el icono de InjectContext en la barra si quieres ver el badge (`ON` cuando está activa).

Tras cambiar código: `npm run build` y pulsa el botón de recargar de la extensión en `chrome://extensions`.

## 3. Cómo se usa (Fase 1)

### Asistente (se abre en una pestaña, 6 pasos)

| Paso | Qué hace |
| --- | --- |
| 1. Bienvenida | Explica qué hace la Fase 1 y qué queda para la Fase 2. |
| 2. Idioma | Español / English. **Al cambiar el idioma se vuelve a dibujar todo el asistente al instante** (shell, pasos, popup y README de disco). Se persiste en `chrome.storage.local` y, si ya hay carpeta, en `profile.json`. |
| 3. Carpeta de destino | Abre el selector nativo de carpetas. El handle se guarda en IndexedDB (`injectcontext` → `handles` → `dirHandle`). El service worker verifica permisos, crea/valida la estructura y conserva lo que ya exista. Si la carpeta ya estaba conectada, se reutiliza; si el permiso está pendiente o revocado, se pide reconectar. |
| 4. Escanear chats | Pide al content script los encabezados del sidebar de DeepSeek (título, fecha, id). Lista con filtro, selección múltiple, “Seleccionar todo”/“Ninguno” y badges `Nuevo` / `Ya guardado` según el registro. |
| 5. Confirmar y guardar | Cola secuencial: `READ_CHAT_REQUEST` → `SAVE_CHAT_REQUEST` → espera aleatoria de 300–800 ms → siguiente. Muestra progreso, cancelación y, al terminar, guardados / errores / tokens estimados (`≈`). Un error en un chat se registra y **no** aborta la cola; un permiso de carpeta revocado sí detiene el proceso hasta reconectar. |
| 6. Activar | Persiste `active: true` en `settings.json` y `chrome.storage.local`, pone el badge `ON` y cierra la pestaña del asistente. |

Mientras el asistente está abierto, el **stepper** permite volver a pasos anteriores; los pasos futuros quedan deshabilitados y todo el stepper se bloquea durante el guardado.

### Popup

Muestra estado (`Activa` / `Inactiva`), proveedor (`chat.deepseek.com`), número de chats del registro, carpeta conectada (o “Sin carpeta conectada”; con aviso si el permiso está pendiente) y una nota de fase. El botón **Reconfigurar** abre el asistente en una pestaña nueva; al volver a pasar por la carpeta se reutiliza el handle y el registro existente, y los chats ya guardados aparecen como `Ya guardado`.

## 4. Estructura del proyecto

```text
InjectContext/
├─ README.md                     Presentación básica del proyecto
├─ LICENSE                       Licencia MIT
├─ docs/DESARROLLO.md            Este documento (arquitectura, decisiones, pruebas)
├─ wxt.config.ts                 Config de WXT (MV3, permisos, iconos, dist/ plano)
├─ package.json                  Scripts: dev, build, compile, test, test:e2e
├─ tsconfig.json                 TypeScript estricto
├─ vitest.config.ts              Vitest + WxtVitest + happy-dom (URL chat.deepseek.com)
├─ public/icons/{16,48,128}.png  Iconos
├─ src/
│  ├─ entrypoints/
│  │  ├─ background.ts           defineBackground → main()
│  │  ├─ content.ts              defineContentScript → registra el listener de mensajes
│  │  ├─ popup.html
│  │  └─ wizard.html
│  ├─ background/
│  │  ├─ index.ts                Enrutado de mensajes, estado cacheado, badge, init/scan/save/activate
│  │  ├─ fs.ts                   File System Access: handle en IndexedDB, permisos, escritura
│  │  ├─ registry.ts             Parseo/validación de JSON, scaffold, escritura de registro y chats
│  │  ├─ fallback.ts             Modo alternativo chrome.downloads (tras flag)
│  │  └─ messaging.ts            withTimeout / withSingleRetry / sendRequest
│  ├─ content/
│  │  ├─ index.ts                Maneja SCAN_HEADERS_REQUEST y READ_CHAT_REQUEST
│  │  ├─ deepseek/
│  │  │  ├─ selectors.ts         ÚNICO lugar con selectores + evidencia y fechas
│  │  │  ├─ sidebar.ts           Escaneo del sidebar (virtualizado, lotes, tope 500)
│  │  │  └─ chat.ts              Lectura de una conversación (click SPA, scroll, dedupe)
│  │  └─ hud/index.ts            Stub Fase 2 (no monta nada)
│  ├─ wizard/
│  │  ├─ wizard.ts / wizard.css  Shell: topbar, stepper, carga, error de arranque, foco
│  │  ├─ context.ts / dom.ts / ui.ts
│  │  └─ steps/step1-welcome.ts … step6-save.ts
│  ├─ popup/popup.ts / popup.css
│  ├─ lib/
│  │  ├─ constants.ts            PROVIDER, versión, esquema, valores por defecto, nombres de fichero
│  │  ├─ types.ts                Tipos del contrato en disco y del estado
│  │  ├─ flags.ts                FS_DOWNLOAD_FALLBACK_ENABLED
│  │  ├─ errors.ts / hash.ts     AppError; SHA-256
│  │  ├─ slug.ts                 Fechas locales, slugify, colisiones -2, -3…
│  │  ├─ tokens.ts               Estimador js-tiktoken (cl100k_base) + TODO Fase 2
│  │  ├─ readme.ts               Genera el README.md que se escribe en la carpeta
│  │  └─ i18n.ts                 Todos los textos ES/EN + descripción de errores
│  └─ messages/contracts.ts      Contratos tipados de mensajes, timeouts y códigos de error
├─ tests/                        Tests unitarios (Vitest) y helper memory-fs
└─ e2e/                          Prueba de humo en Chrome real + capturas en e2e/shots/
```

### Flujo de mensajes

```text
wizard/popup ──(chrome.runtime.sendMessage)──► background (service worker)
                                                  │  ├─ IndexedDB: handle de carpeta
                                                  │  ├─ chrome.storage.local: estado cacheado
                                                  │  └─ content script (chrome.tabs.sendMessage)
                                                  │        └─ DOM de chat.deepseek.com
                                                  ▼
                                    carpeta del usuario (File System Access)
```

- Todos los mensajes llevan `requestId` y las respuestas se discriminan por `ok`.
- Los handles de `FileSystemDirectoryHandle` **no** se pueden enviar por mensajes (se serializan como JSON), por eso viven en IndexedDB y tanto el asistente como el service worker los leen de ahí.
- Solo hay dos tipos de petición al content script (`SCAN_HEADERS_REQUEST`, `READ_CHAT_REQUEST`); en Fase 1 el content script nunca escribe en la página ni pulsa nada salvo cuando el asistente pide leer un chat.

## 5. Contrato en disco

Todo se escribe dentro de la carpeta elegida:

```text
<carpeta>/
├─ README.md                       Documentación de la carpeta (en el idioma elegido, se regenera al cambiarlo)
├─ profile.json
├─ settings.json
├─ registry.json
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json
│     └─ messages.json
└─ backups/                        (creada vacía; reservada para copias de seguridad futuras)
```

### `profile.json`

```json
{
  "schema_version": 1,
  "language": "es",
  "user": { "name": "", "preferences": "" }
}
```

`user.name` y `user.preferences` se conservan si ya existían (Fase 2 los usará como contexto de usuario).

### `settings.json`

```json
{
  "schema_version": 1,
  "active": false,
  "provider": "chat.deepseek.com",
  "context_max_tokens": 64000,
  "reserve_ratio": 0.3
}
```

`active` solo pasa a `true` en el paso 6. Los límites de tokens se conservan si ya existían; por defecto 64 000 tokens y reserva 0.30.

### `registry.json`

```json
{
  "schema_version": 1,
  "provider": "chat.deepseek.com",
  "updated_at": "2026-12-22T15:13:23.409Z",
  "chats": [
    {
      "id": "dom:3372dd7cdc3b343e",
      "slug": "2026-12-20_paella-recipe",
      "title": "Paella recipe",
      "date": "2026-12-20",
      "messages": 4,
      "tokens_est": 48
    }
  ]
}
```

- Un chat se identifica por `id`; si se vuelve a guardar el mismo `id`, se actualiza su entrada y su carpeta (mismo `slug`), sin duplicar.
- `slug` es único en todo el registro; si un título distinto colisiona se añade `-2`, `-3`… (máximo 40 caracteres en total).
- Si `registry.json` está corrupto, el asistente muestra un error (`REGISTRY_CORRUPT`) y **no** sobrescribe nada.

### `chats/<fecha>_<slug>/meta.json`

```json
{
  "id": "dom:3372dd7cdc3b343e",
  "title": "Paella recipe",
  "date": "2026-12-20",
  "messages": 4,
  "tokens_est": 48,
  "saved_at": "2026-12-22T15:13:23.100Z"
}
```

### `chats/<fecha>_<slug>/messages.json`

```json
[
  { "role": "user", "text": "How do I make paella?", "create_time": 1797952403000 },
  { "role": "assistant", "text": "Use bomba rice and saffron.", "create_time": 1797952403001 }
]
```

- Solo roles reales `user` / `assistant`, en orden cronológico. Los bloques de razonamiento (`.ds-think-content`) se excluyen del texto.
- `create_time` en milisegundos desde epoch. Ver “Timestamps” en la sección 6.

### Escritura “atómica” del registro

`registry.json` se escribe así:

1. Escribir `registry.tmp.json` con el JSON completo.
2. Releerlo y validarlo (`parseRegistry`).
3. Escribir `registry.json`.
4. Borrar `registry.tmp.json`.

**Limitación:** la File System Access API no ofrece `rename`/`move` portable desde el service worker, así que no se puede hacer un reemplazo atómico real (`tmp → registry`). Si el navegador se cerrase entre los pasos 3 y 4 quedaría un `registry.tmp.json` huérfano (inofensivo; se ignora al leer y se sobrescribe en la siguiente escritura). El paso 2 garantiza que nunca se publica un registro que no se pueda releer.

## 6. Decisiones y supuestos

### ID de chat (`dom:<hash>`)

- **Principal:** SHA-256 de `deepseek:session:<uuid>` donde `<uuid>` es el identificador de la sesión extraído de la URL `/a/chat/s/<uuid>` (se normaliza a minúsculas). Ejemplo: `dom:3372dd7cdc3b343e`.
- **Alternativo** (si el enlace no tiene sesión reconocible): SHA-256 de `deepseek:title:<fecha>|<título normalizado>` (título en minúsculas, espacios colapsados).
- Se usa `dom:` + los **primeros 16 caracteres hexadecimales** del hash.

### Fecha y slug

- La fecha (`YYYY-MM-DD`) se toma del `data-date`/fecha del enlace del sidebar en la **zona horaria local**; si no existe, se usa la fecha de captura.
- El slug es `<fecha>_<título-slugificado>`: el título se normaliza NFD, se le quitan acentos, se pasa a minúsculas y todo lo que no sea `a-z0-9` se convierte en `-`. Si no queda nada, se usa `chat`.

### Timestamps de mensajes

DeepSeek normalmente **no** muestra la hora de cada mensaje en el DOM. Estrategia (`src/content/deepseek/chat.ts`):

1. Si el mensaje (o su fila) tiene `datetime`/`data-message-time`/`data-time` o un `<time datetime>`, se usa ese valor real.
2. Si no, `create_time` se **sintetiza**: se parte de la hora de captura (o del timestamp real más cercano de la conversación) y se reparte en incrementos de 1 ms manteniendo el orden de los mensajes. Así los timestamps son monótonos crecientes pero **no representan la hora real** de cada mensaje.

### Tokens estimados (`tokens_est`)

- DeepSeek no publica su tokenizador de navegador; se usa `js-tiktoken` con `cl100k_base` (tabla incluida en el bundle, sin red) + ~4 tokens de envoltorio por mensaje.
- Es una aproximación: en la UI y el registro se marca con `≈`.
- `computeUsefulTokenBudget(settings)` ya existe (`context_max_tokens × (1 − reserve_ratio)`), pero **no se aplica truncado en Fase 1**; es Fase 2.

### Carpeta y permisos

- El handle se guarda en IndexedDB de la extensión (`injectcontext` / store `handles` / clave `dirHandle`).
- El service worker consulta `queryPermission({ mode: 'readwrite' })`. Si está `prompt` o `denied`, el asistente pide reconectar la carpeta (gesto de usuario); si está `granted`, se reutiliza sin más.
- El permiso de una carpeta puede revocarse o caducar entre sesiones; por eso el popup avisa de “permiso pendiente”.

### Modo alternativo `chrome.downloads` (desactivado por defecto)

Flag en `src/lib/flags.ts`:

```ts
export const FS_DOWNLOAD_FALLBACK_ENABLED = false;
```

Si se pone a `true`, el asistente ofrece guardar mediante descargas en `Downloads/InjectContext/` (data URLs) y mantiene `profile`/`settings`/`registry` replicados en `chrome.storage.local`. Limitaciones conocidas:

- Las extensiones no pueden releer ficheros descargados: el “registro” real es el espejo en `chrome.storage.local` y se vuelve a descargar en cada cambio.
- Las carpetas vacías (`chats/`, `backups/`) solo aparecen cuando se escribe el primer fichero dentro.
- No se pueden detectar carpetas de chats aleatorias ya existentes para resolver colisiones de slug; solo los ids/slugs del registro replicado.
- Chats muy grandes pueden acercarse a los límites de tamaño de las data URLs.
- Los tests `tests/fallback-enabled.test.ts` y `tests/fallback-disabled.test.ts` cubren ambos estados (con el flag en `false` el asistente no muestra la alternativa y el background rechaza `mode: 'downloads'`).

## 7. Selectores de DeepSeek: estado de verificación y evidencia

**Aviso importante y honesto:** `chat.deepseek.com` está detrás de AWS WAF y requiere sesión iniciada. El entorno de desarrollo no pudo inspeccionar el DOM real (la página devuelve el challenge de WAF / login), así que **los selectores no están verificados contra la web en vivo**. Están centralizados en `src/content/deepseek/selectors.ts` y se compilaron a partir de observaciones públicas fechadas y de implementaciones open source revisadas el **2026-12-21**:

| Fuente | Fecha | Qué aporta |
| --- | --- | --- |
| DeepSeek-Enhancer `docs/deepseek-dom-observation.md` | observación en vivo 2026-05-28 | `.ds-message`, `.ds-assistant-message-main-content`, `.ds-markdown`, `.ds-virtual-list-items`, `.ds-think-content` |
| voyager-crew/voyager (perfil DeepSeek) | revisado 2026-12-21 | `a[href^="/a/chat/s/"]`, `.ds-virtual-list.ds-scroll-area`, `[data-virtual-list-item-key]`, `textarea.ds-scroll-area` |
| jackwener/OpenCLI `clis/deepseek/utils.js` | revisado 2026-12-21 | URLs `/a/chat/s/<uuid>`, detección de login, expansión del sidebar |
| maresin/deepseek-automation-api | revisado 2026-12-21 | catálogo de selectores de enlaces de chat |
| snapgent | revisado 2026-12-21 | refuerzo de selectores de mensajes |

### Cómo validar en vivo (recomendado antes de usar con datos reales)

1. Inicia sesión en `https://chat.deepseek.com` en Chrome con la extensión cargada.
2. Abre un chat con varios mensajes (y otro con el sidebar largo, si es posible).
3. Abre el asistente y pulsa **Escanear**. Si el sidebar no se reconoce verás un error explícito (`SIDEBAR_NOT_FOUND`, `LOGIN_REQUIRED`, `NO_CHATS`…), no una lista vacía silenciosa.
4. Selecciona un par de chats y guárdalos en una carpeta de prueba; revisa `chats/*/messages.json` (texto completo, sin bloques de razonamiento, ambos roles).
5. Si algo falla, en la consola de la página (`F12`) inspecciona las clases reales y actualiza **solo** `src/content/deepseek/selectors.ts` (y sus comentarios de evidencia/fecha). `assertDeepSeekPage`, `findSidebarScrollContainer`, `findChatScrollContainer`, etc. están pensados para fallar de forma explícita y fácil de diagnosticar.

El modo de lectura asume: sidebar con enlaces `a[href^="/a/chat/s/"]` (posiblemente virtualizado, se hace scroll progresivo y se acumulan resultados por `href`), transcripción virtualizada (`.ds-virtual-list-items`, filas con `data-virtual-list-item-key`; se hace scroll de arriba abajo acumulando por clave) y navegación SPA al hacer click en el enlace (no se recarga la página, para no destruir el content script). Si la lectura no se completa en ~22 s devuelve `TIMEOUT`/`CHAT_NOT_READABLE` en vez de guardar un chat incompleto.

## 8. Errores, timeouts y reintentos

- **Sin pestaña de DeepSeek o sin content script:** `CONTENT_UNAVAILABLE` → mensaje claro en el paso 4 con acción para abrir `chat.deepseek.com`.
- **Selector de carpeta cancelado:** no es un error; se muestra un aviso y se puede volver a intentar.
- **Permiso de carpeta revocado:** `FOLDER_PERMISSION_DENIED` / `FOLDER_PERMISSION_PROMPT`; se detiene el guardado y se pide reconectar.
- **Chat ilegible / vacío / error de navegación:** `CHAT_NOT_READABLE`, `CHAT_EMPTY`, `NAVIGATION_FAILED`, `CHAT_NOT_FOUND`; queda en el log por chat y la cola sigue.
- **Timeouts:** escaneo 15 s (`SCAN_TIMEOUT_MS`), lectura 30 s (`READ_TIMEOUT_MS`) en el service worker; dentro del content script la lectura tiene ~22 s de presupuesto. Todos los envíos al content script llevan **un único reintento** (`MESSAGE_RETRIES = 1`, con 200 ms de pausa); los escaneos/lecturas en curso se deduplican (`inFlightScan` / `inFlightReads`) para que el reintento se una a la operación viva en lugar de lanzar otra.
- **Cancelar guardado:** el paso 5 permite cancelar entre chats; los ya escritos se conservan y el registro queda consistente.
- Los textos de error visibles están en `src/lib/i18n.ts` (`describeError` traduce cada `ErrorCode` en ES/EN).

## 9. Privacidad

- Permisos del manifest: `storage`, `downloads` (solo necesario para el fallback desactivado; Chrome no permite activarlo condicionalmente) y host `https://chat.deepseek.com/*`.
- Sin `fetch`/XHR a servidores propios, sin analítica, sin dependencias de red en tiempo de ejecución.
- Los datos solo salen de la página hacia el service worker de la extensión y de ahí a la carpeta elegida.

## 10. Tests unitarios

`npm test` → **10 archivos, 83 tests** (Vitest + `WxtVitest` + happy-dom con URL `https://chat.deepseek.com/`):

| Archivo | Cubre |
| --- | --- |
| `tests/slug.test.ts` | Fechas locales, `slugifyTitle`, colisiones `-2`/`-3`, longitud máxima. |
| `tests/i18n.test.ts` | Paridad de claves ES/EN y textos. |
| `tests/tokens.test.ts` | Estimador y presupuesto útil. |
| `tests/selectors.test.ts` | Selectores centralizados y helpers de detección. |
| `tests/sidebar.test.ts` | Escaneo, lotes, virtualización, dedupe. |
| `tests/chat.test.ts` | Lectura de conversación, roles, exclusión de `thinking`, timestamps, errores. |
| `tests/registry.test.ts` | Parseo/validación, scaffold, guardado, `registry.tmp.json`, corrupción. |
| `tests/fallback-disabled.test.ts` / `fallback-enabled.test.ts` | Flag de descargas en ambos estados. |
| `tests/ui.test.ts` | Render del asistente y popup en happy-dom (pasos, idioma, estados). |

`tests/helpers/memory-fs.ts` implementa un `FileSystemDirectoryHandle` en memoria para probar la lógica de disco sin navegador.

## 11. Prueba de humo E2E en Chrome real (`npm run test:e2e`)

`e2e/run.mjs` arranca Chrome real en modo headless (`--headless=new`), carga la extensión **real** desde `dist/` y recorre la Fase 1 completa. Qué es real y qué se simula:

| Real | Simulado / sustituido |
| --- | --- |
| Extensión `dist/` cargada sin empaquetar (service worker, content script, wizard, popup, IndexedDB, `chrome.storage`, badge, `chrome.tabs`). | La página de DeepSeek: `e2e/page-html.mjs` sirve una SPA sintética en `https://chat.deepseek.com/*` interceptando con CDP `Fetch` (sidebar con 3 chats, transcripción virtualizada, bloques `.ds-think-content` que no deben filtrarse, navegación SPA por click). |
| Guardado con File System Access API a través de un handle de directorio real. | El selector nativo de carpetas: se sustituye `window.showDirectoryPicker` por un handle OPFS (`injectcontext-data`) para poder automatizar sin diálogo del sistema. |
| Verificación del contenido en disco leyendo la carpeta por el handle guardado en IndexedDB. | — |

Qué comprueba:

1. Bienvenida en inglés, stepper de 6 pasos, foco en el título, pill `Inactive`.
2. Cambio inmediato ES ↔ EN en el paso 2 (título, stepper, `document.title`, pill de fase, footer).
3. Carpeta: `showDirectoryPicker({ mode: 'readwrite' })`, scaffold y mensaje `Folder ready: injectcontext-data`.
4. Escaneo: 3 chats con títulos, fechas y badges `New`.
5. Selección de 2 chats y guardado con cola (progreso y cancelación visibles, resultado `2 / 0 errores / ≈ tokens`).
6. Activación: `settings.json` con `active: true`, badge `ON`, estado cacheado, pestaña del asistente cerrada.
7. Popup: `Active`, proveedor, `2 chats`, carpeta, nota de fase y botón `Reconfigure`.
8. Disco: `README.md`, `profile.json`, `settings.json`, `registry.json`, `chats/<fecha>_<slug>/{meta,messages}.json`, `backups/`, sin `.tmp`; sin bloques de razonamiento; timestamps crecientes; slugs `2026-12-20_paella-recipe` y `2026-12-19_trip-to-japan`.
9. Reconfigurar: abre una pestaña nueva del asistente en inglés, con carpeta recordada (2 chats en el registro), y el segundo escaneo marca `Already saved`, `Already saved`, `New`.

Capturas generadas en `e2e/shots/` (`01-welcome-en.png` … `14-scan-resaved.png`). Si falla, deja `99-*.png` con el estado del error.

Notas de entorno:

- Chrome 137+ **ignora `--load-extension`**. El harness arranca Chrome con `--enable-unsafe-extension-debugging` y carga `dist/` mediante el comando CDP de navegador `Extensions.loadUnpacked`; el id de extensión lo devuelve ese comando.
- `/json/new?url=chrome-extension://...` no navega a páginas de extensión; por eso el wizard y el popup se abren con `chrome.tabs.create` desde el service worker.
- Ruta de Chrome: por defecto `C:/Program Files/Google/Chrome/Application/chrome.exe`; se puede sobrescribir con la variable de entorno `CHROME_PATH`.
- El harness usa `ws` (dependencia transitiva de las herramientas de desarrollo) mediante `createRequire`.

### Limitaciones de la verificación E2E

- No sustituye a la validación con el DeepSeek real: el DOM sintético reproduce la forma descrita en `selectors.ts`, pero solo una prueba con sesión iniciada en `chat.deepseek.com` confirma los selectores.
- El diálogo nativo de carpeta no se puede automatizar; el handle OPFS tiene semántica de permisos más laxa que una carpeta real de disco (por eso el camino “permiso pendiente / reconectar” está cubierto por tests unitarios y por el código del paso 3, no por el E2E).
- El popup se abre como pestaña de 352×640 con `popup.html`, no como popup anclado a la barra; el HTML/JS es el mismo.
- La prueba se ejecutó el 2026-12-22 con Chrome 160.0.8195.45 en Windows.

## 12. Fase 2 (no implementado, puntos de extensión)

| Tema | Dónde | TODO |
| --- | --- | --- |
| HUD flotante en chats nuevos y existentes | `src/content/hud/index.ts` | Montar/desmontar HUD aislado (Shadow DOM), selector de chats guardados, aviso de truncado. Solo debe aparecer con `settings.active === true`. |
| Detección de chat nuevo | `src/content/index.ts` | Observar cambios de URL/estado de la SPA para montar el HUD en `/` y actualizarlo en `/a/chat/s/<uuid>`. |
| Presupuesto de contexto | `src/lib/tokens.ts` | `computeUsefulTokenBudget(settings)` ya existe; usarlo en el HUD. |
| Truncado y resumen | `src/lib/tokens.ts` | Priorizar mensajes recientes hasta el presupuesto, resumen heurístico `[summary]` (título + primeros/últimos mensajes) y aviso de truncado. |
| Inyección en el composer | `selectors.ts` + HUD | Selector del `textarea`/composer (p. ej. `textarea.ds-scroll-area`, ya anotado como candidato) y pegado de texto **sin auto-enviar**. |
| Uso de `profile.user` | `profile.json` | Incorporar nombre/preferencias del usuario al contexto. |
| Copias de seguridad | `backups/` | La carpeta ya se crea; definir cuándo y cómo se copian registro/chats. |

## 13. Notas de mantenimiento

- **Añadir o cambiar texto visible:** siempre en `src/lib/i18n.ts` (ES y EN); `tests/i18n.test.ts` verifica la paridad. El README de disco también sale de ahí (`diskReadme.content`).
- **Cambiar selectores:** solo en `src/content/deepseek/selectors.ts`; actualiza la fecha de revisión y la evidencia.
- **Activar el fallback de descargas:** `FS_DOWNLOAD_FALLBACK_ENABLED = true` en `src/lib/flags.ts`, recompilar y revisar los tests de fallback.
- **Tamaño del bundle:** `background.js` pesa ~1,15 MB porque incluye la tabla `cl100k_base` de `js-tiktoken`; el total de `dist/` es ~1,26 MB. Es el precio de estimar tokens sin red.
- **Versión/estructura:** `EXTENSION_VERSION = '0.1.0'` y `SCHEMA_VERSION = 1` en `src/lib/constants.ts`; `CHATS` y contratos en `src/messages/contracts.ts`.
