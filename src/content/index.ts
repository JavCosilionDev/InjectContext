import { browser } from 'wxt/browser';
import {
  type ContentRequest,
  type ContentResponse,
  isContentRequest,
} from '../messages/contracts';
import { handleReadChatRequest } from './deepseek/chat';
import { handleScanHeadersRequest } from './deepseek/sidebar';

/**
 * Content script entry logic (runs on https://chat.deepseek.com/*).
 *
 * Phase 1 only answers explicit wizard requests. It never sends messages or
 * clicks anything unless the wizard asks to scan headers or read a chat.
 *
 * TODO(Fase 2): montar el HUD flotante desde `src/content/hud/`, detectar
 * chats nuevos/existentes y pegar contexto en el input (nunca auto-enviar).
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
