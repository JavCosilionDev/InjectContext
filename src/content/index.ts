import { browser } from 'wxt/browser';
import { sendRequest } from '../background/messaging';
import { STORAGE_KEYS } from '../lib/constants';
import {
  type ContentRequest,
  type ContentResponse,
  type GetRegistryResponse,
  isContentRequest,
} from '../messages/contracts';
import { handleReadChatRequest } from './deepseek/chat';
import { onChatReady } from './deepseek/chat-detection';
import { handleScanHeadersRequest } from './deepseek/sidebar';
import { mountHud, unmountHud } from './hud';

/**
 * Content script entry logic (runs on https://chat.deepseek.com/*).
 *
 * - Answers explicit wizard requests (`SCAN_HEADERS_REQUEST`, `READ_CHAT_REQUEST`).
 * - Phase 2: when `settings.active === true`, waits for a new or existing chat
 *   (`onChatReady`) and mounts the floating HUD. The HUD pastes into the
 *   composer only when the user clicks "Cargar en el chat" — it never sends.
 * - When inactive, nothing is mounted and no observer is started.
 */
export async function handleContentRequest(
  request: ContentRequest,
): Promise<ContentResponse> {
  switch (request.type) {
    case 'SCAN_HEADERS_REQUEST':
      return handleScanHeadersRequest(request);
    case 'READ_CHAT_REQUEST':
      return handleReadChatRequest(request);
  }
}

let registered = false;

export function registerContentMessageHandler(): void {
  if (registered) return;
  registered = true;

  browser.runtime.onMessage.addListener((message: unknown) => {
    if (!isContentRequest(message)) return undefined;
    return handleContentRequest(message).catch((error: unknown) => {
      // Every handler returns a typed error response; this is the last safety
      // net so a bug never leaves the wizard waiting forever.
      const detail = error instanceof Error ? error.message : String(error);
      if (message.type === 'SCAN_HEADERS_REQUEST') {
        return {
          type: 'SCAN_HEADERS_RESPONSE' as const,
          requestId: message.requestId,
          ok: false as const,
          error: { code: 'INTERNAL_ERROR' as const, detail },
        };
      }
      return {
        type: 'READ_CHAT_RESPONSE' as const,
        requestId: message.requestId,
        ok: false as const,
        error: { code: 'INTERNAL_ERROR' as const, detail },
      };
    });
  });
}

// ---------------------------------------------------------------------------
// HUD lifecycle (Phase 2)
// ---------------------------------------------------------------------------

let stopDetection: (() => void) | null = null;
let storageListenerRegistered = false;
let booting = false;

function startHudDetection(): void {
  if (stopDetection) return;
  stopDetection = onChatReady(() => {
    // mountHud() is idempotent: one HUD per page/tab session.
    mountHud();
  });
}

function stopHud(): void {
  stopDetection?.();
  stopDetection = null;
  unmountHud();
}

function registerActiveListener(): void {
  if (storageListenerRegistered) return;
  if (!browser.storage?.onChanged) return;
  storageListenerRegistered = true;
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const change = changes[STORAGE_KEYS.cachedState];
    if (!change) return;
    const next = change.newValue as { active?: unknown } | undefined;
    if (next?.active === true) startHudDetection();
    else if (next?.active === false) stopHud();
  });
}

/**
 * Boots the HUD only when the extension is active. Re-checks reactively through
 * `chrome.storage.local` so activating/deactivating from the wizard updates
 * already-open DeepSeek tabs without requiring a manual reload.
 */
export async function bootHud(): Promise<void> {
  registerActiveListener();
  if (booting) return;
  booting = true;
  try {
    const response = await sendRequest<GetRegistryResponse>(
      { type: 'GET_REGISTRY' },
      10_000,
    );
    if (response.active) startHudDetection();
    else stopHud();
  } catch {
    // The service worker may still be starting; the storage listener or the
    // next chat-ready event after a reload will retry.
  } finally {
    booting = false;
  }
}

/** Test helper: stops chat detection and removes the HUD. */
export function __stopHudForTests(): void {
  stopHud();
}
