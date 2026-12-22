import { stableHashSync } from '../../lib/hash';
import { findComposer } from './composer';
import {
  extractSessionIdFromPath,
  getMessageElements,
  isNewChatPath,
} from './selectors';

/**
 * Chat detection for DeepSeek's single-page app (Phase 2).
 *
 * DeepSeek navigates without full page reloads, so the content script hooks
 * `history.pushState` / `history.replaceState` and `popstate`, plus a
 * `MutationObserver` on the document to wait until the conversation is ready:
 *
 * - Existing chat (`/a/chat/s/<uuid>`): at least one `.ds-message` is mounted.
 * - New chat (`/` or `/a/chat`): the message list is empty and the composer
 *   exists, ready to receive text.
 *
 * `onChatReady` is idempotent per chat: mutations inside the same chat do not
 * fire the callback again. Switching to another chat (or a new one) fires
 * again because the chat key changes.
 */

export interface ChatReadyInfo {
  /** `dom:<hash>` for existing chats or `null` for a brand-new chat. */
  chatId: string | null;
  kind: 'new' | 'existing';
  sessionId?: string;
}

export type ChatReadyListener = (info: ChatReadyInfo) => void;

const CHECK_DEBOUNCE_MS = 60;

/** DeepSeek session id of the current URL, if any. */
export function getCurrentSessionId(loc: Pick<Location, 'pathname'> = window.location): string | undefined {
  return extractSessionIdFromPath(loc.pathname);
}

/**
 * Chat id of the open conversation, or `null` when the current route is a new
 * chat. Uses the same seed/hash as `buildChatId` in `sidebar.ts` so it matches
 * the ids stored in `registry.json`.
 */
export function getCurrentChatId(loc: Pick<Location, 'pathname'> = window.location): string | null {
  const sessionId = extractSessionIdFromPath(loc.pathname);
  if (!sessionId) return null;
  return `dom:${stableHashSync(`deepseek:session:${sessionId}`, 16)}`;
}

/** Pure readiness check used by the observer and by tests. */
export function detectChatReady(
  doc: Document = document,
  loc: Pick<Location, 'pathname'> = window.location,
): ChatReadyInfo | null {
  const sessionId = extractSessionIdFromPath(loc.pathname);
  if (sessionId) {
    if (getMessageElements(doc).length === 0) return null;
    return {
      kind: 'existing',
      chatId: `dom:${stableHashSync(`deepseek:session:${sessionId}`, 16)}`,
      sessionId,
    };
  }

  if (isNewChatPath(loc.pathname)) {
    // On a new-chat route the transcript must be empty and the input ready.
    if (getMessageElements(doc).length > 0) return null;
    if (!findComposer(doc)) return null;
    return { kind: 'new', chatId: null };
  }

  return null;
}

const listeners = new Set<ChatReadyListener>();
let installed = false;
let lastFiredKey: string | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let observer: MutationObserver | null = null;
let originalPushState: History['pushState'] | null = null;
let originalReplaceState: History['replaceState'] | null = null;

function infoKey(info: ChatReadyInfo): string {
  return info.kind === 'existing' ? `existing:${info.chatId ?? ''}` : 'new';
}

function evaluateNow(): void {
  const info = detectChatReady();
  if (!info) return;
  const key = infoKey(info);
  if (key === lastFiredKey) return;
  lastFiredKey = key;
  for (const listener of Array.from(listeners)) {
    try {
      listener(info);
    } catch {
      // A failing listener must not prevent the HUD or other listeners from
      // being notified.
    }
  }
}

function scheduleCheck(): void {
  if (!installed) return;
  if (debounceTimer !== undefined) return;
  debounceTimer = setTimeout(() => {
    debounceTimer = undefined;
    if (installed) evaluateNow();
  }, CHECK_DEBOUNCE_MS);
}

function install(): void {
  if (installed) return;
  installed = true;
  const view = window;
  const history = view.history;

  originalPushState = history.pushState;
  originalReplaceState = history.replaceState;

  history.pushState = function patchedPushState(
    this: History,
    ...args: Parameters<History['pushState']>
  ): void {
    originalPushState!.apply(this, args);
    scheduleCheck();
  } as History['pushState'];

  history.replaceState = function patchedReplaceState(
    this: History,
    ...args: Parameters<History['replaceState']>
  ): void {
    originalReplaceState!.apply(this, args);
    scheduleCheck();
  } as History['replaceState'];

  view.addEventListener('popstate', scheduleCheck);
  view.addEventListener('hashchange', scheduleCheck);

  if (typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(scheduleCheck);
    const target = document.documentElement ?? document;
    observer.observe(target, { childList: true, subtree: true });
  }

  scheduleCheck();
}

function uninstall(): void {
  if (!installed) return;
  installed = false;
  if (debounceTimer !== undefined) {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }
  observer?.disconnect();
  observer = null;

  const history = window.history;
  if (originalPushState) history.pushState = originalPushState;
  if (originalReplaceState) history.replaceState = originalReplaceState;
  originalPushState = null;
  originalReplaceState = null;

  window.removeEventListener('popstate', scheduleCheck);
  window.removeEventListener('hashchange', scheduleCheck);
  lastFiredKey = null;
}

/**
 * Subscribes to chat-ready events (new chat or existing chat loaded).
 * Returns an unsubscribe function; the detector stops when nobody listens.
 */
export function onChatReady(listener: ChatReadyListener): () => void {
  listeners.add(listener);
  install();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) uninstall();
  };
}

/** Test helper: disconnects the observer and restores `history` methods. */
export function __resetChatDetectionForTests(): void {
  listeners.clear();
  uninstall();
  lastFiredKey = null;
}
