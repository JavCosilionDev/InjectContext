import { browser } from 'wxt/browser';
import { sendRequest } from '../../background/messaging';
import { describeError } from '../../lib/i18n';
import type { SetActiveResponse } from '../../messages/contracts';
import type { WizardContext } from '../context';
import { formatNumber, h } from '../dom';
import {
  button,
  callout,
  errorToPayload,
  stepFooter,
  stepHeader,
} from '../ui';

/**
 * Step 6 — Activation.
 *
 * (The file keeps the name requested in the project scaffold; it owns the
 * final "Activar extensión" screen and persists settings.active through
 * SET_ACTIVE.)
 */
export function renderStep6(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;

  const savedCount = state.save.savedCount;
  const savedText =
    savedCount === 0
      ? tr('step6.savedThisRunZero')
      : savedCount === 1
        ? tr('step6.savedThisRunOne')
        : tr('step6.savedThisRunMany', { count: savedCount });

  const statusHost = h('div', { class: 'activate-status', 'aria-live': 'polite' });

  const activateButton = button(tr('step6.activate'), {
    variant: 'primary',
    onClick: () => {
      void activate(ctx, activateButton, statusHost);
    },
  });

  root.append(stepHeader(ctx, tr('step6.title'), tr('step6.lead')));

  root.append(
    h(
      'div',
      { class: 'summary-card' },
      h('div', { class: 'summary-card__icon', text: '✓', 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'summary-card__body' },
        h('p', { class: 'summary-card__primary', text: savedText }),
        h('p', {
          class: 'summary-card__secondary',
          text: tr('step6.registryTotal', {
            count: formatNumber(state.registryCount, state.language),
          }),
        }),
      ),
    ),
  );

  if (state.active) {
    root.append(callout('info', tr('step6.activeNote')));
  }

  if (state.activationError) {
    const payload = state.activationError;
    const isFolderError =
      payload.code === 'FOLDER_PERMISSION_DENIED' ||
      payload.code === 'FOLDER_PERMISSION_PROMPT' ||
      payload.code === 'FOLDER_NOT_SELECTED' ||
      payload.code === 'FOLDER_NOT_FOUND' ||
      payload.code === 'FOLDER_INIT_FAILED';

    root.append(
      callout(
        'error',
        tr('step6.error', {
          detail: describeError(state.language, payload.code, payload.detail),
        }),
        payload.detail ? h('p', { class: 'callout__detail', text: payload.detail }) : null,
      ),
    );
    if (isFolderError) {
      root.append(
        h(
          'div',
          { class: 'scan-error-actions' },
          button(tr('step6.backFolder'), {
            variant: 'secondary',
            onClick: () => {
              ctx.state.folder = {
                ...ctx.state.folder,
                status: 'idle',
                notice: undefined,
                error: undefined,
              };
              ctx.goTo(3);
            },
          }),
        ),
      );
    }
  }

  root.append(statusHost);
  root.append(callout('info', tr('step6.activeHint')));

  root.append(stepFooter(activateButton));
}

async function activate(
  ctx: WizardContext,
  activateButton: HTMLButtonElement,
  statusHost: HTMLElement,
): Promise<void> {
  const { tr } = ctx;
  ctx.state.activationError = undefined;
  activateButton.disabled = true;
  activateButton.textContent = tr('step6.activating');

  try {
    const response = await sendRequest<SetActiveResponse>({
      type: 'SET_ACTIVE',
      active: true,
    });

    if (!response.ok || !response.active) {
      ctx.state.activationError = response.ok
        ? { code: 'INTERNAL_ERROR', detail: 'SET_ACTIVE returned active=false' }
        : (response.error ?? { code: 'INTERNAL_ERROR' });
      ctx.rerenderIfStep(6);
      return;
    }

    ctx.state.active = true;
    statusHost.replaceChildren(
      callout(
        'success',
        tr('step6.finalizing'),
        h('p', { class: 'hint', text: tr('step6.closeHint') }),
      ),
    );
    // The wizard tab is opened by the background worker, so window.close() is
    // allowed. If Chrome refuses, close the current tab explicitly.
    setTimeout(() => {
      window.close();
      setTimeout(() => {
        void closeCurrentTab();
      }, 400);
    }, 350);
  } catch (error) {
    ctx.state.activationError = errorToPayload(error);
    ctx.rerenderIfStep(6);
  }
}

async function closeCurrentTab(): Promise<void> {
  try {
    const tab = await browser.tabs.getCurrent();
    if (tab?.id !== undefined) {
      await browser.tabs.remove(tab.id);
    }
  } catch {
    // The tab is already closed or Chrome disallowed it; the hint in the UI
    // tells the user they can close it manually.
  }
}
