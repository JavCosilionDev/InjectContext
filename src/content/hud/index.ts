import { browser } from 'wxt/browser';
import hudCss from './hud.css?inline';
import { sendRequest } from '../../background/messaging';
import { STORAGE_KEYS } from '../../lib/constants';
import { errorMessage } from '../../lib/errors';
import {
  detectInitialLanguage,
  describeError,
  isLanguage,
  t,
  type MessageKey,
} from '../../lib/i18n';
import {
  buildContext,
  buildContextTitle,
  buildSummary,
  computeMessageCharBudget,
  computeUsefulTokenBudget,
  estimateChatTokens,
  formatCompactTokens,
  formatContextForInjection,
  percentageToPercent,
} from '../../lib/tokens';
import type { ErrorPayload, GetChatMessagesResponse, GetRegistryResponse } from '../../messages/contracts';
import type { Message, RegistryChat } from '../../lib/types';
import { insertTextIntoComposer } from '../deepseek/composer';

/**
 * Floating HUD (Phase 2).
 *
 * - Mounted inside an isolated Shadow DOM so DeepSeek's CSS cannot leak in
 *   (and ours cannot leak out).
 * - Fixed bottom-right, collapsed by default as a small pill; the expanded
 *   panel is <= 320px wide. Remembered (expanded/collapsed) in sessionStorage.
 * - Reads the registry/settings from the background worker (`GET_REGISTRY`)
 *   and messages on demand (`GET_CHAT_MESSAGES`), caching them in memory.
 * - "Cargar en el chat" builds the context and pastes it into DeepSeek's
 *   composer. It NEVER sends the message; if insertion fails it opens a copy
 *   modal as fallback.
 */

export const HUD_HOST_ID = 'injectcontext-hud-root';

const SESSION_COLLAPSED_KEY = 'injectcontext.hud.collapsed';
const LOADED_FEEDBACK_MS = 2000;
const NARROW_VIEWPORT_PX = 480;
const REGISTRY_TIMEOUT_MS = 10_000;
const MESSAGES_TIMEOUT_MS = 10_000;
const DEFAULT_CONTEXT_MAX_TOKENS = 64_000;
const DEFAULT_RESERVE_RATIO = 0.3;

const ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h11M4 18h7"/><circle cx="18" cy="16" r="3" fill="#FF6A00" stroke="none"/></svg>';
const CLOSE_SVG =
  '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg>';

type SelectedStatus = 'idle' | 'loading' | 'ready' | 'error';
type CopyState = 'idle' | 'copied' | 'error';

interface ChatCacheEntry {
  messages: Message[];
  tokens: number;
}

interface HudState {
  collapsed: boolean;
  language: ReturnType<typeof detectInitialLanguage>;
  registryLoading: boolean;
  registryError: ErrorPayload | null;
  chats: RegistryChat[];
  contextMaxTokens: number;
  reserveRatio: number;
  folderName?: string;
  selectedId: string | null;
  selectedStatus: SelectedStatus;
  selectedMessages?: Message[];
  selectedError?: string;
  loadError?: string;
  busy: boolean;
  loaded: boolean;
  modalOpen: boolean;
  modalText: string;
  modalCopyState: CopyState;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function readCollapsedPreference(): boolean {
  try {
    const raw = window.sessionStorage.getItem(SESSION_COLLAPSED_KEY);
    if (raw === 'expanded') return false;
    if (raw === 'collapsed') return true;
  } catch {
    // sessionStorage may be unavailable; fall back to the default (collapsed).
  }
  return true;
}

function writeCollapsedPreference(collapsed: boolean): void {
  try {
    window.sessionStorage.setItem(SESSION_COLLAPSED_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Ignore storage errors; collapse state is only a convenience.
  }
}

type StorageListener = Parameters<typeof browser.storage.onChanged.addListener>[0];

/**
 * " - n" counter: how many times a saved chat has been loaded as context. It
 * lives in chrome.storage.local so it survives tab switches and reloads; the
 * in-memory map is only a fallback if storage is unavailable.
 */
const loadCountFallback = new Map<string, number>();

async function nextContextLoadCount(chatId: string): Promise<number> {
  const fallback = loadCountFallback.get(chatId) ?? 0;
  try {
    const stored = await browser.storage.local.get(STORAGE_KEYS.contextLoadCounts);
    const raw = stored[STORAGE_KEYS.contextLoadCounts];
    const counts: Record<string, number> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          counts[key] = Math.floor(value);
        }
      }
    }
    const next = Math.max(counts[chatId] ?? 0, fallback) + 1;
    counts[chatId] = next;
    loadCountFallback.set(chatId, next);
    await browser.storage.local.set({ [STORAGE_KEYS.contextLoadCounts]: counts });
    return next;
  } catch {
    const next = fallback + 1;
    loadCountFallback.set(chatId, next);
    return next;
  }
}

class HudController {
  private readonly host: HTMLElement;
  private readonly shadow: ShadowRoot;
  private readonly wrapper: HTMLElement;

  private readonly pill: HTMLButtonElement;
  private readonly pillLabel: HTMLSpanElement;
  private readonly pillTokens: HTMLSpanElement;

  private readonly panel: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly selectLabel: HTMLLabelElement;
  private readonly select: HTMLSelectElement;
  private readonly budgetLine: HTMLParagraphElement;
  private readonly statusLine: HTMLParagraphElement;
  private readonly errorBox: HTMLDivElement;
  private readonly errorText: HTMLSpanElement;
  private readonly retryButton: HTMLButtonElement;
  private readonly loadButton: HTMLButtonElement;

  private readonly modalBackdrop: HTMLDivElement;
  private readonly modalTitle: HTMLHeadingElement;
  private readonly modalDesc: HTMLParagraphElement;
  private readonly modalTextarea: HTMLTextAreaElement;
  private readonly modalFeedback: HTMLParagraphElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly modalCloseButton: HTMLButtonElement;

  private state: HudState;
  private readonly cache = new Map<string, ChatCacheEntry>();
  private selectionToken = 0;
  private loadedTimer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;
  private refreshPending = false;
  private readonly onStorageChanged: StorageListener;

  constructor(host: HTMLElement) {
    this.host = host;
    this.shadow = host.attachShadow({ mode: 'open' });

    const style = el('style');
    style.textContent = hudCss;
    this.shadow.appendChild(style);

    this.wrapper = el('div', 'hud');
    this.wrapper.setAttribute('role', 'region');
    this.wrapper.setAttribute('aria-label', 'InjectContext');

    // -- Collapsed pill ------------------------------------------------------
    this.pill = el('button', 'hud-pill');
    this.pill.type = 'button';
    this.pill.setAttribute('aria-controls', 'injectcontext-hud-panel');
    const icon = el('span', 'hud-pill__icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = ICON_SVG;
    this.pillLabel = el('span', 'hud-pill__label');
    this.pillTokens = el('span', 'hud-pill__tokens');
    this.pill.append(icon, this.pillLabel, this.pillTokens);
    this.pill.addEventListener('click', () => this.setCollapsed(false, { focus: true }));

    // -- Expanded panel ------------------------------------------------------
    this.panel = el('div', 'hud-panel');
    this.panel.id = 'injectcontext-hud-panel';

    const header = el('div', 'hud-header');
    this.title = el('h2', 'hud-title');
    this.title.id = 'injectcontext-hud-title';
    this.closeButton = el('button', 'hud-close');
    this.closeButton.type = 'button';
    this.closeButton.innerHTML = CLOSE_SVG;
    this.closeButton.addEventListener('click', () => this.setCollapsed(true, { focus: true }));
    header.append(this.title, this.closeButton);

    const field = el('div', 'hud-field');
    this.selectLabel = el('label', 'hud-label');
    this.selectLabel.htmlFor = 'injectcontext-hud-select';
    this.select = el('select', 'hud-select');
    this.select.id = 'injectcontext-hud-select';
    this.select.addEventListener('change', () => {
      void this.selectChat(this.select.value);
    });
    field.append(this.selectLabel, this.select);

    this.budgetLine = el('p', 'hud-budget');
    this.statusLine = el('p', 'hud-status');
    this.statusLine.setAttribute('aria-live', 'polite');

    this.errorBox = el('div', 'hud-error');
    this.errorBox.setAttribute('role', 'alert');
    this.errorText = el('span', 'hud-error__text');
    this.retryButton = el('button', 'hud-retry');
    this.retryButton.type = 'button';
    this.retryButton.addEventListener('click', () => void this.retry());
    this.errorBox.append(this.errorText, this.retryButton);

    const actions = el('div', 'hud-actions');
    this.loadButton = el('button', 'hud-btn hud-btn--primary');
    this.loadButton.type = 'button';
    this.loadButton.addEventListener('click', () => void this.loadIntoChat());
    actions.append(this.loadButton);

    this.panel.append(header, field, this.budgetLine, this.statusLine, this.errorBox, actions);

    // -- Copy fallback modal -------------------------------------------------
    this.modalBackdrop = el('div', 'hud-modal-backdrop');
    this.modalBackdrop.hidden = true;
    this.modalBackdrop.setAttribute('role', 'dialog');
    this.modalBackdrop.setAttribute('aria-modal', 'true');
    this.modalBackdrop.setAttribute('aria-labelledby', 'injectcontext-hud-modal-title');

    const modal = el('div', 'hud-modal');
    this.modalTitle = el('h2', 'hud-modal__title');
    this.modalTitle.id = 'injectcontext-hud-modal-title';
    this.modalDesc = el('p', 'hud-modal__desc');
    this.modalTextarea = el('textarea', 'hud-textarea');
    this.modalTextarea.readOnly = true;
    this.modalTextarea.spellcheck = false;
    this.modalFeedback = el('p', 'hud-modal__feedback');
    this.modalFeedback.setAttribute('aria-live', 'polite');

    const modalActions = el('div', 'hud-modal__actions');
    this.copyButton = el('button', 'hud-btn hud-btn--primary');
    this.copyButton.type = 'button';
    this.copyButton.addEventListener('click', () => void this.copyModalText());
    this.modalCloseButton = el('button', 'hud-btn hud-btn--secondary');
    this.modalCloseButton.type = 'button';
    this.modalCloseButton.addEventListener('click', () => this.closeModal());
    modalActions.append(this.copyButton, this.modalCloseButton);
    modal.append(
      this.modalTitle,
      this.modalDesc,
      this.modalTextarea,
      this.modalFeedback,
      modalActions,
    );
    this.modalBackdrop.append(modal);
    this.modalBackdrop.addEventListener('click', (event) => {
      if (event.target === this.modalBackdrop) this.closeModal();
    });

    this.wrapper.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (this.state.modalOpen) {
        event.stopPropagation();
        this.closeModal();
      } else if (!this.state.collapsed) {
        event.stopPropagation();
        this.setCollapsed(true, { focus: true });
      }
    });

    this.wrapper.append(this.pill, this.panel, this.modalBackdrop);
    this.shadow.appendChild(this.wrapper);

    const narrow = typeof window !== 'undefined' && window.innerWidth < NARROW_VIEWPORT_PX;
    this.state = {
      collapsed: narrow ? true : readCollapsedPreference(),
      language: detectInitialLanguage(),
      registryLoading: true,
      registryError: null,
      chats: [],
      contextMaxTokens: DEFAULT_CONTEXT_MAX_TOKENS,
      reserveRatio: DEFAULT_RESERVE_RATIO,
      selectedId: null,
      selectedStatus: 'idle',
      busy: false,
      loaded: false,
      modalOpen: false,
      modalText: '',
      modalCopyState: 'idle',
    };

    this.render();
    // Refresh the saved-chat list whenever the background updates the cached
    // registry snapshot (e.g. after the wizard saves or updates chats), so the
    // HUD select stays current without reloading DeepSeek.
    this.onStorageChanged = (changes, areaName) => {
      if (areaName !== 'local') return;
      const change = changes[STORAGE_KEYS.cachedState];
      if (!change) return;
      const next = change.newValue as { active?: unknown } | undefined;
      if (!next || next.active !== true) return;
      void this.refreshRegistry();
    };
    browser.storage?.onChanged?.addListener(this.onStorageChanged);
    void this.loadRegistry();
  }

  private tr(key: MessageKey, params?: Record<string, string | number>): string {
    return t(this.state.language, key, params);
  }

  /** Cleanup timers/listeners when the host is removed. */
  destroy(): void {
    this.destroyed = true;
    browser.storage?.onChanged?.removeListener(this.onStorageChanged);
    if (this.loadedTimer !== undefined) {
      clearTimeout(this.loadedTimer);
      this.loadedTimer = undefined;
    }
    this.host.remove();
  }

  // -------------------------------------------------------------------------
  // Background communication
  // -------------------------------------------------------------------------

  private async loadRegistry(options: { silent?: boolean } = {}): Promise<void> {
    const silent = options.silent === true;
    if (!silent) {
      this.state.registryLoading = true;
      this.state.registryError = null;
      this.render();
    }

    try {
      const response = await sendRequest<GetRegistryResponse>(
        { type: 'GET_REGISTRY' },
        REGISTRY_TIMEOUT_MS,
      );
      if (this.destroyed) return;

      if (isLanguage(response.language)) this.state.language = response.language;
      this.state.chats = Array.isArray(response.chats) ? response.chats : [];
      if (
        typeof response.context_max_tokens === 'number' &&
        response.context_max_tokens > 0
      ) {
        this.state.contextMaxTokens = response.context_max_tokens;
      }
      if (
        typeof response.reserve_ratio === 'number' &&
        response.reserve_ratio >= 0 &&
        response.reserve_ratio < 1
      ) {
        this.state.reserveRatio = response.reserve_ratio;
      }
      if (typeof response.folderName === 'string') this.state.folderName = response.folderName;
      this.state.registryError = response.ok
        ? null
        : (response.error ?? { code: 'INTERNAL_ERROR' });
      this.state.registryLoading = false;

      if (
        this.state.selectedId &&
        !this.state.chats.some((chat) => chat.id === this.state.selectedId)
      ) {
        this.state.selectedId = null;
        this.state.selectedStatus = 'idle';
        this.state.selectedMessages = undefined;
        this.state.selectedError = undefined;
      }
      this.render();
    } catch (error) {
      if (this.destroyed) return;
      const detail = errorMessage(error);
      this.state.registryLoading = false;
      this.state.registryError =
        detail === 'BACKGROUND_TIMEOUT'
          ? { code: 'BACKGROUND_TIMEOUT' }
          : { code: 'INTERNAL_ERROR', detail };
      this.render();
    }
    this.maybeRefreshPending();
  }

  /**
   * Re-reads the saved-chat registry after the background reports a change
   * (e.g. the wizard saved more chats) without remounting the HUD. The message
   * cache is dropped and the current selection (if still present) reloads.
   */
  private async refreshRegistry(): Promise<void> {
    if (this.destroyed) return;
    if (this.state.registryLoading || this.state.busy) {
      this.refreshPending = true;
      return;
    }
    this.cache.clear();
    await this.loadRegistry({ silent: true });
    if (this.destroyed) return;
    const selected = this.state.selectedId;
    if (selected && this.state.chats.some((chat) => chat.id === selected)) {
      await this.selectChat(selected);
    }
  }

  private maybeRefreshPending(): void {
    if (!this.refreshPending || this.destroyed) return;
    this.refreshPending = false;
    void this.refreshRegistry();
  }

  private async fetchMessages(id: string): Promise<Message[]> {
    const response = await sendRequest<GetChatMessagesResponse>(
      { type: 'GET_CHAT_MESSAGES', id },
      MESSAGES_TIMEOUT_MS,
    );
    if (!response.ok) {
      throw new Error(response.error?.code ?? 'CHAT_READ_FAILED');
    }
    if (!Array.isArray(response.messages) || response.messages.length === 0) {
      throw new Error('CHAT_EMPTY');
    }
    return response.messages;
  }

  private async getMessagesFor(id: string): Promise<Message[]> {
    const cached = this.cache.get(id);
    if (cached) return cached.messages;
    const messages = await this.fetchMessages(id);
    this.cache.set(id, { messages, tokens: estimateChatTokens(messages) });
    return messages;
  }

  // -------------------------------------------------------------------------
  // Selection & context loading
  // -------------------------------------------------------------------------

  private async selectChat(id: string): Promise<void> {
    this.state.selectedId = id || null;
    this.state.selectedStatus = 'idle';
    this.state.selectedMessages = undefined;
    this.state.selectedError = undefined;
    this.state.loadError = undefined;
    this.clearLoadedFeedback();
    this.state.loaded = false;
    const token = ++this.selectionToken;

    const entry = this.state.selectedId
      ? this.state.chats.find((chat) => chat.id === this.state.selectedId)
      : undefined;
    if (!entry) {
      this.state.selectedId = null;
      this.render();
      this.maybeRefreshPending();
      return;
    }

    const cached = this.cache.get(entry.id);
    if (cached) {
      this.state.selectedStatus = 'ready';
      this.state.selectedMessages = cached.messages;
      this.render();
      this.maybeRefreshPending();
      return;
    }

    this.state.selectedStatus = 'loading';
    this.render();
    try {
      const messages = await this.fetchMessages(entry.id);
      if (this.destroyed || token !== this.selectionToken) return;
      this.cache.set(entry.id, { messages, tokens: estimateChatTokens(messages) });
      this.state.selectedStatus = 'ready';
      this.state.selectedMessages = messages;
    } catch {
      if (this.destroyed || token !== this.selectionToken) return;
      this.state.selectedStatus = 'error';
      this.state.selectedError = this.tr('hud.errorRead');
    }
    this.render();
    this.maybeRefreshPending();
  }

  private async loadIntoChat(): Promise<void> {
    if (this.state.busy || !this.state.selectedId) return;
    const entry = this.state.chats.find((chat) => chat.id === this.state.selectedId);
    if (!entry) return;

    this.clearLoadedFeedback();
    this.state.busy = true;
    this.state.loaded = false;
    this.state.loadError = undefined;
    this.render();

    let messages: Message[];
    try {
      messages = await this.getMessagesFor(entry.id);
    } catch {
      if (this.destroyed) return;
      this.state.busy = false;
      this.state.selectedStatus = 'error';
      this.state.selectedError = this.tr('hud.errorRead');
      this.render();
      this.maybeRefreshPending();
      return;
    }
    if (this.destroyed) return;

    // " - n" suffix: how many times this saved chat has been loaded as context.
    const loadCount = await nextContextLoadCount(entry.id);
    if (this.destroyed) return;

    // Context is built from the same messages regardless of what is inserted:
    // the summary describes the whole saved conversation (useful when old
    // messages are truncated), while the message block only contains what fits.
    const budget = computeUsefulTokenBudget({
      context_max_tokens: this.state.contextMaxTokens,
      reserve_ratio: this.state.reserveRatio,
    });
    const summary = buildSummary(messages, buildContextTitle(entry.title, loadCount));
    // Also cap the whole injected message under DeepSeek's per-message
    // character limit (~40k chars -> "Content is too long").
    const built = buildContext(messages, budget, {
      maxChars: computeMessageCharBudget(summary),
    });
    const contextText = formatContextForInjection(
      built.included,
      summary,
      built.truncated,
      built.percentage,
    );

    const inserted = insertTextIntoComposer(contextText);
    if (!inserted) {
      this.state.busy = false;
      this.state.loadError = this.tr('hud.errorInsert');
      this.openCopyModal(contextText);
      this.render();
      this.maybeRefreshPending();
      return;
    }

    this.state.busy = false;
    this.state.loaded = true;
    this.render();
    this.maybeRefreshPending();
    this.loadedTimer = setTimeout(() => {
      this.loadedTimer = undefined;
      if (this.destroyed) return;
      this.state.loaded = false;
      this.render();
    }, LOADED_FEEDBACK_MS);
  }

  private async retry(): Promise<void> {
    if (this.state.registryError) {
      await this.loadRegistry();
      return;
    }
    if (this.state.selectedId) {
      this.cache.delete(this.state.selectedId);
      await this.selectChat(this.state.selectedId);
    }
  }

  private clearLoadedFeedback(): void {
    if (this.loadedTimer !== undefined) {
      clearTimeout(this.loadedTimer);
      this.loadedTimer = undefined;
    }
  }

  // -------------------------------------------------------------------------
  // Copy fallback modal
  // -------------------------------------------------------------------------

  private openCopyModal(text: string): void {
    this.state.modalOpen = true;
    this.state.modalText = text;
    this.state.modalCopyState = 'idle';
    this.modalTextarea.value = text;
    this.render();
    this.copyButton.focus();
  }

  private closeModal(): void {
    if (!this.state.modalOpen) return;
    this.state.modalOpen = false;
    this.state.modalCopyState = 'idle';
    this.render();
    if (!this.state.collapsed) this.loadButton.focus();
  }

  private async copyModalText(): Promise<void> {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('clipboard-unavailable');
      }
      await navigator.clipboard.writeText(this.state.modalText);
      this.state.modalCopyState = 'copied';
    } catch {
      this.state.modalCopyState = 'error';
      this.modalTextarea.focus();
      this.modalTextarea.select();
    }
    this.render();
  }

  // -------------------------------------------------------------------------
  // Collapse state
  // -------------------------------------------------------------------------

  private setCollapsed(collapsed: boolean, options: { focus?: boolean } = {}): void {
    if (this.state.collapsed === collapsed) {
      if (options.focus) this.focusFirstControl();
      return;
    }
    this.state.collapsed = collapsed;
    writeCollapsedPreference(collapsed);
    this.render();
    if (options.focus) this.focusFirstControl();
  }

  private focusFirstControl(): void {
    if (this.state.modalOpen) {
      this.copyButton.focus();
      return;
    }
    if (this.state.collapsed) {
      this.pill.focus();
    } else if (!this.select.disabled) {
      this.select.focus();
    } else {
      this.closeButton.focus();
    }
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private selectedEntry(): RegistryChat | undefined {
    if (!this.state.selectedId) return undefined;
    return this.state.chats.find((chat) => chat.id === this.state.selectedId);
  }

  private render(): void {
    const { language, collapsed } = this.state;
    const selected = this.selectedEntry();

    // Collapsed pill
    this.pillLabel.textContent = this.tr('hud.pill');
    this.pillTokens.textContent = selected
      ? this.tr('hud.tokenPill', { tokens: formatCompactTokens(selected.tokens_est) })
      : this.tr('hud.noTokens');
    this.pill.setAttribute('aria-label', this.tr('hud.expandAria'));
    this.pill.setAttribute('aria-expanded', String(!collapsed));
    this.pill.classList.toggle('is-hidden', !collapsed);
    this.pill.tabIndex = collapsed ? 0 : -1;

    // Panel visibility + copy
    this.panel.classList.toggle('is-hidden', collapsed);
    this.panel.setAttribute('aria-hidden', String(collapsed));
    this.title.textContent = this.tr('hud.title');
    this.closeButton.setAttribute('aria-label', this.tr('hud.closeAria'));
    this.closeButton.tabIndex = collapsed ? -1 : 0;
    this.selectLabel.textContent = this.tr('hud.selectLabel');
    this.select.setAttribute('aria-label', this.tr('hud.selectLabel'));

    // Budget line
    const budget = computeUsefulTokenBudget({
      context_max_tokens: this.state.contextMaxTokens,
      reserve_ratio: this.state.reserveRatio,
    });
    const usablePercent = Math.round((1 - this.state.reserveRatio) * 100);
    this.budgetLine.textContent = this.tr('hud.budget', {
      max: formatCompactTokens(this.state.contextMaxTokens),
      budget: formatCompactTokens(budget),
      percent: usablePercent,
    });

    // Chat selector (rebuilt from the registry on every render)
    this.select.replaceChildren();
    const placeholder = el('option', undefined, this.tr('hud.selectPlaceholder'));
    placeholder.value = '';
    placeholder.disabled = true;
    if (!this.state.selectedId) placeholder.selected = true;
    this.select.append(placeholder);
    for (const chat of this.state.chats) {
      const option = el(
        'option',
        undefined,
        this.tr('hud.tokenOption', {
          title: chat.title || 'Chat',
          tokens: formatCompactTokens(chat.tokens_est),
        }),
      );
      option.value = chat.id;
      this.select.append(option);
    }
    this.select.value = this.state.selectedId ?? '';
    this.select.disabled =
      collapsed || this.state.registryLoading || this.state.chats.length === 0 || this.state.busy;
    this.select.tabIndex = collapsed ? -1 : 0;

    // Status line: budget/truncation info for the selected chat
    this.statusLine.className = 'hud-status';
    this.statusLine.hidden = false;
    if (this.state.selectedId) {
      const entry = selected;
      if (this.state.selectedStatus === 'loading') {
        this.statusLine.textContent = this.tr('hud.calculating');
        this.statusLine.classList.add('hud-status--muted');
      } else if (this.state.selectedStatus === 'error' || !entry) {
        this.statusLine.hidden = true;
      } else if (this.state.selectedMessages) {
        const previewSummary = buildSummary(
          this.state.selectedMessages,
          buildContextTitle(entry?.title ?? 'Chat', 1),
        );
        const built = buildContext(this.state.selectedMessages, budget, {
          maxChars: computeMessageCharBudget(previewSummary),
        });
        if (!built.truncated) {
          this.statusLine.textContent = this.tr('hud.willLoadAll', {
            tokens: formatCompactTokens(built.tokensIncluded),
          });
          this.statusLine.classList.add('hud-status--ok');
        } else {
          this.statusLine.textContent = this.tr('hud.willLoadRecent', {
            percent: percentageToPercent(built.percentage, true),
            tokens: formatCompactTokens(built.tokensIncluded),
            total: formatCompactTokens(built.tokensTotal),
          });
          this.statusLine.classList.add('hud-status--warning');
        }
      } else {
        this.statusLine.hidden = true;
      }
    } else if (this.state.registryLoading) {
      this.statusLine.textContent = this.tr('hud.loading');
      this.statusLine.classList.add('hud-status--muted');
    } else if (this.state.chats.length === 0 && !this.state.registryError) {
      this.statusLine.textContent = this.tr('hud.noChats');
      this.statusLine.classList.add('hud-status--muted');
    } else {
      this.statusLine.hidden = true;
    }

    // Error box: registry error > insertion error > selected chat read error
    const errorMessageText = this.state.registryError
      ? describeError(
          language,
          this.state.registryError.code,
          this.state.registryError.detail,
        )
      : this.state.loadError
        ? this.state.loadError
        : this.state.selectedError;
    const showRetry = Boolean(
      this.state.registryError || (this.state.selectedError && !this.state.loadError),
    );
    this.errorBox.hidden = !errorMessageText;
    this.errorText.textContent = errorMessageText ?? '';
    this.retryButton.hidden = !showRetry;
    this.retryButton.textContent = this.tr('hud.retry');
    this.retryButton.tabIndex = collapsed ? -1 : 0;

    // Primary action
    const canLoad =
      !collapsed &&
      !this.state.busy &&
      !this.state.registryError &&
      this.state.selectedStatus === 'ready' &&
      Boolean(selected);
    this.loadButton.disabled = !canLoad;
    this.loadButton.tabIndex = collapsed ? -1 : 0;
    this.loadButton.setAttribute('aria-busy', String(this.state.busy));
    this.loadButton.classList.toggle('hud-btn--success', this.state.loaded);
    this.loadButton.textContent = this.state.loaded
      ? this.tr('hud.loaded')
      : this.state.busy
        ? this.tr('hud.loading')
        : this.tr('hud.loadButton');

    // Copy fallback modal
    this.modalBackdrop.hidden = !this.state.modalOpen;
    this.modalTitle.textContent = this.tr('hud.modalTitle');
    this.modalDesc.textContent = this.tr('hud.modalDesc');
    this.modalTextarea.setAttribute('aria-label', this.tr('hud.modalTextAria'));
    this.copyButton.textContent =
      this.state.modalCopyState === 'copied' ? this.tr('hud.copied') : this.tr('hud.copy');
    this.modalCloseButton.textContent = this.tr('hud.modalClose');
    this.modalFeedback.textContent =
      this.state.modalCopyState === 'error'
        ? this.tr('hud.copyError')
        : this.state.modalCopyState === 'copied'
          ? this.tr('hud.copied')
          : '';
  }
}

let activeController: HudController | null = null;

/**
 * Mounts the HUD once in the current page. Safe to call repeatedly: duplicate
 * calls (or a leftover host) are ignored. sessionStorage stores the collapse
 * state per tab; the host itself survives SPA navigation between chats.
 */
export function mountHud(): boolean {
  if (activeController || document.getElementById(HUD_HOST_ID)) return false;
  const host = document.createElement('div');
  host.id = HUD_HOST_ID;
  host.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'width:0',
    'height:0',
    'z-index:2147483647',
    'pointer-events:none',
    'display:block',
  ].join(';');
  (document.body ?? document.documentElement).appendChild(host);
  activeController = new HudController(host);
  return true;
}

/** Removes the HUD and clears its timers (used by tests and SPA teardown). */
export function unmountHud(): void {
  activeController?.destroy();
  activeController = null;
  document.getElementById(HUD_HOST_ID)?.remove();
}

export function isHudMounted(): boolean {
  return activeController !== null && document.getElementById(HUD_HOST_ID) !== null;
}

/** Test helper: unmounts and clears the persisted collapse state. */
export function __resetHudForTests(): void {
  unmountHud();
  loadCountFallback.clear();
  try {
    window.sessionStorage.removeItem(SESSION_COLLAPSED_KEY);
  } catch {
    // ignore
  }
}
