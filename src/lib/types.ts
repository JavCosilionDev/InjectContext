import type { PROVIDER, SCHEMA_VERSION } from './constants';

export type Language = 'es' | 'en';
export type ProviderId = typeof PROVIDER;
export type SchemaVersion = typeof SCHEMA_VERSION;

/** Only real DeepSeek roles are persisted. `summary` is a synthetic role used
 * later in the Phase 2 context text, never in messages.json. */
export type MessageRole = 'user' | 'assistant';
export type ContextRole = MessageRole | 'summary';

export interface Message {
  role: MessageRole;
  text: string;
  /** Milliseconds since epoch. DeepSeek's DOM rarely exposes timestamps; see
   * `src/content/deepseek/chat.ts` for the fallback strategy. */
  create_time: number;
}

export interface ChatHeader {
  /** Stable synthetic id: `dom:<16 hex chars>`. */
  id: string;
  title: string;
  /** Optional `YYYY-MM-DD` date when the DOM exposes one. */
  date?: string;
}

/** A chat as returned by the content script before it is saved to disk. */
export interface Chat {
  id: string;
  title: string;
  date?: string;
  messages: Message[];
}

export interface ChatMeta {
  id: string;
  title: string;
  date: string;
  messages: number;
  tokens_est: number;
  saved_at: string;
}

export interface RegistryChat {
  id: string;
  slug: string;
  title: string;
  date: string;
  messages: number;
  tokens_est: number;
}

export interface Registry {
  schema_version: SchemaVersion;
  provider: ProviderId;
  updated_at: string;
  chats: RegistryChat[];
}

export interface Profile {
  schema_version: SchemaVersion;
  language: Language;
  user: {
    name: string;
    preferences: string;
  };
}

export interface Settings {
  schema_version: SchemaVersion;
  active: boolean;
  provider: ProviderId;
  context_max_tokens: number;
  reserve_ratio: number;
}

export type FolderMode = 'directory' | 'downloads';

export type FolderPermission = 'granted' | 'prompt' | 'denied' | 'missing';
