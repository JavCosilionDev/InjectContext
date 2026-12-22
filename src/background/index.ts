import { browser } from 'wxt/browser';
import {
  DEFAULT_CONTEXT_MAX_TOKENS,
  DEFAULT_RESERVE_RATIO,
  PROVIDER,
  PROVIDER_URL,
  STORAGE_KEYS,
} from '../lib/constants';
import { AppError, errorMessage } from '../lib/errors';
import { FS_DOWNLOAD_FALLBACK_ENABLED } from '../lib/flags';
import { detectInitialLanguage, isLanguage } from '../lib/i18n';
import type {
  FolderMode,
  FolderPermission,
  Language,
  Registry,
} from '../lib/types';
import {
  type BackgroundRequest,
  type BackgroundResponse,
  type ContentRequest,
  type ContentResponse,
  type ErrorCode,
  type ErrorPayload,
  type GetChatMessagesResponse,
  type GetRegistryResponse,
  type GetStateResponse,
  type InitFolderResponse,
  READ_TIMEOUT_MS,
  SCAN_TIMEOUT_MS,
  errorPayload,
} from '../messages/contracts';
import {
  clearDirectoryHandle,
  getDirectoryHandle,
  queryHandlePermission,
  requireDirectoryHandle,
} from './fs';
import {
  assertFallbackEnabled,
  getDownloadChatMessages,
  getDownloadMirror,
  initDownloadMirror,
  saveChatToDownloads,
  setDownloadsActive,
  updateDownloadProfileLanguage,
} from './fallback';
import { isBackgroundRequest, withTimeout } from './messaging';
import {
  parseRegistry,
  readProfileIfExists,
  readRegistry,
  readSavedChatMessages,
  readSettings,
  saveChatToDirectory,
  scaffoldFolder,
  writeProfileLanguage,
  writeSettingsActive,
} from './registry';

/**
 * Background service worker (Phases 1 and 2).
 *
 * Responsibilities:
 * - route typed messages from popup / wizard / HUD;
 * - keep the File System Access handle in IndexedDB (see fs.ts);
 * - relay scan/read requests to the DeepSeek content script with timeouts and
 *   one retry;
 * - write chats and registry.json;
 * - mirror a small state snapshot in chrome.storage.local and keep the action
 *   badge in sync (green "ON" when settings.active is true);
 * - answer GET_REGISTRY and GET_CHAT_MESSAGES for the HUD (registry, token
 *   settings and saved messages, read-only).
 */

interface CachedState {
  active: boolean;
  language: Language | null;
  registryCount: number;
  registryIds: string[];
  folderName?: string;
  folderMode: FolderMode;
  folderPermission: FolderPermission;
}

function defaultCachedState(): CachedState {
  return {
    active: false,
    language: null,
    registryCount: 0,
    registryIds: [],
    folderMode: 'directory',
    folderPermission: 'missing',
  };
}

async function readCachedState(): Promise<CachedState> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.cachedState);
  const raw = stored[STORAGE_KEYS.cachedState] as Partial<CachedState> | undefined;
  const base = defaultCachedState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    active: typeof raw.active === 'boolean' ? raw.active : base.active,
    language: isLanguage(raw.language) ? raw.language : null,
    registryCount:
      typeof raw.registryCount === 'number' && raw.registryCount >= 0
        ? raw.registryCount
        : 0,
    registryIds: Array.isArray(raw.registryIds)
      ? raw.registryIds.filter((id): id is string => typeof id === 'string')
      : [],
    ...(typeof raw.folderName === 'string' ? { folderName: raw.folderName } : {}),
    folderMode: raw.folderMode === 'downloads' ? 'downloads' : 'directory',
    folderPermission:
      raw.folderPermission === 'granted' ||
      raw.folderPermission === 'prompt' ||
      raw.folderPermission === 'denied'
        ? raw.folderPermission
        : 'missing',
  };
}

async function writeCachedState(state: CachedState): Promise<CachedState> {
  await browser.storage.local.set({ [STORAGE_KEYS.cachedState]: state });
  return state;
}

async function patchCachedState(patch: Partial<CachedState>): Promise<CachedState> {
  const current = await readCachedState();
  return writeCachedState({ ...current, ...patch });
}

async function getPreferredLanguage(): Promise<Language | null> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.preferredLanguage);
  const value = stored[STORAGE_KEYS.preferredLanguage];
  return isLanguage(value) ? value : null;
}

async function getStoredMode(): Promise<FolderMode> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.fsMode);
  return stored[STORAGE_KEYS.fsMode] === 'downloads' && FS_DOWNLOAD_FALLBACK_ENABLED
    ? 'downloads'
    : 'directory';
}

function registryToPatch(registry: Registry): Pick<CachedState, 'registryCount' | 'registryIds'> {
  return {
    registryCount: registry.chats.length,
    registryIds: registry.chats.map((chat) => chat.id),
  };
}

/** Updates the toolbar badge: green "ON" when active, empty otherwise. */
export async function updateBadge(active: boolean): Promise<void> {
  await browser.action.setBadgeBackgroundColor({ color: active ? '#16a34a' : '#64748b' });
  await browser.action.setBadgeText({ text: active ? 'ON' : '' });
}

/**
 * Reads the real state from the folder (or download mirror) when permission is
 * granted; otherwise keeps the cached snapshot and updates permission fields.
 */
async function computeStateFromSource(cached: CachedState): Promise<CachedState> {
  const mode = await getStoredMode();

  if (mode === 'downloads') {
    const mirror = await getDownloadMirror();
    if (!mirror) {
      return {
        ...defaultCachedState(),
        language: cached.language,
        folderMode: 'downloads',
        folderPermission: 'missing',
      };
    }
    return {
      active: mirror.settings.active,
      language: mirror.profile.language,
      ...registryToPatch(mirror.registry),
      folderMode: 'downloads',
      folderPermission: 'granted',
    };
  }

  const handle = await getDirectoryHandle();
  if (!handle) {
    return {
      ...defaultCachedState(),
      language: cached.language,
      folderMode: 'directory',
      folderPermission: 'missing',
    };
  }

  const permission = await queryHandlePermission(handle);
  const next: CachedState = {
    ...cached,
    folderName: handle.name,
    folderMode: 'directory',
    folderPermission: permission,
  };
  if (permission !== 'granted') return next;

  // Each file is read independently: a corrupt registry should not hide a
  // valid active flag (or vice versa).
  try {
    const settings = await readSettings(handle);
    next.active = settings.active;
  } catch (error) {
    console.warn('[InjectContext] settings.json could not be read:', errorMessage(error));
  }
  try {
    const profile = await readProfileIfExists(handle);
    if (profile) next.language = profile.language;
  } catch (error) {
    console.warn('[InjectContext] profile.json could not be read:', errorMessage(error));
  }
  try {
    const registry = await readRegistry(handle);
    Object.assign(next, registryToPatch(registry));
  } catch (error) {
    console.warn('[InjectContext] registry.json could not be read:', errorMessage(error));
  }
  return next;
}

let readyPromise: Promise<CachedState> | null = null;

async function initialize(): Promise<CachedState> {
  const cached = await readCachedState();
  let next = cached;
  try {
    next = await computeStateFromSource(cached);
  } catch (error) {
    console.warn('[InjectContext] State refresh failed, using cache:', errorMessage(error));
  }
  await writeCachedState(next);
  await updateBadge(next.active);
  return next;
}

/** Ensures the cache and badge reflect the folder once per worker lifetime. */
function ensureReady(): Promise<CachedState> {
  if (!readyPromise) {
    readyPromise = initialize().catch(async (error: unknown) => {
      console.warn('[InjectContext] Initialization failed:', errorMessage(error));
      return readCachedState();
    });
  }
  return readyPromise;
}

function resetReady(): void {
  readyPromise = null;
}

function mapError(error: unknown, fallback: ErrorCode): ErrorPayload {
  if (error instanceof AppError) return error.toPayload();
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return errorPayload('FOLDER_PERMISSION_DENIED', error.message);
    }
    if (error.name === 'NotFoundError') {
      return errorPayload('FOLDER_NOT_FOUND', error.message);
    }
  }
  return errorPayload(fallback, errorMessage(error));
}

// ---------------------------------------------------------------------------
// DeepSeek tab relay (background -> content)
// ---------------------------------------------------------------------------

interface DeepSeekTab {
  id: number;
  windowId?: number;
  active: boolean;
}

async function findDeepSeekTab(): Promise<DeepSeekTab | null> {
  const tabs = await browser.tabs.query({ url: 'https://chat.deepseek.com/*' });
  const usable = tabs.filter(
    (tab): tab is typeof tab & { id: number } =>
      typeof tab.id === 'number' && !tab.discarded,
  );
  if (usable.length === 0) return null;
  usable.sort((a, b) => {
    const activeDiff = Number(Boolean(b.active)) - Number(Boolean(a.active));
    if (activeDiff !== 0) return activeDiff;
    const aAccessed = (a as { lastAccessed?: number }).lastAccessed ?? 0;
    const bAccessed = (b as { lastAccessed?: number }).lastAccessed ?? 0;
    return bAccessed - aAccessed;
  });
  const chosen = usable[0];
  if (!chosen) return null;
  return { id: chosen.id, windowId: chosen.windowId, active: Boolean(chosen.active) };
}

/**
 * DeepSeek renders the conversation with a virtualized list that only mounts
 * `.ds-message` rows while the tab is visible. The wizard sends
 * READ_CHAT_REQUEST from another tab, so while the DeepSeek tab is in the
 * background `document.querySelectorAll('.ds-message')` is empty and every
 * read times out. Before reading we bring the DeepSeek tab (and its window) to
 * the front and afterwards give the user back the tab/window they were using.
 *
 * Returns a restore callback, or `null` when nothing had to change.
 */
async function revealTabForReading(tab: DeepSeekTab): Promise<(() => Promise<void>) | null> {
  try {
    const windowId = tab.windowId;
    if (typeof windowId !== 'number' || windowId === browser.windows.WINDOW_ID_NONE) {
      return null;
    }

    const activeTabs = await browser.tabs.query({ windowId, active: true });
    const previousTabId = activeTabs.find(
      (item) => typeof item.id === 'number' && item.id !== tab.id,
    )?.id;
    const focusedWindow = await browser.windows.getLastFocused().catch(() => null);
    const previousWindowId =
      typeof focusedWindow?.id === 'number' && focusedWindow.id !== windowId
        ? focusedWindow.id
        : null;

    if (previousTabId === undefined && previousWindowId === null) return null;

    if (previousTabId !== undefined) {
      await browser.tabs.update(tab.id, { active: true });
    }
    await browser.windows.update(windowId, { focused: true }).catch(() => undefined);

    return async () => {
      try {
        if (previousTabId !== undefined) {
          const previousTab = await browser.tabs.get(previousTabId).catch(() => null);
          if (previousTab && typeof previousTab.id === 'number') {
            await browser.tabs.update(previousTabId, { active: true });
          }
        }
        if (previousWindowId !== null) {
          await browser.windows
            .update(previousWindowId, { focused: true })
            .catch(() => undefined);
        }
      } catch (error) {
        console.warn(
          '[InjectContext] could not restore the previous tab:',
          errorMessage(error),
        );
      }
    };
  } catch (error) {
    console.warn(
      '[InjectContext] could not bring the DeepSeek tab to the front:',
      errorMessage(error),
    );
    return null;
  }
}

type RelayOutcome =
  | { ok: true; response: ContentResponse }
  | { ok: false; error: ErrorPayload };

function isMatchingContentResponse(
  response: unknown,
  request: ContentRequest,
): response is ContentResponse {
  if (!response || typeof response !== 'object') return false;
  const candidate = response as { type?: unknown; requestId?: unknown; ok?: unknown };
  const expectedType =
    request.type === 'SCAN_HEADERS_REQUEST'
      ? 'SCAN_HEADERS_RESPONSE'
      : 'READ_CHAT_RESPONSE';
  return (
    candidate.type === expectedType &&
    candidate.requestId === request.requestId &&
    typeof candidate.ok === 'boolean'
  );
}

/**
 * Sends a request to the DeepSeek content script with a timeout and ONE retry.
 * Business errors (`ok: false` with a valid response envelope) are returned
 * as-is and not retried.
 *
 * With `revealTab: true` (chat reads) the DeepSeek tab is brought to the front
 * for the duration of the request, because its virtualized transcript is only
 * mounted while the tab is visible. The previous tab/window is restored
 * afterwards, including on errors.
 */
async function relayToContent(
  request: ContentRequest,
  timeoutMs: number,
  options: { revealTab?: boolean } = {},
): Promise<RelayOutcome> {
  let lastError: ErrorPayload | null = null;

  for (let attempt = 0; attempt <= 1; attempt += 1) {
    const tab = await findDeepSeekTab();
    if (!tab) {
      return { ok: false, error: errorPayload('CONTENT_UNAVAILABLE', 'No DeepSeek tab found') };
    }
    const tabId = tab.id;
    const restore = options.revealTab ? await revealTabForReading(tab) : null;

    try {
      const response = await withTimeout(
        browser.tabs.sendMessage(tabId, request) as Promise<unknown>,
        timeoutMs,
        'CONTENT_TIMEOUT',
      );
      if (!isMatchingContentResponse(response, request)) {
        lastError = errorPayload('TIMEOUT', 'Malformed or missing content script response');
      } else {
        return { ok: true, response };
      }
    } catch (error) {
      const message = errorMessage(error);
      const isTimeout = message.includes('CONTENT_TIMEOUT');
      const isUnavailable =
        message.includes('Receiving end does not exist') ||
        message.includes('Could not establish connection') ||
        message.includes('No tab with id');
      lastError = isTimeout
        ? errorPayload('TIMEOUT', message)
        : isUnavailable
          ? errorPayload('CONTENT_UNAVAILABLE', message)
          : errorPayload('CONTENT_UNAVAILABLE', message);
    } finally {
      if (restore) await restore();
    }

    if (attempt === 0) {
      // Small pause before the single retry so a reloading tab can settle.
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  return { ok: false, error: lastError ?? errorPayload('CONTENT_UNAVAILABLE') };
}

// ---------------------------------------------------------------------------
// Message handlers
// ---------------------------------------------------------------------------

async function handleWizardStart(request: Extract<BackgroundRequest, { type: 'WIZARD_START' }>): Promise<BackgroundResponse> {
  try {
    const tab = await browser.tabs.create({
      url: browser.runtime.getURL('/wizard.html'),
      active: true,
    });
    return {
      type: 'WIZARD_START_RESPONSE',
      requestId: request.requestId,
      ok: true,
      ...(typeof tab.id === 'number' ? { tabId: tab.id } : {}),
    };
  } catch (error) {
    return {
      type: 'WIZARD_START_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: errorPayload('INTERNAL_ERROR', errorMessage(error)),
    };
  }
}

async function handleGetState(
  request: Extract<BackgroundRequest, { type: 'GET_STATE' }>,
): Promise<GetStateResponse> {
  await ensureReady();
  let state = await readCachedState();
  try {
    state = await computeStateFromSource(state);
    await writeCachedState(state);
    await updateBadge(state.active);
  } catch (error) {
    console.warn('[InjectContext] GET_STATE refresh failed:', errorMessage(error));
  }

  const preferred = state.language ?? (await getPreferredLanguage());
  const language =
    preferred ?? detectInitialLanguage((globalThis as { navigator?: Navigator }).navigator?.language);

  return {
    type: 'GET_STATE_RESPONSE',
    requestId: request.requestId,
    ok: true,
    active: state.active,
    provider: PROVIDER,
    registryCount: state.registryCount,
    registryIds: state.registryIds,
    language,
    hasFolder:
      state.folderMode === 'downloads'
        ? state.folderPermission === 'granted'
        : state.folderName !== undefined,
    ...(state.folderName ? { folderName: state.folderName } : {}),
    folderMode: state.folderMode,
    folderPermission: state.folderPermission,
  };
}

async function handleSetProfile(
  request: Extract<BackgroundRequest, { type: 'SET_PROFILE' }>,
): Promise<BackgroundResponse> {
  if (!isLanguage(request.language)) {
    return {
      type: 'SET_PROFILE_RESPONSE',
      requestId: request.requestId,
      ok: false,
      language: 'es',
      persistedToFolder: false,
      error: errorPayload('BAD_REQUEST', 'Invalid language'),
    };
  }
  const language = request.language;
  await browser.storage.local.set({ [STORAGE_KEYS.preferredLanguage]: language });
  await patchCachedState({ language });

  const mode = await getStoredMode();
  if (mode === 'downloads') {
    const mirror = await getDownloadMirror();
    if (!mirror) {
      return {
        type: 'SET_PROFILE_RESPONSE',
        requestId: request.requestId,
        ok: true,
        language,
        persistedToFolder: false,
      };
    }
    try {
      await updateDownloadProfileLanguage(language);
      return {
        type: 'SET_PROFILE_RESPONSE',
        requestId: request.requestId,
        ok: true,
        language,
        persistedToFolder: true,
      };
    } catch (error) {
      return {
        type: 'SET_PROFILE_RESPONSE',
        requestId: request.requestId,
        ok: false,
        language,
        persistedToFolder: false,
        error: mapError(error, 'SAVE_FAILED'),
      };
    }
  }

  const handle = await getDirectoryHandle();
  if (!handle) {
    return {
      type: 'SET_PROFILE_RESPONSE',
      requestId: request.requestId,
      ok: true,
      language,
      persistedToFolder: false,
    };
  }
  const permission = await queryHandlePermission(handle);
  if (permission !== 'granted') {
    return {
      type: 'SET_PROFILE_RESPONSE',
      requestId: request.requestId,
      ok: true,
      language,
      persistedToFolder: false,
    };
  }
  try {
    await writeProfileLanguage(handle, language);
    await patchCachedState({ language, folderName: handle.name, folderPermission: 'granted' });
    return {
      type: 'SET_PROFILE_RESPONSE',
      requestId: request.requestId,
      ok: true,
      language,
      persistedToFolder: true,
    };
  } catch (error) {
    return {
      type: 'SET_PROFILE_RESPONSE',
      requestId: request.requestId,
      ok: false,
      language,
      persistedToFolder: false,
      error: mapError(error, 'SAVE_FAILED'),
    };
  }
}

async function handleGetFolderStatus(
  request: Extract<BackgroundRequest, { type: 'GET_FOLDER_STATUS' }>,
): Promise<BackgroundResponse> {
  const mode = await getStoredMode();
  if (mode === 'downloads') {
    const mirror = await getDownloadMirror();
    return {
      type: 'GET_FOLDER_STATUS_RESPONSE',
      requestId: request.requestId,
      ok: true,
      exists: mirror !== null,
      permission: mirror ? 'granted' : 'missing',
      mode: 'downloads',
    };
  }
  const handle = await getDirectoryHandle();
  if (!handle) {
    return {
      type: 'GET_FOLDER_STATUS_RESPONSE',
      requestId: request.requestId,
      ok: true,
      exists: false,
      permission: 'missing',
      mode: 'directory',
    };
  }
  const permission = await queryHandlePermission(handle);
  return {
    type: 'GET_FOLDER_STATUS_RESPONSE',
    requestId: request.requestId,
    ok: true,
    exists: true,
    folderName: handle.name,
    permission,
    mode: 'directory',
  };
}

async function handleInitFolder(
  request: Extract<BackgroundRequest, { type: 'INIT_FOLDER' }>,
): Promise<InitFolderResponse> {
  if (!isLanguage(request.language)) {
    return {
      type: 'INIT_FOLDER_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: errorPayload('BAD_REQUEST', 'Invalid language'),
    };
  }
  const language = request.language;
  const mode = request.mode ?? 'directory';

  if (mode === 'downloads') {
    try {
      assertFallbackEnabled();
      const result = await initDownloadMirror(language);
      await browser.storage.local.set({
        [STORAGE_KEYS.fsMode]: 'downloads',
        [STORAGE_KEYS.preferredLanguage]: language,
      });
      await patchCachedState({
        active: result.settings.active,
        language,
        ...registryToPatch(result.registry),
        folderMode: 'downloads',
        folderPermission: 'granted',
      });
      await updateBadge(result.settings.active);
      return {
        type: 'INIT_FOLDER_RESPONSE',
        requestId: request.requestId,
        ok: true,
        profile: result.profile,
        settings: result.settings,
        registry: result.registry,
      };
    } catch (error) {
      return {
        type: 'INIT_FOLDER_RESPONSE',
        requestId: request.requestId,
        ok: false,
        error: mapError(error, 'FOLDER_INIT_FAILED'),
      };
    }
  }

  try {
    const handle = await requireDirectoryHandle();
    const result = await scaffoldFolder(handle, language);
    await browser.storage.local.set({
      [STORAGE_KEYS.fsMode]: 'directory',
      [STORAGE_KEYS.preferredLanguage]: language,
    });
    await patchCachedState({
      active: result.settings.active,
      language: result.profile.language,
      ...registryToPatch(result.registry),
      folderName: result.folderName,
      folderMode: 'directory',
      folderPermission: 'granted',
    });
    await updateBadge(result.settings.active);
    return {
      type: 'INIT_FOLDER_RESPONSE',
      requestId: request.requestId,
      ok: true,
      folderName: result.folderName,
      profile: result.profile,
      settings: result.settings,
      registry: result.registry,
    };
  } catch (error) {
    return {
      type: 'INIT_FOLDER_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: mapError(error, 'FOLDER_INIT_FAILED'),
    };
  }
}

async function handleScanHeaders(
  request: Extract<BackgroundRequest, { type: 'SCAN_HEADERS_REQUEST' }>,
): Promise<BackgroundResponse> {
  const outcome = await relayToContent(request, SCAN_TIMEOUT_MS);
  if (!outcome.ok) {
    return {
      type: 'SCAN_HEADERS_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: outcome.error,
    };
  }
  return { ...(outcome.response as Extract<ContentResponse, { type: 'SCAN_HEADERS_RESPONSE' }>), requestId: request.requestId };
}

async function handleReadChat(
  request: Extract<BackgroundRequest, { type: 'READ_CHAT_REQUEST' }>,
): Promise<BackgroundResponse> {
  // Chat transcripts are virtualized and only mounted while the DeepSeek tab
  // is visible, so reads bring that tab to the front (and restore it after).
  const outcome = await relayToContent(request, READ_TIMEOUT_MS, { revealTab: true });
  if (!outcome.ok) {
    return {
      type: 'READ_CHAT_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: outcome.error,
    };
  }
  return { ...(outcome.response as Extract<ContentResponse, { type: 'READ_CHAT_RESPONSE' }>), requestId: request.requestId };
}

async function handleSaveChat(
  request: Extract<BackgroundRequest, { type: 'SAVE_CHAT_REQUEST' }>,
): Promise<BackgroundResponse> {
  const mode = await getStoredMode();
  try {
    if (mode === 'downloads') {
      assertFallbackEnabled();
      const result = await saveChatToDownloads(request.chat);
      const mirror = await getDownloadMirror();
      if (mirror) {
        await patchCachedState({
          ...registryToPatch(mirror.registry),
          folderMode: 'downloads',
          folderPermission: 'granted',
          language: mirror.profile.language,
        });
      }
      return {
        type: 'SAVE_CHAT_RESPONSE',
        requestId: request.requestId,
        ok: true,
        slug: result.slug,
        tokens_est: result.tokens_est,
        meta: result.meta,
      };
    }

    const handle = await requireDirectoryHandle();
    const result = await saveChatToDirectory(handle, request.chat);
    await patchCachedState({
      ...registryToPatch(result.registry),
      folderName: handle.name,
      folderMode: 'directory',
      folderPermission: 'granted',
    });
    return {
      type: 'SAVE_CHAT_RESPONSE',
      requestId: request.requestId,
      ok: true,
      slug: result.slug,
      tokens_est: result.tokens_est,
      meta: result.meta,
    };
  } catch (error) {
    return {
      type: 'SAVE_CHAT_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: mapError(error, 'SAVE_FAILED'),
    };
  }
}

async function resolveCurrentLanguage(): Promise<Language> {
  const [cached, preferred] = await Promise.all([
    readCachedState(),
    getPreferredLanguage(),
  ]);
  return (
    cached.language ??
    preferred ??
    detectInitialLanguage((globalThis as { navigator?: Navigator }).navigator?.language)
  );
}

/**
 * Phase 2: registry + token settings + language for the HUD.
 * Always answers with safe defaults so the content script can inspect
 * `active` even when the folder/registry has a problem.
 */
async function handleGetRegistry(
  request: Extract<BackgroundRequest, { type: 'GET_REGISTRY' }>,
): Promise<GetRegistryResponse> {
  const mode = await getStoredMode();
  const response: GetRegistryResponse = {
    type: 'GET_REGISTRY_RESPONSE',
    requestId: request.requestId,
    ok: true,
    active: false,
    language: await resolveCurrentLanguage(),
    context_max_tokens: DEFAULT_CONTEXT_MAX_TOKENS,
    reserve_ratio: DEFAULT_RESERVE_RATIO,
    chats: [],
    folderMode: mode,
  };

  if (mode === 'downloads') {
    const mirror = await getDownloadMirror();
    if (!mirror) {
      return {
        ...response,
        ok: false,
        folderMode: 'downloads',
        error: errorPayload('FOLDER_NOT_SELECTED'),
      };
    }
    let chats = mirror.registry.chats;
    let error: ErrorPayload | undefined;
    try {
      chats = parseRegistry(mirror.registry).chats;
    } catch (parseError) {
      chats = [];
      error = mapError(parseError, 'REGISTRY_CORRUPT');
    }
    return {
      ...response,
      ok: !error,
      active: mirror.settings.active,
      language: mirror.profile.language,
      context_max_tokens: mirror.settings.context_max_tokens,
      reserve_ratio: mirror.settings.reserve_ratio,
      chats,
      folderMode: 'downloads',
      ...(error ? { error } : {}),
    };
  }

  const handle = await getDirectoryHandle();
  if (!handle) {
    return {
      ...response,
      ok: false,
      error: errorPayload('FOLDER_NOT_SELECTED'),
    };
  }
  response.folderName = handle.name;

  let permission: FolderPermission;
  try {
    permission = await queryHandlePermission(handle);
  } catch (error) {
    return {
      ...response,
      ok: false,
      error: mapError(error, 'FOLDER_PERMISSION_DENIED'),
    };
  }
  if (permission !== 'granted') {
    return {
      ...response,
      ok: false,
      error: errorPayload(
        permission === 'denied' ? 'FOLDER_PERMISSION_DENIED' : 'FOLDER_PERMISSION_PROMPT',
      ),
    };
  }

  let error: ErrorPayload | undefined;
  try {
    const settings = await readSettings(handle);
    response.active = settings.active;
    response.context_max_tokens = settings.context_max_tokens;
    response.reserve_ratio = settings.reserve_ratio;
  } catch (settingsError) {
    error = mapError(settingsError, 'FILE_CORRUPT');
  }
  try {
    const profile = await readProfileIfExists(handle);
    if (profile) response.language = profile.language;
  } catch (profileError) {
    if (!error) error = mapError(profileError, 'FILE_CORRUPT');
  }
  try {
    const registry = await readRegistry(handle);
    response.chats = registry.chats;
  } catch (registryError) {
    response.chats = [];
    // A corrupt registry is more specific than a generic file error.
    error =
      registryError instanceof AppError && registryError.code === 'REGISTRY_CORRUPT'
        ? registryError.toPayload()
        : mapError(registryError, 'REGISTRY_CORRUPT');
  }

  return { ...response, ok: !error, ...(error ? { error } : {}) };
}

/** Phase 2: messages of one saved chat, read from disk (or the mirror). */
async function handleGetChatMessages(
  request: Extract<BackgroundRequest, { type: 'GET_CHAT_MESSAGES' }>,
): Promise<GetChatMessagesResponse> {
  const id = typeof request.id === 'string' ? request.id.trim() : '';
  if (!id) {
    return {
      type: 'GET_CHAT_MESSAGES_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: errorPayload('BAD_REQUEST', 'id must be a non-empty string'),
    };
  }

  const mode = await getStoredMode();
  try {
    if (mode === 'downloads') {
      assertFallbackEnabled();
      const mirror = await getDownloadMirror();
      if (!mirror) throw new AppError('FOLDER_NOT_SELECTED');
      const registry = parseRegistry(mirror.registry);
      const entry = registry.chats.find((chat) => chat.id === id);
      if (!entry) {
        throw new AppError('CHAT_NOT_FOUND', `Chat ${id} is not in registry.json`);
      }
      const messages = await getDownloadChatMessages(id);
      if (!messages || messages.length === 0) {
        throw new AppError('CHAT_EMPTY', `No mirrored messages for ${id}`);
      }
      return {
        type: 'GET_CHAT_MESSAGES_RESPONSE',
        requestId: request.requestId,
        ok: true,
        id: entry.id,
        title: entry.title,
        date: entry.date,
        messages,
      };
    }

    const handle = await requireDirectoryHandle();
    const registry = await readRegistry(handle);
    const entry = registry.chats.find((chat) => chat.id === id);
    if (!entry) {
      throw new AppError('CHAT_NOT_FOUND', `Chat ${id} is not in registry.json`);
    }
    const messages = await readSavedChatMessages(handle, entry.slug);
    return {
      type: 'GET_CHAT_MESSAGES_RESPONSE',
      requestId: request.requestId,
      ok: true,
      id: entry.id,
      title: entry.title,
      date: entry.date,
      messages,
    };
  } catch (error) {
    return {
      type: 'GET_CHAT_MESSAGES_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: mapError(error, 'CHAT_READ_FAILED'),
    };
  }
}

async function handleSetActive(
  request: Extract<BackgroundRequest, { type: 'SET_ACTIVE' }>,
): Promise<BackgroundResponse> {
  if (typeof request.active !== 'boolean') {
    return {
      type: 'SET_ACTIVE_RESPONSE',
      requestId: request.requestId,
      ok: false,
      active: (await readCachedState()).active,
      error: errorPayload('BAD_REQUEST', 'active must be a boolean'),
    };
  }
  const mode = await getStoredMode();
  try {
    if (mode === 'downloads') {
      assertFallbackEnabled();
      const settings = await setDownloadsActive(request.active);
      const state = await patchCachedState({
        active: settings.active,
        folderMode: 'downloads',
        folderPermission: 'granted',
      });
      await updateBadge(state.active);
      return {
        type: 'SET_ACTIVE_RESPONSE',
        requestId: request.requestId,
        ok: true,
        active: settings.active,
      };
    }

    const handle = await requireDirectoryHandle();
    const settings = await writeSettingsActive(handle, request.active);
    const state = await patchCachedState({
      active: settings.active,
      folderName: handle.name,
      folderMode: 'directory',
      folderPermission: 'granted',
    });
    await updateBadge(state.active);
    return {
      type: 'SET_ACTIVE_RESPONSE',
      requestId: request.requestId,
      ok: true,
      active: settings.active,
    };
  } catch (error) {
    return {
      type: 'SET_ACTIVE_RESPONSE',
      requestId: request.requestId,
      ok: false,
      active: (await readCachedState()).active,
      error: mapError(error, 'SAVE_FAILED'),
    };
  }
}

async function routeRequest(request: BackgroundRequest): Promise<BackgroundResponse> {
  switch (request.type) {
    case 'WIZARD_START':
      return handleWizardStart(request);
    case 'GET_STATE':
      return handleGetState(request);
    case 'SET_PROFILE':
      return handleSetProfile(request);
    case 'GET_FOLDER_STATUS':
      return handleGetFolderStatus(request);
    case 'INIT_FOLDER':
      return handleInitFolder(request);
    case 'SCAN_HEADERS_REQUEST':
      return handleScanHeaders(request);
    case 'READ_CHAT_REQUEST':
      return handleReadChat(request);
    case 'SAVE_CHAT_REQUEST':
      return handleSaveChat(request);
    case 'SET_ACTIVE':
      return handleSetActive(request);
    case 'GET_REGISTRY':
      return handleGetRegistry(request);
    case 'GET_CHAT_MESSAGES':
      return handleGetChatMessages(request);
  }
}

/** Registers listeners and performs the initial state/badge sync. */
export function startBackground(): void {
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (!isBackgroundRequest(message)) return undefined;
    return routeRequest(message).catch((error: unknown) => {
      console.error('[InjectContext] Unhandled background error:', error);
      return errorResponseFor(message, mapError(error, 'INTERNAL_ERROR'));
    });
  });

  browser.runtime.onInstalled.addListener(() => {
    resetReady();
    void ensureReady();
  });
  browser.runtime.onStartup.addListener(() => {
    resetReady();
    void ensureReady();
  });

  void ensureReady();
}

/** Builds a typed error response when routing itself failed unexpectedly. */
function errorResponseFor(request: BackgroundRequest, error: ErrorPayload): BackgroundResponse {
  switch (request.type) {
    case 'GET_STATE': {
      const fallback: GetStateResponse = {
        type: 'GET_STATE_RESPONSE',
        requestId: request.requestId,
        ok: false,
        active: false,
        provider: PROVIDER,
        registryCount: 0,
        language: 'es',
        hasFolder: false,
        folderMode: 'directory',
        folderPermission: 'missing',
        error,
      };
      return fallback;
    }
    case 'WIZARD_START':
      return { type: 'WIZARD_START_RESPONSE', requestId: request.requestId, ok: false, error };
    case 'SET_PROFILE':
      return {
        type: 'SET_PROFILE_RESPONSE',
        requestId: request.requestId,
        ok: false,
        language: isLanguage(request.language) ? request.language : 'es',
        persistedToFolder: false,
        error,
      };
    case 'GET_FOLDER_STATUS':
      return {
        type: 'GET_FOLDER_STATUS_RESPONSE',
        requestId: request.requestId,
        ok: false,
        exists: false,
        permission: 'missing',
        mode: 'directory',
        error,
      };
    case 'INIT_FOLDER':
      return { type: 'INIT_FOLDER_RESPONSE', requestId: request.requestId, ok: false, error };
    case 'SCAN_HEADERS_REQUEST':
      return { type: 'SCAN_HEADERS_RESPONSE', requestId: request.requestId, ok: false, error };
    case 'READ_CHAT_REQUEST':
      return { type: 'READ_CHAT_RESPONSE', requestId: request.requestId, ok: false, error };
    case 'SAVE_CHAT_REQUEST':
      return { type: 'SAVE_CHAT_RESPONSE', requestId: request.requestId, ok: false, error };
    case 'SET_ACTIVE':
      return {
        type: 'SET_ACTIVE_RESPONSE',
        requestId: request.requestId,
        ok: false,
        active: false,
        error,
      };
    case 'GET_REGISTRY':
      return {
        type: 'GET_REGISTRY_RESPONSE',
        requestId: request.requestId,
        ok: false,
        active: false,
        language: 'es',
        context_max_tokens: DEFAULT_CONTEXT_MAX_TOKENS,
        reserve_ratio: DEFAULT_RESERVE_RATIO,
        chats: [],
        folderMode: 'directory',
        error,
      };
    case 'GET_CHAT_MESSAGES':
      return {
        type: 'GET_CHAT_MESSAGES_RESPONSE',
        requestId: request.requestId,
        ok: false,
        error,
      };
  }
}

/** Exposed for tests and for the popup / HUD messages. */
export {
  clearDirectoryHandle,
  handleGetChatMessages,
  handleGetRegistry,
  handleGetState,
  handleInitFolder,
  handleReadChat,
  handleSaveChat,
  handleScanHeaders,
  handleSetActive,
  handleSetProfile,
  PROVIDER_URL,
};

/** Registers the service worker entrypoint. */
export function main(): void {
  startBackground();
}
