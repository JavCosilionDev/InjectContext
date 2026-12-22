import { stableHash } from '../../lib/hash';
import type { ScanHeadersRequest, ScanHeadersResponse } from '../../messages/contracts';
import {
  assertDeepSeekPage,
  extractSessionIdFromHref,
  findSidebarScrollContainer,
  getChatLinks,
  getSidebarExpandCandidates,
  readLinkDate,
} from './selectors';

/**
 * Sidebar scanner.
 *
 * DeepSeek's sidebar can be virtualized: only the rows near the viewport are
 * mounted. We therefore scroll progressively and accumulate results in a Map
 * (`seen`) that survives rows being unmounted. Each wizard request returns a
 * batch (100 chats by default). "Cargar más" asks for the next batch, up to a
 * hard safety cap of 500 chats.
 */

export const MAX_HEADERS_TOTAL = 500;
export const DEFAULT_SCAN_BATCH = 100;
const SCROLL_WAIT_MS = 240;
const LAZY_LOAD_WAIT_MS = 360;
const SIDEBAR_EXPAND_WAIT_MS = 450;
const MAX_SCROLL_STEPS = 400;

export interface ChatTarget {
  id: string;
  title: string;
  date?: string;
  href: string;
  sessionId?: string;
}

interface ScanState {
  seen: Map<string, ChatTarget>;
  /** Insertion order is discovery order (top of sidebar -> bottom). */
  atEnd: boolean;
  active: boolean;
}

const EMPTY_STATE: ScanState = {
  seen: new Map(),
  atEnd: false,
  active: false,
};

let scanState: ScanState = { ...EMPTY_STATE, seen: new Map() };
const targetsById = new Map<string, ChatTarget>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const GENERIC_MENU_LABELS = new Set([
  'more',
  'options',
  'pin',
  'unpin',
  'rename',
  'delete',
  'share',
  'más',
  'opciones',
  'fijar',
  'desfijar',
  'renombrar',
  'eliminar',
  'compartir',
  '...',
  '…',
]);

/**
 * Extracts the visible chat title. The first non-menu line of the anchor is
 * used because DeepSeek nests a three-dot menu inside each chat link.
 */
export function extractChatTitle(link: HTMLElement, sessionId?: string): string {
  const labelled = link.getAttribute('title') ?? link.getAttribute('aria-label');
  if (labelled) {
    const candidate = normalizeTitle(labelled);
    if (candidate && !GENERIC_MENU_LABELS.has(candidate.toLowerCase())) {
      return candidate.slice(0, 300);
    }
  }

  const lines = (link.innerText || link.textContent || '')
    .split(/\n+/)
    .map(normalizeTitle)
    .filter(Boolean);
  const firstUseful = lines.find(
    (line) => !GENERIC_MENU_LABELS.has(line.toLowerCase()),
  );
  if (firstUseful) return firstUseful.slice(0, 300);

  const suffix = sessionId ? sessionId.replace(/-/g, '').slice(0, 8) : 'chat';
  return `Chat ${suffix}`;
}

/**
 * Stable chat id.
 *
 * Strategy (decided for v0.1.0):
 * 1. If the anchor exposes a DeepSeek session id (`/a/chat/s/<uuid>`), hash
 *    that session id. This is stable across title edits and reloads.
 * 2. Otherwise fall back to a hash of the normalized title + date, as required
 *    by the contract when no data-id/URL is available.
 */
export async function buildChatId(
  title: string,
  options: { href?: string; date?: string } = {},
): Promise<string> {
  const sessionId = options.href ? extractSessionIdFromHref(options.href) : undefined;
  const seed = sessionId
    ? `deepseek:session:${sessionId}`
    : `deepseek:title:${normalizeTitle(title).toLowerCase()}|date:${options.date ?? ''}`;
  return `dom:${await stableHash(seed, 16)}`;
}

async function readChatTargetsFromDom(): Promise<ChatTarget[]> {
  const links = getChatLinks(document);
  const targets: ChatTarget[] = [];
  for (const link of links) {
    const href = link.getAttribute('href') ?? '';
    const sessionId = extractSessionIdFromHref(href);
    if (!sessionId) continue;
    const title = extractChatTitle(link, sessionId);
    const date = readLinkDate(link);
    const id = await buildChatId(title, { href, date });
    targets.push({
      id,
      title,
      ...(date ? { date } : {}),
      href: href.startsWith('http') ? href : `${location.origin}${href}`,
      sessionId,
    });
  }
  return targets;
}

function addTargets(state: ScanState, targets: ChatTarget[]): number {
  let added = 0;
  for (const target of targets) {
    targetsById.set(target.id, target);
    if (!state.seen.has(target.id)) {
      state.seen.set(target.id, target);
      added += 1;
    }
  }
  return added;
}

/**
 * Tries to open a collapsed sidebar. Explicit aria-label candidates are tried
 * first; the generic role=button fallback is only used when none exist.
 */
async function ensureSidebarLinks(): Promise<boolean> {
  if (getChatLinks(document).length > 0) return true;

  const candidates = getSidebarExpandCandidates(document).filter(
    (candidate) =>
      !candidate.closest('a[href*="/a/chat/s/"]') &&
      candidate.getAttribute('aria-expanded') !== 'true',
  );
  // Keep explicit candidates and only the first generic fallback.
  const explicit = candidates.filter(
    (candidate) => candidate.hasAttribute('aria-label') || candidate.hasAttribute('data-testid'),
  );
  const generic = candidates.find(
    (candidate) => !explicit.includes(candidate),
  );
  const toTry = generic ? [...explicit, generic] : explicit;

  for (const candidate of toTry) {
    candidate.click();
    await sleep(SIDEBAR_EXPAND_WAIT_MS);
    if (getChatLinks(document).length > 0) return true;
  }
  return getChatLinks(document).length > 0;
}

function shouldStopAtBottom(container: HTMLElement): boolean {
  return container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
}

/**
 * Core scanner. Exported separately from the message handler so unit tests can
 * exercise it with a synthetic DOM.
 */
export async function scanSidebar(options: {
  reset?: boolean;
  limit?: number;
} = {}): Promise<ScanHeadersResponse> {
  const requestId = 'internal';
  const page = assertDeepSeekPage();
  if (!page.ok) {
    return {
      type: 'SCAN_HEADERS_RESPONSE',
      requestId,
      ok: false,
      error: {
        code: page.reason ?? 'UNSUPPORTED_PAGE',
        detail: `path=${location.pathname}`,
      },
    };
  }

  if (options.reset || !scanState.active) {
    scanState = { seen: new Map(), atEnd: false, active: true };
    targetsById.clear();
    const container = findSidebarScrollContainer(document);
    if (container) {
      container.scrollTop = 0;
      container.dispatchEvent(new Event('scroll', { bubbles: true }));
      await sleep(SCROLL_WAIT_MS);
    }
  }

  const hasLinks = await ensureSidebarLinks();
  if (!hasLinks) {
    scanState.active = false;
    return {
      type: 'SCAN_HEADERS_RESPONSE',
      requestId,
      ok: false,
      error: { code: 'NO_CHATS', detail: 'No a[href^="/a/chat/s/"] links found after expanding sidebar' },
    };
  }

  const batch = Math.max(1, Math.min(options.limit ?? DEFAULT_SCAN_BATCH, MAX_HEADERS_TOTAL));
  const targetCount = Math.min(MAX_HEADERS_TOTAL, scanState.seen.size + batch);

  if (scanState.seen.size >= MAX_HEADERS_TOTAL) {
    return buildScanResponse(requestId, true);
  }

  addTargets(scanState, await readChatTargetsFromDom());

  let container = findSidebarScrollContainer(document);
  if (!container || container.scrollHeight <= container.clientHeight + 4) {
    // Not scrollable (or too few chats to overflow): everything is mounted.
    scanState.atEnd = true;
    return buildScanResponse(requestId, scanState.seen.size >= MAX_HEADERS_TOTAL);
  }

  let noProgressRounds = 0;
  for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
    if (scanState.seen.size >= MAX_HEADERS_TOTAL) {
      return buildScanResponse(requestId, true);
    }
    if (scanState.seen.size >= targetCount || scanState.atEnd) break;

    container = findSidebarScrollContainer(document) ?? container;
    const beforeCount = scanState.seen.size;

    if (shouldStopAtBottom(container)) {
      // Give lazy loading/virtualization a chance to append another page.
      await sleep(LAZY_LOAD_WAIT_MS);
      addTargets(scanState, await readChatTargetsFromDom());
      const grew = scanState.seen.size > beforeCount;
      if (grew) {
        noProgressRounds = 0;
        continue;
      }
      noProgressRounds += 1;
      // Let lazy loading settle for two full waits before declaring the end;
      // a virtualized sidebar can stay at the same scrollTop while it fetches.
      if (noProgressRounds >= 2) {
        scanState.atEnd = true;
        break;
      }
      continue;
    }

    const stepSize = Math.max(120, Math.floor(container.clientHeight * 0.75));
    container.scrollTop = Math.min(
      container.scrollHeight,
      container.scrollTop + stepSize,
    );
    container.dispatchEvent(new Event('scroll', { bubbles: true }));
    await sleep(SCROLL_WAIT_MS);

    const added = addTargets(scanState, await readChatTargetsFromDom());
    noProgressRounds = added > 0 ? 0 : noProgressRounds + 1;

    // A virtualization implementation may jump to the bottom without firing
    // intermediate rows. Two rounds without new rows at the bottom means done.
    if (noProgressRounds >= 6 && shouldStopAtBottom(container)) {
      await sleep(LAZY_LOAD_WAIT_MS);
      const lateAdded = addTargets(scanState, await readChatTargetsFromDom());
      if (lateAdded === 0) {
        scanState.atEnd = true;
        break;
      }
      noProgressRounds = 0;
    }
  }

  return buildScanResponse(requestId, scanState.seen.size >= MAX_HEADERS_TOTAL);
}

function buildScanResponse(
  requestId: string,
  capReached: boolean,
): ScanHeadersResponse {
  const targets = Array.from(scanState.seen.values());
  const headers = targets.map(({ id, title, date }) => ({
    id,
    title,
    ...(date ? { date } : {}),
  }));
  return {
    type: 'SCAN_HEADERS_RESPONSE',
    requestId,
    ok: true,
    headers,
    hasMore: !scanState.atEnd && !capReached && targets.length < MAX_HEADERS_TOTAL,
    scanned: targets.length,
    capReached,
  };
}

/**
 * Message-handler entry point. Keeps `requestId` for correlation.
 *
 * If a retry arrives while the previous scan is still scrolling the sidebar
 * (e.g. the background timed out at 15 s), it joins the in-flight scan instead
 * of starting a second scroll loop over the same shared state.
 */
let inFlightScan: Promise<ScanHeadersResponse> | null = null;

export async function handleScanHeadersRequest(
  request: ScanHeadersRequest,
): Promise<ScanHeadersResponse> {
  if (!inFlightScan) {
    inFlightScan = scanSidebar({ reset: request.reset, limit: request.limit }).finally(() => {
      inFlightScan = null;
    });
  }
  const response = await inFlightScan;
  return { ...response, requestId: request.requestId };
}

/** Looks up a chat target discovered during scanning. */
export function lookupChatTarget(id: string): ChatTarget | undefined {
  return targetsById.get(id);
}

/**
 * Resolves a target even if the cache was lost (e.g. content script was
 * reloaded while the wizard stayed open) by reading the mounted sidebar.
 */
export async function resolveChatTarget(id: string): Promise<ChatTarget | undefined> {
  const cached = targetsById.get(id);
  if (cached) return cached;
  const targets = await readChatTargetsFromDom();
  for (const target of targets) {
    targetsById.set(target.id, target);
    if (target.id === id) return target;
  }
  return undefined;
}

/** Test helper: clears the module-level scan state between unit tests. */
export function __resetScanStateForTests(): void {
  scanState = { seen: new Map(), atEnd: false, active: false };
  targetsById.clear();
  inFlightScan = null;
}

/** Exposed for tests so they do not need to know internal selector details. */
export const __test = {
  readChatTargetsFromDom,
  ensureSidebarLinks,
  sleep,
};
