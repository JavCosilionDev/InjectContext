import { sendRequest } from '../../background/messaging';
import { describeError } from '../../lib/i18n';
import { formatNumber, h } from '../dom';
import type { ChatHeader } from '../../lib/types';
import type {
  ErrorPayload,
  ReadChatResponse,
  SaveChatResponse,
} from '../../messages/contracts';
import type { SaveResultEntry, WizardContext } from '../context';
import {
  button,
  callout,
  errorToPayload,
  stepFooter,
  stepHeader,
} from '../ui';

/**
 * Step 5 — Confirm and save.
 *
 * (The file keeps the name requested in the project scaffold; it owns the
 * "Confirmar y guardado" screen.)
 *
 * Chats are processed sequentially: READ_CHAT_REQUEST -> SAVE_CHAT_REQUEST ->
 * wait 300–800 ms. Errors are logged per chat and never abort the queue, except
 * for a revoked folder permission (the user must reconnect the folder first).
 */
export function renderStep5(root: HTMLElement, ctx: WizardContext): void {
  const save = ctx.state.save;
  if (save.status === 'running') {
    renderRunning(root, ctx);
  } else if (save.status === 'done' || save.status === 'cancelled') {
    renderFinished(root, ctx);
  } else {
    renderConfirm(root, ctx);
  }
}

function selectedHeaders(ctx: WizardContext): ChatHeader[] {
  const { scan } = ctx.state;
  return scan.headers.filter((header) => scan.selected.has(header.id));
}

function renderConfirm(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;
  const selected = selectedHeaders(ctx);

  root.append(stepHeader(ctx, tr('step5.title'), tr('step5.lead')));

  if (selected.length === 0) {
    root.append(
      callout('info', tr('step5.noSelection')),
      stepFooter(
        button(tr('step5.backToSelection'), { variant: 'ghost', onClick: () => ctx.goTo(4) }),
        button(tr('common.continue'), { variant: 'primary', onClick: () => ctx.goTo(6) }),
      ),
    );
    return;
  }

  root.append(
    callout(
      'info',
      h('strong', {
        text:
          selected.length === 1
            ? tr('step5.summaryOne')
            : tr('step5.summaryMany', { count: selected.length }),
      }),
      h('p', { text: tr('step5.summaryPolicy') }),
    ),
  );

  const preview = selected.slice(0, 8);
  const remaining = selected.length - preview.length;
  root.append(
    h(
      'section',
      { class: 'save-preview', 'aria-label': tr('step5.listTitle') },
      h('h3', { class: 'section-title', text: tr('step5.listTitle') }),
      h(
        'ul',
        { class: 'save-preview__list' },
        preview.map((header) =>
          h('li', { class: 'save-preview__item', text: header.title }),
        ),
        remaining > 0
          ? h('li', { class: 'save-preview__more', text: tr('step5.andMore', { count: remaining }) })
          : null,
      ),
    ),
    h('p', { class: 'hint', text: tr('step5.delayNote') }),
    stepFooter(
      button(tr('step5.backToSelection'), { variant: 'ghost', onClick: () => ctx.goTo(4) }),
      button(
        selected.length === 1
          ? tr('step5.saveOne')
          : tr('step5.saveMany', { count: selected.length }),
        {
          variant: 'primary',
          onClick: () => {
            void runSaveQueue(ctx, selected);
          },
        },
      ),
    ),
  );
}

function renderRunning(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;
  const save = state.save;
  const total = save.total;
  const processed = save.processed;
  const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
  const currentNumber = Math.min(processed + 1, total);

  const statusLine = save.cancelRequested
    ? tr('step5.cancelling')
    : save.currentTitle
      ? tr('step5.saving', {
          current: currentNumber,
          total,
          title: save.currentTitle,
        })
      : tr('step5.saving', { current: currentNumber, total, title: '…' });

  const phaseLine = save.phase === 'saving'
    ? tr('step5.phaseSaving')
    : tr('step5.phaseReading');

  root.append(
    stepHeader(ctx, tr('step5.title'), tr('step5.lead')),
    h(
      'section',
      { class: 'progress-card', 'aria-label': tr('step5.progressLabel') },
      h(
        'div',
        { class: 'progress-card__top' },
        h('span', { class: 'progress-card__status', text: statusLine, 'aria-live': 'polite' }),
        h('strong', { class: 'progress-card__count', text: `${processed}/${total}` }),
      ),
      h(
        'div',
        {
          class: 'progress',
          role: 'progressbar',
          'aria-label': tr('step5.progressLabel'),
          'aria-valuemin': 0,
          'aria-valuemax': total,
          'aria-valuenow': processed,
        },
        h('div', { class: 'progress__bar', style: `width: ${percent}%` }),
      ),
      h(
        'div',
        { class: 'progress-card__meta' },
        h('span', { text: phaseLine }),
        h('span', { text: `${percent}%` }),
      ),
    ),
    buildResultsLog(ctx, save.results),
    stepFooter(
      button(
        save.cancelRequested ? tr('step5.cancelling') : tr('step5.cancel'),
        {
          variant: 'danger',
          disabled: save.cancelRequested,
          onClick: () => {
            ctx.state.save.cancelRequested = true;
            ctx.rerenderIfStep(5);
          },
        },
      ),
    ),
  );
}

function renderFinished(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;
  const save = state.save;
  const failed = save.results.filter((entry) => !entry.ok);
  const cancelled = save.status === 'cancelled';

  root.append(stepHeader(ctx, tr('step5.title'), tr('step5.lead')));

  if (cancelled) {
    root.append(
      callout(
        'warning',
        tr('step5.cancelled', {
          saved: formatNumber(save.savedCount, state.language),
        }),
      ),
    );
  } else {
    root.append(callout('success', tr('step5.done')));
  }

  if (save.folderError) {
    root.append(
      callout('error', tr('step5.permissionError')),
      h(
        'div',
        { class: 'scan-error-actions' },
        button(tr('step5.goToFolder'), {
          variant: 'primary',
          onClick: () => goToFolderStep(ctx),
        }),
      ),
    );
  }

  root.append(
    h(
      'div',
      { class: 'stats' },
      h(
        'div',
        { class: 'stat stat--success' },
        h('span', { class: 'stat__value', text: formatNumber(save.savedCount, state.language) }),
        h('span', { class: 'stat__label', text: tr('step5.statSaved') }),
      ),
      h(
        'div',
        { class: `stat${save.errorCount > 0 ? ' stat--error' : ''}` },
        h('span', { class: 'stat__value', text: formatNumber(save.errorCount, state.language) }),
        h('span', { class: 'stat__label', text: tr('step5.statErrors') }),
      ),
      h(
        'div',
        { class: 'stat' },
        h('span', { class: 'stat__value', text: `≈ ${formatNumber(save.totalTokens, state.language)}` }),
        h('span', { class: 'stat__label', text: tr('step5.statTokens') }),
      ),
    ),
  );

  if (failed.length > 0) {
    root.append(
      h(
        'section',
        { class: 'save-errors', 'aria-label': tr('step5.errorsTitle') },
        h('h3', { class: 'section-title', text: tr('step5.errorsTitle') }),
        h(
          'ul',
          { class: 'result-log__list' },
          failed.map((entry) => buildResultRow(ctx, entry)),
        ),
      ),
    );
  }

  if (save.folderError) {
    root.append(
      stepFooter(
        button(tr('step5.goToFolder'), {
          variant: 'primary',
          onClick: () => goToFolderStep(ctx),
        }),
      ),
    );
    return;
  }

  root.append(
    stepFooter(
      button(tr('step5.backToSelection'), { variant: 'ghost', onClick: () => ctx.goTo(4) }),
      button(tr('common.continue'), { variant: 'primary', onClick: () => ctx.goTo(6) }),
    ),
  );
}

function goToFolderStep(ctx: WizardContext): void {
  // Force step 3 to re-check the remembered handle and ask for permission again.
  ctx.state.folder = {
    ...ctx.state.folder,
    status: 'idle',
    notice: undefined,
    error: undefined,
  };
  ctx.goTo(3);
}

function buildResultsLog(ctx: WizardContext, results: SaveResultEntry[]): HTMLElement {
  const { tr } = ctx;
  if (results.length === 0) {
    return h('div', { class: 'result-log', 'aria-live': 'polite' });
  }
  return h(
    'section',
    { class: 'result-log', 'aria-label': tr('step5.progressLabel') },
    h('ul', { class: 'result-log__list', 'aria-live': 'polite' }, results.map((entry) => buildResultRow(ctx, entry))),
  );
}

function buildResultRow(ctx: WizardContext, entry: SaveResultEntry): HTMLElement {
  const { tr, state } = ctx;
  if (entry.ok) {
    return h(
      'li',
      { class: 'result-row result-row--ok' },
      h('span', { class: 'result-row__icon', text: '✓', 'aria-hidden': 'true' }),
      h('span', { class: 'result-row__title', text: entry.title }),
      h('span', { class: 'result-row__detail', text: entry.slug ?? '' }),
    );
  }
  const message = describeError(
    state.language,
    entry.error?.code,
    entry.error?.detail,
  );
  return h(
    'li',
    { class: 'result-row result-row--error' },
    h('span', { class: 'result-row__icon', text: '✕', 'aria-hidden': 'true' }),
    h(
      'span',
      { class: 'result-row__body' },
      h('span', { class: 'result-row__title', text: entry.title }),
      h('span', { class: 'result-row__detail', text: message }),
    ),
  );
}

/** Delay range required by the specification: 300–800 ms between chats. */
export function nextDelayMs(random: () => number = Math.random): number {
  const normalized = Math.min(1, Math.max(0, random()));
  return 300 + Math.round(normalized * 500);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFolderPermissionError(error: ErrorPayload | undefined): boolean {
  return (
    error?.code === 'FOLDER_NOT_SELECTED' ||
    error?.code === 'FOLDER_PERMISSION_PROMPT' ||
    error?.code === 'FOLDER_PERMISSION_DENIED' ||
    error?.code === 'FOLDER_NOT_FOUND'
  );
}

async function runSaveQueue(ctx: WizardContext, targets: ChatHeader[]): Promise<void> {
  const save = ctx.state.save;
  save.status = 'running';
  save.results = [];
  save.processed = 0;
  save.total = targets.length;
  save.cancelRequested = false;
  save.savedCount = 0;
  save.errorCount = 0;
  save.totalTokens = 0;
  save.currentTitle = undefined;
  save.phase = undefined;
  delete save.folderError;
  ctx.rerenderIfStep(5);

  let abortedForFolder = false;

  for (let index = 0; index < targets.length; index += 1) {
    if (save.cancelRequested) break;
    const header = targets[index];
    if (!header) break;

    save.currentTitle = header.title;
    save.phase = 'reading';
    ctx.rerenderIfStep(5);

    let entry: SaveResultEntry;
    try {
      const read = await sendRequest<ReadChatResponse>({
        type: 'READ_CHAT_REQUEST',
        id: header.id,
      });

      if (!read.ok) {
        entry = { id: header.id, title: header.title, ok: false, error: read.error };
      } else {
        save.phase = 'saving';
        ctx.rerenderIfStep(5);

        const title = read.title || header.title;
        const response = await sendRequest<SaveChatResponse>({
          type: 'SAVE_CHAT_REQUEST',
          chat: {
            id: read.id || header.id,
            title,
            ...(read.date ?? header.date ? { date: read.date ?? header.date } : {}),
            messages: read.messages,
          },
        });

        if (response.ok) {
          entry = {
            id: header.id,
            title,
            ok: true,
            slug: response.slug,
            tokens_est: response.tokens_est,
          };
          save.savedCount += 1;
          save.totalTokens += response.tokens_est;
          // Keep the registry snapshot in sync so step 4 badges are correct if
          // the user goes back.
          ctx.state.registryIds.add(header.id);
          ctx.state.registryCount = ctx.state.registryIds.size;
          header.title = title;
          if (read.date ?? header.date) header.date = read.date ?? header.date;
        } else {
          entry = { id: header.id, title, ok: false, error: response.error };
          if (isFolderPermissionError(response.error)) {
            save.folderError = response.error;
            abortedForFolder = true;
          }
        }
      }
    } catch (error) {
      entry = {
        id: header.id,
        title: header.title,
        ok: false,
        error: errorToPayload(error),
      };
    }

    save.results.push(entry);
    if (!entry.ok) save.errorCount += 1;
    save.processed = index + 1;
    save.currentTitle = undefined;
    save.phase = undefined;
    ctx.rerenderIfStep(5);

    if (abortedForFolder) break;
    if (index < targets.length - 1 && !save.cancelRequested) {
      await sleep(nextDelayMs());
    }
  }

  save.status = save.cancelRequested || abortedForFolder ? 'cancelled' : 'done';
  save.currentTitle = undefined;
  save.phase = undefined;
  ctx.rerenderIfStep(5);
}
