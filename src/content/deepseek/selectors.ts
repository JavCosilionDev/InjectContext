/**
 * Central catalogue of every DeepSeek DOM selector used by InjectContext.
 * No other file in `src/content/deepseek/` should contain CSS selectors.
 *
 * VERIFICATION STATUS (2026-12-21)
 * --------------------------------
 * chat.deepseek.com is protected by AWS WAF and requires a logged-in session,
 * so this repository's development environment could not inspect the live DOM.
 * The selectors below are based on public, dated DOM observations and
 * open-source implementations reviewed on 2026-12-21:
 *
 * - DeepSeek-Enhancer `docs/deepseek-dom-observation.md` (live observation
 *   dated 2026-05-28): `.ds-message`, `.ds-assistant-message-main-content`,
 *   `.ds-markdown`, `.ds-virtual-list-items`, `.ds-think-content`.
 * - voyager-crew/voyager DeepSeek profile (reviewed 2026-12-21):
 *   `a[href^="/a/chat/s/"]`, `.ds-virtual-list.ds-scroll-area`,
 *   `[data-virtual-list-item-key]`, `textarea.ds-scroll-area`.
 * - jackwener/OpenCLI `clis/deepseek/utils.js` (reviewed 2026-12-21):
 *   `/a/chat/s/<uuid>` conversation URLs and sidebar expansion fallback.
 * - maresin/deepseek-automation-api selector catalogue (reviewed 2026-12-21):
 *   `a[href^="/a/chat/s/"]` chat links.
 *
 * PHASE 2 ADDITIONS (reviewed 2026-12-22, also NOT live-verified)
 * ---------------------------------------------------------------
 * - Composer: `textarea.ds-scroll-area` appears in the voyager DeepSeek
 *   profile (reviewed 2026-12-21) for the message box. The remaining
 *   candidates (`textarea[placeholder]`, `[contenteditable="true"]`,
 *   `textarea`) are generic fallbacks in case DeepSeek swaps the input type;
 *   `composer.ts` filters out hidden/disabled fields and anything inside the
 *   sidebar. If the live composer uses different markup, update this file
 *   first and verify manually in Chrome.
 * - Message container / new-chat routes: `.ds-virtual-list-items`,
 *   `.ds-virtual-list.ds-scroll-area` and `main` reuse the already documented
 *   virtual list. `/` and `/a/chat` (without a session id) are treated as
 *   new-chat routes.
 *
 * If DeepSeek changes its DOM, update this file first. `assertDeepSeekPage` and
 * the sidebar/message helpers make failures explicit instead of silently
 * returning empty data.
 */

import { isValidDateStamp } from '../../lib/slug';

export const SELECTOR_REVIEW_DATE = '2026-12-22';

/** DeepSeek web app origin. */
export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';
export const DEEPSEEK_HOST = 'chat.deepseek.com';

/** Session routes look like `/a/chat/s/<uuid>` (OpenCLI, 2026-05-06). */
export const SESSION_PATH_PATTERN = /^\/a\/chat\/s\/([^/?#]+)/i;
export const ANY_SESSION_URL_PATTERN = /\/a\/chat\/s\/([^/?#]+)/i;

/**
 * Routes that mean "new chat" (no session id): `/` or `/a/chat` (with optional
 * trailing slash). Reviewed 2026-12-22 for Phase 2 chat detection.
 */
export const NEW_CHAT_PATH_PATTERN = /^\/(?:a\/chat\/?)?$/i;

/**
 * Login/landing routes and form markers. Checked on 2026-12-21 against
 * DeepSeek's public `/sign_in` URL and OpenCLI's login detection (`avatar` and
 * composer checks). Only used to tell "not logged in" apart from "sidebar not
 * rendered".
 */
export const LOGIN_PATH_PATTERN = /\/sign_?in/i;
export const LOGIN_MARKERS = [
  'input[type="password"]',
  'form[action*="sign_in"]',
  'a[href*="sign_in"]',
] as const;

/**
 * Selectors grouped by purpose.
 *
 * `chatLink.primary`: verified in community selectors (voyager, OpenCLI,
 * maresin), reviewed 2026-12-21. Relative href avoids matching external links.
 * `chatLink.fallback`: same href but with `*=` for absolute URLs; reviewed
 * 2026-12-21.
 */
export const SELECTORS = {
  chatLink: {
    primary: 'a[href^="/a/chat/s/"]',
    fallback: 'a[href*="/a/chat/s/"]',
  },
  /** Virtualized message list (DeepSeek-Enhancer live observation, 2026-05-28). */
  virtualListItems: '.ds-virtual-list-items',
  /** Virtual list scroll root (voyager profile, reviewed 2026-12-21). */
  virtualListScroll: '.ds-virtual-list.ds-scroll-area',
  /** Key attached to each virtualized row (voyager/openteam, 2026-12-21). */
  virtualItemKeyAttribute: 'data-virtual-list-item-key',
  /** One chat turn (DeepSeek-Enhancer live observation, 2026-05-28). */
  message: '.ds-message',
  /** Final answer body of an assistant turn (DeepSeek-Enhancer, 2026-05-28). */
  assistantContent: '.ds-assistant-message-main-content',
  /** Markdown body fallback inside assistant turns (2026-05-28). */
  assistantMarkdown: '.ds-markdown',
  /** Reasoning block that must NOT be mixed into the final answer (2026-05-28). */
  thinkingContent: '.ds-think-content',
  /** User bubble/text wrapper (2026 community selectors, reviewed 2026-12-21). */
  userText: '.ds-collapsible-text',
  userBubble: '.fbb737a4',
  /** Elements removed before reading innerText (UI controls, not content). */
  uiNoise: 'button, [role="button"], svg, style, script, noscript',
  /** Scroll roots for the sidebar; the first one containing chat links wins. */
  sidebarScrollRoots: '.ds-scroll-area, aside, nav, [class*="sidebar"]',
  /** Optional timestamps when DeepSeek renders them. */
  timestampElements: 'time[datetime]',
  timestampAttributes: [
    'data-message-time',
    'data-create-time',
    'data-timestamp',
    'datetime',
  ] as const,
  /** Optional dates inside sidebar items. */
  chatDateAttributes: ['data-date', 'data-created-at'] as const,
  /**
   * Sidebar expand controls. Order matters: explicit labels first, generic
   * fallbacks last. The final `[role="button"][tabindex="0"]` fallback comes
   * from OpenCLI's verified sidebar-expand code (reviewed 2026-12-21).
   */
  sidebarExpandCandidates: [
    'button[aria-label*="sidebar" i]',
    '[role="button"][aria-label*="sidebar" i]',
    'button[aria-label*="barra lateral" i]',
    '[role="button"][aria-label*="barra lateral" i]',
    '[data-testid="sidebar-toggle"]',
    '[role="button"][tabindex="0"]',
  ],
  /**
   * Message composer candidates, in priority order (reviewed 2026-12-22).
   * `textarea.ds-scroll-area` comes from the voyager DeepSeek profile; the
   * rest are generic fallbacks for `<textarea>` and `contenteditable` inputs.
   * Never add the send button here: InjectContext must NOT send messages.
   */
  composerCandidates: [
    'textarea.ds-scroll-area',
    'textarea[placeholder]',
    '[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea',
  ],
  /** Ancestors that must never be treated as the composer (sidebar/search). */
  composerExcludedAncestors: 'aside, nav, [role="navigation"], [class*="sidebar"]',
  /** Containers of the open conversation, used for readiness detection. */
  chatContainerCandidates: [
    '.ds-virtual-list-items',
    '.ds-virtual-list.ds-scroll-area',
    'main',
  ],
} as const;

export interface DeepSeekPageCheck {
  ok: boolean;
  reason?: 'UNSUPPORTED_PAGE' | 'LOGIN_REQUIRED';
}

/** True when a login form/screen is visible or the route is `/sign_in`. */
export function hasLoginIndicators(
  doc: Document = document,
  loc: Pick<Location, 'pathname'> = window.location,
): boolean {
  if (LOGIN_PATH_PATTERN.test(loc.pathname)) return true;
  return LOGIN_MARKERS.some((selector) => doc.querySelector(selector) !== null);
}

/**
 * Validates that the content script is running on the supported DeepSeek chat
 * page (and not on the login screen or another host).
 */
export function assertDeepSeekPage(
  doc: Document = document,
  loc: Pick<Location, 'protocol' | 'hostname' | 'pathname'> = window.location,
): DeepSeekPageCheck {
  if (loc.protocol !== 'https:' || loc.hostname !== DEEPSEEK_HOST) {
    return { ok: false, reason: 'UNSUPPORTED_PAGE' };
  }
  if (hasLoginIndicators(doc, loc)) {
    return { ok: false, reason: 'LOGIN_REQUIRED' };
  }
  return { ok: true };
}

/** Extracts the DeepSeek session id from an anchor href. */
export function extractSessionIdFromHref(href: string): string | undefined {
  const match = ANY_SESSION_URL_PATTERN.exec(href);
  const value = match?.[1]?.trim();
  return value ? value.toLowerCase() : undefined;
}

/** Extracts the session id from the current pathname (`/a/chat/s/<uuid>`). */
export function extractSessionIdFromPath(pathname: string): string | undefined {
  const match = SESSION_PATH_PATTERN.exec(pathname);
  const value = match?.[1]?.trim();
  return value ? value.toLowerCase() : undefined;
}

/** True when the route is `/` or `/a/chat` without a session id. */
export function isNewChatPath(pathname: string): boolean {
  return NEW_CHAT_PATH_PATTERN.test(pathname);
}

/** First mounted conversation container, if any (reviewed 2026-12-22). */
export function findChatContainer(root: ParentNode = document): HTMLElement | null {
  for (const selector of SELECTORS.chatContainerCandidates) {
    const element = root.querySelector<HTMLElement>(selector);
    if (element) return element;
  }
  return null;
}

/** All anchor chat links currently mounted in the DOM, in DOM order. */
export function getChatLinks(root: ParentNode = document): HTMLAnchorElement[] {
  const seen = new Set<string>();
  const links: HTMLAnchorElement[] = [];
  const candidates = [
    ...root.querySelectorAll<HTMLAnchorElement>(SELECTORS.chatLink.primary),
    ...root.querySelectorAll<HTMLAnchorElement>(SELECTORS.chatLink.fallback),
  ];
  for (const link of candidates) {
    const href = link.getAttribute('href') ?? '';
    const sessionId = extractSessionIdFromHref(href);
    if (!sessionId) continue;
    // Ignore links inside messages (e.g. citations) and hidden mobile clones.
    if (link.closest(SELECTORS.message)) continue;
    const key = sessionId;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(link);
  }
  return links;
}

/** True when the sidebar is showing the login/landing screen. */
export function isOnSignInPage(loc: Pick<Location, 'pathname'> = window.location): boolean {
  return LOGIN_PATH_PATTERN.test(loc.pathname);
}

/**
 * Finds the scrollable sidebar element that contains chat links. Walks up from
 * the first chat link and returns the nearest vertically scrollable ancestor.
 */
export function findSidebarScrollContainer(
  root: Document = document,
): HTMLElement | null {
  const firstLink = getChatLinks(root)[0];
  if (!firstLink) return null;

  let current: HTMLElement | null = firstLink.parentElement;
  let namedFallback: HTMLElement | null = null;
  while (current && current !== root.body && current !== root.documentElement) {
    const style = root.defaultView?.getComputedStyle(current);
    const overflowY = style?.overflowY ?? '';
    const canScroll = overflowY === 'auto' || overflowY === 'scroll';
    if (canScroll && current.scrollHeight > current.clientHeight + 4) {
      return current;
    }
    if (!namedFallback && current.matches(SELECTORS.sidebarScrollRoots)) {
      namedFallback = current;
    }
    current = current.parentElement;
  }
  return namedFallback;
}

/** Returns clickable candidates that may expand a collapsed sidebar. */
export function getSidebarExpandCandidates(
  root: Document = document,
): HTMLElement[] {
  const result: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const selector of SELECTORS.sidebarExpandCandidates) {
    for (const element of root.querySelectorAll<HTMLElement>(selector)) {
      if (!seen.has(element)) {
        seen.add(element);
        result.push(element);
      }
    }
  }
  return result;
}

/** All top-level message elements currently mounted, in DOM order. */
export function getMessageElements(root: ParentNode = document): HTMLElement[] {
  const messages = Array.from(root.querySelectorAll<HTMLElement>(SELECTORS.message));
  // Keep only outermost `.ds-message` nodes in case DeepSeek nests them.
  return messages.filter(
    (element) => element.parentElement?.closest(SELECTORS.message) == null,
  );
}

/** True when the message has an assistant answer or thinking block. */
export function isAssistantMessage(element: HTMLElement): boolean {
  return (
    element.querySelector(SELECTORS.assistantContent) !== null ||
    element.querySelector(SELECTORS.thinkingContent) !== null ||
    element.querySelector(SELECTORS.assistantMarkdown) !== null
  );
}

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
]);

const SKIP_TEXT_TAGS = new Set(['BUTTON', 'SCRIPT', 'STYLE', 'SVG', 'NOSCRIPT']);

/**
 * Layout-independent text extraction. We avoid `innerText` on cloned nodes
 * because detached nodes lose block line breaks in Chromium. Block tags add a
 * newline before/after their content; list items get a "- " prefix.
 */
function collectText(node: Node, options: { skipThinking: boolean }, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push((node.textContent ?? '').replace(/\u00a0/g, ' '));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const element = node as HTMLElement;
  if (SKIP_TEXT_TAGS.has(element.tagName)) return;
  if (element.matches(SELECTORS.uiNoise)) return;
  if (options.skipThinking && element.matches(SELECTORS.thinkingContent)) return;

  const tag = element.tagName;
  if (tag === 'BR') {
    out.push('\n');
    return;
  }
  if (tag === 'TD' || tag === 'TH') out.push(' ');

  const isBlock = BLOCK_TAGS.has(tag);
  if (isBlock) out.push('\n');
  if (tag === 'LI') out.push('- ');

  element.childNodes.forEach((child) => collectText(child, options, out));

  if (isBlock) out.push('\n');
}

/** Visible text of an element with interactive/UI noise removed. */
export function cleanInnerText(
  element: Node,
  options: { skipThinking?: boolean } = {},
): string {
  const parts: string[] = [];
  collectText(element, { skipThinking: options.skipThinking ?? false }, parts);
  return parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Text of a user turn (prefers the collapsible text wrapper). */
export function getUserMessageText(element: HTMLElement): string {
  const wrapper =
    element.querySelector<HTMLElement>(SELECTORS.userText) ??
    element.querySelector<HTMLElement>(SELECTORS.userBubble);
  return cleanInnerText(wrapper ?? element);
}

/**
 * Text of an assistant turn: final answer only. Thinking blocks are removed
 * before reading so reasoning traces do not pollute the saved conversation.
 */
export function getAssistantMessageText(element: HTMLElement): string {
  const contents = Array.from(
    element.querySelectorAll<HTMLElement>(SELECTORS.assistantContent),
  ).filter((node) => node.closest(SELECTORS.thinkingContent) === null);

  if (contents.length > 0) {
    return contents
      .map((node) => cleanInnerText(node))
      .filter(Boolean)
      .join('\n\n');
  }
  return cleanInnerText(element, { skipThinking: true });
}

/** Stable key of the virtualized row containing a message, when present. */
export function getVirtualItemKey(element: HTMLElement): string | undefined {
  const holder = element.closest<HTMLElement>(
    `[${SELECTORS.virtualItemKeyAttribute}]`,
  );
  const value = holder?.getAttribute(SELECTORS.virtualItemKeyAttribute)?.trim();
  return value || undefined;
}

/** True when the page uses keyed virtual rows for chat messages. */
export function hasVirtualMessageRows(root: Document = document): boolean {
  return root.querySelector(`[${SELECTORS.virtualItemKeyAttribute}]`) !== null;
}

/** Scroll container of the open conversation, if any. */
export function findChatScrollContainer(
  root: Document = document,
): HTMLElement | null {
  const explicit = root.querySelector<HTMLElement>(SELECTORS.virtualListScroll);
  if (explicit) return explicit;

  const firstMessage = getMessageElements(root)[0];
  if (!firstMessage) return null;

  let current: HTMLElement | null = firstMessage.parentElement;
  while (current && current !== root.body && current !== root.documentElement) {
    const style = root.defaultView?.getComputedStyle(current);
    const overflowY = style?.overflowY ?? '';
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      current.scrollHeight > current.clientHeight + 4
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return root.querySelector<HTMLElement>(SELECTORS.virtualListItems)?.parentElement ?? null;
}

/**
 * Reads an epoch-milliseconds timestamp from attributes or a `<time>` child.
 * Returns `undefined` when the DOM does not expose one.
 */
export function readElementTimestamp(element: HTMLElement): number | undefined {
  const attrValue = (name: string): string | null =>
    element.getAttribute(name) ??
    element.closest<HTMLElement>(`[${name}]`)?.getAttribute(name) ??
    null;

  for (const attribute of SELECTORS.timestampAttributes) {
    const raw = attrValue(attribute);
    if (!raw) continue;
    const parsed = parseTimestamp(raw);
    if (parsed !== undefined) return parsed;
  }

  const timeElement = element.querySelector<HTMLElement>(SELECTORS.timestampElements);
  const datetime = timeElement?.getAttribute('datetime');
  if (datetime) return parseTimestamp(datetime);
  return undefined;
}

/** Reads an optional `YYYY-MM-DD` date from a sidebar chat link. */
export function readLinkDate(link: HTMLElement): string | undefined {
  for (const attribute of SELECTORS.chatDateAttributes) {
    const value = link.getAttribute(attribute)?.trim();
    if (isValidDateStamp(value)) return value;
  }
  const timeElement = link.querySelector<HTMLElement>(SELECTORS.timestampElements);
  const datetime = timeElement?.getAttribute('datetime');
  if (datetime) {
    const parsed = new Date(datetime);
    if (!Number.isNaN(parsed.getTime())) {
      const stamp = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
      return stamp;
    }
  }
  return undefined;
}

/** Parses ISO strings, epoch seconds and epoch milliseconds into milliseconds. */
export function parseTimestamp(raw: string | number): number | undefined {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return undefined;
    return raw < 1e12 ? raw * 1000 : raw;
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return parseTimestamp(Number(trimmed));
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? undefined : parsed;
}
