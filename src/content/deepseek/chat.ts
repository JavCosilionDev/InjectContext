import { toDateStamp } from '../../lib/slug';
import type { Message } from '../../lib/types';
import type {
  ErrorPayload,
  ReadChatRequest,
  ReadChatResponse,
} from '../../messages/contracts';
import {
  type ChatTarget,
  lookupChatTarget,
  resolveChatTarget,
  scanSidebar,
} from './sidebar';
import {
  SESSION_PATH_PATTERN,
  assertDeepSeekPage,
  extractSessionIdFromHref,
  findChatScrollContainer,
  findSidebarScrollContainer,
  getAssistantMessageText,
  getChatLinks,
  getMessageElements,
  getUserMessageText,
  getVirtualItemKey,
  hasVirtualMessageRows,
  isAssistantMessage,
  readElementTimestamp,
} from './selectors';

/**
 * Conversation reader.
 *
 * DeepSeek is a single-page app with a virtualized transcript. To read a chat
 * completely we:
 * 1. Find its sidebar link (scrolling the sidebar if it is virtualized).
 * 2. Click it so DeepSeek performs its own SPA navigation (no page reload,
 *    which would destroy the content script and its pending response).
 * 3. Wait until the URL and the message list belong to the new conversation.
 * 4. Scroll the transcript from top to bottom, accumulating virtual rows.
 *
 * Message timestamps: DeepSeek's DOM usually does not include them. If no
 * timestamp attribute/`<time>` is present, `create_time` is synthesized from
 * the capture time (or from the nearest real timestamp) while preserving
 * chronological order. This is documented in the development README.
 */

const READ_SCROLL_BUDGET_MS = 90_000;
const PATH_WAIT_MS = 7_000;
const CONTENT_WAIT_MS = 15_000;
const CONTENT_CHANGE_TIMEOUT_MS = 3_500;
const SIDEBAR_REVEAL_TIMEOUT_MS = 7_000;
const FAST_POLL_MS = 150;
const SCROLL_SETTLE_MS = 320;
const SCROLL_STEP_RATIO = 0.8;
const SCROLL_STEP_DELAY_MS = 150;

interface RawMessage {
  role: 'user' | 'assistant';
  text: string;
  timestamp?: number;
}

/** Reads the `ok` payload shape without the requestId (internal helper). */
type InternalReadResult =
  | { ok: true; id: string; title: string; date: string; messages: Message[] }
  | { ok: false; error: ErrorPayload };

const inFlightReads = new Map<string, Promise<InternalReadResult>>();
let readQueue: Promise<unknown> = Promise.resolve();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function failure(code: ErrorPayload['code'], detail?: string): InternalReadResult {
  return { ok: false, error: detail ? { code, detail } : { code } };
}

function currentSessionId(): string | undefined {
  const match = SESSION_PATH_PATTERN.exec(location.pathname);
  return match?.[1]?.toLowerCase();
}

function findMountedLink(target: ChatTarget): HTMLAnchorElement | null {
  if (!target.sessionId) return null;
  return (
    getChatLinks(document).find(
      (link) =>
        extractSessionIdFromHref(link.getAttribute('href') ?? '') === target.sessionId,
    ) ?? null
  );
}

/**
 * Finds the link to a chat, scrolling a virtualized sidebar from the top when
 * the row is not currently mounted.
 */
async function revealSidebarLink(target: ChatTarget): Promise<HTMLAnchorElement | null> {
  const mounted = findMountedLink(target);
  if (mounted) return mounted;

  const container = findSidebarScrollContainer(document);
  if (!container) return null;

  container.scrollTop = 0;
  container.dispatchEvent(new Event('scroll', { bubbles: true }));
  await sleep(SCROLL_SETTLE_MS);

  const deadline = Date.now() + SIDEBAR_REVEAL_TIMEOUT_MS;
  let stableBottomRounds = 0;
  while (Date.now() < deadline) {
    const link = findMountedLink(target);
    if (link) return link;

    const atBottom =
      container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
    if (atBottom) {
      await sleep(SCROLL_SETTLE_MS);
      stableBottomRounds += 1;
      if (stableBottomRounds >= 2) break;
      continue;
    }

    stableBottomRounds = 0;
    const step = Math.max(140, Math.floor(container.clientHeight * 0.75));
    container.scrollTop = Math.min(container.scrollHeight, container.scrollTop + step);
    container.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(220);
  }
  return findMountedLink(target);
}

function messageSignature(): string {
  return getMessageElements(document)
    .map((element) => {
      const role = isAssistantMessage(element) ? 'a' : 'u';
      const text =
        role === 'a'
          ? getAssistantMessageText(element)
          : getUserMessageText(element);
      return `${role}:${text.length}:${text.slice(0, 40)}:${text.slice(-40)}`;
    })
    .filter((item) => !item.endsWith(':0::'))
    .join('|');
}

async function waitForConversation(
  target: ChatTarget,
  previousSignature: string | null,
): Promise<InternalReadResult | null> {
  const deadline = Date.now() + CONTENT_WAIT_MS;
  const startedAt = Date.now();
  let lastSignature = '';
  let stableRounds = 0;

  while (Date.now() < deadline) {
    const page = assertDeepSeekPage();
    if (!page.ok) {
      return failure(page.reason ?? 'UNSUPPORTED_PAGE');
    }

    const signature = messageSignature();
    if (signature) {
      const changed =
        previousSignature === null ||
        previousSignature === '' ||
        signature !== previousSignature;

      if (changed) {
        if (signature === lastSignature) stableRounds += 1;
        else {
          lastSignature = signature;
          stableRounds = 0;
        }
        if (stableRounds >= 2) return null;
      } else if (Date.now() - startedAt > CONTENT_CHANGE_TIMEOUT_MS) {
        return failure(
          'NAVIGATION_FAILED',
          'Conversation content did not change after clicking the sidebar link',
        );
      }
    }
    await sleep(FAST_POLL_MS);
  }

  return failure('CHAT_NOT_READABLE', 'Timed out waiting for conversation messages');
}

async function navigateToTarget(target: ChatTarget): Promise<InternalReadResult | null> {
  if (target.sessionId && currentSessionId() === target.sessionId) {
    return waitForConversation(target, null);
  }

  const previousSignature = messageSignature() || null;
  let link = await revealSidebarLink(target);
  if (!link) {
    return failure('NAVIGATION_FAILED', 'Sidebar link for the chat was not found');
  }

  link.scrollIntoView({ block: 'nearest' });
  link.click();

  const pathDeadline = Date.now() + PATH_WAIT_MS;
  while (Date.now() < pathDeadline) {
    if (!target.sessionId || currentSessionId() === target.sessionId) break;
    await sleep(FAST_POLL_MS);
  }

  if (target.sessionId && currentSessionId() !== target.sessionId) {
    // One retry: a re-render may have replaced the link node.
    link = await revealSidebarLink(target);
    if (link) link.click();
    const retryDeadline = Date.now() + 2_500;
    while (Date.now() < retryDeadline) {
      if (currentSessionId() === target.sessionId) break;
      await sleep(FAST_POLL_MS);
    }
  }

  if (target.sessionId && currentSessionId() !== target.sessionId) {
    return failure(
      'NAVIGATION_FAILED',
      `Expected session ${target.sessionId}, current path ${location.pathname}`,
    );
  }

  return waitForConversation(target, previousSignature);
}

function extractRawMessage(element: HTMLElement): RawMessage | null {
  const role = isAssistantMessage(element) ? 'assistant' : 'user';
  const text =
    role === 'assistant'
      ? getAssistantMessageText(element)
      : getUserMessageText(element);
  if (!text) return null;
  return { role, text, timestamp: readElementTimestamp(element) };
}

/**
 * Collects messages currently mounted. Virtual rows are keyed by their
 * `data-virtual-list-item-key`; fallback key uses role + text so repeated
 * scrolling does not duplicate messages.
 */
function collectMountedMessages(store: Map<string, RawMessage>): number {
  const before = store.size;
  const perItemIndex = new Map<string, number>();

  for (const element of getMessageElements(document)) {
    const itemKey = getVirtualItemKey(element);
    let key: string | undefined;
    if (itemKey) {
      const index = perItemIndex.get(itemKey) ?? 0;
      perItemIndex.set(itemKey, index + 1);
      key = `${itemKey}:${index}`;
      // Rows still mounted from a previous scroll step were already extracted;
      // skipping them avoids walking huge markdown trees on every step.
      if (store.has(key)) continue;
    }
    const raw = extractRawMessage(element);
    if (!raw) continue;
    if (!key) key = `${raw.role}:${raw.text}`;
    if (!store.has(key)) store.set(key, raw);
  }
  return store.size - before;
}

/** Fills missing timestamps while keeping chronological order. */
export function finalizeMessages(raw: RawMessage[], capturedAt: number): Message[] {
  const firstRealIndex = raw.findIndex(
    (message) => typeof message.timestamp === 'number' && Number.isFinite(message.timestamp),
  );
  let previous: number | undefined;

  return raw.map((message, index) => {
    let timestamp = message.timestamp;
    if (timestamp === undefined) {
      if (firstRealIndex === -1) {
        timestamp = capturedAt + index;
      } else if (index < firstRealIndex) {
        const anchor = raw[firstRealIndex]?.timestamp ?? capturedAt;
        timestamp = Math.max(1, anchor - (firstRealIndex - index));
      } else {
        timestamp = (previous ?? capturedAt) + 1;
      }
    }
    previous = Math.max(previous ?? timestamp, timestamp);
    return { role: message.role, text: message.text, create_time: timestamp };
  });
}

async function readTranscript(): Promise<InternalReadResult> {
  const store = new Map<string, RawMessage>();
  const container = findChatScrollContainer(document);
  const virtualized = hasVirtualMessageRows(document);

  if (!virtualized || !container) {
    collectMountedMessages(store);
  } else if (container.scrollHeight <= container.clientHeight + 4) {
    collectMountedMessages(store);
  } else {
    // Jump to the oldest visible row first, let the virtual list repaint, then
    // start accumulating from a clean store.
    container.scrollTop = 0;
    container.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(420);
    container.scrollTop = 0;
    container.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(120);
    store.clear();
    collectMountedMessages(store);

    const startedAt = Date.now();
    let stableBottomRounds = 0;
    let completed = false;

    for (let step = 0; step < 400; step += 1) {
      if (Date.now() - startedAt > READ_SCROLL_BUDGET_MS) break;

      const atBottom =
        container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
      if (atBottom) {
        const before = store.size;
        await sleep(SCROLL_SETTLE_MS);
        collectMountedMessages(store);
        if (store.size === before) {
          stableBottomRounds += 1;
          if (stableBottomRounds >= 2) {
            completed = true;
            break;
          }
        } else {
          stableBottomRounds = 0;
        }
        continue;
      }

      stableBottomRounds = 0;
      const stepSize = Math.max(
        200,
        Math.floor(container.clientHeight * SCROLL_STEP_RATIO),
      );
      container.scrollTop = Math.min(container.scrollHeight, container.scrollTop + stepSize);
      container.dispatchEvent(new Event('scroll', { bubbles: true }));
      await sleep(SCROLL_STEP_DELAY_MS);
      collectMountedMessages(store);
    }

    if (!completed) {
      return failure(
        'TIMEOUT',
        `Transcript did not reach a stable end within ${READ_SCROLL_BUDGET_MS} ms`,
      );
    }
  }

  const raw = Array.from(store.values());
  if (raw.length === 0) {
    return failure('CHAT_EMPTY', 'No readable .ds-message elements found');
  }

  const messages = finalizeMessages(raw, Date.now());
  const earliest = Math.min(...messages.map((message) => message.create_time));
  return {
    ok: true,
    id: '',
    title: '',
    date: toDateStamp(earliest),
    messages,
  };
}

async function executeRead(id: string): Promise<InternalReadResult> {
  const page = assertDeepSeekPage();
  if (!page.ok) return failure(page.reason ?? 'UNSUPPORTED_PAGE');

  let target = lookupChatTarget(id) ?? (await resolveChatTarget(id));
  if (!target) {
    // The content script may have been reloaded while the wizard stayed open.
    // One scan rebuilds the id -> link cache.
    const scan = await scanSidebar({ reset: false, limit: 100 });
    if (!scan.ok) return failure(scan.error.code, scan.error.detail);
    target = await resolveChatTarget(id);
  }
  if (!target) {
    return failure('CHAT_NOT_FOUND', `No sidebar target cached for ${id}`);
  }

  const navigationError = await navigateToTarget(target);
  if (navigationError) return navigationError;

  const transcript = await readTranscript();
  if (!transcript.ok) return transcript;

  const title = target.title || document.title.replace(/\s+-\s+DeepSeek$/i, '').trim();
  const date = target.date ?? transcript.date;
  return {
    ok: true,
    id: target.id,
    title,
    date,
    messages: transcript.messages,
  };
}

/**
 * Handles READ_CHAT_REQUEST. Requests are serialized because each one may
 * navigate the single DeepSeek tab. A duplicate request for a chat that is
 * already being read shares the in-flight promise (useful after a retry).
 */
export async function handleReadChatRequest(
  request: ReadChatRequest,
): Promise<ReadChatResponse> {
  let pending = inFlightReads.get(request.id);
  if (!pending) {
    const run = (): Promise<InternalReadResult> =>
      executeRead(request.id).catch((error: unknown) =>
        failure('INTERNAL_ERROR', error instanceof Error ? error.message : String(error)),
      );
    const pendingRead = readQueue.then(run, run);
    readQueue = pendingRead.catch(() => undefined);
    inFlightReads.set(request.id, pendingRead);
    void pendingRead.finally(() => {
      if (inFlightReads.get(request.id) === pendingRead) {
        inFlightReads.delete(request.id);
      }
    });
    pending = pendingRead;
  }

  const result = await pending;
  if (!result.ok) {
    return {
      type: 'READ_CHAT_RESPONSE',
      requestId: request.requestId,
      ok: false,
      error: result.error,
    };
  }
  return {
    type: 'READ_CHAT_RESPONSE',
    requestId: request.requestId,
    ok: true,
    id: result.id,
    title: result.title,
    date: result.date,
    messages: result.messages,
  };
}

/** Test helper: resolves once all queued reads have settled. */
export async function __drainReadQueueForTests(): Promise<void> {
  await readQueue.catch(() => undefined);
}
