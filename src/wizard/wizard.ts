import './wizard.css';
import { sendRequest } from '../background/messaging';
import { EXTENSION_VERSION, LANGUAGES } from '../lib/constants';
import {
  detectInitialLanguage,
  describeError,
  t,
  type MessageKey,
} from '../lib/i18n';
import type { Language } from '../lib/types';
import type { GetStateResponse } from '../messages/contracts';
import {
  TOTAL_STEPS,
  createInitialState,
  type WizardContext,
  type WizardState,
} from './context';
import { h } from './dom';
import { changeLanguage, renderStep2 } from './steps/step2-language';
import { renderStep1 } from './steps/step1-welcome';
import { renderStep3 } from './steps/step3-folder';
import { renderStep4 } from './steps/step4-scan';
import { renderStep5 } from './steps/step5-select';
import { renderStep6 } from './steps/step6-save';
import {
  brandMark,
  button,
  callout,
  errorToPayload,
  spinner,
} from './ui';

/**
 * Wizard shell (extension page `/wizard.html`).
 *
 * Steps are plain render functions that append DOM nodes to a panel:
 *  1. Welcome            step1-welcome.ts
 *  2. Language           step2-language.ts
 *  3. Destination folder step3-folder.ts
 *  4. Scan + select      step4-scan.ts
 *  5. Confirm + save     step5-select.ts
 *  6. Activation         step6-save.ts
 *
 * This module owns the persistent chrome around them (top bar with live
 * ES/EN switch and active status pill, 6-step stepper, loading/error handling
 * and focus management). Language changes call `rerender()`, which redraws
 * every visible string immediately (step title, stepper, top bar, footer and
 * step).
 *
 * When the configuration is already saved (folder connected and permission
 * granted) the wizard boots straight into step 4 (Scan); if the folder only
 * needs its permission renewed it boots into step 3 (Folder).
 */

type StepRenderer = (root: HTMLElement, ctx: WizardContext) => void;

const STEP_RENDERERS: readonly StepRenderer[] = [
  renderStep1,
  renderStep2,
  renderStep3,
  renderStep4,
  renderStep5,
  renderStep6,
];

const STEP_LABEL_KEYS: readonly MessageKey[] = [
  'steps.welcome',
  'steps.language',
  'steps.folder',
  'steps.scan',
  'steps.save',
  'steps.finish',
];

interface WizardController {
  ctx: WizardContext;
  loadState: () => Promise<void>;
}

let booting = true;
let bootError: string | undefined;
/** Last step whose title received focus; used to focus only on step changes. */
let lastFocusedStep: number | null = null;

function clampStep(step: number): number {
  if (!Number.isFinite(step)) return 1;
  return Math.min(TOTAL_STEPS, Math.max(1, Math.round(step)));
}

/**
 * Steps can be revisited from the stepper, but never while a save queue is
 * running: the queue keeps using the current `ctx.state.save` object.
 */
function canNavigateTo(state: WizardState, target: number): boolean {
  if (booting) return false;
  if (state.save.status === 'running') return false;
  return target < state.step;
}

function buildTopbar(ctx: WizardContext): HTMLElement {
  const { tr, state } = ctx;

  const langSwitch = h(
    'div',
    {
      class: 'lang-switch',
      role: 'group',
      'aria-label': tr('topbar.languageAria'),
    },
    LANGUAGES.map((language: Language) => {
      const active = state.language === language;
      const label = language === 'es' ? tr('step2.spanish') : tr('step2.english');
      return h('button', {
        type: 'button',
        class: `lang-switch__btn${active ? ' is-active' : ''}`,
        text: language.toUpperCase(),
        title: label,
        'aria-label': `${tr('topbar.languageAria')}: ${label}`,
        'aria-pressed': active ? 'true' : 'false',
        disabled: booting,
        on: {
          click: () => changeLanguage(ctx, language),
        },
      });
    }),
  );

  const statusPill = h(
    'span',
    {
      class: `status-pill status-pill--${state.active ? 'active' : 'inactive'}`,
      dataset: { status: state.active ? 'active' : 'inactive' },
    },
    h('span', { class: 'status-pill__dot', 'aria-hidden': 'true' }),
    h('span', {
      text: state.active ? tr('popup.statusActive') : tr('popup.statusInactive'),
    }),
  );

  return h(
    'header',
    { class: 'topbar' },
    h(
      'div',
      { class: 'brand' },
      h('span', { class: 'brand__mark' }, brandMark(36)),
      h(
        'div',
        { class: 'brand__body' },
        h('span', { class: 'brand__name', text: tr('app.name') }),
        h('span', { class: 'brand__tagline', text: tr('app.tagline') }),
      ),
    ),
    h(
      'div',
      { class: 'topbar__meta' },
      statusPill,
      langSwitch,
    ),
  );
}

function buildStepper(ctx: WizardContext): HTMLElement {
  const { tr, state } = ctx;

  const items = STEP_LABEL_KEYS.map((labelKey, index) => {
    const step = index + 1;
    const isCurrent = step === state.step;
    const isDone = step < state.step;
    const enabled = canNavigateTo(state, step);
    return h(
      'li',
      {
        class: `stepper__item${isCurrent ? ' is-current' : ''}${isDone ? ' is-done' : ''}`,
        ...(isCurrent ? { 'aria-current': 'step' } : {}),
      },
      h(
        'button',
        {
          type: 'button',
          class: 'stepper__btn',
          disabled: !enabled,
          title: tr(labelKey),
          'aria-label': tr('common.stepOf', { current: step, total: TOTAL_STEPS }) + ' · ' + tr(labelKey),
          on: {
            click: () => {
              if (canNavigateTo(ctx.state, step)) ctx.goTo(step);
            },
          },
        },
        h('span', {
          class: 'stepper__num',
          text: isDone ? '✓' : String(step),
          'aria-hidden': 'true',
        }),
        h('span', { class: 'stepper__label', text: tr(labelKey) }),
      ),
    );
  });

  return h(
    'nav',
    { class: 'stepper', 'aria-label': tr('steps.aria') },
    h('ol', { class: 'stepper__list' }, items),
  );
}

function buildFooter(ctx: WizardContext): HTMLElement {
  const { tr } = ctx;
  return h(
    'footer',
    { class: 'wizard-footer' },
    h('span', { class: 'wizard-footer__note', text: tr('wizard.footerNote') }),
    h('span', { class: 'wizard-footer__version', text: `v${EXTENSION_VERSION}` }),
  );
}

function buildPanel(ctx: WizardContext, onRetry: () => void): HTMLElement {
  const { tr, state } = ctx;

  if (booting) {
    return h(
      'div',
      { class: 'step-panel step-panel--centered', id: 'step-panel', 'aria-busy': 'true' },
      spinner(tr('wizard.loading')),
    );
  }

  const panel = h('div', { class: 'step-panel', id: 'step-panel' });

  if (bootError) {
    panel.append(
      callout(
        'error',
        h('strong', { text: tr('common.error') }),
        h('p', { text: tr('wizard.stateError', { detail: bootError }) }),
      ),
      h(
        'div',
        { class: 'scan-error-actions' },
        button(tr('common.retry'), {
          variant: 'primary',
          onClick: onRetry,
        }),
      ),
    );
  }

  const step = clampStep(state.step);
  panel.dataset.step = String(step);
  const renderer = STEP_RENDERERS[step - 1];
  if (renderer) renderer(panel, ctx);
  return panel;
}

function rerenderWith(rootEl: HTMLElement, ctx: WizardContext, onRetry: () => void): void {
  const { state } = ctx;
  state.step = clampStep(state.step);

  document.documentElement.lang = state.language;
  document.title = t(state.language, 'wizard.pageTitle');

  const step = state.step;
  const content = h(
    'div',
    { class: 'wizard-app' },
    h(
      'div',
      { class: 'wizard-app__bg', 'aria-hidden': 'true' },
      h('span', { class: 'wizard-app__orb wizard-app__orb--a' }),
      h('span', { class: 'wizard-app__orb wizard-app__orb--b' }),
    ),
    buildTopbar(ctx),
    buildStepper(ctx),
    h(
      'main',
      { class: 'wizard-main' },
      h(
        'div',
        { class: 'step-kicker' },
        h('span', { class: 'step-kicker__wave', 'aria-hidden': 'true' }),
        h('span', { text: ctx.tr('common.stepOf', { current: step, total: TOTAL_STEPS }) }),
      ),
      buildPanel(ctx, onRetry),
    ),
    buildFooter(ctx),
  );

  rootEl.replaceChildren(content);

  // Move focus to the new step heading only when the step actually changed,
  // so in-step re-renders (language switch, scan batches, save progress) do
  // not steal focus from inputs or buttons.
  if (!booting && lastFocusedStep !== step) {
    const title = rootEl.querySelector<HTMLElement>('.step-title');
    if (title) title.focus({ preventScroll: true });
    lastFocusedStep = step;
  }
}

/**
 * Mounts the wizard into `rootEl`. Returns a controller so tests can drive the
 * boot sequence without importing the WXT entrypoint.
 */
export function mountWizard(rootEl: HTMLElement): WizardController {
  const initialLanguage: Language = detectInitialLanguage();
  const state = createInitialState(initialLanguage);

  const ctx: WizardContext = {
    state,
    tr: (key, params) => t(ctx.state.language, key, params),
    rerender: () => rerenderWith(rootEl, ctx, () => void loadState()),
    rerenderIfStep: (step) => {
      if (!booting && ctx.state.step === step) {
        rerenderWith(rootEl, ctx, () => void loadState());
      }
    },
    goTo: (step) => {
      const target = clampStep(step);
      if (target === ctx.state.step) {
        rerenderWith(rootEl, ctx, () => void loadState());
        return;
      }
      ctx.state.step = target;
      rerenderWith(rootEl, ctx, () => void loadState());
    },
  };

  async function loadState(): Promise<void> {
    booting = true;
    bootError = undefined;
    rerenderWith(rootEl, ctx, () => void loadState());
    try {
      const response = await sendRequest<GetStateResponse>({ type: 'GET_STATE' }, 15_000);
      const language: Language =
        response.language === 'es' || response.language === 'en'
          ? response.language
          : detectInitialLanguage();
      const fresh = createInitialState(language);
      fresh.active = Boolean(response.active);
      fresh.registryCount =
        typeof response.registryCount === 'number' && response.registryCount >= 0
          ? response.registryCount
          : 0;
      fresh.registryIds = new Set(
        Array.isArray(response.registryIds)
          ? response.registryIds.filter((id): id is string => typeof id === 'string')
          : [],
      );
      // Language, folder and activation are already saved in the settings, so
      // open directly at Scan (step 4). If the folder permission must be
      // renewed, land on Folder (step 3) first so it can be reconnected.
      if (response.hasFolder) {
        if (response.folderPermission === 'granted') {
          fresh.step = 4;
          fresh.folder = {
            status: 'ready',
            mode: response.folderMode === 'downloads' ? 'downloads' : 'directory',
            permission: 'granted',
            ...(response.folderName ? { name: response.folderName } : {}),
          };
        } else if (response.folderMode !== 'downloads') {
          fresh.step = 3;
          fresh.folder = {
            status: 'needs-permission',
            mode: 'directory',
            permission: response.folderPermission === 'denied' ? 'denied' : 'prompt',
            ...(response.folderName ? { name: response.folderName } : {}),
          };
        }
      }
      ctx.state = fresh;
      if (!response.ok) {
        bootError = describeError(
          language,
          response.error?.code ?? 'INTERNAL_ERROR',
          response.error?.detail,
        );
      }
    } catch (error) {
      const payload = errorToPayload(error);
      bootError = describeError(ctx.state.language, payload.code, payload.detail);
    } finally {
      booting = false;
      rerenderWith(rootEl, ctx, () => void loadState());
    }
  }

  const controller: WizardController = { ctx, loadState };
  void loadState();
  return controller;
}

/** Entry function called by the WXT entrypoint. */
export function bootWizard(): void {
  const rootEl = document.getElementById('app');
  if (!rootEl) {
    throw new Error('InjectContext wizard: #app container not found');
  }
  mountWizard(rootEl);
}

// Auto-boot when loaded as the `/wizard.html` page script. Tests importing
// `mountWizard` directly run without an `#app` container and skip this.
if (typeof document !== 'undefined' && document.getElementById('app')) {
  bootWizard();
}
