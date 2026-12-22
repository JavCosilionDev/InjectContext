# InjectContext

**Guarda tus chats de DeepSeek en tu disco y reutilízalos como contexto.** 100 % local: sin cuentas, sin servidores propios y sin telemetría.

Extensión de Chrome (Manifest V3) para `chat.deepseek.com` que lee tus conversaciones directamente del DOM, las guarda como JSON legibles en la carpeta que elijas y prepara la extensión para inyectar contexto en chats nuevos en la Fase 2.

`v0.1.0` · Fase 1 completada · Licencia MIT

---

## Estado del proyecto

| Fase | Estado | Incluye |
| --- | --- | --- |
| **Fase 1 — Guardar chats** | ✅ Completada | Asistente de 6 pasos, escaneo del sidebar, lectura de conversaciones, guardado local, popup, activación de la extensión, interfaz ES/EN. |
| **Fase 2 — Usar el contexto** | 🚧 Pendiente | HUD flotante, presupuesto y truncado de tokens, resumen, inyección de contexto en el composer (sin auto-enviar) y detección de chats nuevos. |

## Características

- **Solo DOM, sin APIs internas:** el content script lee los chats de `chat.deepseek.com` como lo haría una persona; no llama a APIs de DeepSeek ni a servidores externos.
- **Guardado en tu carpeta:** usa la File System Access API (`showDirectoryPicker`) y escribe un contrato claro de ficheros JSON (`README.md`, `profile.json`, `settings.json`, `registry.json`, `chats/…`).
- **Asistente guiado:** bienvenida → idioma → carpeta → escaneo → confirmar y guardar → activar. Cambio inmediato español ↔ inglés.
- **Guardado fiable:** cola secuencial con pausas de 300–800 ms, cancelación, log de errores por chat y registro actualizado mediante `registry.tmp.json` + validación.
- **Popup informativo:** estado activo/inactivo, proveedor, nº de chats guardados, carpeta conectada y botón **Reconfigurar**.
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
npm test           # 83 tests unitarios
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
2. Pulsa el icono de InjectContext y después **Reconfigurar**: el asistente se abre en una pestaña.
3. Sigue los 6 pasos: idioma, carpeta de destino, escaneo de chats, selección y guardado, y activación.
4. Vuelve a abrir **Reconfigurar** cuando quieras guardar chats nuevos o cambiar de carpeta; los chats ya guardados se reconocen y aparecen como *Ya guardado*.

### Qué escribe en tu carpeta

```text
<carpeta elegida>/
├─ README.md              Explica la estructura (en el idioma elegido)
├─ profile.json           Idioma y preferencias del usuario
├─ settings.json          active, proveedor y límites de tokens (64000 / 0.30 por defecto)
├─ registry.json          Índice de chats guardados
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json        Título, fecha, nº de mensajes, tokens estimados, saved_at
│     └─ messages.json    [{ role, text, create_time }, ...] en orden
└─ backups/               Reservada para copias de seguridad
```

## Tests

- **Unitarios:** `npm test` → 10 archivos, 83 tests (slug, i18n, tokens, selectores, sidebar, lectura de chat, registro/FS en memoria, fallback de descargas, UI).
- **E2E:** `npm run test:e2e` carga la extensión real de `dist/` en Chrome headless y recorre la Fase 1 completa contra una página sintética de DeepSeek y una carpeta OPFS que sustituye al selector nativo. Verifica wizard, idioma, escaneo, guardado, contenido en disco, badge, popup y reconfiguración. Capturas en `e2e/shots/`.

## Aviso sobre los selectores de DeepSeek

`chat.deepseek.com` está detrás de AWS WAF y requiere sesión iniciada, por lo que **el DOM real no pudo verificarse durante el desarrollo**. Los selectores están centralizados en `src/content/deepseek/selectors.ts` y se basan en observaciones públicas fechadas y proyectos open source (revisados el 2026-12-21). Antes de confiar en la extensión con datos reales, conviene validarla con una sesión de DeepSeek abierta; si el DOM cambia, solo hay que actualizar ese archivo.

## Hoja de ruta (Fase 2)

- HUD flotante en chats nuevos y existentes (`src/content/hud/index.ts`).
- Presupuesto de contexto, truncado y resumen heurístico (`src/lib/tokens.ts`).
- Inyección del contexto en el composer, nunca con auto-envío.
- Detección de chats nuevos en la SPA y uso de `profile.user`.
- Copias de seguridad en `backups/`.

## Documentación

- [`docs/DESARROLLO.md`](docs/DESARROLLO.md): arquitectura, flujo de mensajes, contrato en disco, decisiones (IDs, slugs, timestamps, registro), evidencia de selectores, errores y timeouts, pruebas y TODOs detallados.

## Licencia

[MIT](LICENSE) © 2026 Javier Cosilion
