import type { Language } from './types';

/**
 * Single source of truth for every visible string (wizard, popup, errors,
 * generated README on disk). Spanish is the reference dictionary; English must
 * implement the same keys (enforced by `satisfies`).
 */
const es = {
  'app.name': 'InjectContext',
  'app.tagline': 'Contexto local para tus chats de DeepSeek',
  'app.phaseBadge': 'Fase 1 · Solo local',
  'wizard.pageTitle': 'Asistente — InjectContext',
  'wizard.stateError': 'No se pudo leer el estado de la extensión: {detail}',
  'wizard.loading': 'Cargando estado…',
  'wizard.footerNote': 'Todo ocurre en tu navegador. Sin servidores ni telemetría.',
  'topbar.languageAria': 'Cambiar idioma',
  'steps.aria': 'Pasos del asistente',
  'common.next': 'Siguiente',
  'common.back': 'Atrás',
  'common.cancel': 'Cancelar',
  'common.retry': 'Reintentar',
  'common.continue': 'Continuar',
  'common.error': 'Error',
  'common.optional': 'opcional',
  'common.stepOf': 'Paso {current} de {total}',

  'steps.welcome': 'Bienvenida',
  'steps.language': 'Idioma',
  'steps.folder': 'Carpeta',
  'steps.scan': 'Escaneo',
  'steps.save': 'Guardado',
  'steps.finish': 'Activar',

  'step1.title': 'Bienvenido a InjectContext',
  'step1.lead': 'Tu contexto, en tu disco. Sin cuentas, sin servidores y sin telemetría.',
  'step1.bullet1.title': 'Lee tus chats locales de DeepSeek',
  'step1.bullet1.desc':
    'Trabaja solo con el DOM de chat.deepseek.com. No llama a APIs internas ni externas.',
  'step1.bullet2.title': 'Los guarda en la carpeta que elijas',
  'step1.bullet2.desc':
    'Cada chat queda como JSON legible, con su resumen y sus mensajes en orden.',
  'step1.bullet3.title': 'Deja la extensión lista para el HUD',
  'step1.bullet3.desc':
    'Al terminar, InjectContext queda activa. En la Fase 2 el HUD permitirá elegir un chat guardado y pegar su contexto en una conversación nueva.',
  'step1.note': 'Esta Fase 1 guarda chats y activa la extensión. El HUD y la inyección llegan en la Fase 2.',
  'step1.start': 'Comenzar',

  'step2.title': 'Elige el idioma',
  'step2.lead':
    'El asistente se vuelve a dibujar al instante en el idioma elegido. Podrás cambiarlo volviendo a ejecutar el asistente.',
  'step2.spanish': 'Español',
  'step2.spanishDesc': 'Interfaz y README en español',
  'step2.english': 'English',
  'step2.englishDesc': 'Interface and README in English',
  'step2.legend': 'Idioma de la interfaz y del README en disco',
  'step2.saveError': 'No se pudo guardar el idioma en la carpeta: {detail}',

  'step3.title': 'Carpeta de destino',
  'step3.lead':
    'InjectContext creará y mantendrá esta estructura dentro de la carpeta que elijas. Los archivos nunca salen de tu equipo.',
  'step3.choose': 'Elegir carpeta',
  'step3.change': 'Cambiar carpeta',
  'step3.reconnect': 'Reconectar carpeta',
  'step3.checking': 'Comprobando carpeta…',
  'step3.connected': 'Carpeta lista: {name}',
  'step3.remembered': 'Carpeta recordada: {name}',
  'step3.needPermission':
    'Chrome necesita que vuelvas a autorizar el acceso para escribir en esta carpeta.',
  'step3.noFolder': 'Aún no has elegido ninguna carpeta.',
  'step3.ready': 'Carpeta preparada. Se conservarán los chats que ya existan.',
  'step3.cancelled': 'Selección cancelada. No se ha cambiado la carpeta.',
  'step3.pickerUnsupported':
    'Este Chrome no permite elegir carpetas desde aquí. Activa el modo de descargas alternativo (flag FS_DOWNLOAD_FALLBACK_ENABLED en src/lib/flags.ts) o usa una versión más reciente de Chrome.',
  'step3.permissionDenied':
    'Chrome denegó el permiso de escritura. Pulsa «Reconectar carpeta» y acepta el aviso.',
  'step3.errorTitle': 'No se pudo preparar la carpeta',
  'step3.error': 'No se pudo preparar la carpeta: {detail}',
  'step3.existingInfo': 'El registro de esta carpeta ya contiene {count} chats. Se conservarán.',
  'step3.fallbackButton': 'Usar carpeta de descargas (modo alternativo)',
  'step3.fallbackActive':
    'Modo alternativo activo: los archivos se descargarán en Descargas/InjectContext. La extensión no podrá leerlos de vuelta; el registro se guarda dentro de la extensión.',
  'step3.fallbackNote': 'Flag experimental activado en src/lib/flags.ts.',
  'step3.verifyFailed':
    'No se pudo verificar el acceso a la carpeta después de guardarla. Vuelve a intentarlo.',
  'step3.chatsCount': '{count} chats en el registro',
  'step3.folderTreeTitle': 'Estructura que se creará',

  'step4.title': 'Escanear chats de DeepSeek',
  'step4.lead':
    'Se leerán solo los encabezados de la barra lateral de chat.deepseek.com. Todavía no se abre ningún chat.',
  'step4.scanning': 'Buscando chats en la barra lateral…',
  'step4.scanButton': 'Escanear chats',
  'step4.rescan': 'Volver a escanear',
  'step4.found': 'Se han cargado {count} chats.',
  'step4.loadingMore': 'Cargando más chats…',
  'step4.loadMore': 'Cargar más',
  'step4.cap':
    'Se alcanzó el límite de {max} chats por escaneo. Los chats más antiguos no se listarán.',
  'step4.searchLabel': 'Buscar por título o identificador',
  'step4.searchPlaceholder': 'Filtrar chats…',
  'step4.selectAll': 'Seleccionar todos',
  'step4.selectNone': 'Ninguno',
  'step4.selectedCount': 'Seleccionados: {selected}',
  'step4.visibleCount': 'Mostrando {visible} de {total}',
  'step4.emptyFilter': 'No hay chats que coincidan con el filtro.',
  'step4.colChat': 'Chat',
  'step4.colDate': 'Fecha',
  'step4.colStatus': 'Estado',
  'step4.selectChat': 'Seleccionar {title}',
  'step4.skipScan': 'Continuar sin escanear',
  'step4.savedBadge': 'Ya guardado',
  'step4.newBadge': 'Nuevo',
  'step4.errorTitle': 'No se pudo escanear DeepSeek',
  'step4.openDeepSeek': 'Abrir chat.deepseek.com',
  'step4.tabHint': 'Se usará la pestaña de DeepSeek activa o más reciente.',
  'step4.sidebarHint':
    'Si tu barra lateral está contraída, ábrela en DeepSeek antes de reintentar.',
  'step4.zeroHint':
    'Puedes continuar sin seleccionar nada si solo quieres revisar la carpeta o activar la extensión.',
  'step4.errorLogin':
    'Parece que no has iniciado sesión en DeepSeek. Inicia sesión y pulsa «Reintentar».',
  'step4.errorNoChats':
    'No se encontraron chats en la barra lateral. Comprueba que has iniciado sesión y que la barra lateral está abierta.',
  'step4.errorContentUnavailable':
    'No se encontró una pestaña de chat.deepseek.com con la extensión cargada. Abre DeepSeek, inicia sesión y pulsa «Reintentar».',
  'step4.errorTimeout': 'DeepSeek tardó demasiado en responder. Pulsa «Reintentar».',
  'step4.errorGeneric': 'No se pudo completar el escaneo: {detail}',

  'step5.title': 'Confirmar y guardar',
  'step5.lead': 'Revisa la selección antes de escribir en disco.',
  'step5.summaryOne': 'Se guardará 1 chat.',
  'step5.summaryMany': 'Se guardarán {count} chats.',
  'step5.summaryPolicy':
    'Los chats existentes con el mismo id se actualizarán; los demás se conservan. Los chats no seleccionados no se borran.',
  'step5.noSelection': 'No has seleccionado ningún chat. Puedes continuar sin guardar cambios.',
  'step5.saveOne': 'Guardar 1 chat',
  'step5.saveMany': 'Guardar {count} chats',
  'step5.skip': 'Continuar sin guardar',
  'step5.saving': 'Guardando {current} de {total}: {title}',
  'step5.progressLabel': 'Progreso del guardado',
  'step5.cancel': 'Cancelar',
  'step5.cancelling': 'Cancelando tras el chat actual…',
  'step5.cancelled': 'Guardado cancelado. Se conservan los {saved} chats ya guardados.',
  'step5.done': 'Guardado completado.',
  'step5.resultSaved': '{count} guardados',
  'step5.resultErrors': '{count} errores',
  'step5.resultTokens': '≈ {tokens} tokens estimados',
  'step5.statSaved': 'Guardados',
  'step5.statErrors': 'Errores',
  'step5.statTokens': 'Tokens estimados',
  'step5.errorsTitle': 'Errores por chat',
  'step5.errorLine': '{title}: {message}',
  'step5.backToSelection': 'Volver a la selección',
  'step5.goToFolder': 'Ir al paso de carpeta',
  'step5.permissionError':
    'Se perdió el acceso a la carpeta. Vuelve al paso de carpeta para reconectarla; los chats ya guardados se conservan.',
  'step5.delayNote': 'Se espera entre 300 y 800 ms entre chats para no saturar DeepSeek.',
  'step5.phaseReading': 'Leyendo conversación',
  'step5.phaseSaving': 'Escribiendo en disco',
  'step5.listTitle': 'Chats seleccionados',
  'step5.andMore': 'y {count} más',

  'step6.title': 'Todo listo',
  'step6.lead': 'La carpeta está preparada. Activa InjectContext para dejar la extensión en modo activo.',
  'step6.savedThisRunOne': 'Se ha guardado 1 chat en esta sesión.',
  'step6.savedThisRunMany': 'Se han guardado {count} chats en esta sesión.',
  'step6.savedThisRunZero': 'No se han guardado chats nuevos en esta sesión.',
  'step6.registryTotal': 'El registro contiene {count} chats.',
  'step6.activate': 'Activar extensión',
  'step6.activating': 'Activando…',
  'step6.activeNote': 'La extensión ya estaba activa. Al pulsar el botón se actualizan el estado y el icono.',
  'step6.finalizing': 'Extensión activada. Cerrando el asistente…',
  'step6.phase2':
    'El HUD flotante y la inyección de contexto llegan en la Fase 2. La extensión queda activa con el icono en verde.',
  'step6.error': 'No se pudo activar la extensión: {detail}',
  'step6.backFolder': 'Volver al paso de carpeta',
  'step6.closeHint': 'Si la pestaña no se cierra sola, ciérrala manualmente.',

  'popup.statusActive': 'Activa',
  'popup.statusInactive': 'Inactiva',
  'popup.provider': 'Proveedor',
  'popup.registry': 'Chats guardados',
  'popup.folder': 'Carpeta',
  'popup.folderNone': 'Sin carpeta conectada',
  'popup.folderDownloads': 'Descargas/InjectContext',
  'popup.folderPermission': 'permiso pendiente',
  'popup.reconfigure': 'Reconfigurar',
  'popup.opening': 'Abriendo…',
  'popup.loading': 'Cargando…',
  'popup.error': 'No se pudo leer el estado: {detail}',
  'popup.openError': 'No se pudo abrir el asistente: {detail}',
  'popup.retry': 'Reintentar',
  'popup.phaseNote': 'Fase 1 · HUD e inyección en Fase 2',
  'popup.chatUnit': 'chats',

  'error.FOLDER_NOT_SELECTED': 'No hay ninguna carpeta conectada.',
  'error.FOLDER_PERMISSION_DENIED': 'Chrome denegó el permiso de escritura de la carpeta.',
  'error.FOLDER_PERMISSION_PROMPT': 'La carpeta necesita que vuelvas a autorizar el acceso.',
  'error.FOLDER_NOT_FOUND': 'La carpeta ya no está disponible.',
  'error.REGISTRY_CORRUPT':
    'registry.json no es válido. Revísalo antes de continuar; no se ha sobrescrito.',
  'error.FILE_CORRUPT': 'Uno de los archivos de la carpeta no es válido: {detail}',
  'error.FOLDER_INIT_FAILED': 'No se pudo preparar la carpeta: {detail}',
  'error.SAVE_FAILED': 'No se pudo guardar el chat: {detail}',
  'error.DOWNLOAD_FAILED': 'No se pudo descargar el archivo: {detail}',
  'error.CONTENT_UNAVAILABLE':
    'No se encontró una pestaña de DeepSeek con la extensión cargada.',
  'error.TIMEOUT': 'DeepSeek tardó demasiado en responder.',
  'error.UNSUPPORTED_PAGE': 'La pestaña no es chat.deepseek.com.',
  'error.LOGIN_REQUIRED': 'No has iniciado sesión en DeepSeek.',
  'error.SIDEBAR_NOT_FOUND': 'No se encontró la barra lateral de chats.',
  'error.NO_CHATS': 'No se encontraron chats en la barra lateral.',
  'error.CHAT_NOT_FOUND': 'El chat ya no está en la barra lateral de DeepSeek.',
  'error.CHAT_NOT_READABLE':
    'No se pudieron leer los mensajes de este chat (puede que DeepSeek haya cambiado su interfaz).',
  'error.CHAT_EMPTY': 'El chat no tiene mensajes legibles.',
  'error.NAVIGATION_FAILED': 'No se pudo abrir el chat en DeepSeek.',
  'error.BAD_REQUEST': 'Solicitud no válida.',
  'error.INTERNAL_ERROR': 'Error interno: {detail}',
  'error.BACKGROUND_TIMEOUT': 'El servicio de la extensión no respondió a tiempo.',
  'error.UNKNOWN': 'Error inesperado: {detail}',

  'diskReadme.content': `# InjectContext — datos guardados

Esta carpeta fue creada por la extensión de Chrome **InjectContext v{version}**.
Todos los archivos viven en tu equipo. La extensión no envía nada a ningún servidor.

## Estructura

\`\`\`text
<tu carpeta>/
├─ README.md          Este archivo (se regenera al ejecutar el asistente)
├─ profile.json       Idioma y preferencias del usuario
├─ settings.json      Estado activo, proveedor y límites de tokens
├─ registry.json      Índice de chats guardados (se actualiza tras cada guardado)
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json    Título, fecha, nº de mensajes, tokens estimados y saved_at
│     └─ messages.json  Lista [{ role, text, create_time }] en orden cronológico
└─ backups/           Reservada para copias de seguridad
\`\`\`

## Archivos

- **profile.json**: \`schema_version\`, \`language\` (\`es\` | \`en\`) y \`user\`.
- **settings.json**: \`active\`, \`provider\` (\`chat.deepseek.com\`),
  \`context_max_tokens\` (64000 por defecto) y \`reserve_ratio\` (0.30 por defecto).
- **registry.json**: \`schema_version\`, \`provider\`, \`updated_at\` y \`chats\` con
  \`id\`, \`slug\`, \`title\`, \`date\`, \`messages\` y \`tokens_est\`.
- **chats/<slug>/meta.json** y **messages.json**: contenido completo de cada chat.
  Un chat con el mismo \`id\` se actualiza en su carpeta existente.
- Los tokens son una estimación aproximada (js-tiktoken), no el tokenizador exacto
  de DeepSeek.

## Cómo volver a ejecutar el asistente

1. Abre la extensión InjectContext desde el icono de Chrome.
2. Pulsa **Reconfigurar**. Se abrirá el asistente en una pestaña nueva.
3. Conserva la carpeta recordada (o elige otra) y avanza hasta el escaneo.
4. Selecciona los chats nuevos o actualizados y pulsa **Guardar**.
5. Activa la extensión. Los chats ya guardados que no selecciones se conservan.

## Privacidad

InjectContext lee únicamente el DOM de \`https://chat.deepseek.com\`, escribe en
esta carpeta (o en Descargas si se activa el modo alternativo) y no usa APIs
internas de DeepSeek ni servicios de terceros. El modo activo (HUD e inyección
de contexto) se implementa en la Fase 2.
`,
} as const;

export type MessageKey = keyof typeof es;

const en: Record<MessageKey, string> = {
  'app.name': 'InjectContext',
  'app.tagline': 'Local context for your DeepSeek chats',
  'app.phaseBadge': 'Phase 1 · Local only',
  'wizard.pageTitle': 'Wizard — InjectContext',
  'wizard.stateError': 'Could not read the extension state: {detail}',
  'wizard.loading': 'Loading state…',
  'wizard.footerNote': 'Everything happens in your browser. No servers, no telemetry.',
  'topbar.languageAria': 'Change language',
  'steps.aria': 'Wizard steps',
  'common.next': 'Next',
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.retry': 'Retry',
  'common.continue': 'Continue',
  'common.error': 'Error',
  'common.optional': 'optional',
  'common.stepOf': 'Step {current} of {total}',

  'steps.welcome': 'Welcome',
  'steps.language': 'Language',
  'steps.folder': 'Folder',
  'steps.scan': 'Scan',
  'steps.save': 'Save',
  'steps.finish': 'Activate',

  'step1.title': 'Welcome to InjectContext',
  'step1.lead': 'Your context, on your disk. No accounts, no servers, no telemetry.',
  'step1.bullet1.title': 'Reads your local DeepSeek chats',
  'step1.bullet1.desc':
    'Works only with the DOM of chat.deepseek.com. It does not call internal or external APIs.',
  'step1.bullet2.title': 'Saves them in a folder you choose',
  'step1.bullet2.desc':
    'Each chat is stored as readable JSON, with its summary and messages in order.',
  'step1.bullet3.title': 'Gets the extension ready for the HUD',
  'step1.bullet3.desc':
    'When you finish, InjectContext is active. In Phase 2 the HUD will let you choose a saved chat and paste its context into a new conversation.',
  'step1.note': 'This Phase 1 saves chats and activates the extension. The HUD and injection arrive in Phase 2.',
  'step1.start': 'Get started',

  'step2.title': 'Choose your language',
  'step2.lead':
    'The wizard is redrawn immediately in the selected language. You can change it later by running the wizard again.',
  'step2.spanish': 'Español',
  'step2.spanishDesc': 'Interfaz y README en español',
  'step2.english': 'English',
  'step2.englishDesc': 'Interface and README in English',
  'step2.legend': 'Language for the interface and the README on disk',
  'step2.saveError': 'Could not save the language to the folder: {detail}',

  'step3.title': 'Destination folder',
  'step3.lead':
    'InjectContext will create and maintain this structure inside the folder you choose. Files never leave your computer.',
  'step3.choose': 'Choose folder',
  'step3.change': 'Change folder',
  'step3.reconnect': 'Reconnect folder',
  'step3.checking': 'Checking folder…',
  'step3.connected': 'Folder ready: {name}',
  'step3.remembered': 'Remembered folder: {name}',
  'step3.needPermission':
    'Chrome needs you to authorize access again before writing to this folder.',
  'step3.noFolder': 'You have not chosen a folder yet.',
  'step3.ready': 'Folder prepared. Existing chats will be preserved.',
  'step3.cancelled': 'Selection cancelled. The folder has not been changed.',
  'step3.pickerUnsupported':
    'This Chrome version cannot pick folders from here. Enable the download fallback flag (FS_DOWNLOAD_FALLBACK_ENABLED in src/lib/flags.ts) or use a newer Chrome version.',
  'step3.permissionDenied':
    'Chrome denied write permission. Click “Reconnect folder” and accept the prompt.',
  'step3.errorTitle': 'Could not prepare the folder',
  'step3.error': 'Could not prepare the folder: {detail}',
  'step3.existingInfo': 'This folder’s registry already contains {count} chats. They will be preserved.',
  'step3.fallbackButton': 'Use Downloads folder (alternative mode)',
  'step3.fallbackActive':
    'Alternative mode active: files will be downloaded to Downloads/InjectContext. The extension cannot read them back; the registry is kept inside the extension.',
  'step3.fallbackNote': 'Experimental flag enabled in src/lib/flags.ts.',
  'step3.verifyFailed':
    'Could not verify access to the folder after saving it. Please try again.',
  'step3.chatsCount': '{count} chats in the registry',
  'step3.folderTreeTitle': 'Structure to be created',

  'step4.title': 'Scan DeepSeek chats',
  'step4.lead':
    'Only the headers in the chat.deepseek.com sidebar will be read. No chat is opened yet.',
  'step4.scanning': 'Looking for chats in the sidebar…',
  'step4.scanButton': 'Scan chats',
  'step4.rescan': 'Scan again',
  'step4.found': '{count} chats loaded.',
  'step4.loadingMore': 'Loading more chats…',
  'step4.loadMore': 'Load more',
  'step4.cap':
    'The limit of {max} chats per scan was reached. Older chats will not be listed.',
  'step4.searchLabel': 'Search by title or identifier',
  'step4.searchPlaceholder': 'Filter chats…',
  'step4.selectAll': 'Select all',
  'step4.selectNone': 'None',
  'step4.selectedCount': 'Selected: {selected}',
  'step4.visibleCount': 'Showing {visible} of {total}',
  'step4.emptyFilter': 'No chats match the filter.',
  'step4.colChat': 'Chat',
  'step4.colDate': 'Date',
  'step4.colStatus': 'Status',
  'step4.selectChat': 'Select {title}',
  'step4.skipScan': 'Continue without scanning',
  'step4.savedBadge': 'Already saved',
  'step4.newBadge': 'New',
  'step4.errorTitle': 'Could not scan DeepSeek',
  'step4.openDeepSeek': 'Open chat.deepseek.com',
  'step4.tabHint': 'The active or most recent DeepSeek tab will be used.',
  'step4.sidebarHint':
    'If your sidebar is collapsed, open it in DeepSeek before retrying.',
  'step4.zeroHint':
    'You can continue without selecting anything if you only want to review the folder or activate the extension.',
  'step4.errorLogin':
    'It looks like you are not signed in to DeepSeek. Sign in and click “Retry”.',
  'step4.errorNoChats':
    'No chats were found in the sidebar. Check that you are signed in and that the sidebar is open.',
  'step4.errorContentUnavailable':
    'No chat.deepseek.com tab with the extension loaded was found. Open DeepSeek, sign in and click “Retry”.',
  'step4.errorTimeout': 'DeepSeek took too long to respond. Click “Retry”.',
  'step4.errorGeneric': 'Could not complete the scan: {detail}',

  'step5.title': 'Confirm and save',
  'step5.lead': 'Review the selection before writing to disk.',
  'step5.summaryOne': '1 chat will be saved.',
  'step5.summaryMany': '{count} chats will be saved.',
  'step5.summaryPolicy':
    'Existing chats with the same id are updated; all others are preserved. Unselected chats are not deleted.',
  'step5.noSelection': 'You have not selected any chat. You can continue without saving changes.',
  'step5.saveOne': 'Save 1 chat',
  'step5.saveMany': 'Save {count} chats',
  'step5.skip': 'Continue without saving',
  'step5.saving': 'Saving {current} of {total}: {title}',
  'step5.progressLabel': 'Save progress',
  'step5.cancel': 'Cancel',
  'step5.cancelling': 'Cancelling after the current chat…',
  'step5.cancelled': 'Save cancelled. The {saved} chats already saved are kept.',
  'step5.done': 'Save complete.',
  'step5.resultSaved': '{count} saved',
  'step5.resultErrors': '{count} errors',
  'step5.resultTokens': '≈ {tokens} estimated tokens',
  'step5.statSaved': 'Saved',
  'step5.statErrors': 'Errors',
  'step5.statTokens': 'Estimated tokens',
  'step5.errorsTitle': 'Errors per chat',
  'step5.errorLine': '{title}: {message}',
  'step5.backToSelection': 'Back to selection',
  'step5.goToFolder': 'Go to the folder step',
  'step5.permissionError':
    'Access to the folder was lost. Go back to the folder step to reconnect it; chats already saved are kept.',
  'step5.delayNote': 'Waits 300–800 ms between chats to avoid overloading DeepSeek.',
  'step5.phaseReading': 'Reading conversation',
  'step5.phaseSaving': 'Writing to disk',
  'step5.listTitle': 'Selected chats',
  'step5.andMore': 'and {count} more',

  'step6.title': 'All set',
  'step6.lead': 'The folder is ready. Activate InjectContext to put the extension in active mode.',
  'step6.savedThisRunOne': '1 chat was saved in this session.',
  'step6.savedThisRunMany': '{count} chats were saved in this session.',
  'step6.savedThisRunZero': 'No new chats were saved in this session.',
  'step6.registryTotal': 'The registry contains {count} chats.',
  'step6.activate': 'Activate extension',
  'step6.activating': 'Activating…',
  'step6.activeNote': 'The extension was already active. Clicking the button refreshes its state and icon.',
  'step6.finalizing': 'Extension activated. Closing the wizard…',
  'step6.phase2':
    'The floating HUD and context injection arrive in Phase 2. The extension is now active with a green icon.',
  'step6.error': 'Could not activate the extension: {detail}',
  'step6.backFolder': 'Back to the folder step',
  'step6.closeHint': 'If the tab does not close by itself, close it manually.',

  'popup.statusActive': 'Active',
  'popup.statusInactive': 'Inactive',
  'popup.provider': 'Provider',
  'popup.registry': 'Saved chats',
  'popup.folder': 'Folder',
  'popup.folderNone': 'No folder connected',
  'popup.folderDownloads': 'Downloads/InjectContext',
  'popup.folderPermission': 'permission pending',
  'popup.reconfigure': 'Reconfigure',
  'popup.opening': 'Opening…',
  'popup.loading': 'Loading…',
  'popup.error': 'Could not read the state: {detail}',
  'popup.openError': 'Could not open the wizard: {detail}',
  'popup.retry': 'Retry',
  'popup.phaseNote': 'Phase 1 · HUD and injection in Phase 2',
  'popup.chatUnit': 'chats',

  'error.FOLDER_NOT_SELECTED': 'No folder is connected.',
  'error.FOLDER_PERMISSION_DENIED': 'Chrome denied write permission for the folder.',
  'error.FOLDER_PERMISSION_PROMPT': 'The folder needs you to authorize access again.',
  'error.FOLDER_NOT_FOUND': 'The folder is no longer available.',
  'error.REGISTRY_CORRUPT':
    'registry.json is not valid. Review it before continuing; it has not been overwritten.',
  'error.FILE_CORRUPT': 'A file in the folder is not valid: {detail}',
  'error.FOLDER_INIT_FAILED': 'Could not prepare the folder: {detail}',
  'error.SAVE_FAILED': 'Could not save the chat: {detail}',
  'error.DOWNLOAD_FAILED': 'Could not download the file: {detail}',
  'error.CONTENT_UNAVAILABLE': 'No DeepSeek tab with the extension loaded was found.',
  'error.TIMEOUT': 'DeepSeek took too long to respond.',
  'error.UNSUPPORTED_PAGE': 'The tab is not chat.deepseek.com.',
  'error.LOGIN_REQUIRED': 'You are not signed in to DeepSeek.',
  'error.SIDEBAR_NOT_FOUND': 'The chat sidebar was not found.',
  'error.NO_CHATS': 'No chats were found in the sidebar.',
  'error.CHAT_NOT_FOUND': 'The chat is no longer in the DeepSeek sidebar.',
  'error.CHAT_NOT_READABLE':
    'Could not read this chat’s messages (DeepSeek may have changed its interface).',
  'error.CHAT_EMPTY': 'The chat has no readable messages.',
  'error.NAVIGATION_FAILED': 'Could not open the chat in DeepSeek.',
  'error.BAD_REQUEST': 'Invalid request.',
  'error.INTERNAL_ERROR': 'Internal error: {detail}',
  'error.BACKGROUND_TIMEOUT': 'The extension service did not respond in time.',
  'error.UNKNOWN': 'Unexpected error: {detail}',

  'diskReadme.content': `# InjectContext — saved data

This folder was created by the **InjectContext v{version}** Chrome extension.
Every file lives on your computer. The extension sends nothing to any server.

## Structure

\`\`\`text
<your folder>/
├─ README.md          This file (regenerated when you run the wizard)
├─ profile.json       User language and preferences
├─ settings.json      Active flag, provider and token limits
├─ registry.json      Index of saved chats (updated after each save)
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json    Title, date, message count, estimated tokens and saved_at
│     └─ messages.json  List [{ role, text, create_time }] in chronological order
└─ backups/           Reserved for backups
\`\`\`

## Files

- **profile.json**: \`schema_version\`, \`language\` (\`es\` | \`en\`) and \`user\`.
- **settings.json**: \`active\`, \`provider\` (\`chat.deepseek.com\`),
  \`context_max_tokens\` (64000 by default) and \`reserve_ratio\` (0.30 by default).
- **registry.json**: \`schema_version\`, \`provider\`, \`updated_at\` and \`chats\` with
  \`id\`, \`slug\`, \`title\`, \`date\`, \`messages\` and \`tokens_est\`.
- **chats/<slug>/meta.json** and **messages.json**: full content of each chat.
  A chat with the same \`id\` is updated in its existing folder.
- Tokens are an approximate estimate (js-tiktoken), not DeepSeek's exact tokenizer.

## How to run the wizard again

1. Open the InjectContext extension from the Chrome toolbar.
2. Click **Reconfigure**. The wizard opens in a new tab.
3. Keep the remembered folder (or choose another one) and advance to the scan.
4. Select the new or updated chats and click **Save**.
5. Activate the extension. Already-saved chats you do not select are preserved.

## Privacy

InjectContext only reads the DOM of \`https://chat.deepseek.com\`, writes to this
folder (or to Downloads if the alternative mode is enabled) and uses neither
DeepSeek internal APIs nor third-party services. Active mode (HUD and context
injection) is implemented in Phase 2.
`,
};

export const dictionaries: Record<Language, Record<MessageKey, string>> = { es, en };

/** Interpolates `{name}` placeholders; unknown placeholders are left as-is. */
export function formatMessage(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

export function t(
  language: Language,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  return formatMessage(dictionaries[language][key] ?? es[key], params);
}

/** Default language on first launch, derived from the browser UI language. */
export function detectInitialLanguage(navigatorLanguage?: string): Language {
  const value = (
    navigatorLanguage ??
    (typeof navigator !== 'undefined' ? navigator.language : 'en')
  ).toLowerCase();
  return value.startsWith('es') ? 'es' : 'en';
}

export function isLanguage(value: unknown): value is Language {
  return value === 'es' || value === 'en';
}

/** Maps technical error codes/messages to a localized, user-facing string. */
export function describeError(
  language: Language,
  code: string | undefined,
  detail?: string,
): string {
  const key = `error.${code ?? 'UNKNOWN'}` as MessageKey;
  if (key in dictionaries[language]) {
    return t(language, key, { detail: detail ?? '' });
  }
  return t(language, 'error.UNKNOWN', { detail: detail ?? code ?? '' });
}
