import type { PROVIDER } from '../lib/constants';
import type {
  Chat,
  ChatHeader,
  ChatMeta,
  FolderMode,
  FolderPermission,
  Language,
  Message,
  Profile,
  Registry,
  Settings,
} from '../lib/types';

/**
 * Typed message contracts shared by the wizard, popup, background service
 * worker and content script.
 *
 * Every request has a unique `requestId`; every response echoes it so callers
 * can correlate replies. Responses are discriminated by `ok`.
 */

export const SCAN_TIMEOUT_MS = 15_000;
export const READ_TIMEOUT_MS = 30_000;
export const MESSAGE_RETRIES = 1;

/** Error codes are translated to user-facing text with `src/lib/i18n.ts`. */
export type ErrorCode =
  | 'CONTENT_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNSUPPORTED_PAGE'
  | 'LOGIN_REQUIRED'
  | 'SIDEBAR_NOT_FOUND'
  | 'NO_CHATS'
  | 'CHAT_NOT_FOUND'
  | 'CHAT_NOT_READABLE'
  | 'CHAT_EMPTY'
  | 'NAVIGATION_FAILED'
  | 'FOLDER_NOT_SELECTED'
  | 'FOLDER_PERMISSION_DENIED'
  | 'FOLDER_PERMISSION_PROMPT'
  | 'FOLDER_NOT_FOUND'
  | 'REGISTRY_CORRUPT'
  | 'FILE_CORRUPT'
  | 'FOLDER_INIT_FAILED'
  | 'SAVE_FAILED'
  | 'DOWNLOAD_FAILED'
  | 'BAD_REQUEST'
  | 'BACKGROUND_TIMEOUT'
  | 'INTERNAL_ERROR';

export interface ErrorPayload {
  code: ErrorCode;
  /** Technical detail for logs; not shown unless the UI chooses to. */
  detail?: string;
}

export interface RequestBase {
  requestId: string;
}

export interface ResponseBase extends RequestBase {
  ok: boolean;
}

// ---------------------------------------------------------------------------
// Wizard / popup -> background
// ---------------------------------------------------------------------------

/** popup -> background: opens the wizard in a new tab. */
export interface WizardStartRequest extends RequestBase {
  type: 'WIZARD_START';
}

export interface WizardStartResponse extends ResponseBase {
  type: 'WIZARD_START_RESPONSE';
  tabId?: number;
  error?: ErrorPayload;
}

/** popup -> background: current extension state. */
export interface GetStateRequest extends RequestBase {
  type: 'GET_STATE';
}

export interface GetStateResponse extends ResponseBase {
  type: 'GET_STATE_RESPONSE';
  active: boolean;
  provider: typeof PROVIDER;
  registryCount: number;
  language: Language;
  hasFolder: boolean;
  folderName?: string;
  folderMode: FolderMode;
  folderPermission: FolderPermission;
  error?: ErrorPayload;
}

/** wizard -> background: stores the selected language and updates profile.json
 * when a folder is already connected. */
export interface SetProfileRequest extends RequestBase {
  type: 'SET_PROFILE';
  language: Language;
}

export interface SetProfileResponse extends ResponseBase {
  type: 'SET_PROFILE_RESPONSE';
  language: Language;
  persistedToFolder: boolean;
  error?: ErrorPayload;
}

/** wizard -> background: checks whether a remembered folder handle is usable. */
export interface GetFolderStatusRequest extends RequestBase {
  type: 'GET_FOLDER_STATUS';
}

export interface GetFolderStatusResponse extends ResponseBase {
  type: 'GET_FOLDER_STATUS_RESPONSE';
  exists: boolean;
  folderName?: string;
  permission: FolderPermission;
  mode: FolderMode;
  error?: ErrorPayload;
}

/** wizard -> background: the wizard already stored the picked handle in
 * IndexedDB under the shared `dirHandle` key. The background verifies it,
 * creates the folder structure and returns the existing files. */
export interface InitFolderRequest extends RequestBase {
  type: 'INIT_FOLDER';
  language: Language;
  /** Defaults to `directory` (File System Access). `downloads` is only valid
   * when the fallback flag is enabled. */
  mode?: FolderMode;
}

export interface InitFolderResponse extends ResponseBase {
  type: 'INIT_FOLDER_RESPONSE';
  folderName?: string;
  profile?: Profile;
  settings?: Settings;
  registry?: Registry;
  error?: ErrorPayload;
}

/** wizard -> background -> content: list chat headers from the sidebar. */
export interface ScanHeadersRequest extends RequestBase {
  type: 'SCAN_HEADERS_REQUEST';
  /** `true` starts a new scan from the top; `false` continues it. */
  reset?: boolean;
  /** Maximum number of headers to return in this batch. */
  limit?: number;
}

export type ScanHeadersResponse =
  | (ResponseBase & {
      type: 'SCAN_HEADERS_RESPONSE';
      ok: true;
      headers: ChatHeader[];
      hasMore: boolean;
      scanned: number;
      capReached: boolean;
    })
  | (ResponseBase & {
      type: 'SCAN_HEADERS_RESPONSE';
      ok: false;
      error: ErrorPayload;
    });

/** wizard -> background -> content: read one full chat. */
export interface ReadChatRequest extends RequestBase {
  type: 'READ_CHAT_REQUEST';
  id: string;
}

export type ReadChatResponse =
  | (ResponseBase & {
      type: 'READ_CHAT_RESPONSE';
      ok: true;
      id: string;
      title: string;
      date?: string;
      messages: Message[];
    })
  | (ResponseBase & {
      type: 'READ_CHAT_RESPONSE';
      ok: false;
      error: ErrorPayload;
    });

/** wizard -> background: persist one chat and update registry.json. */
export interface SaveChatRequest extends RequestBase {
  type: 'SAVE_CHAT_REQUEST';
  chat: Chat;
}

export type SaveChatResponse =
  | (ResponseBase & {
      type: 'SAVE_CHAT_RESPONSE';
      ok: true;
      slug: string;
      tokens_est: number;
      meta: ChatMeta;
    })
  | (ResponseBase & {
      type: 'SAVE_CHAT_RESPONSE';
      ok: false;
      error: ErrorPayload;
    });

/** wizard -> background: persist `settings.active` and update the badge. */
export interface SetActiveRequest extends RequestBase {
  type: 'SET_ACTIVE';
  active: boolean;
}

export type SetActiveResponse =
  | (ResponseBase & {
      type: 'SET_ACTIVE_RESPONSE';
      ok: true;
      active: boolean;
    })
  | (ResponseBase & {
      type: 'SET_ACTIVE_RESPONSE';
      ok: false;
      active: boolean;
      error: ErrorPayload;
    });

export type BackgroundRequest =
  | WizardStartRequest
  | GetStateRequest
  | SetProfileRequest
  | GetFolderStatusRequest
  | InitFolderRequest
  | ScanHeadersRequest
  | ReadChatRequest
  | SaveChatRequest
  | SetActiveRequest;

export type BackgroundResponse =
  | WizardStartResponse
  | GetStateResponse
  | SetProfileResponse
  | GetFolderStatusResponse
  | InitFolderResponse
  | ScanHeadersResponse
  | ReadChatResponse
  | SaveChatResponse
  | SetActiveResponse;

/** Messages the background forwards to the DeepSeek content script. */
export type ContentRequest = ScanHeadersRequest | ReadChatRequest;
export type ContentResponse = ScanHeadersResponse | ReadChatResponse;

export type BackgroundRequestType = BackgroundRequest['type'];
export type BackgroundResponseType = BackgroundResponse['type'];

/** Creates a reasonably unique id for correlating messages. */
export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const BACKGROUND_REQUEST_TYPES = new Set<string>([
  'WIZARD_START',
  'GET_STATE',
  'SET_PROFILE',
  'GET_FOLDER_STATUS',
  'INIT_FOLDER',
  'SCAN_HEADERS_REQUEST',
  'READ_CHAT_REQUEST',
  'SAVE_CHAT_REQUEST',
  'SET_ACTIVE',
]);

export function isBackgroundRequest(value: unknown): value is BackgroundRequest {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { type?: unknown; requestId?: unknown };
  return (
    typeof candidate.type === 'string' &&
    BACKGROUND_REQUEST_TYPES.has(candidate.type) &&
    typeof candidate.requestId === 'string'
  );
}

export function isContentRequest(value: unknown): value is ContentRequest {
  if (!isBackgroundRequest(value)) return false;
  return (
    value.type === 'SCAN_HEADERS_REQUEST' || value.type === 'READ_CHAT_REQUEST'
  );
}

/** Narrowing helpers used by the wizard. */
export function isResponseOf<T extends BackgroundResponse['type']>(
  response: BackgroundResponse | undefined,
  type: T,
): response is Extract<BackgroundResponse, { type: T }> {
  return !!response && response.type === type;
}

export function errorPayload(code: ErrorCode, detail?: string): ErrorPayload {
  return detail === undefined ? { code } : { code, detail };
}
