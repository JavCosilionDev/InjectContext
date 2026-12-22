# InjectContext

**Guarda tus chats de DeepSeek en tu disco y reutilízalos como contexto.** 100 % local: sin cuentas, sin servidores propios y sin telemetría.

Extensión de Chrome (Manifest V3) para `chat.deepseek.com` que lee tus conversaciones directamente del DOM, las guarda como JSON legibles en la carpeta que elijas y, cuando la extensión está activa, muestra un HUD flotante para elegir un chat guardado y pegar su contexto (resumen + mensajes) en el cuadro de texto. **Nunca envía mensajes automáticamente**: tú revisas y pulsas Enviar.

`v0.1.0` · Fases 1, 2 y 3 completadas · Licencia MIT

---

## Estado del proyecto

| Fase | Estado | Incluye |
| --- | --- | --- |
| **Fase 1 — Guardar chats** | ✅ Completada | Asistente de 6 pasos, escaneo del sidebar, lectura de conversaciones, guardado local, popup, activación de la extensión, interfaz ES/EN. |
| **Fase 2 — Usar el contexto** | ✅ Completada | HUD flotante en chats nuevos y existentes, presupuesto y truncado de tokens, resumen heurístico `[summary]`, inyección en el composer (sin auto-enviar), modal de copia como alternativa, detección de chats SPA. |
| **Fase 3 — Pulido y entrega** | ✅ Completada | i18n ES/EN completa (HUD, errores y README de disco), popup con estado del HUD, accesibilidad y movimiento reducido, documentación, tests unitarios y E2E. |

## Características

- **Solo DOM, sin APIs internas:** el content script lee los chats y escribe en el composer como lo haría una persona; no llama a APIs de DeepSeek ni a servidores externos.
- **Guardado en tu carpeta:** usa la File System Access API (`showDirectoryPicker`) y escribe un contrato claro de ficheros JSON (`README.md`, `profile.json`, `settings.json`, `registry.json`, `chats/…`).
- **Asistente guiado:** bienvenida → idioma → carpeta → escaneo → confirmar y guardar → activar. Cambio inmediato español ↔ inglés.
- **Guardado fiable:** cola secuencial con pausas de 300–800 ms, cancelación, log de errores por chat y registro actualizado mediante `registry.tmp.json` + validación. Los chats muy largos se leen recorriendo toda la transcripción virtualizada (hasta ~90 s por chat; p. ej. 62 mensajes / ≈49 000 tokens).
- **HUD flotante:** abajo a la derecha (16 px), colapsado por defecto, en Shadow DOM para aislarlo de DeepSeek; aparece tanto en chats nuevos (`/`, `/a/chat`) como en chats existentes (`/a/chat/s/<uuid>`). Se actualiza solo: al guardar chats nuevos desde el asistente, el desplegable del HUD se refresca **sin recargar DeepSeek**.
- **Contexto con presupuesto y límite de DeepSeek:** 64 000 tokens de contexto máximo y reserva del 30 % → 44 800 tokens útiles. Además, el mensaje inyectado completo se limita a **30 000 caracteres** para no superar el tope por mensaje de DeepSeek (~40 000 caracteres, error «Content is too long. Please shorten it and try again.»). Si el chat no cabe, se incluyen los mensajes más recientes y se avisa del porcentaje. Estimación aproximada con `js-tiktoken` (`cl100k_base`), siempre marcada con `≈`.
- **Texto limpio antes de inyectar:** se eliminan emojis/pictografías y caracteres invisibles, se quitan muletillas y cortesías vacías («¡Hola!», «Claro,», «Espero que te ayude», «Si tienes más preguntas…», «En resumen,», equivalentes en inglés) y se compactan espacios y líneas en blanco manteniendo la indentación del código.
- **Resumen local `[summary]`:** título + primeros y últimos mensajes (recortados a 200 caracteres), generado en el navegador sin red.
- **Instrucciones para el modelo:** antes de `--- RESUMEN ---` se añade una sección `--- INSTRUCCIONES ---` que indica que es la continuación de otro chat, que solo debe leer/guardar el contexto, que adapte el rol al chat (con ejemplos), que use el nombre del chat anterior con sufijo ` - n` (n = veces que se ha cargado ese contexto) y que solo tenga en cuenta los cambios más recientes (lo eliminado no está activo en el proyecto).
- **Inyección segura:** pega el contexto en el cuadro de texto y enfoca el campo; **nunca** pulsa Enviar ni simula Enter. Si no encuentra el composer, abre un modal con el texto para copiar manualmente.
- **Popup informativo:** estado activo/inactivo, proveedor, nº de chats guardados, carpeta conectada, estado del HUD y botón **Escanear**, que abre el asistente directamente en el paso 4 (Escaneo) cuando la carpeta y el permiso ya están configurados.
- **Privacidad por diseño:** sin backend, sin analítica, sin cuentas; los datos solo van de la página a tu carpeta.

## Tecnología

- [WXT](https://wxt.dev) 0.20 + TypeScript estricto
- Chrome Manifest V3 (service worker + content script)
- File System Access API + IndexedDB (handle de carpeta) + `chrome.storage.local`
- `js-tiktoken` (`cl100k_base`) para estimar tokens en local
- Vitest + happy-dom para tests unitarios y un E2E con Chrome real vía CDP

## Instalación y compilación

Requisitos: Node.js 20+ y Chrome de escritorio.

```powershell
npm install        # dependencias + wxt prepare
npm run compile    # comprobación de tipos (tsc --noEmit)
npm test           # 167 tests unitarios
npm run build      # extensión cargable en dist/
npm run test:e2e   # (opcional) prueba de humo en Chrome real
```

| Script | Qué hace |
| --- | --- |
| `npm run dev` | Modo desarrollo de WXT |
| `npm run build` | Genera `dist/` listo para cargar |
| `npm run compile` | TypeScript estricto, sin emitir |
| `npm test` | Tests unitarios con Vitest |
| `npm run test:e2e` | E2E con Chrome headless + capturas en `e2e/shots/` |

### Cargar en Chrome

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige la carpeta `dist/`.
4. (Opcional) Fija el icono de InjectContext en la barra: muestra el badge `ON` cuando la extensión está activa.

`dist/`, `node_modules/`, `.wxt/` y `e2e/shots/` son artefactos generados y no se versionan.

## Uso

1. Inicia sesión en [chat.deepseek.com](https://chat.deepseek.com) en Chrome.
2. Pulsa el icono de InjectContext y después **Escanear**: se abre el asistente en una pestaña nueva. La primera vez empieza en la bienvenida (idioma → carpeta → escaneo → guardado → activar); cuando ya hay carpeta y permiso concedidos, **se abre directamente en el paso 4 (Escaneo)** y empieza a escanear solo.
3. Selecciona los chats y pulsa **Siguiente** → **Guardar**. Los chats ya guardados aparecen como *Ya guardado*; si vuelves a guardar uno, se actualiza en su carpeta.
4. Vuelve a pulsar **Escanear** cuando quieras guardar chats nuevos. Si necesitas cambiar de carpeta o revisar la configuración, usa el stepper del asistente para volver a los pasos anteriores (los pasos 1–3 siguen disponibles).
5. Con la extensión activa, abre o recarga DeepSeek: el HUD aparece abajo a la derecha.

### Uso del HUD en DeepSeek

1. Pulsa la píldora **Contexto** (abajo a la derecha) para expandir el panel. Si guardas más chats con el asistente, el desplegable se actualiza solo en cuanto se guardan, sin recargar DeepSeek.
2. Elige un chat guardado en el desplegable: el HUD muestra los tokens estimados y si se cargará completo (`Se cargará el 100% (≈X)`) o truncado (`⚠ Se cargará el X% más reciente (≈X de ≈Y)`).
3. Pulsa **Cargar en el chat**: se pega en el cuadro de texto el bloque `[Contexto de conversación previa — InjectContext]` con `--- INSTRUCCIONES ---` (continuación del chat, solo leer el contexto, rol adecuado, nombre `<chat> - n`, solo cambios recientes), `--- RESUMEN ---` con `Título: <chat> - n`, los mensajes que caben en el presupuesto (tokens y como máximo 30 000 caracteres en total) y el aviso de truncado si corresponde. El texto se limpia antes de pegarlo: sin emojis, sin caracteres invisibles y sin muletillas/cortesías innecesarias. El botón confirma `Cargado ✓`.
4. El sufijo ` - n` empieza en ` - 1` para cada chat y sube (` - 2`, ` - 3`…) cada vez que vuelves a cargar el contexto de ese mismo chat guardado; el contador se guarda en `chrome.storage.local`.
5. Revisa el texto y pulsa Enviar tú mismo. Si el cuadro de texto no se reconoce, se abre un modal con el contexto completo y un botón **Copiar**.
6. `Esc` cierra el modal o colapsa el panel. El estado colapsado/expandido se recuerda por pestaña; en ventanas estrechas (< 480 px) empieza colapsado.

### Qué escribe en tu carpeta

```text
<carpeta elegida>/
├─ README.md              Explica la estructura y el uso del HUD (en el idioma elegido)
├─ profile.json           Idioma y preferencias del usuario
├─ settings.json          active, proveedor y límites de tokens (64000 / 0.30 por defecto)
├─ registry.json          Índice de chats guardados
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json        Título, fecha, nº de mensajes, tokens estimados, saved_at
│     └─ messages.json    [{ role, text, create_time }, ...] en orden
└─ backups/               Reservada para copias de seguridad
```

El esquema en disco sigue siendo la **versión 1**: la Fase 2 solo lee estos ficheros y no añade campos.

## Tests

- **Unitarios:** `npm test` → 16 archivos, 167 tests (slug, i18n, tokens/truncado/resumen/instrucciones, limpieza de texto y límite de caracteres, selectores, detección de chats, composer, HUD y refresco de registro, contador ` - n`, arranque del content script, relé de lectura con activación de pestaña, sidebar, lectura de chat, registro/FS en memoria, fallback de descargas, handlers `GET_REGISTRY`/`GET_CHAT_MESSAGES`, UI y arranque del asistente en el paso 4).
- **E2E:** `npm run test:e2e` carga la extensión real de `dist/` en Chrome headless y recorre las fases contra una página sintética de DeepSeek y una carpeta OPFS que sustituye al selector nativo. Verifica wizard, idioma, escaneo, guardado, contenido en disco, badge, popup, botón **Scan** abriendo el asistente en el paso 4, HUD (colapsado/expandido, selección, aviso de tokens, pegado en el composer sin auto-envío, modal de copia, instrucciones y sufijo ` - 1`/` - 2`, refresco del desplegable tras guardar otro chat sin recargar). Capturas en `e2e/shots/`.

## Aviso sobre los selectores de DeepSeek

`chat.deepseek.com` está detrás de AWS WAF y requiere sesión iniciada, por lo que los selectores se diseñaron a partir de observaciones públicas fechadas y proyectos open source (revisados el 2026-12-21 y 2026-12-22) y se centralizan en `src/content/deepseek/selectors.ts`. La validación en vivo posterior se resume aquí:

- **Primera prueba real (2026-12-22):** el sidebar (100 chats) y el composer real (`textarea.ds-scroll-area`, placeholder `Message DeepSeek`) funcionaron, pero el lector de conversaciones agotaba su espera y devolvía `CHAT_NOT_READABLE`. Causa encontrada: DeepSeek virtualiza la transcripción y **solo monta los `.ds-message` mientras la pestaña está visible**; durante el guardado la pestaña de DeepSeek está en segundo plano. Corrección: el background activa la pestaña de DeepSeek (y enfoca su ventana) mientras dura cada `READ_CHAT_REQUEST` y después restaura la pestaña del asistente.
- **Tras la corrección:** guardado real de `ENGLISH CLASS` (12 mensajes, ≈2357 tokens) y `HostGator` (10 mensajes, ≈5656 tokens) desde el sidebar real; HUD verificado en vivo (colapsado/expandido, aviso de 100 % y de truncado, pegado en el composer real sin enviar, chat nuevo por SPA, desactivación). El modal de copia se cubre con tests unitarios y E2E. Detalle y evidencias en [`docs/DESARROLLO.md`](docs/DESARROLLO.md) §3.4 y §7.
- **Segunda prueba real (2026-12-22, tras ampliar el lector de chats largos):** `Landing Imprematica.com` (chat largo: **62 mensajes, ≈49 264 tokens**) se guardó correctamente en ~41 s; el HUD se refrescó solo de 4 a 5 chats sin recargar DeepSeek, mostró el aviso de truncado (`⚠ Se cargará el 87% más reciente (≈43K de ≈49.3K)`) y el contexto inyectado incluyó `--- INSTRUCCIONES ---` encima de `--- RESUMEN ---` con `Título: Landing Imprematica.com - 1` y, al volver a cargarlo, ` - 2`.
- **Tercera prueba real (2026-12-22, chat nuevo con envío manual):** el contexto de `Landing Imprematica.com` (49.3K tokens) superaba el límite por mensaje de DeepSeek y provocaba «Content is too long. Please shorten it and try again.». Con el límite de 30 000 caracteres y la limpieza de texto, el contexto inyectado quedó en **26 359 caracteres**, sin emojis ni muletillas, con aviso `⚠ Se cargará el 14% más reciente (≈6.9K de ≈49.3K)`; se pegó en un chat nuevo y **se envió** sin error: DeepSeek respondió tomando el rol pedido y confirmando las decisiones más recientes («Listo para el siguiente mensaje»).

## Limitaciones conocidas

- Los tokens son una **aproximación** (`cl100k_base`), no el tokenizador real de DeepSeek.
- DeepSeek rechaza mensajes de más de ~40 000 caracteres («Content is too long…»); por eso el contexto inyectado completo se limita a 30 000 caracteres además del presupuesto de tokens. En chats muy largos se incluye solo la parte más reciente (el HUD lo indica con `⚠ Se cargará el X% más reciente`).
- Al guardar chats desde el asistente, la pestaña de DeepSeek pasa a primer plano mientras se lee cada conversación (su lista virtualizada solo monta los mensajes con la pestaña visible) y después se devuelve el foco a la pestaña del asistente. Un chat extremadamente largo puede tardar hasta ~90 s en leerse (la lectura se hace en tiempo real, recorriendo la conversación).
- El botón **Abrir carpeta** no se muestra en el HUD: Chrome no permite que una extensión abra el explorador en una carpeta arbitraria elegida con File System Access.
- El modo alternativo de descargas (`FS_DOWNLOAD_FALLBACK_ENABLED`) guarda una copia de los mensajes en `chrome.storage.local` para que el HUD funcione, ya que Chrome no permite releer los ficheros descargados.
- `profile.user` (nombre/preferencias) todavía no se incluye en el contexto inyectado.
- El resumen es heurístico (título + primeros/últimos mensajes), no un resumen generado por un modelo.

## Hoja de ruta (v0.2)

- Mantener actualizados los selectores y la lectura si DeepSeek cambia su DOM (repetir la checklist de §3.4).
- Incorporar `profile.user` (nombre y preferencias) al contexto inyectado.
- Copias de seguridad en `backups/`.
- Historial/registro de contextos cargados y opción de reordenar o editar el resumen antes de pegar.
- Más pruebas del HUD en Chrome real con el DOM de DeepSeek.

## Documentación

- [`docs/DESARROLLO.md`](docs/DESARROLLO.md): arquitectura, flujo de mensajes, contrato en disco, decisiones (IDs, slugs, timestamps, registro), tokens y formato del contexto, HUD, evidencia de selectores, errores y timeouts, pruebas, checklist manual §3.4 y TODOs detallados.

## Licencia

[MIT](LICENSE) © 2026 Javier Cosilion
