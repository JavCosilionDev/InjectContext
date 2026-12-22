import type { Language, Profile, Registry, Settings } from './types';

/** The only provider supported by v0.1.0. */
export const PROVIDER = 'chat.deepseek.com' as const;
export const PROVIDER_URL = 'https://chat.deepseek.com/';

export const EXTENSION_VERSION = '0.1.0';
export const SCHEMA_VERSION = 1 as const;

export const DEFAULT_CONTEXT_MAX_TOKENS = 64_000;
export const DEFAULT_RESERVE_RATIO = 0.3;

/** Folder layout inside the directory chosen by the user. */
export const DATA_FILES = {
  readme: 'README.md',
  profile: 'profile.json',
  settings: 'settings.json',
  registry: 'registry.json',
  registryTmp: 'registry.tmp.json',
  chatsDir: 'chats',
  backupsDir: 'backups',
  meta: 'meta.json',
  messages: 'messages.json',
} as const;

/** IndexedDB database used by the extension origin (wizard, popup and SW). */
export const HANDLE_DB_NAME = 'injectcontext';
export const HANDLE_DB_VERSION = 1;
export const HANDLE_STORE_NAME = 'handles';
export const HANDLE_STORE_KEY = 'dirHandle';

/** chrome.storage.local keys. */
export const STORAGE_KEYS = {
  preferredLanguage: 'preferredLanguage',
  cachedState: 'cachedState',
  fsMode: 'fsMode',
  downloadMirror: 'downloadMirror',
  /** Per-saved-chat counter used for the "<title> - n" context name. */
  contextLoadCounts: 'contextLoadCounts',
} as const;

/** Supported languages, used by the wizard language step. */
export const LANGUAGES: readonly Language[] = ['es', 'en'];

export function createDefaultProfile(language: Language): Profile {
  return {
    schema_version: SCHEMA_VERSION,
    language,
    user: { name: '', preferences: '' },
  };
}

export function createDefaultSettings(): Settings {
  return {
    schema_version: SCHEMA_VERSION,
    active: false,
    provider: PROVIDER,
    context_max_tokens: DEFAULT_CONTEXT_MAX_TOKENS,
    reserve_ratio: DEFAULT_RESERVE_RATIO,
  };
}

export function createEmptyRegistry(now = new Date()): Registry {
  return {
    schema_version: SCHEMA_VERSION,
    provider: PROVIDER,
    updated_at: now.toISOString(),
    chats: [],
  };
}
