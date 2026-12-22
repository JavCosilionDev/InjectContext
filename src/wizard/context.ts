import type { MessageKey } from '../lib/i18n';
import type {
  ChatHeader,
  FolderMode,
  FolderPermission,
  Language,
} from '../lib/types';
import type { ErrorPayload } from '../messages/contracts';

export const TOTAL_STEPS = 6;

export interface FolderState {
  status: 'idle' | 'checking' | 'ready' | 'needs-permission' | 'missing' | 'error';
  name?: string;
  mode: FolderMode;
  permission: FolderPermission;
  notice?: 'cancelled' | 'permission-denied' | 'unsupported' | 'verify-failed';
  error?: ErrorPayload;
}

export interface ScanState {
  status: 'idle' | 'scanning' | 'loading-more' | 'ready' | 'error';
  headers: ChatHeader[];
  selected: Set<string>;
  filter: string;
  hasMore: boolean;
  capReached: boolean;
  error?: ErrorPayload;
}

export interface SaveResultEntry {
  id: string;
  title: string;
  ok: boolean;
  slug?: string;
  tokens_est?: number;
  error?: ErrorPayload;
}

export interface SaveState {
  status: 'idle' | 'running' | 'done' | 'cancelled';
  results: SaveResultEntry[];
  /** Number of chats fully processed (saved or failed). */
  processed: number;
  total: number;
  currentTitle?: string;
  phase?: 'reading' | 'saving';
  cancelRequested: boolean;
  savedCount: number;
  errorCount: number;
  totalTokens: number;
  /** Set when writing fails because the folder needs to be reconnected. */
  folderError?: ErrorPayload;
}

export interface WizardState {
  step: number;
  language: Language;
  active: boolean;
  folder: FolderState;
  /** Total chats in registry.json (from init/state). */
  registryCount: number;
  registryIds: Set<string>;
  scan: ScanState;
  save: SaveState;
  profileError?: string;
  activationError?: ErrorPayload;
}

export function createInitialSaveState(): SaveState {
  return {
    status: 'idle',
    results: [],
    processed: 0,
    total: 0,
    cancelRequested: false,
    savedCount: 0,
    errorCount: 0,
    totalTokens: 0,
  };
}

export interface WizardContext {
  state: WizardState;
  /** Translate with the current wizard language. */
  tr: (key: MessageKey, params?: Record<string, string | number>) => string;
  /** Re-renders the whole wizard (header + step). */
  rerender: () => void;
  /** Re-renders only if the wizard is still on `step`. */
  rerenderIfStep: (step: number) => void;
  /** Navigates to a step and re-renders. */
  goTo: (step: number) => void;
}

export function createInitialState(language: Language): WizardState {
  return {
    step: 1,
    language,
    active: false,
    folder: {
      status: 'idle',
      mode: 'directory',
      permission: 'missing',
    },
    registryCount: 0,
    registryIds: new Set(),
    scan: {
      status: 'idle',
      headers: [],
      selected: new Set(),
      filter: '',
      hasMore: false,
      capReached: false,
    },
    save: createInitialSaveState(),
  };
}
