import './popup.css';
import { sendRequest } from '../background/messaging';
import { detectInitialLanguage, describeError, t, type MessageKey } from '../lib/i18n';
import type { Language } from '../lib/types';
import type {
  GetStateResponse,
  WizardStartResponse,
} from '../messages/contracts';
import { formatNumber, h } from '../wizard/dom';
import { brandMark, button, errorToPayload, spinner } from '../wizard/ui';

/**
 * Toolbar popup (Phase 1 + Phase 2 polish).
 *
 * Shows the activation state (active/inactive), provider, number of chats in
 * the registry, the connected folder and whether the HUD is active on
 * DeepSeek. "Escanear" asks the background worker to open `/wizard.html`
 * (which boots directly at the Scan step) in a new tab and closes the popup.
 */

interface PopupData {
  active: boolean;
  provider: string;
  registryCount: number;
  language: Language;
  hasFolder: boolean;
  folderName?: string;
  folderMode: 'directory' | 'downloads';
  folderPermission: 'granted' | 'prompt' | 'denied' | 'missing';
}

type View =
  | { kind: 'loading' }
  | { kind: 'ready'; data: PopupData }
  | { kind: 'error'; language: Language; message: string };

let rootEl: HTMLElement | null = null;
let view: View = { kind: 'loading' };
let opening = false;
let openError: { language: Language; message: string } | null = null;

function currentLanguage(): Language {
  if (view.kind === 'ready') return view.data.language;
  if (view.kind === 'error') return view.language;
  return detectInitialLanguage();
}

function tr(key: MessageKey, params?: Record<string, string | number>): string {
  return t(currentLanguage(), key, params);
}

function buildHeader(language: Language, active: boolean | null, busy = false): HTMLElement {
  return h(
    'header',
    { class: 'popup__header' },
    h(
      'div',
      { class: 'popup__brand' },
      h('span', { class: 'popup__mark' }, brandMark(34)),
      h(
        'div',
        { class: 'popup__brand-text' },
        h('span', { class: 'popup__name', text: t(language, 'app.name') }),
        h('span', { class: 'popup__tagline', text: t(language, 'app.tagline') }),
      ),
    ),
    active === null
      ? null
      : h(
          'span',
          {
            class: `status-pill status-pill--${active ? 'active' : 'inactive'}`,
            dataset: { status: active ? 'active' : 'inactive' },
            'aria-busy': busy ? 'true' : undefined,
          },
          h('span', { class: 'status-pill__dot', 'aria-hidden': 'true' }),
          h('span', {
            text: t(language, active ? 'popup.statusActive' : 'popup.statusInactive'),
          }),
        ),
  );
}

function buildRow(label: string, value: Node | string, extra?: Node | null): HTMLElement {
  return h(
    'div',
    { class: 'popup-row' },
    h('dt', { class: 'popup-row__label', text: label }),
    h(
      'dd',
      { class: 'popup-row__value' },
      typeof value === 'string' ? h('span', { class: 'popup-row__text', text: value }) : value,
      extra ?? null,
    ),
  );
}

function folderValue(data: PopupData): { value: string; pending: boolean } {
  if (data.folderMode === 'downloads' && data.hasFolder) {
    return { value: tr('popup.folderDownloads'), pending: false };
  }
  if (data.hasFolder && data.folderName) {
    return { value: data.folderName, pending: data.folderPermission !== 'granted' };
  }
  if (data.folderName && !data.hasFolder) {
    return { value: data.folderName, pending: true };
  }
  return { value: tr('popup.folderNone'), pending: false };
}

function renderReady(data: PopupData): HTMLElement {
  const language = data.language;
  const folder = folderValue(data);

  const rows = h(
    'dl',
    { class: 'popup-rows' },
    buildRow(t(language, 'popup.provider'), data.provider),
    buildRow(
      t(language, 'popup.registry'),
      h(
        'span',
        { class: 'popup-row__count' },
        h('strong', { class: 'popup-row__number', text: formatNumber(data.registryCount, language) }),
        h('span', { class: 'popup-row__unit', text: t(language, 'popup.chatUnit') }),
      ),
    ),
    buildRow(
      t(language, 'popup.folder'),
      h('span', {
        class: `popup-row__folder${folder.pending ? ' is-pending' : ''}`,
        text: folder.value,
        title: folder.value,
      }),
      folder.pending
        ? h('span', { class: 'badge badge--warning', text: t(language, 'popup.folderPermission') })
        : null,
    ),
    buildRow(
      t(language, 'popup.hud'),
      h('span', {
        class: `popup-row__text popup-hud-state ${data.active ? 'is-on' : 'is-off'}`,
        text: t(language, data.active ? 'popup.hudOn' : 'popup.hudOff'),
      }),
    ),
  );

  const scanButton = button(t(language, 'popup.scan'), {
    variant: 'primary',
    disabled: opening,
    onClick: () => void openWizard(),
  });
  scanButton.classList.add('popup__button');
  if (opening) {
    scanButton.replaceChildren(
      h('span', { class: 'popup__button-busy' }, spinner(t(language, 'popup.opening'))),
    );
  }

  return h(
    'div',
    { class: 'popup' },
    buildHeader(language, data.active, opening),
    rows,
    h('div', { class: 'popup__divider', 'aria-hidden': 'true' }),
    h('p', { class: 'popup__note', text: t(language, 'popup.phaseNote') }),
    openError && openError.language === language
      ? h('p', { class: 'popup__inline-error', role: 'alert', text: openError.message })
      : null,
    h('div', { class: 'popup__actions' }, scanButton),
  );
}

function renderLoading(): HTMLElement {
  const language = currentLanguage();
  return h(
    'div',
    { class: 'popup' },
    buildHeader(language, null),
    h(
      'div',
      { class: 'popup__loading', 'aria-busy': 'true' },
      spinner(t(language, 'popup.loading')),
    ),
  );
}

function renderError(language: Language, message: string): HTMLElement {
  const retry = button(t(language, 'popup.retry'), {
    variant: 'primary',
    onClick: () => void loadState(),
  });
  retry.classList.add('popup__button');
  return h(
    'div',
    { class: 'popup' },
    buildHeader(language, null),
    h(
      'div',
      { class: 'popup__error', role: 'alert' },
      h('p', { class: 'popup__error-text', text: message }),
    ),
    h('div', { class: 'popup__actions' }, retry),
  );
}

function render(): void {
  if (!rootEl) return;
  let content: HTMLElement;
  if (view.kind === 'loading') content = renderLoading();
  else if (view.kind === 'error') content = renderError(view.language, view.message);
  else content = renderReady(view.data);

  document.documentElement.lang = currentLanguage();
  rootEl.replaceChildren(content);
}

async function loadState(): Promise<void> {
  view = { kind: 'loading' };
  openError = null;
  opening = false;
  render();

  try {
    const response = await sendRequest<GetStateResponse>({ type: 'GET_STATE' }, 10_000);
    const language: Language =
      response.language === 'es' || response.language === 'en'
        ? response.language
        : detectInitialLanguage();
    if (!response.ok) {
      view = {
        kind: 'error',
        language,
        message: t(language, 'popup.error', {
          detail: describeError(
            language,
            response.error?.code ?? 'INTERNAL_ERROR',
            response.error?.detail,
          ),
        }),
      };
    } else {
      view = {
        kind: 'ready',
        data: {
          active: Boolean(response.active),
          provider: response.provider,
          registryCount:
            typeof response.registryCount === 'number' ? response.registryCount : 0,
          language,
          hasFolder: Boolean(response.hasFolder),
          ...(response.folderName ? { folderName: response.folderName } : {}),
          folderMode: response.folderMode === 'downloads' ? 'downloads' : 'directory',
          folderPermission: response.folderPermission,
        },
      };
    }
  } catch (error) {
    const payload = errorToPayload(error);
    const language = currentLanguage();
    view = {
      kind: 'error',
      language,
      message: t(language, 'popup.error', {
        detail: describeError(language, payload.code, payload.detail),
      }),
    };
  }
  render();
}

async function openWizard(): Promise<void> {
  if (opening) return;
  opening = true;
  openError = null;
  render();

  const language = currentLanguage();
  try {
    const response = await sendRequest<WizardStartResponse>(
      { type: 'WIZARD_START' },
      10_000,
    );
    if (!response.ok) {
      openError = {
        language,
        message: t(language, 'popup.openError', {
          detail: describeError(language, response.error?.code, response.error?.detail),
        }),
      };
      opening = false;
      render();
      return;
    }
    // The wizard tab is now open; close the popup. If the popup page is being
    // viewed as a normal tab (where window.close() may be ignored), reset the
    // button after a moment so it does not stay stuck on "Abriendo…".
    window.close();
    setTimeout(() => {
      if (opening) {
        opening = false;
        render();
      }
    }, 800);
  } catch (error) {
    const payload = errorToPayload(error);
    openError = {
      language,
      message: t(language, 'popup.openError', {
        detail: describeError(language, payload.code, payload.detail),
      }),
    };
    opening = false;
    render();
  }
}

/** Mounts the popup into `root`. Exported for tests. */
export function mountPopup(root: HTMLElement): void {
  rootEl = root;
  void loadState();
}

// Auto-boot when loaded as `/popup.html`; tests call mountPopup() directly.
if (typeof document !== 'undefined') {
  const root = document.getElementById('popup-root');
  if (root) mountPopup(root);
}
