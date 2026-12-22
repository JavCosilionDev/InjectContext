# InjectContext v0.1.0 — documentación detallada de desarrollo

> Resumen rápido del proyecto en [`README.md`](../README.md). Este documento amplía la arquitectura, el contrato en disco, las decisiones tomadas, la evidencia de los selectores y las pruebas.

Extensión de Chrome (Manifest V3) que **lee tus chats de `chat.deepseek.com` directamente del DOM**, los guarda en la carpeta local que elijas y, con la extensión activa, muestra un **HUD flotante** para pegar contexto de un chat guardado en el cuadro de texto (sin enviar nunca el mensaje).

- 100 % en el navegador: sin backend, sin cuentas, sin telemetría, sin peticiones de red propias.
- Único proveedor: `chat.deepseek.com`.
- Único formato de navegador: Chrome MV3 (no Firefox, no Safari).
- Selección de carpeta con File System Access API (`showDirectoryPicker({ mode: 'readwrite' })`).

> **Estado de esta entrega (Fases 1, 2 y 3):** el asistente de 6 pasos, el escaneo del sidebar, la lectura de conversaciones, el guardado en disco, el popup, la activación, el HUD flotante, el presupuesto/truncado de tokens, el resumen `[summary]`, la inyección en el composer con modal de copia y la detección de chats nuevos están implementados y cubiertos por tests unitarios y por una prueba de humo E2E en Chrome real. **Los selectores del DOM real de DeepSeek siguen sin verificarse en vivo** (AWS WAF + sesión iniciada); ver sección 7.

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

## 3. Cómo se usa (Fases 1 y 2)

### Asistente (se abre en una pestaña, 6 pasos)

| Paso | Qué hace |
| --- | --- |
| 1. Bienvenida | Explica qué hace la extensión: guarda chats y, al activarla, muestra el HUD para cargar contexto en DeepSeek (que nunca envía mensajes). |
| 2. Idioma | Español / English. **Al cambiar el idioma se vuelve a dibujar todo el asistente al instante** (shell, pasos, popup y README de disco). Se persiste en `chrome.storage.local` y, si ya hay carpeta, en `profile.json`. |
| 3. Carpeta de destino | Abre el selector nativo de carpetas. El handle se guarda en IndexedDB (`injectcontext` → `handles` → `dirHandle`). El service worker verifica permisos, crea/valida la estructura y conserva lo que ya exista. Si la carpeta ya estaba conectada, se reutiliza; si el permiso está pendiente o revocado, se pide reconectar. |
| 4. Escanear chats | Pide al content script los encabezados del sidebar de DeepSeek (título, fecha, id). Lista con filtro, selección múltiple, “Seleccionar todo”/“Ninguno” y badges `Nuevo` / `Ya guardado` según el registro. |
| 5. Confirmar y guardar | Cola secuencial: `READ_CHAT_REQUEST` → `SAVE_CHAT_REQUEST` → espera aleatoria de 300–800 ms → siguiente. Muestra progreso, cancelación y, al terminar, guardados / errores / tokens estimados (`≈`). Un error en un chat se registra y **no** aborta la cola; un permiso de carpeta revocado sí detiene el proceso hasta reconectar. |
| 6. Activar | Persiste `active: true` en `settings.json` y `chrome.storage.local`, pone el badge `ON` y cierra la pestaña del asistente. Avisa de que hay que recargar DeepSeek para ver el HUD. |

Mientras el asistente está abierto, el **stepper** permite volver a pasos anteriores; los pasos futuros quedan deshabilitados y todo el stepper se bloquea durante el guardado.

### Popup

Muestra estado (`Activa` / `Inactiva`), proveedor (`chat.deepseek.com`), número de chats del registro, carpeta conectada (o “Sin carpeta conectada”; con aviso si el permiso está pendiente), fila **HUD** (`Activo en DeepSeek` / `Inactivo (activa la extensión)`) y una nota de fase. El botón **Escanear** abre el asistente en una pestaña nueva: si la carpeta y el permiso ya están concedidos, el asistente arranca **directamente en el paso 4 (Escaneo)** y empieza a escanear solo (los pasos 1–3 siguen disponibles en el stepper para revisar idioma/carpeta); si el permiso de carpeta caducó, arranca en el paso 3 para reconectarla. La bienvenida con la antigua `phase-pill` se eliminó de la barra superior.

### HUD en DeepSeek (Fase 2)

Cuando `settings.active` es `true`, el content script espera a que haya un chat listo (nuevo o existente) y monta el HUD:

- **Colapsado por defecto:** píldora `Contexto` + `—` (o `≈<tokens>` del chat seleccionado) en la esquina inferior derecha (16 px), dentro de un Shadow DOM con `z-index` máximo y `pointer-events: none` en el host para no bloquear la página. El panel mide como máximo 320 px y solo intercepta eventos dentro de sus controles.
- **Expandido:** desplegable de chats guardados (`Título (≈tokens tok)`), línea de presupuesto (`Contexto máximo: 64K · Presupuesto útil: 44.8K (70%)`), estado (`Se cargará el 100% (≈X)` o `⚠ Se cargará el X% más reciente (≈X de ≈Y)`), caja de error con **Reintentar** si falla la lectura y botón primario **Cargar en el chat**.
- **Selección:** al elegir un chat se pide `GET_CHAT_MESSAGES` y se cachea en memoria por id; cambiar de chat y volver no relee el fichero.
- **Refresco sin recargar:** el HUD escucha `chrome.storage.onChanged` sobre `cachedState`. Cuando el background actualiza ese estado (por ejemplo al guardar o actualizar chats desde el asistente), el HUD vuelve a pedir `GET_REGISTRY`, vacía la caché de mensajes y recarga la selección actual si sigue existiendo; el desplegable muestra los chats nuevos sin recargar DeepSeek ni remontar el HUD.
- **Carga e instrucciones:** construye el contexto con `buildContext` + `buildSummary(messages, buildContextTitle(title, n))` + `formatContextForInjection`, lo escribe en el composer con `insertTextIntoComposer` y enfoca el campo. El contexto incluye `--- INSTRUCCIONES ---` encima de `--- RESUMEN ---` (continuación de otro chat, solo leer el contexto, rol adecuado con ejemplos, nombre `<chat> - n` y solo los cambios más recientes). Antes de formatear, el texto de cada mensaje y del resumen pasa por `sanitizeForContext` (sin emojis, sin caracteres invisibles y sin muletillas/cortesías) y el mensaje completo se limita a `CONTEXT_MAX_CHARS = 30 000` caracteres (margen seguro frente al tope de ~40 000 caracteres por mensaje de DeepSeek, que devuelve «Content is too long. Please shorten it and try again.»). El botón muestra `Cargado ✓` durante 2 s. **Nunca** pulsa Enviar ni dispara Enter.
- **Nombre ` - n`:** cada carga de un chat guardado incrementa un contador por `chat.id` persistido en `chrome.storage.local` (`STORAGE_KEYS.contextLoadCounts`); el primer título es `<chat> - 1`, el siguiente ` - 2`, etc. (también cuando el contexto se muestra en el modal de copia).
- **Modal de copia:** si no hay composer usable o la inserción falla, se muestra el error `No se pudo insertar el texto` y un modal con el contexto completo en un `textarea` de solo lectura, botón **Copiar** (`Copiar` → `Copiado ✓`, o aviso de copia manual si la Clipboard API falla) y **Cerrar**. `Esc` cierra primero el modal y después colapsa el panel.
- **Estado y teclado:** colapsado/expandido se guarda en `sessionStorage` (`injectcontext.hud.collapsed`); en ventanas de menos de 480 px empieza colapsado. Foco visible en todos los controles y transiciones desactivadas con `prefers-reduced-motion`.
- **Ciclo de vida:** el HUD se monta una sola vez por pestaña (sobrevive a la navegación SPA entre chats) y solo con la extensión activa; `chrome.storage.onChanged` lo arranca o lo desmonta si se activa/desactiva desde el asistente. Si la extensión está inactiva no se monta nada ni se instala el observador.
- **Abrir carpeta:** la clave i18n `hud.openFolder` existe, pero el botón no se muestra porque Chrome no permite abrir el explorador en una carpeta arbitraria elegida con File System Access (ver Limitaciones).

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
│  │  ├─ content.ts              defineContentScript → registra mensajes + bootHud()
│  │  ├─ popup.html
│  │  └─ wizard.html
│  ├─ background/
│  │  ├─ index.ts                Enrutado, estado cacheado, badge, init/scan/save/activate, GET_REGISTRY, GET_CHAT_MESSAGES
│  │  ├─ fs.ts                   File System Access: handle en IndexedDB, permisos, escritura
│  │  ├─ registry.ts             Parseo/validación JSON, scaffold, guardado, readSavedChatMessages, normalizeMessages
│  │  ├─ fallback.ts             Modo alternativo chrome.downloads (tras flag) + espejo de mensajes en storage
│  │  └─ messaging.ts            withTimeout / withSingleRetry / sendRequest
│  ├─ content/
│  │  ├─ index.ts                SCAN/READ + ciclo de vida del HUD (bootHud, storage.onChanged)
│  │  ├─ deepseek/
│  │  │  ├─ selectors.ts         ÚNICO lugar con selectores + evidencia y fechas
│  │  │  ├─ sidebar.ts           Escaneo del sidebar (virtualizado, lotes, tope 500)
│  │  │  ├─ chat.ts              Lectura de una conversación (click SPA, scroll, dedupe)
│  │  │  ├─ chat-detection.ts    getCurrentChatId, detectChatReady, onChatReady (history + MutationObserver)
│  │  │  └─ composer.ts          findComposer, insertTextIntoComposer (textarea/contenteditable, sin enviar)
│  │  └─ hud/
│  │     ├─ index.ts             Controlador del HUD en Shadow DOM (registry, selección, carga, modal, colapso)
│  │     └─ hud.css              Estilos aislados (paleta, foco, movimiento reducido)
│  ├─ wizard/
│  │  ├─ wizard.ts / wizard.css  Shell: topbar, stepper, carga, error de arranque, foco
│  │  ├─ context.ts / dom.ts / ui.ts
│  │  └─ steps/step1-welcome.ts … step6-save.ts
│  ├─ popup/popup.ts / popup.css
│  ├─ lib/
│  │  ├─ constants.ts            PROVIDER, versión, esquema, valores por defecto, nombres de fichero
│  │  ├─ types.ts                Tipos del contrato en disco y del estado
│  │  ├─ flags.ts                FS_DOWNLOAD_FALLBACK_ENABLED
│  │  ├─ errors.ts / hash.ts     AppError; SHA-256 async y sync (stableHash / stableHashSync)
│  │  ├─ slug.ts                 Fechas locales, slugify, colisiones -2, -3…
│  │  ├─ tokens.ts               Estimador js-tiktoken, presupuesto, truncado, resumen y formato del contexto
│  │  ├─ readme.ts               Genera el README.md que se escribe en la carpeta
│  │  └─ i18n.ts                 Todos los textos ES/EN (wizard, popup, HUD, errores, README de disco)
│  └─ messages/contracts.ts      Contratos tipados de mensajes, timeouts y códigos de error
├─ tests/                        Tests unitarios (Vitest) y helper memory-fs
└─ e2e/                          Prueba de humo en Chrome real + capturas en e2e/shots/
```

### Flujo de mensajes

```text
wizard/popup ──(chrome.runtime.sendMessage)──► background (service worker)
                                                  │  ├─ IndexedDB: handle de carpeta
                                                  │  ├─ chrome.storage.local: estado cacheado
                                                  │  ├─ content script (chrome.tabs.sendMessage: SCAN/READ)
                                                  │  └─ DOM de chat.deepseek.com
                                                  ▼
                                    carpeta del usuario (File System Access)

HUD (content script) ──(runtime.sendMessage)──► background
   ├─ GET_REGISTRY      → settings + profile + registry.json (o espejo de descargas)
   └─ GET_CHAT_MESSAGES → chats/<slug>/messages.json (o espejo en storage)
```

- Todos los mensajes llevan `requestId` y las respuestas se discriminan por `ok`.
- Los handles de `FileSystemDirectoryHandle` **no** se pueden enviar por mensajes (se serializan como JSON), por eso viven en IndexedDB y tanto el asistente como el service worker los leen de ahí.
- El background solo reenvía al content script `SCAN_HEADERS_REQUEST` y `READ_CHAT_REQUEST`; el HUD habla directamente con el background para leer el registro y los mensajes.
- El content script solo escribe en la página cuando el usuario pulsa **Cargar en el chat** en el HUD (o cuando el asistente pide leer un chat); nunca envía mensajes.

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

`user.name` y `user.preferences` se conservan si ya existían (v0.2 los usará como contexto de usuario; la Fase 2 todavía no los inyecta).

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

`active` solo pasa a `true` en el paso 6. Los límites de tokens se conservan si ya existían; por defecto 64 000 tokens y reserva 0.30. El HUD lee `active`, `context_max_tokens` y `reserve_ratio` a través de `GET_REGISTRY`; el presupuesto útil se calcula como `context_max_tokens × (1 − reserve_ratio)` (44 800 con los valores por defecto).

> **Esquema en disco:** la Fase 2 **no cambia la versión 1** del contrato. No se añaden campos a `profile.json`, `settings.json`, `registry.json`, `meta.json` ni `messages.json`; el HUD solo lee `messages.json` y `registry.json`. El único dato nuevo (copia de mensajes del modo descargas) vive en `chrome.storage.local`, no en disco.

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

### Tokens, presupuesto, truncado y resumen (`src/lib/tokens.ts`)

- DeepSeek no publica su tokenizador de navegador; se usa `js-tiktoken` (`lite` + tabla `cl100k_base`, incluida en el bundle, sin red). Cada mensaje añade ~4 tokens de envoltorio (rol + separadores). Es una aproximación: en la UI y el registro se marca con `≈`.
- `computeUsefulTokenBudget(settings)` = `floor(context_max_tokens × (1 − reserve_ratio))` → 44 800 con los valores por defecto.
- `buildContext(messages, budget)` recorre los mensajes **desde el final** y los incluye mientras quepan; los devuelve en orden cronológico. Si el mensaje más reciente por sí solo no cabe, `included` queda vacío. Devuelve `tokensIncluded`, `tokensTotal`, `truncated` y `percentage` (`tokensIncluded / tokensTotal`; 1 si el chat está vacío; nunca `NaN`).
- `percentageToPercent(percentage, truncated)` redondea a entero; si hay truncado lo limita a `1..99` (nunca muestra “100%” cuando se ha descartado algo; 0 solo si no se incluyó nada) y devuelve 100 si no hay truncado.
- `buildSummary(messages, title)` es heurístico y local: `Título: <título>`, `Inicio: <primeros ≤3 mensajes>` y, si hay más de 3, `Final: <últimos ≤3 mensajes>` sin repetir los ya mostrados en `Inicio`. Cada mensaje se colapsa a una línea y se recorta a 200 caracteres con `…`.
- `formatCompactTokens(n)` → `18400 → 18.4K`, `64000 → 64K`, `44800 → 44.8K`; `formatEstimatedTokens(n)` antepone `≈`.
- `buildContextTitle(title, n)` → `<título limpio> - <n>` (n ≥ 1). El HUD incrementa `n` por chat guardado en cada carga.
- **Formato fijo del contexto inyectado** (`formatContextForInjection`, en español porque es texto para el modelo, no UI). La sección `--- INSTRUCCIONES ---` (`CONTEXT_INSTRUCTIONS`) va **encima de `--- RESUMEN ---`** e indica: es la continuación de otro chat y solo debe leer/guardar el contexto; que adopte el rol adecuado (p. ej. ingeniero en software senior experto en desarrollo web, docente con experiencia impartiendo clases de inglés); que use el nombre del chat anterior con ` - n`; que solo tenga en cuenta los cambios y decisiones más recientes (lo que se planeó y luego se eliminó no está activo en el proyecto, solo se habló alguna vez); y que confirme que está listo para el siguiente mensaje:

```text
[Contexto de conversación previa — InjectContext]

--- INSTRUCCIONES ---
Esta conversación es la continuación de otro chat. Lee y guarda únicamente el contexto que se incluye a continuación; no respondas todavía a los mensajes anteriores.
- Toma el rol adecuado según el contexto del chat (por ejemplo, "ingeniero en software senior experto en desarrollo web" o "docente con experiencia impartiendo clases de inglés") y mantén ese rol.
- Usa como nombre de este contexto el mismo nombre del chat anterior seguido de " - n" (donde n es el número de chats cargados con este contexto), tal como aparece en la línea "Título:" del resumen.
- Ten en cuenta solo los cambios y decisiones más recientes: si algo se planeó al inicio del chat y después se eliminó o cambió, no lo consideres activo en el proyecto; trátalo solo como algo que se habló alguna vez pero que ya no está en el proyecto.
- Cuando hayas leído el contexto, confirma que estás listo para el siguiente mensaje.

--- RESUMEN ---
[summary] Título: <título> - <n>
Inicio: <mensajes> | <mensajes> | <mensajes>
Final: <mensajes> | <mensajes>

--- MENSAJES ---
[user] <texto>

[assistant] <texto>

[InjectContext] Contexto truncado: se incluyen los últimos <X>% de la conversación.   ← solo si hay truncado

[Fin del contexto]
```

- El resumen se construye siempre con **todos** los mensajes del chat (útil precisamente cuando los antiguos se truncan); el bloque `--- MENSAJES ---` usa solo `built.included`. El rol sintético `[summary]` nunca se guarda en `messages.json`.
- **Limpieza del texto (`sanitizeForContext`)**: se aplica al texto de cada mensaje (bloque `--- MENSAJES ---`), a los fragmentos del resumen (`Inicio:`/`Final:`) y al título. Elimina emojis/pictografías (incl. selectores de variación, ZWJ, tonos de piel y banderas; conserva flechas básicas como `→`), caracteres invisibles (zero-width/bidi), saludos e interjecciones iniciales («¡Hola!», «Claro,», «Sure!»…), frases de cortesía («Espero que te ayude», «Si tienes más preguntas…», «I hope this helps», «Let me know if…») y marcadores de discurso vacíos («En resumen,», «Básicamente,», «Cabe destacar que», «Basically,», «Note that»…). Después compacta espacios y líneas en blanco, une viñetas sueltas (`-`) con su contenido y **preserva la indentación** del código. Solo cambia el texto inyectado: `messages.json` guarda el original.
- **Límite de caracteres por mensaje de DeepSeek**: DeepSeek rechaza un mensaje de más de ~40 000 caracteres con «Content is too long. Please shorten it and try again.». `CONTEXT_MAX_CHARS = 30_000` limita el mensaje inyectado **completo** (cabecera + instrucciones + resumen + mensajes + avisos + cierre). `computeMessageCharBudget(summary)` descuenta las partes fijas (con 128 caracteres de margen) y `buildContext(messages, budget, { maxChars })` incluye mensajes desde el final mientras quepan en el presupuesto de tokens **y** en el de caracteres. El porcentaje del HUD (`Se cargará el X% más reciente`) refleja la fracción de tokens incluida, así que con chats largos manda el límite de caracteres.

### Detección de chats (SPA) y HUD

- DeepSeek navega sin recargar la página. `src/content/deepseek/chat-detection.ts` parchea `history.pushState`/`replaceState`, escucha `popstate`/`hashchange` y observa mutaciones del documento con `MutationObserver` (rebote de 60 ms).
- `detectChatReady()`:
  - **Chat existente** (`/a/chat/s/<uuid>`): listo cuando hay al menos un `.ds-message`. Su id es `dom:` + `stableHashSync('deepseek:session:<uuid>', 16)`, el mismo que genera `buildChatId` en el sidebar.
  - **Chat nuevo** (`/` o `/a/chat`, patrón `NEW_CHAT_PATH_PATTERN`): listo cuando la transcripción está vacía y `findComposer()` encuentra un composer usable.
  - Cualquier otra ruta no dispara nada.
- `onChatReady(listener)` es idempotente por chat (`existing:<id>` o `new`): las mutaciones dentro del mismo chat no vuelven a avisar; cambiar de chat o a uno nuevo sí. Devuelve una función para desuscribirse que restaura `history` y desconecta el observador.
- `src/content/index.ts` llama a `bootHud()`: pregunta `GET_REGISTRY` y solo si `active === true` se suscribe a `onChatReady` y monta el HUD (`mountHud()` es idempotente). Un listener de `chrome.storage.onChanged` sobre `cachedState.active` arranca o desmonta el HUD si la extensión se activa o desactiva desde el asistente, sin recargar DeepSeek.
- El HUD (`src/content/hud/index.ts` + `hud.css`) vive en un Shadow DOM (`#injectcontext-hud-root`), con el host fijo a 16 px de la esquina inferior derecha, sin interceptar clics fuera de sus controles. Ver sección 3 para el comportamiento visible.
- Mensajes nuevos: `GET_REGISTRY` (registro, `active`, idioma, límites de tokens; siempre responde con valores seguros y `ok: false` + `error` si algo falla) y `GET_CHAT_MESSAGES` (mensajes de un chat por id; `CHAT_NOT_FOUND`, `CHAT_EMPTY`, `CHAT_READ_FAILED`, `BAD_REQUEST`). Timeout de 10 s en el HUD.

### Inyección en el composer y modal de copia

- `findComposer()` prueba en orden `SELECTORS.composerCandidates` (`textarea.ds-scroll-area`, `textarea[placeholder]`, `[contenteditable="true"][role="textbox"]`, `div[contenteditable="true"]`, `textarea`) y descarta campos ocultos, deshabilitados, `readonly` o dentro del sidebar/navegación (`aside, nav, [role="navigation"], [class*="sidebar"]`).
- `insertTextIntoComposer(text)`:
  - `<textarea>`: escribe con el setter nativo de `HTMLTextAreaElement.prototype.value` (para que los inputs controlados tipo React detecten el cambio), dispara `input` y enfoca el campo; devuelve `true` si el valor quedó escrito.
  - `contenteditable`: enfoca, intenta `document.execCommand('insertText', false, text)` y, si no está disponible o no se verifica el texto, asigna `textContent` y dispara un `InputEvent`/`Event` de `input`.
  - **Nunca** hace clic en el botón de enviar ni despacha Enter/Submit. Si devuelve `false`, el HUD abre el modal de copia.
- El pegado **reemplaza** el contenido actual del composer (no lo concatena); el usuario revisa y envía manualmente.

### Lectura de chats reales: la transcripción solo se monta con la pestaña visible

La verificación en vivo del 2026-12-22 mostró que DeepSeek virtualiza la transcripción y solo monta los `.ds-message` cuando la pestaña está visible (`visibilityState === 'visible'`). Como el asistente lanza `READ_CHAT_REQUEST` desde su propia pestaña, la de DeepSeek está en segundo plano y el lector veía `0` mensajes → timeout de 15 s → `CHAT_NOT_READABLE`.

Corrección en `src/background/index.ts`:

- `handleReadChat` llama a `relayToContent(request, READ_TIMEOUT_MS, { revealTab: true })`.
- Antes de enviar el mensaje al content script, `revealTabForReading(tab)` activa la pestaña de DeepSeek en su ventana y enfoca esa ventana (si hace falta) para que la página sea visible; guarda la pestaña/ventana que tenía el foco.
- Al terminar la petición (éxito, error de negocio o error de canal), en `finally` se restaura la pestaña y la ventana anteriores. Si la activación falla, se avisa por consola y la lectura sigue como antes (mejor esfuerzo).
- El reintento único vuelve a activar la pestaña antes de reenviar. `SCAN_HEADERS_REQUEST` no activa pestañas (el sidebar sí se lee en segundo plano).
- El content script no cambia: `waitForConversation` sigue esperando a que la firma de mensajes sea estable.

Cubierto por `tests/background-read.test.ts` (orden de activación/lectura/restauración, errores, reintento, ventana no enfocada, activación no disponible y escaneo sin cambio de pestaña).

**Chats largos (presupuesto de lectura).** La primera versión recorría la transcripción con un presupuesto de 22 s y un timeout de relé de 30 s, así que un chat muy largo (p. ej. `Landing Imprematica.com`, 62 mensajes) devolvía `TIMEOUT` («DeepSeek tardó demasiado en responder.»). Ahora:

- `READ_SCROLL_BUDGET_MS = 90_000` en `chat.ts` (recorrido completo de la lista virtualizada) y `READ_TIMEOUT_MS = 150_000` en `contracts.ts` (margen para navegación + recorrido + reintento).
- El scroll avanza `0.8 × clientHeight` cada `150 ms` (antes `0.7 ×` / `180 ms`).
- `collectMountedMessages` calcula primero la clave de fila virtual (`data-virtual-list-item-key`) y se salta la extracción de texto de las filas ya recogidas, evitando recorrer árboles markdown enormes en cada paso.
- Verificación en vivo: `Landing Imprematica.com` se guardó con 62 mensajes (31 `user` + 31 `assistant`), ≈49 264 tokens, en ~41 s; `HostGator` y los demás chats siguen guardándose igual. El HUD avisa de truncado (`87%`) porque supera el presupuesto útil de 44.8K.

### Asistente: arranque directo en el paso 4

`GET_STATE` devuelve ahora también `registryIds` (ids de los chats guardados, para las insignias «Ya guardado»). Al arrancar, `wizard.ts` aplica esta lógica tras `GET_STATE`:

- Si hay carpeta conectada (`hasFolder`) y `folderPermission === 'granted'` → `state.step = 4`, `folder.status = 'ready'`; `renderStep4` lanza el escaneo automáticamente. Es lo que ocurre al pulsar **Escanear** en el popup con la configuración ya guardada.
- Si hay carpeta recordada pero el permiso es `prompt`/`denied` → `state.step = 3` con `folder.status = 'needs-permission'` para reconectar; al pulsar Siguiente se escanea.
- Si no hay carpeta (primera vez) → arranque normal en el paso 1.
- El stepper permite volver a los pasos 1–3 aunque el asistente arranque en el 4.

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
- Para que el HUD funcione también en este modo, `saveChatToDownloads` guarda una copia de los mensajes por id en el espejo (`downloadMirror.messages`); `getDownloadChatMessages(id)` la lee y la normaliza. Esa copia vive solo en `chrome.storage.local` (no se descarga ni altera el esquema v1 en disco).
- Las carpetas vacías (`chats/`, `backups/`) solo aparecen cuando se escribe el primer fichero dentro.
- No se pueden detectar carpetas de chats aleatorias ya existentes para resolver colisiones de slug; solo los ids/slugs del registro replicado.
- Chats muy grandes pueden acercarse a los límites de tamaño de las data URLs.
- Los tests `tests/fallback-enabled.test.ts` y `tests/fallback-disabled.test.ts` cubren ambos estados (con el flag en `false` el asistente no muestra la alternativa y el background rechaza `mode: 'downloads'`).

## 7. Selectores de DeepSeek: estado de verificación y evidencia

## 7. Selectores de DeepSeek: estado de verificación y evidencia

**Origen de los selectores:** `chat.deepseek.com` está detrás de AWS WAF y requiere sesión iniciada, así que durante el desarrollo inicial no se pudo inspeccionar el DOM real. Los selectores están centralizados en `src/content/deepseek/selectors.ts` y se compilaron a partir de observaciones públicas fechadas y de implementaciones open source revisadas el **2026-12-21**:

| Fuente | Fecha | Qué aporta |
| --- | --- | --- |
| DeepSeek-Enhancer `docs/deepseek-dom-observation.md` | observación en vivo 2026-05-28 | `.ds-message`, `.ds-assistant-message-main-content`, `.ds-markdown`, `.ds-virtual-list-items`, `.ds-think-content` |
| voyager-crew/voyager (perfil DeepSeek) | revisado 2026-12-21 | `a[href^="/a/chat/s/"]`, `.ds-virtual-list.ds-scroll-area`, `[data-virtual-list-item-key]`, `textarea.ds-scroll-area` |
| jackwener/OpenCLI `clis/deepseek/utils.js` | revisado 2026-12-21 | URLs `/a/chat/s/<uuid>`, detección de login, expansión del sidebar |
| maresin/deepseek-automation-api | revisado 2026-12-21 | catálogo de selectores de enlaces de chat |
| snapgent | revisado 2026-12-21 | refuerzo de selectores de mensajes |

**Añadidos de Fase 2 (revisados el 2026-12-22 y verificados en vivo ese mismo día):** `NEW_CHAT_PATH_PATTERN` (`/` o `/a/chat` con barra opcional), `SELECTORS.composerCandidates` (con `textarea.ds-scroll-area` como primera opción y alternativas genéricas `textarea[placeholder]`, `[contenteditable="true"][role="textbox"]`, `div[contenteditable="true"]`, `textarea`), `SELECTORS.composerExcludedAncestors`, `SELECTORS.chatContainerCandidates` (`.ds-virtual-list-items`, `.ds-virtual-list.ds-scroll-area`, `main`) y los helpers `extractSessionIdFromPath`, `isNewChatPath`, `findChatContainer`. El composer filtra campos ocultos/deshabilitados/`readonly` y los que están dentro del sidebar. Si el composer real de DeepSeek usara otra marca, el HUD no falla en silencio: abre el modal de copia.

### Verificación en vivo (2026-12-22, Chrome 160.0.8195.45, sesión real)

Se cargó `dist/` en Chrome con DeskDive y se contrastó el DOM real con DevTools (solo lectura):

- **Sidebar:** `a[href^="/a/chat/s/"]` y el contenedor con scroll se detectaron correctamente; el escaneo real devolvió **100 chats** con ids `dom:…`. Los enlaces reales no exponen fecha (`FECHA: —`), así que la fecha del chat se deriva de la captura (el sidebar tampoco mostraba fecha).
- **Composer:** un único `<textarea>` con clases `_27c9245 ds-scroll-area ds-scroll-area--show-on-focus-within ds-scroll-area--enabled _096f2d2a`, placeholder `Message DeepSeek`, 774×60; sin `[contenteditable="true"]`. El candidato `textarea.ds-scroll-area` coincide y `insertTextIntoComposer` pega el contexto correctamente (ver §12).
- **Transcripción:** existen `.ds-virtual-list.ds-scroll-area`, `.ds-virtual-list-items`, `[data-virtual-list-item-key]`, `.ds-message` (6–10 filas montadas según el punto del scroll), `.ds-collapsible-text`, `.fbb737a4`, `.ds-assistant-message-main-content`, `.ds-markdown` y `.ds-think-content`. La extracción de texto guardó los mensajes `user`/`assistant` completos, en orden y sin bloques de razonamiento (`Thought for`, páginas web, etc. no aparecen en `messages.json`).
- **Hallazgo clave:** con la pestaña de DeepSeek en segundo plano (`document.visibilityState === "hidden"`), la lista virtualizada **no mantiene montados los `.ds-message`**: `document.querySelectorAll('.ds-message').length === 0`. El lector esperaba 15 s una firma de mensajes y fallaba con `CHAT_NOT_READABLE`. Al traer la pestaña a primer plano, los mensajes se montan y la firma aparece en ~0,5 s. Está corregido en el background (ver §6, «Lectura de chats reales»).
- **HUD:** verificado en vivo en chat existente y en chat nuevo (`/`); ver §12 para el checklist completo.
- **Segunda pasada en vivo (mismo día):** el chat largo `Landing Imprematica.com` se leyó y guardó completo (62 mensajes, ≈49 264 tokens, ~41 s); el HUD (abierto antes de guardar) actualizó su desplegable de 4 a 5 chats sin recargar DeepSeek; el contexto pegado en el composer real mostró `--- INSTRUCCIONES ---` encima de `--- RESUMEN ---` con `Título: Landing Imprematica.com - 1` y, al cargarlo de nuevo, ` - 2`; el popup mostró el botón **Escanear**, que abrió el asistente ya en el paso 4 y sin `phase-pill`.

### Cómo validar en vivo (recomendado antes de usar con datos reales)

1. Inicia sesión en `https://chat.deepseek.com` en Chrome con la extensión cargada.
2. Abre un chat con varios mensajes (y otro con el sidebar largo, si es posible).
3. Abre el asistente y pulsa **Escanear**. Si el sidebar no se reconoce verás un error explícito (`SIDEBAR_NOT_FOUND`, `LOGIN_REQUIRED`, `NO_CHATS`…), no una lista vacía silenciosa.
4. Selecciona un par de chats y guárdalos en una carpeta de prueba; revisa `chats/*/messages.json` (texto completo, sin bloques de razonamiento, ambos roles).
5. Si algo falla, en la consola de la página (`F12`) inspecciona las clases reales y actualiza **solo** `src/content/deepseek/selectors.ts` (y sus comentarios de evidencia/fecha). `assertDeepSeekPage`, `findSidebarScrollContainer`, `findChatScrollContainer`, `findComposer`, etc. están pensados para fallar de forma explícita y fácil de diagnosticar.
6. Con la extensión activa, recarga DeepSeek: el HUD debe aparecer colapsado abajo a la derecha en un chat nuevo (`/`) y en uno existente (`/a/chat/s/…`).
7. Expande el HUD, elige un chat guardado y comprueba que el estado muestra `Se cargará el 100% (≈X)` o el aviso de truncado.
8. Pulsa **Cargar en el chat**: el contexto debe aparecer en el cuadro de texto real y el foco quedarse en él, sin que se envíe el mensaje. Si en su lugar se abre el modal de copia, el composer real no coincide con los candidatos de `selectors.ts`.
9. Prueba también en un chat nuevo y tras cambiar de chat dentro de la SPA (el HUD debe seguir montado y no duplicarse).

El modo de lectura asume: sidebar con enlaces `a[href^="/a/chat/s/"]` (posiblemente virtualizado, se hace scroll progresivo y se acumulan resultados por `href`), transcripción virtualizada (`.ds-virtual-list-items`, filas con `data-virtual-list-item-key`; se hace scroll de arriba abajo acumulando por clave) y navegación SPA al hacer click en el enlace (no se recarga la página, para no destruir el content script). Si la lectura no se completa en ~22 s devuelve `TIMEOUT`/`CHAT_NOT_READABLE` en vez de guardar un chat incompleto.

## 8. Errores, timeouts y reintentos

- **Sin pestaña de DeepSeek o sin content script:** `CONTENT_UNAVAILABLE` → mensaje claro en el paso 4 con acción para abrir `chat.deepseek.com`.
- **Selector de carpeta cancelado:** no es un error; se muestra un aviso y se puede volver a intentar.
- **Permiso de carpeta revocado:** `FOLDER_PERMISSION_DENIED` / `FOLDER_PERMISSION_PROMPT`; se detiene el guardado y se pide reconectar.
- **Chat ilegible / vacío / error de navegación:** `CHAT_NOT_READABLE`, `CHAT_EMPTY`, `NAVIGATION_FAILED`, `CHAT_NOT_FOUND`; queda en el log por chat y la cola sigue.
- **HUD (Fase 2):** `GET_REGISTRY` siempre responde con valores seguros (`active`, idioma, 64 000 / 0.30, `chats: []`, `folderMode`) y añade `ok: false` + `error` (`FOLDER_NOT_SELECTED`, `FOLDER_PERMISSION_PROMPT`/`DENIED`, `REGISTRY_CORRUPT`, `FILE_CORRUPT`); un registro corrupto no oculta `active` ni los límites de tokens. `GET_CHAT_MESSAGES` valida el id (`BAD_REQUEST`) y responde `CHAT_NOT_FOUND`, `CHAT_EMPTY` o `CHAT_READ_FAILED` (falta `messages.json`, JSON dañado o no es un array). En el HUD, el error de registro o de lectura muestra **Reintentar**; un fallo de inserción (`INSERT_FAILED` / `hud.errorInsert`) abre el modal de copia. Timeout de 10 s por petición del HUD.
- **Timeouts:** escaneo 15 s (`SCAN_TIMEOUT_MS`), lectura 150 s (`READ_TIMEOUT_MS`) en el service worker para cubrir chats muy largos; dentro del content script la lectura tiene ~90 s de presupuesto de scroll (además de la espera de conversación de 15 s y la navegación). Todos los envíos al content script llevan **un único reintento** (`MESSAGE_RETRIES = 1`, con 200 ms de pausa); los escaneos/lecturas en curso se deduplican (`inFlightScan` / `inFlightReads`) para que el reintento se una a la operación viva en lugar de lanzar otra.
- **Cancelar guardado:** el paso 5 permite cancelar entre chats; los ya escritos se conservan y el registro queda consistente.
- Los textos de error visibles están en `src/lib/i18n.ts` (`describeError` traduce cada `ErrorCode` en ES/EN).

## 9. Privacidad

- Permisos del manifest: `storage`, `downloads` (solo necesario para el fallback desactivado; Chrome no permite activarlo condicionalmente) y host `https://chat.deepseek.com/*`.
- Sin `fetch`/XHR a servidores propios, sin analítica, sin dependencias de red en tiempo de ejecución.
- Los datos solo salen de la página hacia el service worker de la extensión y de ahí a la carpeta elegida.
- El HUD solo lee el registro y los mensajes guardados cuando el usuario interactúa con él; escribe en el composer únicamente al pulsar **Cargar en el chat** y usa el portapapeles solo al pulsar **Copiar** en el modal. No modifica `messages.json` ni envía mensajes.

## 10. Tests unitarios

`npm test` → **16 archivos, 167 tests** (Vitest + `WxtVitest` + happy-dom con URL `https://chat.deepseek.com/`):

| Archivo | Cubre |
| --- | --- |
| `tests/slug.test.ts` | Fechas locales, `slugifyTitle`, colisiones `-2`/`-3`, longitud máxima. |
| `tests/i18n.test.ts` | Paridad de claves ES/EN, placeholders y README de disco (64000 / 0.30 / datos guardados). |
| `tests/tokens.test.ts` | Estimador, presupuesto útil, `buildContext` (vacío, cabe entero, truncado cronológico, mensaje único mayor que el presupuesto y que el límite de caracteres), `buildSummary` (200 caracteres, sin repeticiones), `formatContextForInjection` (incluye `--- INSTRUCCIONES ---` encima de `--- RESUMEN ---` con continuación, rol, ` - n` y cambios recientes), `buildContextTitle`, `sanitizeForContext` (emojis, invisibles, muletillas/cortesías, indentación), `CONTEXT_MAX_CHARS`/`computeMessageCharBudget`, `percentageToPercent` (1..99) y formato compacto (`18.4K`, `64K`). |
| `tests/selectors.test.ts` | Selectores centralizados, helpers de detección y rutas de chat nuevo. |
| `tests/chat-detection.test.ts` | `stableHashSync` = Web Crypto; `getCurrentChatId`; `detectChatReady` (nuevo/existente/rutas ajenas); `onChatReady` idempotente por chat, `pushState`/`replaceState`, mutaciones y desuscripción. |
| `tests/composer.test.ts` | `findComposer` (prioridad `textarea.ds-scroll-area`, `contenteditable`, filtros de sidebar/ocultos/deshabilitados) e `insertTextIntoComposer` (setter nativo + `input` + foco, ramas de `contenteditable`, sin clic en Enviar ni Enter). |
| `tests/hud.test.ts` | Montaje único, Shadow DOM aislado, posición fija, colapsado/expandido + `sessionStorage` + viewport estrecho; presupuesto y opciones; selección con aviso de 100 % o truncado; pegado en el composer, `Cargado ✓`, caché, sin auto-envío; modal de copia (Clipboard API, error, cierre con botón y `Esc`); errores de registro/lectura con **Reintentar**; contador ` - n` por chat persistente y reinicio tras remontar; refresco del registro al cambiar `cachedState` sin remontar (lista, selección y caché de mensajes); límite de caracteres del mensaje inyectado con texto limpio; textos en inglés. |
| `tests/content-boot.test.ts` | `bootHud`: monta el HUD en chat nuevo y existente solo con `active: true`, no monta si está inactivo y espera a que transcripción y composer estén listos. |
| `tests/sidebar.test.ts` | Escaneo, lotes, virtualización, dedupe. |
| `tests/chat.test.ts` | Lectura de conversación, roles, exclusión de `thinking`, timestamps, errores. |
| `tests/registry.test.ts` | Parseo/validación, scaffold, guardado, `registry.tmp.json`, corrupción y `readSavedChatMessages`/`normalizeMessages` (carpeta o fichero ausente, JSON dañado, no-array, vacío → `CHAT_EMPTY`). |
| `tests/fallback-disabled.test.ts` / `fallback-enabled.test.ts` | Flag de descargas en ambos estados; espejo de mensajes en `chrome.storage.local` y `getDownloadChatMessages`; el `messages.json` descargado sigue siendo el array plano (esquema v1). |
| `tests/background-read.test.ts` | Relé de `READ_CHAT_REQUEST`: activa la pestaña de DeepSeek (y enfoca su ventana) mientras dura la lectura y restaura la pestaña/ventana anterior en éxito, error de negocio y fallo de canal; reintento único; activación no disponible (mejor esfuerzo); `SCAN_HEADERS_REQUEST` no cambia de pestaña. |
| `tests/background-hud.test.ts` | Handlers `GET_REGISTRY` y `GET_CHAT_MESSAGES` en modo carpeta (permisos, settings/profile/registro independientes, registro corrupto, chat inexistente, `messages.json` ausente) y en modo descargas (espejo, `FOLDER_NOT_SELECTED`, `REGISTRY_CORRUPT`, `CHAT_NOT_FOUND`, `CHAT_EMPTY`, `BAD_REQUEST`). |
| `tests/ui.test.ts` | Render del asistente y popup en happy-dom: pasos, idioma, estados, fila HUD, botón `Escanear`/`Scan`; el asistente arranca en el paso 4 cuando hay carpeta con permiso (con insignias `Ya guardado`), en el paso 3 si el permiso está pendiente, y sin `phase-pill`. |

`tests/helpers/memory-fs.ts` implementa un `FileSystemDirectoryHandle` en memoria para probar la lógica de disco sin navegador. `tests/background-hud.test.ts` simula el handle/permiso de carpeta con `vi.mock` y usa el espejo de `fakeBrowser.storage.local` para el modo descargas.

## 11. Prueba de humo E2E en Chrome real (`npm run test:e2e`)

`e2e/run.mjs` arranca Chrome real en modo headless (`--headless=new`), carga la extensión **real** desde `dist/` y recorre las Fases 1 y 2 completas. Qué es real y qué se simula:

| Real | Simulado / sustituido |
| --- | --- |
| Extensión `dist/` cargada sin empaquetar (service worker, content script, wizard, popup, HUD en Shadow DOM, IndexedDB, `chrome.storage`, badge, `chrome.tabs`). | La página de DeepSeek: `e2e/page-html.mjs` sirve una SPA sintética en `https://chat.deepseek.com/*` interceptando con CDP `Fetch` (sidebar con 3 chats + “New chat”, transcripción virtualizada, bloques `.ds-think-content` que no deben filtrarse, `<textarea class="ds-scroll-area">` como composer, botón Send y navegación SPA con `history.pushState`). |
| Guardado con File System Access API a través de un handle de directorio real. | El selector nativo de carpetas: se sustituye `window.showDirectoryPicker` por un handle OPFS (`injectcontext-data`) para poder automatizar sin diálogo del sistema. |
| Verificación del contenido en disco leyendo la carpeta por el handle guardado en IndexedDB. | El portapapeles del modal de copia se prueba con un clic real de ratón vía CDP (en headless el resultado puede ser `Copied ✓` o el aviso manual; esta ejecución obtuvo `Copied ✓`). |

Qué comprueba:

1. Bienvenida en inglés, stepper de 6 pasos, foco en el título, pill `Inactive`.
2. Cambio inmediato ES ↔ EN en el paso 2 (título, stepper, `document.title`, footer) y comprobación de que no existe `.phase-pill`.
3. Carpeta: `showDirectoryPicker({ mode: 'readwrite' })`, scaffold y mensaje `Folder ready: injectcontext-data`.
4. Escaneo: 3 chats con títulos, fechas y badges `New`.
5. Selección de 2 chats y guardado con cola (progreso y cancelación visibles, resultado `2 / 0 errores / ≈ tokens`).
6. Activación: `settings.json` con `active: true`, badge `ON`, estado cacheado, pestaña del asistente cerrada.
7. Popup: `Active`, proveedor, `2 chats`, carpeta, fila `HUD: Active on DeepSeek`, nota de fase y botón `Scan`.
8. Disco: `README.md`, `profile.json`, `settings.json`, `registry.json`, `chats/<fecha>_<slug>/{meta,messages}.json`, `backups/`, sin `.tmp`; sin bloques de razonamiento; timestamps crecientes; slugs `2026-12-20_paella-recipe` y `2026-12-19_trip-to-japan`.
9. **Scan:** pulsar el botón abre una pestaña nueva del asistente que arranca **directamente en el paso 4** (`Step 4 of 6`, stepper con 3 pasos hechos, sin `phase-pill`), lanza el escaneo sola y marca `Already saved`, `Already saved`, `New`; los pasos 1–3 quedan habilitados en el stepper y 4–6 deshabilitados.
10. **HUD (Fase 2):** la pestaña sintética de DeepSeek se abrió antes de activar la extensión y **no se recarga**; el HUD aparece de forma reactiva (vía `chrome.storage.onChanged`) en el chat existente, colapsado, con un único host, dentro del Shadow DOM (sin fugas a los selectores de la página), fijo a 16 px de la esquina inferior derecha, con `z-index` máximo, `pointer-events: none` en el host y la línea `Max context: 64K · Usable budget: 44.8K (70%)`. El desplegable lista los 2 chats guardados con sus tokens estimados.
11. Expandir con clic en la píldora, elegir `Paella recipe`: estado `100% will be loaded (≈48)` y botón habilitado. Pulsar **Load into chat**: el contexto aparece en el `<textarea>` real (`[Contexto de conversación previa — InjectContext]`, `--- INSTRUCCIONES ---` encima de `--- RESUMEN ---` con continuación/rol/` - n`/cambios recientes, `[summary] Título: Paella recipe - 1`, mensajes `[user]`/`[assistant]`, `[Fin del contexto]`), sin bloques `thinking`, sin aviso de truncado, el foco queda en el composer y el botón muestra `Loaded ✓` (vuelve a `Load into chat` a los ~2 s). **El botón Send no recibe ningún clic y no se dispara ningún evento Enter**; el texto permanece igual tras esperar.
12. Modal de copia: con el composer oculto (`display: none`), pulsar de nuevo el botón abre el modal con el error `Could not insert the text` (sin botón Reintentar), el texto completo de solo lectura con el sufijo incrementado (`Título: Paella recipe - 2`) y el botón `Copy`; el clic real en `Copy` muestra `Copied ✓`; `Close` cierra el modal dejando el panel abierto.
13. Navegación SPA a un chat nuevo (`New chat` → `/`): sigue habiendo un solo HUD montado; elegir `Trip to Japan` y cargar pega su contexto (`--- INSTRUCCIONES ---` + `[summary] Título: Trip to Japan - 1`, mensajes) en el composer vacío sin enviar nada.
14. **Refresco del HUD sin recargar:** desde la pestaña del asistente (paso 4, aún abierta) se selecciona y guarda `Project ideas`; el HUD de la pestaña de DeepSeek (mismo nodo host, sin recargar) pasa de 3 a 4 opciones en el desplegable con `Project ideas (≈25 tok)`.

Capturas generadas en `e2e/shots/` (`01-welcome-en.png` … `11-popup-active.png`, `12-wizard-scan-step.png`, `13-scan-resaved.png`, `15-hud-collapsed.png`, `16-hud-expanded.png`, `17-hud-loaded.png`, `18-hud-copy-modal.png`, `19-hud-new-chat.png`, `20-hud-refreshed-registry.png`). Si falla, deja `99-*.png` con el estado del error.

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

## 12. Fases 2 y 3: estado, checklist manual §3.4 y TODOs v0.2

### Lo implementado en Fases 2 y 3

| Tema | Dónde | Estado |
| --- | --- | --- |
| HUD flotante aislado (Shadow DOM), colapsable, con `sessionStorage`, ventana estrecha y foco visible | `src/content/hud/index.ts`, `hud.css` | ✅ |
| Detección de chat nuevo (`/`, `/a/chat`) y existente (`/a/chat/s/<uuid>`) + navegación SPA | `src/content/deepseek/chat-detection.ts` | ✅ |
| Presupuesto útil (`context_max_tokens × (1 − reserve_ratio)`) | `src/lib/tokens.ts` | ✅ |
| Truncado por sufijo, resumen heurístico `[summary]` y formato fijo del contexto | `src/lib/tokens.ts` | ✅ |
| Inyección en composer (`textarea`/`contenteditable`) **sin auto-enviar** | `src/content/deepseek/composer.ts` + HUD | ✅ |
| Modal de copia como alternativa si falla la inserción | HUD | ✅ |
| Mensajes `GET_REGISTRY` y `GET_CHAT_MESSAGES` (carpeta y espejo de descargas) | `src/background/index.ts`, `registry.ts`, `fallback.ts` | ✅ |
| i18n ES/EN completa (HUD, errores, popup, README de disco) | `src/lib/i18n.ts` | ✅ |
| Popup con fila de estado del HUD; wizard actualizado | `src/popup/*`, `src/wizard/*` | ✅ |
| Lectura de chats reales: la transcripción virtualizada solo se monta con la pestaña visible | `src/background/index.ts` (`revealTabForReading`, `handleReadChat`) | ✅ |
| Lectura de chats muy largos (presupuesto de scroll 90 s, relé 150 s, extracción optimizada por clave de fila) | `src/content/deepseek/chat.ts`, `src/messages/contracts.ts` | ✅ |
| Instrucciones del contexto (`--- INSTRUCCIONES ---` encima de `--- RESUMEN ---`), nombre `<chat> - n` y contador persistente | `src/lib/tokens.ts`, HUD, `STORAGE_KEYS.contextLoadCounts` | ✅ |
| Refresco del HUD al guardar chats sin recargar DeepSeek | `src/content/hud/index.ts` (`storage.onChanged` → `refreshRegistry`) | ✅ |
| Popup «Escanear» y asistente arrancando en el paso 4; `phase-pill` eliminada | `src/popup/*`, `src/wizard/*`, `src/lib/i18n.ts` | ✅ |
| Limpieza del texto inyectado (emojis, invisibles, muletillas/cortesías) y límite de 30 000 caracteres por mensaje | `src/lib/tokens.ts` (`sanitizeForContext`, `CONTEXT_MAX_CHARS`, `computeMessageCharBudget`), HUD | ✅ |
| Tests unitarios (16 archivos, 167 tests) y E2E en Chrome real con HUD | `tests/`, `e2e/` | ✅ |
| Documentación (README, este documento, README de disco) | `README.md`, `docs/`, `i18n.ts` | ✅ |

### Checklist manual §3.4 (instalación real en Chrome con DeskDive)

> **Resultado final (2026-12-22, Chrome 160.0.8195.45, sesión real de DeepSeek, tras las correcciones del lector y la segunda pasada de cambios):** verificados en vivo todos los puntos aplicables. Evidencias en `e2e/shots/deskdive/` (`00`–`38`; `07` es el fallo previo a la corrección de visibilidad de pestaña).

- [x] **1. Carga:** `chrome://extensions` → Modo de desarrollador → **Cargar descomprimida** → `dist/`. Aparece *InjectContext 0.1.0* (ID `bgmklmiodaaklddgcjbphdbjpjdedemk`), habilitada y sin errores; el badge se pone `ON` al activar.
- [x] **2. Sin activar:** popup con `Inactiva`, `0 chats`, `Sin carpeta conectada`, `HUD: Inactivo (activa la extensión)`. En DeepSeek no aparece HUD mientras `active` es `false`.
- [x] **Wizard e idioma:** bienvenida en español, cambio inmediato ES → EN → ES; tras recargar la extensión, la carpeta `e2e-data` se reconoce y el permiso persistente («Permitir en todas las visitas») se reutiliza sin volver a pedirlo.
- [x] **Carpeta:** selector nativo de Chrome + permiso «¿Permitir que este sitio edite archivos?». Scaffold real en `e2e-data/` (`README.md`, `profile.json`, `settings.json`, `registry.json`, `chats/`, `backups/`). El primer escaneo tras cargar la extensión falló con `CONTENT_UNAVAILABLE` porque la pestaña de DeepSeek ya estaba abierta antes de instalar la extensión; tras recargarla y pulsar **Reintentar**, funcionó.
- [x] **Escaneo real:** 100 chats del sidebar real (`Se han cargado 100 chats. Mostrando 100 de 100`) con ids `dom:…`; fechas `—` (el sidebar no expone fecha en el DOM).
- [x] **Guardado real (con corrección):** la primera pasada dio `0 guardados / 2 errores` con `CHAT_NOT_READABLE` en `ENGLISH CLASS` y `HostGator`. Con logs temporales en el content script se confirmó la causa: pestaña en segundo plano (`visibility: "hidden"`), `0` `.ds-message` montados, `sigLength: 0`; el timeout de 15 s de `waitForConversation` saltaba siempre. Corrección en el background (`revealTab: true` en `READ_CHAT_REQUEST`: activa la pestaña de DeepSeek y enfoca su ventana durante la lectura, y restaura la pestaña del asistente al terminar). Segunda pasada: **`2 guardados / 0 errores / ≈ 8013 tokens estimados`**, con `ENGLISH CLASS` (12 mensajes, ≈2357 tok) y `HostGator` (10 mensajes, ≈5656 tok) en `e2e-data/chats/2026-12-22_*/messages.json`; alternancia `user`/`assistant`, `create_time` monótono y sin bloques de razonamiento (`Thought for`, «web pages», etc. ausentes). Logs de la lectura corregida: `visibility: "visible"`, firma de ~525–864 caracteres en ~0,5 s, `readTranscript: ok: true`.
- [x] **Activación y HUD reactivo:** paso 6 → `Activar extensión` → `settings.json` con `active: true`, badge `ON` y pestaña del asistente cerrada. El HUD apareció **sin recargar** la pestaña de DeepSeek que ya estaba abierta (vía `chrome.storage.onChanged`), colapsado abajo a la derecha (píldora `Contexto —`), sin tapar el composer.
- [x] **HUD expandido y selección:** panel `Contexto a cargar`, `Contexto máximo: 64K · Presupuesto útil: 44.8K (70%)`, desplegable con `ENGLISH CLASS (≈2.4K tok)` y `HostGator (≈5.7K tok)`; al elegir `ENGLISH CLASS`, estado `Se cargará el 100% (≈2.4K)` y botón naranja habilitado.
- [x] **Inyección en el composer real, sin envío:** al pulsar **Cargar en el chat**, el `<textarea>` real de DeepSeek mostró el contexto completo con el formato esperado (`[Contexto de conversación previa — InjectContext]`, `--- RESUMEN ---`, `[summary] Título: ENGLISH CLASS`, `Inicio:`/`Final:`, `--- MENSAJES ---`, `[user]`/`[assistant]`, `[Fin del contexto]`). La conversación no cambió, no se añadió ningún mensaje y el botón de enviar no se pulsó; el portapapeles no se tocó.
- [x] **Truncado:** bajando `context_max_tokens` en `settings.json` a 3000 (presupuesto 2.1K) y recargando, el HUD mostró `Contexto máximo: 3K · Presupuesto útil: 2.1K (70%)` y, al elegir `HostGator`, el aviso `⚠ Se cargará el 37% más reciente (≈2.1K de ≈5.7K)`. Al cargar, el composer recibió solo los mensajes recientes y el aviso `[InjectContext] Contexto truncado: se incluyen los últimos 37% de la conversación.` antes de `[Fin del contexto]`. Con un presupuesto menor que el último mensaje (300 tokens) el HUD muestra `0%` y no incluye mensajes (comportamiento esperado de `buildContext`). `settings.json` se restauró a 64000 / 0.30.
- [x] **Chat nuevo por SPA:** desde el chat existente, **New chat** (`/`) mantuvo un único HUD montado (sin duplicar), con la misma sesión y presupuesto; elegir `ENGLISH CLASS` y cargar pegó el contexto en el composer vacío del chat nuevo sin enviarlo.
- [x] **Desactivar / reactivar:** con `settings.active: false` y la página recargada, el HUD no se monta (página limpia); al volver a `active: true` y recargar, reaparece.
- [x] **Escanear y arranque directo en el paso 4 (en vivo):** el popup muestra el botón **Escanear**; al pulsarlo se abre el asistente en `PASO 4 DE 6` (stepper con Bienvenida/Idioma/Carpeta hechos), empieza a escanear solo y muestra 100 chats con `Ya guardado`/`Nuevo`; la barra superior ya no tiene `phase-pill` (solo la pill `Activa` y ES/EN).
- [x] **Chat muy largo (Landing Imprematica.com):** antes devolvía `TIMEOUT` («DeepSeek tardó demasiado en responder.») con el presupuesto de 22 s / 30 s. Con el presupuesto actual se guardó **1 guardado / 0 errores / ≈ 49.264 tokens** en ~41 s: `chats/2026-12-22_landing-imprematica-com/messages.json` con **62 mensajes** (31 `user` + 31 `assistant`), `create_time` monótono; el resto de chats guardados siguen intactos.
- [x] **HUD se refresca sin recargar DeepSeek:** con el HUD ya montado en la pestaña de DeepSeek (abierta antes de guardar), tras guardar `Landing Imprematica.com` desde el asistente el desplegable pasó de 4 a **5 chats** (incluye `Landing Imprematica.com (≈49.3K tok)`) sin recargar la página ni remontar el HUD.
- [x] **Instrucciones del contexto y nombre ` - n`:** al seleccionar `Landing Imprematica.com` el HUD mostró `⚠ Se cargará el 87% más reciente (≈43K de ≈49.3K)`; al pulsar **Cargar en el chat** el composer real recibió `[Contexto de conversación previa — InjectContext]`, `--- INSTRUCCIONES ---` (continuación de otro chat, solo leer/guardar el contexto, rol adecuado con ejemplos, nombre `<chat> - n`, solo cambios recientes y confirmar que está listo para el siguiente mensaje) **encima de** `--- RESUMEN ---`, con `[summary] Título: Landing Imprematica.com - 1`; al volver a cargar el mismo chat el título pasó a `Landing Imprematica.com - 2`; al final `[InjectContext] Contexto truncado: se incluyen los últimos 87% de la conversación.` y `[Fin del contexto]`. Nada se envió y el composer se limpió.
- [x] **Límite de caracteres y limpieza (chat nuevo con envío real):** el contexto de 43K tokens de `Landing Imprematica.com` hacía que DeepSeek mostrara «Content is too long. Please shorten it and try again.» al enviar. Con `CONTEXT_MAX_CHARS = 30_000` y `sanitizeForContext`, el HUD pasó a mostrar `⚠ Se cargará el 14% más reciente (≈6.9K de ≈49.3K)`; el contexto pegado en un chat nuevo midió **26 359 caracteres** (portapapeles), **0 emojis** (antes 286), sin muletillas/cortesías, con `--- INSTRUCCIONES ---` antes de `--- RESUMEN ---`, `Título: Landing Imprematica.com - 4` y 10 mensajes. Se pulsó **Enviar** manualmente en ese chat nuevo: el mensaje se aceptó sin error y DeepSeek respondió tomando el rol pedido («Desarrollo web senior para Impremática.com (Astro)»), reteniendo las decisiones activas más recientes y confirmando «Listo para el siguiente mensaje». El chat de prueba quedó en el historial como «Contexto leído».
- [ ] **Modal de copia en vivo:** no se forzó en la sesión real (requeriría ocultar el composer real con DevTools); el composer real se reconoció siempre. Está cubierto por 4 tests unitarios y por el E2E headless (incluido clic real en **Copiar** → `Copiado ✓`).
- [ ] **Network:** no se inspeccionó el panel Network en vivo; por código no hay `fetch`/XHR propios y se comprobó que cargar contexto solo lee los ficheros y no modifica `messages.json` ni `registry.json`.

Estado final dejado en el equipo: extensión cargada y **activa** (badge `ON`), carpeta `e2e-data/` conectada con 5 chats guardados (`ENGLISH CLASS`, `HostGator`, `Local AI`, `QMaticFDM: Calculadora 3D` y `Landing Imprematica.com`; añadida a `.gitignore`, igual que `e2e/shots/` y las capturas), pestaña de DeepSeek en el chat de prueba «Contexto leído» (se puede borrar) con el HUD colapsado en la píldora `Contexto ≈49.3K`, y `dist/` reconstruido con el código final.

### TODOs v0.2

| Tema | Dónde | TODO |
| --- | --- | --- |
| Verificación en vivo | `src/content/deepseek/selectors.ts` + `src/background/index.ts` | Los selectores de sidebar, transcripción y composer están verificados el 2026-12-22. Si DeepSeek cambia el DOM (clases `ds-*`, composer o virtualización), repetir la checklist §3.4 y actualizar fecha/evidencia. |
| Pestaña visible al leer | `src/background/index.ts` | `handleReadChat` activa la pestaña de DeepSeek durante la lectura (`revealTab: true`). No quitarlo sin una alternativa: con la pestaña oculta la lista virtualizada no monta `.ds-message`. |
| Presupuesto de lectura | `src/content/deepseek/chat.ts`, `src/messages/contracts.ts` | `READ_SCROLL_BUDGET_MS` (90 s) y `READ_TIMEOUT_MS` (150 s) están dimensionados para chats muy largos; si aparecen chats aún mayores, valorar scroll adaptativo o lectura incremental. |
| Contador ` - n` | `chrome.storage.local` (`contextLoadCounts`) | Se puede reiniciar borrando esa clave de `chrome.storage.local`; valorar un botón «reiniciar contador» o mostrar el `n` en el HUD. |
| Contexto de usuario | `profile.json` → HUD | Incorporar `profile.user.name` y `profile.user.preferences` al contexto inyectado (hoy solo se conservan en disco). |
| Copias de seguridad | `backups/` | La carpeta ya se crea vacía; definir cuándo y cómo se copian registro/chats antes de sobrescribir. |
| Botón “Abrir carpeta” | HUD | La clave `hud.openFolder` existe pero el botón está oculto: Chrome no permite abrir el explorador en una carpeta arbitraria de File System Access. Valorar una alternativa (p. ej. `chrome.downloads.showDefaultFolder` en modo descargas). |
| Resumen editable | HUD | Permitir revisar/editar el resumen antes de pegar o regenerarlo con el modelo. |
| Modo descargas | `fallback.ts` | El espejo de mensajes vive en `chrome.storage.local` (límite ~10 MB en local); valorar `unlimitedStorage` o avisar cuando el registro crezca. |
| Accesibilidad del modal | HUD | Añadir trampa de foco (focus trap) dentro del diálogo de copia. |
| E2E con DOM real | `e2e/` | Automatizar una prueba contra una sesión real cuando sea viable; hoy el E2E usa la SPA sintética. |

## 13. Notas de mantenimiento

- **Añadir o cambiar texto visible:** siempre en `src/lib/i18n.ts` (ES y EN); `tests/i18n.test.ts` verifica la paridad. El README de disco también sale de ahí (`diskReadme.content`).
- **Cambiar selectores:** solo en `src/content/deepseek/selectors.ts`; actualiza la fecha de revisión y la evidencia. `composer.ts` y `chat-detection.ts` no contienen selectores propios.
- **Lectura de chats:** `READ_CHAT_REQUEST` se envía con `revealTab: true` porque la transcripción virtualizada de DeepSeek solo monta `.ds-message` con la pestaña visible; el background activa la pestaña y restaura la anterior. `tests/background-read.test.ts` cubre ese contrato. Los presupuestos de lectura (`READ_SCROLL_BUDGET_MS` 90 s, `READ_TIMEOUT_MS` 150 s) permiten chats muy largos (probado con 62 mensajes / ≈49K tokens).
- **Formato del contexto:** `CONTEXT_INSTRUCTIONS` y `buildContextTitle` viven en `src/lib/tokens.ts` y se prueban en `tests/tokens.test.ts`; el contador ` - n` se guarda en `chrome.storage.local` bajo `STORAGE_KEYS.contextLoadCounts`. Si se cambia el texto de las instrucciones, actualizar también las aserciones de `tests/tokens.test.ts`, `tests/hud.test.ts` y `e2e/run.mjs`.
- **Límite de caracteres y limpieza:** `CONTEXT_MAX_CHARS = 30_000` en `src/lib/tokens.ts` es el tope del mensaje inyectado completo (DeepSeek rechaza ~40 000+ caracteres). Si DeepSeek cambia su límite, ajustar esa constante; el HUD y `computeMessageCharBudget` lo aplican automáticamente. La limpieza (`sanitizeForContext`) solo afecta al texto inyectado, nunca a `messages.json`. No versionar capturas: `e2e/shots/`, `e2e-data/`, `capturas/`, `screenshots/` y formatos `*.jpg/*.jpeg/*.webp/*.gif/*.bmp` están en `.gitignore`; los únicos PNG versionados son los iconos de `public/icons/`.
- **Activar el fallback de descargas:** `FS_DOWNLOAD_FALLBACK_ENABLED = true` en `src/lib/flags.ts`, recompilar y revisar los tests de fallback.
- **Tamaño del bundle:** `background.js` (~1,15 MB) y `content-scripts/content.js` (~1,17 MB) incluyen cada uno la tabla `cl100k_base` de `js-tiktoken` (el service worker para `tokens_est`, el content script para el HUD); el total de `dist/` es ~2,43 MB. Es el precio de estimar tokens sin red; si se quiere reducir, habría que mover el cálculo al background o compartir un chunk.
- **Versión/estructura:** `EXTENSION_VERSION = '0.1.0'` y `SCHEMA_VERSION = 1` en `src/lib/constants.ts`; contratos en `src/messages/contracts.ts`.
