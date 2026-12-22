import { sendRequest } from '../../background/messaging';
import { PROVIDER_URL } from '../../lib/constants';
import { describeError } from '../../lib/i18n';
import type { ChatHeader } from '../../lib/types';
import type {
  ErrorPayload,
  ScanHeadersResponse,
} from '../../messages/contracts';
import { createInitialSaveState, type WizardContext } from '../context';
import { h, formatNumber } from '../dom';
import {
  badge,
  button,
  callout,
  errorToPayload,
  spinner,
  stepFooter,
  stepHeader,
} from '../ui';

/**
 * Step 4 — Scan headers and select chats.
 *
 * Headers come from the DeepSeek sidebar via background -> content script.
 * The list is loaded in batches (100 by default, 500 hard cap). The filter and
 * selection counters update the DOM in place so typing and ticking checkboxes
 * never loses focus.
 */
export function renderStep4(root: HTMLElement, ctx: WizardContext): void {
  const scan = ctx.state.scan;

  if (scan.status === 'idle') {
    resetScanState(ctx);
    ctx.state.save = createInitialSaveState();
    scan.status = 'scanning';
    queueMicrotask(() => {
      void performScan(ctx, true);
    });
  }

  const { tr, state } = ctx;
  root.append(stepHeader(ctx, tr('step4.title'), tr('step4.lead')));

  if (scan.status === 'scanning') {
    root.append(
      callout('info', spinner(tr('step4.scanning'))),
      h('p', { class: 'muted', text: tr('step4.tabHint') }),
      stepFooter(
        button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(3) }),
        button(tr('common.next'), { variant: 'primary', disabled: true }),
      ),
    );
    return;
  }

  if (scan.status === 'error') {
    const payload = scan.error ?? { code: 'INTERNAL_ERROR' as const };
    const detailText = scanErrorText(ctx, payload);
    const retry = (): void => {
      // If a previous batch was already listed, retry continues it; otherwise
      // start a clean scan from the top.
      beginScan(ctx, scan.headers.length === 0);
    };
    root.append(
      callout(
        'error',
        h('strong', { text: tr('step4.errorTitle') }),
        h('p', { text: detailText }),
        h('p', { class: 'callout__hint', text: tr('step4.sidebarHint') }),
        payload.detail ? h('p', { class: 'callout__detail', text: payload.detail }) : null,
      ),
      h(
        'div',
        { class: 'scan-error-actions' },
        button(tr('common.retry'), { variant: 'primary', onClick: retry }),
        h('a', {
          class: 'btn btn--secondary',
          href: PROVIDER_URL,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: tr('step4.openDeepSeek'),
        }),
        button(tr('step4.skipScan'), {
          variant: 'ghost',
          onClick: () => {
            ctx.state.scan.selected.clear();
            ctx.state.save = createInitialSaveState();
            ctx.goTo(5);
          },
        }),
      ),
      stepFooter(
        button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(3) }),
        button(tr('common.next'), { variant: 'primary', disabled: true }),
      ),
    );
    return;
  }

  // status === 'ready'
  if (scan.headers.length === 0) {
    root.append(
      callout(
        'info',
        h('strong', { text: tr('step4.errorNoChats') }),
        h('p', { text: tr('step4.sidebarHint') }),
        h('p', { text: tr('step4.zeroHint') }),
      ),
      h(
        'div',
        { class: 'scan-error-actions' },
        button(tr('step4.rescan'), { variant: 'secondary', onClick: () => beginScan(ctx, true) }),
        h('a', {
          class: 'btn btn--secondary',
          href: PROVIDER_URL,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: tr('step4.openDeepSeek'),
        }),
      ),
      stepFooter(
        button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(3) }),
        button(tr('common.next'), {
          variant: 'primary',
          onClick: () => {
            ctx.state.save = createInitialSaveState();
            ctx.goTo(5);
          },
        }),
      ),
    );
    return;
  }

  root.append(buildHeaderList(ctx));

  root.append(
    stepFooter(
      button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(3) }),
      button(tr('step4.rescan'), {
        variant: 'secondary',
        disabled: scan.status === 'loading-more',
        onClick: () => beginScan(ctx, true),
      }),
      button(tr('common.next'), {
        variant: 'primary',
        disabled: scan.status === 'loading-more',
        onClick: () => {
          ctx.state.save = createInitialSaveState();
          ctx.goTo(5);
        },
      }),
    ),
  );
}

function resetScanState(ctx: WizardContext): void {
  const scan = ctx.state.scan;
  scan.headers = [];
  scan.selected = new Set();
  scan.filter = '';
  scan.hasMore = false;
  scan.capReached = false;
  scan.error = undefined;
}

function beginScan(ctx: WizardContext, reset: boolean): void {
  const scan = ctx.state.scan;
  if (scan.status === 'scanning' || scan.status === 'loading-more') return;
  if (reset) {
    resetScanState(ctx);
    scan.status = 'scanning';
  } else {
    scan.status = 'loading-more';
    scan.error = undefined;
  }
  ctx.state.save = createInitialSaveState();
  ctx.rerenderIfStep(4);
  void performScan(ctx, reset);
}

async function performScan(ctx: WizardContext, reset: boolean): Promise<void> {
  const scan = ctx.state.scan;
  try {
    const response = await sendRequest<ScanHeadersResponse>({
      type: 'SCAN_HEADERS_REQUEST',
      reset,
      limit: 100,
    });
    if (!response.ok) {
      scan.status = 'error';
      scan.error = response.error;
      ctx.rerenderIfStep(4);
      return;
    }

    if (reset) {
      scan.headers = response.headers;
    } else {
      // "Cargar más" appends new rows while keeping existing order/selection.
      const merged = new Map(scan.headers.map((header) => [header.id, header] as const));
      for (const header of response.headers) merged.set(header.id, header);
      scan.headers = Array.from(merged.values());
    }
    const known = new Set(scan.headers.map((header) => header.id));
    scan.selected = new Set(Array.from(scan.selected).filter((id) => known.has(id)));
    scan.hasMore = response.hasMore;
    scan.capReached = response.capReached;
    scan.error = undefined;
    scan.status = 'ready';
    ctx.rerenderIfStep(4);
  } catch (error) {
    scan.status = 'error';
    scan.error = errorToPayload(error);
    ctx.rerenderIfStep(4);
  }
}

function scanErrorText(ctx: WizardContext, payload: ErrorPayload): string {
  switch (payload.code) {
    case 'CONTENT_UNAVAILABLE':
      return ctx.tr('step4.errorContentUnavailable');
    case 'TIMEOUT':
      return ctx.tr('step4.errorTimeout');
    case 'LOGIN_REQUIRED':
      return ctx.tr('step4.errorLogin');
    case 'NO_CHATS':
    case 'SIDEBAR_NOT_FOUND':
      return ctx.tr('step4.errorNoChats');
    case 'UNSUPPORTED_PAGE':
      return describeError(ctx.state.language, 'UNSUPPORTED_PAGE');
    default:
      return ctx.tr('step4.errorGeneric', {
        detail: payload.detail ?? describeError(ctx.state.language, payload.code, payload.detail),
      });
  }
}

interface RowRef {
  header: ChatHeader;
  row: HTMLTableRowElement;
  checkbox: HTMLInputElement;
}

function buildHeaderList(ctx: WizardContext): HTMLElement {
  const { tr, state } = ctx;
  const scan = state.scan;
  const rows: RowRef[] = [];

  const selectedCount = h('strong', {
    class: 'scan-meta__count',
    text: tr('step4.selectedCount', { selected: scan.selected.size }),
    'aria-live': 'polite',
  });
  const visibleCount = h('span', {
    class: 'scan-meta__visible',
    text: tr('step4.visibleCount', {
      visible: scan.headers.length,
      total: scan.headers.length,
    }),
  });

  const selectAllButton = button(tr('step4.selectAll'), { variant: 'secondary' });
  const selectNoneButton = button(tr('step4.selectNone'), { variant: 'ghost' });

  const searchInput = h('input', {
    type: 'search',
    class: 'input scan-search__input',
    id: 'scan-filter',
    placeholder: tr('step4.searchPlaceholder'),
    value: scan.filter,
    autocomplete: 'off',
    spellcheck: false,
  });

  const tbody = h('tbody');

  const rowMatches = (header: ChatHeader, query: string): boolean => {
    if (!query) return true;
    return (
      header.title.toLowerCase().includes(query) ||
      header.id.toLowerCase().includes(query) ||
      (header.date ?? '').toLowerCase().includes(query)
    );
  };

  const updateCounts = (): void => {
    const visible = rows.filter((ref) => !ref.row.hidden);
    for (const ref of rows) {
      ref.checkbox.checked = scan.selected.has(ref.header.id);
    }
    selectedCount.textContent = tr('step4.selectedCount', { selected: scan.selected.size });
    visibleCount.textContent = tr('step4.visibleCount', {
      visible: visible.length,
      total: scan.headers.length,
    });
    selectAllButton.disabled =
      visible.length === 0 || visible.every((ref) => scan.selected.has(ref.header.id));
    selectNoneButton.disabled = scan.selected.size === 0;
  };

  const applyFilter = (): void => {
    const query = searchInput.value.trim().toLowerCase();
    scan.filter = searchInput.value;
    for (const ref of rows) {
      ref.row.hidden = !rowMatches(ref.header, query);
    }
    updateCounts();
  };

  for (const header of scan.headers) {
    const checkbox = h('input', {
      type: 'checkbox',
      class: 'checkbox',
      checked: scan.selected.has(header.id),
      'aria-label': tr('step4.selectChat', { title: header.title }),
      on: {
        change: () => {
          if (checkbox.checked) scan.selected.add(header.id);
          else scan.selected.delete(header.id);
          updateCounts();
        },
      },
    });
    const isSaved = state.registryIds.has(header.id);
    const row = h(
      'tr',
      { class: 'chat-row', dataset: { chatId: header.id } },
      h('td', { class: 'chat-cell chat-cell--check' }, checkbox),
      h(
        'td',
        { class: 'chat-cell chat-cell--title' },
        h('span', { class: 'chat-title', text: header.title, title: header.title }),
        h('span', { class: 'chat-id', text: header.id }),
      ),
      h('td', { class: 'chat-cell chat-cell--date', text: header.date ?? '—' }),
      h(
        'td',
        { class: 'chat-cell chat-cell--status' },
        isSaved
          ? badge(tr('step4.savedBadge'), 'success')
          : badge(tr('step4.newBadge'), 'info'),
      ),
    );
    rows.push({ header, row, checkbox });
    tbody.append(row);
  }

  searchInput.addEventListener('input', applyFilter);

  selectAllButton.addEventListener('click', () => {
    for (const ref of rows) {
      if (!ref.row.hidden) scan.selected.add(ref.header.id);
    }
    updateCounts();
  });
  selectNoneButton.addEventListener('click', () => {
    scan.selected.clear();
    updateCounts();
  });

  const table = h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'chat-table' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', { class: 'chat-th chat-th--check', scope: 'col' }, h('span', { class: 'sr-only', text: tr('step4.colChat') })),
          h('th', { class: 'chat-th', scope: 'col', text: tr('step4.colChat') }),
          h('th', { class: 'chat-th chat-th--date', scope: 'col', text: tr('step4.colDate') }),
          h('th', { class: 'chat-th chat-th--status', scope: 'col', text: tr('step4.colStatus') }),
        ),
      ),
      tbody,
    ),
  );

  const list = h(
    'section',
    { class: 'scan-list', 'aria-label': tr('step4.title') },
    h(
      'div',
      { class: 'scan-meta' },
      h(
        'div',
        { class: 'scan-meta__texts' },
        h('span', { text: tr('step4.found', { count: formatNumber(scan.headers.length, state.language) }) }),
        visibleCount,
      ),
      selectedCount,
    ),
    h(
      'div',
      { class: 'scan-toolbar' },
      h(
        'div',
        { class: 'scan-search' },
        h('label', { class: 'sr-only', for: 'scan-filter', text: tr('step4.searchLabel') }),
        searchInput,
      ),
      h('div', { class: 'scan-toolbar__actions' }, selectAllButton, selectNoneButton),
    ),
    table,
  );

  // Load more / hard cap.
  if (scan.hasMore && !scan.capReached) {
    const loadMoreButton = button(
      scan.status === 'loading-more' ? tr('step4.loadingMore') : tr('step4.loadMore'),
      {
        variant: 'secondary',
        disabled: scan.status === 'loading-more',
        onClick: () => beginScan(ctx, false),
      },
    );
    if (scan.status === 'loading-more') {
      loadMoreButton.replaceChildren(spinner(tr('step4.loadingMore')));
    }
    list.append(h('div', { class: 'scan-more' }, loadMoreButton));
  } else if (scan.capReached) {
    list.append(
      callout('info', tr('step4.cap', { max: formatNumber(500, state.language) })),
    );
  }
  list.append(h('p', { class: 'hint', text: tr('step4.zeroHint') }));

  // Apply an existing filter (e.g. when returning from step 5) after rows exist.
  applyFilter();
  return list;
}
