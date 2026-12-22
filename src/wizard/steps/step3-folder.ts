import { sendRequest } from '../../background/messaging';
import {
  getDirectoryHandle,
  requestHandlePermission,
  saveDirectoryHandle,
} from '../../background/fs';
import { FS_DOWNLOAD_FALLBACK_ENABLED } from '../../lib/flags';
import { describeError } from '../../lib/i18n';
import type { FolderMode } from '../../lib/types';
import type {
  ErrorPayload,
  GetFolderStatusResponse,
  InitFolderResponse,
} from '../../messages/contracts';
import {
  createInitialSaveState,
  type FolderState,
  type WizardContext,
} from '../context';
import { h } from '../dom';
import {
  FOLDER_TREE,
  button,
  callout,
  errorToPayload,
  spinner,
  stepFooter,
  stepHeader,
} from '../ui';

interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (
    options?: DirectoryPickerOptions,
  ) => Promise<FileSystemDirectoryHandle>;
}

/**
 * Step 3 — Destination folder.
 *
 * The picker MUST run inside a click gesture, so this module (not the service
 * worker) opens it. The resulting handle is saved to IndexedDB and the
 * background service worker then scaffolds the folder through INIT_FOLDER.
 * On re-runs the remembered handle is checked; if Chrome asks for permission
 * again the user clicks "Reconnect folder" to grant it.
 */
export function renderStep3(root: HTMLElement, ctx: WizardContext): void {
  if (ctx.state.folder.status === 'idle') {
    ctx.state.folder = { ...ctx.state.folder, status: 'checking', notice: undefined, error: undefined };
    // Defer until after this render tick, then ask the background.
    queueMicrotask(() => {
      void checkExistingFolder(ctx);
    });
  }
  draw(root, ctx);
}

async function checkExistingFolder(ctx: WizardContext): Promise<void> {
  try {
    const status = await sendRequest<GetFolderStatusResponse>({ type: 'GET_FOLDER_STATUS' });
    if (!status.ok) {
      ctx.state.folder = {
        ...ctx.state.folder,
        status: 'error',
        error: status.error ?? { code: 'INTERNAL_ERROR' },
      };
      ctx.rerenderIfStep(3);
      return;
    }

    if (status.mode === 'downloads') {
      if (status.exists) {
        await initFolder(ctx, 'downloads');
      } else {
        ctx.state.folder = {
          status: 'missing',
          mode: 'downloads',
          permission: 'missing',
        };
        ctx.rerenderIfStep(3);
      }
      return;
    }

    if (!status.exists) {
      ctx.state.folder = {
        status: 'missing',
        mode: 'directory',
        permission: 'missing',
      };
      ctx.rerenderIfStep(3);
      return;
    }

    if (status.permission === 'granted') {
      await initFolder(ctx, 'directory');
    } else {
      ctx.state.folder = {
        status: 'needs-permission',
        mode: 'directory',
        permission: status.permission,
        ...(status.folderName ? { name: status.folderName } : {}),
      };
      ctx.rerenderIfStep(3);
    }
  } catch (error) {
    ctx.state.folder = {
      ...ctx.state.folder,
      status: 'error',
      error: errorToPayload(error),
    };
    ctx.rerenderIfStep(3);
  }
}

function applyInitFailure(
  ctx: WizardContext,
  mode: FolderMode,
  error: ErrorPayload,
): void {
  const previous = ctx.state.folder;
  if (error.code === 'FOLDER_PERMISSION_PROMPT' || error.code === 'FOLDER_PERMISSION_DENIED') {
    ctx.state.folder = {
      ...previous,
      status: 'needs-permission',
      mode: 'directory',
      permission: error.code === 'FOLDER_PERMISSION_DENIED' ? 'denied' : 'prompt',
      error,
    };
  } else {
    ctx.state.folder = {
      ...previous,
      status: 'error',
      mode,
      error,
    };
  }
}

async function initFolder(ctx: WizardContext, mode: FolderMode): Promise<void> {
  ctx.state.folder = {
    ...ctx.state.folder,
    status: 'checking',
    mode,
    notice: undefined,
    error: undefined,
  };
  ctx.rerenderIfStep(3);

  try {
    const response = await sendRequest<InitFolderResponse>({
      type: 'INIT_FOLDER',
      language: ctx.state.language,
      mode,
    });
    if (!response.ok || !response.profile || !response.settings || !response.registry) {
      applyInitFailure(ctx, mode, response.ok ? { code: 'INTERNAL_ERROR' } : (response.error ?? { code: 'INTERNAL_ERROR' }));
      ctx.rerenderIfStep(3);
      return;
    }

    ctx.state.folder = {
      status: 'ready',
      mode,
      permission: 'granted',
      ...(response.folderName ? { name: response.folderName } : {}),
    };
    ctx.state.registryCount = response.registry.chats.length;
    ctx.state.registryIds = new Set(response.registry.chats.map((chat) => chat.id));
    ctx.state.active = response.settings.active;
    // A (re)initialized folder invalidates any scan/save from a previous folder.
    ctx.state.scan = {
      status: 'idle',
      headers: [],
      selected: new Set(),
      filter: '',
      hasMore: false,
      capReached: false,
    };
    ctx.state.save = createInitialSaveState();
    ctx.rerenderIfStep(3);
  } catch (error) {
    applyInitFailure(ctx, mode, errorToPayload(error, 'FOLDER_INIT_FAILED'));
    ctx.rerenderIfStep(3);
  }
}

async function chooseFolder(ctx: WizardContext): Promise<void> {
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  if (typeof picker !== 'function') {
    // A previously ready/remembered folder must not be marked as missing just
    // because the picker API is unavailable while the user tries to change it.
    const previous = ctx.state.folder;
    const keep = previous.status === 'ready' || previous.status === 'needs-permission';
    ctx.state.folder = keep
      ? { ...previous, notice: 'unsupported', error: undefined }
      : { status: 'missing', mode: 'directory', permission: 'missing', notice: 'unsupported' };
    ctx.rerenderIfStep(3);
    return;
  }

  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker.call(window, {
      id: 'injectcontext-data',
      mode: 'readwrite',
      startIn: 'documents',
    });
  } catch (error) {
    const isAbort =
      error instanceof DOMException && (error.name === 'AbortError' || error.name === 'NotAllowedError');
    if (isAbort) {
      ctx.state.folder = { ...ctx.state.folder, notice: 'cancelled', error: undefined };
    } else {
      ctx.state.folder = {
        ...ctx.state.folder,
        notice: undefined,
        status: 'error',
        error: errorToPayload(error, 'FOLDER_INIT_FAILED'),
      };
    }
    ctx.rerenderIfStep(3);
    return;
  }

  try {
    await saveDirectoryHandle(handle);
    const verified = await getDirectoryHandle();
    if (!verified || verified.name !== handle.name) {
      ctx.state.folder = { ...ctx.state.folder, notice: 'verify-failed', error: undefined };
      ctx.rerenderIfStep(3);
      return;
    }
  } catch (error) {
    ctx.state.folder = {
      ...ctx.state.folder,
      notice: undefined,
      status: 'error',
      error: errorToPayload(error, 'FOLDER_INIT_FAILED'),
    };
    ctx.rerenderIfStep(3);
    return;
  }

  await initFolder(ctx, 'directory');
}

async function reconnectFolder(ctx: WizardContext): Promise<void> {
  let handle: FileSystemDirectoryHandle | null;
  try {
    handle = await getDirectoryHandle();
  } catch (error) {
    ctx.state.folder = {
      ...ctx.state.folder,
      status: 'error',
      error: errorToPayload(error, 'FOLDER_INIT_FAILED'),
    };
    ctx.rerenderIfStep(3);
    return;
  }
  if (!handle) {
    // The handle disappeared from IndexedDB: fall back to the picker.
    await chooseFolder(ctx);
    return;
  }

  ctx.state.folder = {
    ...ctx.state.folder,
    status: 'checking',
    name: handle.name,
    notice: undefined,
    error: undefined,
  };
  ctx.rerenderIfStep(3);

  try {
    // Must stay inside the click gesture; do not await anything before this.
    const permission = await requestHandlePermission(handle);
    if (permission !== 'granted') {
      ctx.state.folder = {
        ...ctx.state.folder,
        status: 'needs-permission',
        mode: 'directory',
        permission,
        name: handle.name,
        notice: 'permission-denied',
      };
      ctx.rerenderIfStep(3);
      return;
    }
    await initFolder(ctx, 'directory');
  } catch (error) {
    ctx.state.folder = {
      ...ctx.state.folder,
      status: 'error',
      error: errorToPayload(error, 'FOLDER_PERMISSION_DENIED'),
    };
    ctx.rerenderIfStep(3);
  }
}

async function useDownloadFallback(ctx: WizardContext): Promise<void> {
  await initFolder(ctx, 'downloads');
}

function noticeText(ctx: WizardContext, folder: FolderState): string | null {
  switch (folder.notice) {
    case 'cancelled':
      return ctx.tr('step3.cancelled');
    case 'permission-denied':
      return ctx.tr('step3.permissionDenied');
    case 'unsupported':
      return ctx.tr('step3.pickerUnsupported');
    case 'verify-failed':
      return ctx.tr('step3.verifyFailed');
    default:
      return null;
  }
}

function draw(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;
  const folder = state.folder;
  const notice = noticeText(ctx, folder);

  const content: HTMLElement[] = [];
  content.push(stepHeader(ctx, tr('step3.title'), tr('step3.lead')));

  if (folder.status === 'checking') {
    content.push(callout('info', spinner(tr('step3.checking'))));
  } else if (folder.status === 'ready') {
    content.push(
      callout(
        'success',
        h('strong', { text: folder.mode === 'downloads' ? tr('popup.folderDownloads') : tr('step3.connected', { name: folder.name ?? '—' }) }),
        folder.mode === 'downloads' ? h('p', { text: tr('step3.fallbackActive') }) : null,
        h('p', { text: tr('step3.ready') }),
        folder.mode === 'downloads'
          ? null
          : h('p', { text: tr('step3.existingInfo', { count: state.registryCount }) }),
      ),
    );
  } else if (folder.status === 'needs-permission') {
    content.push(
      callout(
        'warning',
        h('strong', { text: tr('step3.remembered', { name: folder.name ?? '—' }) }),
        h('p', { text: tr('step3.needPermission') }),
        folder.error?.detail ? h('p', { class: 'callout__detail', text: folder.error.detail }) : null,
      ),
    );
  } else if (folder.status === 'missing') {
    content.push(callout('info', tr('step3.noFolder')));
  } else if (folder.status === 'error') {
    const localized = folder.error
      ? describeError(state.language, folder.error.code, folder.error.detail)
      : tr('step3.errorTitle');
    content.push(callout('error', h('strong', { text: tr('step3.errorTitle') }), h('p', { text: localized }), folder.error?.detail ? h('p', { class: 'callout__detail', text: folder.error.detail }) : null));
  }

  if (notice) {
    content.push(callout(folder.notice === 'permission-denied' ? 'warning' : 'error', notice));
  }

  // Actions depend on the current status.
  const actions: HTMLElement[] = [];
  if (folder.status === 'checking') {
    // No actions while a check/init is running.
  } else if (folder.status === 'ready') {
    actions.push(
      button(tr('step3.change'), {
        variant: 'secondary',
        onClick: () => void chooseFolder(ctx),
      }),
    );
  } else if (folder.status === 'needs-permission') {
    actions.push(
      button(tr('step3.reconnect'), {
        variant: 'primary',
        onClick: () => void reconnectFolder(ctx),
      }),
      button(tr('step3.change'), {
        variant: 'secondary',
        onClick: () => void chooseFolder(ctx),
      }),
    );
  } else {
    actions.push(
      button(tr('step3.choose'), {
        variant: 'primary',
        onClick: () => void chooseFolder(ctx),
      }),
    );
  }

  if (FS_DOWNLOAD_FALLBACK_ENABLED && folder.status !== 'checking' && folder.status !== 'ready') {
    actions.push(
      button(tr('step3.fallbackButton'), {
        variant: 'ghost',
        onClick: () => void useDownloadFallback(ctx),
      }),
    );
  }

  content.push(h('div', { class: 'folder-actions' }, actions));

  if (FS_DOWNLOAD_FALLBACK_ENABLED) {
    content.push(callout('info', tr('step3.fallbackNote')));
  }

  content.push(
    h(
      'div',
      { class: 'folder-tree' },
      h('h3', { class: 'folder-tree__title', text: tr('step3.folderTreeTitle') }),
      h('pre', { class: 'folder-tree__pre', tabIndex: 0, text: FOLDER_TREE }),
    ),
  );

  content.push(
    stepFooter(
      button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(2) }),
      button(tr('common.next'), {
        variant: 'primary',
        disabled: folder.status !== 'ready',
        onClick: () => ctx.goTo(4),
      }),
    ),
  );

  root.append(...content);
}
