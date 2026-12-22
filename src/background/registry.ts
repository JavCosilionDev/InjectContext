import {
  DATA_FILES,
  PROVIDER,
  SCHEMA_VERSION,
  createDefaultProfile,
  createDefaultSettings,
  createEmptyRegistry,
} from '../lib/constants';
import { AppError, isNotFoundError } from '../lib/errors';
import { isLanguage } from '../lib/i18n';
import { buildDiskReadme } from '../lib/readme';
import { isValidDateStamp, nextAvailableSlug, toDateStamp } from '../lib/slug';
import { estimateChatTokens } from '../lib/tokens';
import type {
  Chat,
  ChatMeta,
  Language,
  Message,
  Profile,
  Registry,
  RegistryChat,
  Settings,
} from '../lib/types';
import {
  directoryExists,
  ensureDirectory,
  parseJsonText,
  readTextFile,
  writeJsonFile,
  writeTextFile,
} from './fs';

/**
 * Domain layer for the on-disk contract: profile.json, settings.json,
 * registry.json, chats/<slug>/meta.json and messages.json.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Validates and normalizes profile.json. Extra custom fields are preserved. */
export function parseProfile(raw: unknown, fileLabel = 'profile.json'): Profile {
  if (!isRecord(raw) || raw.schema_version !== SCHEMA_VERSION) {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: schema_version must be ${SCHEMA_VERSION}`);
  }
  if (!isLanguage(raw.language)) {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: language must be "es" or "en"`);
  }
  const rawUser = isRecord(raw.user) ? raw.user : {};
  if (rawUser.name !== undefined && typeof rawUser.name !== 'string') {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: user.name must be a string`);
  }
  if (rawUser.preferences !== undefined && typeof rawUser.preferences !== 'string') {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: user.preferences must be a string`);
  }
  return {
    schema_version: SCHEMA_VERSION,
    language: raw.language,
    user: {
      name: typeof rawUser.name === 'string' ? rawUser.name : '',
      preferences: typeof rawUser.preferences === 'string' ? rawUser.preferences : '',
    },
  };
}

/** Validates and normalizes settings.json. */
export function parseSettings(raw: unknown, fileLabel = 'settings.json'): Settings {
  if (!isRecord(raw) || raw.schema_version !== SCHEMA_VERSION) {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: schema_version must be ${SCHEMA_VERSION}`);
  }
  if (typeof raw.active !== 'boolean') {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: active must be a boolean`);
  }
  if (!isFiniteNumber(raw.context_max_tokens) || raw.context_max_tokens <= 0) {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: context_max_tokens must be a positive number`);
  }
  if (
    !isFiniteNumber(raw.reserve_ratio) ||
    raw.reserve_ratio < 0 ||
    raw.reserve_ratio >= 1
  ) {
    throw new AppError('FILE_CORRUPT', `${fileLabel}: reserve_ratio must be in [0, 1)`);
  }
  return {
    schema_version: SCHEMA_VERSION,
    active: raw.active,
    // v0.1.0 only supports DeepSeek: always write the canonical provider.
    provider: PROVIDER,
    context_max_tokens: Math.floor(raw.context_max_tokens),
    reserve_ratio: raw.reserve_ratio,
  };
}

function isSafeSlug(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 80 &&
    !value.includes('/') &&
    !value.includes('\\') &&
    value !== '.' &&
    value !== '..' &&
    /^[a-z0-9][a-z0-9._-]*$/.test(value)
  );
}

function parseRegistryChat(raw: unknown, index: number): RegistryChat {
  if (!isRecord(raw)) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}] is not an object`);
  }
  const { id, slug, title, date, messages, tokens_est } = raw;
  if (typeof id !== 'string' || id.length === 0) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].id is invalid`);
  }
  if (typeof slug !== 'string' || !isSafeSlug(slug)) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].slug is invalid`);
  }
  if (typeof title !== 'string') {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].title is invalid`);
  }
  if (!isValidDateStamp(date)) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].date is invalid`);
  }
  if (!isFiniteNumber(messages) || messages < 0) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].messages is invalid`);
  }
  if (!isFiniteNumber(tokens_est) || tokens_est < 0) {
    throw new AppError('REGISTRY_CORRUPT', `registry.json: chats[${index}].tokens_est is invalid`);
  }
  return {
    id,
    slug,
    title,
    date,
    messages: Math.floor(messages),
    tokens_est: Math.floor(tokens_est),
  };
}

/** Validates registry.json. Never overwrites a corrupt registry silently. */
export function parseRegistry(raw: unknown, fileLabel = 'registry.json'): Registry {
  if (!isRecord(raw) || raw.schema_version !== SCHEMA_VERSION) {
    throw new AppError('REGISTRY_CORRUPT', `${fileLabel}: schema_version must be ${SCHEMA_VERSION}`);
  }
  if (!Array.isArray(raw.chats)) {
    throw new AppError('REGISTRY_CORRUPT', `${fileLabel}: chats must be an array`);
  }
  const chats = raw.chats.map((entry, index) => parseRegistryChat(entry, index));
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const chat of chats) {
    if (ids.has(chat.id)) {
      throw new AppError('REGISTRY_CORRUPT', `${fileLabel}: duplicated id ${chat.id}`);
    }
    if (slugs.has(chat.slug)) {
      throw new AppError('REGISTRY_CORRUPT', `${fileLabel}: duplicated slug ${chat.slug}`);
    }
    ids.add(chat.id);
    slugs.add(chat.slug);
  }
  return {
    schema_version: SCHEMA_VERSION,
    provider: PROVIDER,
    updated_at:
      typeof raw.updated_at === 'string' && raw.updated_at
        ? raw.updated_at
        : new Date().toISOString(),
    chats,
  };
}

async function readOptionalText(
  dir: FileSystemDirectoryHandle,
  name: string,
): Promise<string | undefined> {
  return readTextFile(dir, name);
}

/** Reads profile.json if it exists; returns `null` when absent. */
export async function readProfileIfExists(
  dir: FileSystemDirectoryHandle,
): Promise<Profile | null> {
  const text = await readOptionalText(dir, DATA_FILES.profile);
  if (text === undefined) return null;
  return parseProfile(parseJsonText(text, DATA_FILES.profile));
}

/** Reads settings.json, returning defaults when the file does not exist yet. */
export async function readSettings(
  dir: FileSystemDirectoryHandle,
): Promise<Settings> {
  const text = await readOptionalText(dir, DATA_FILES.settings);
  if (text === undefined) return createDefaultSettings();
  return parseSettings(parseJsonText(text, DATA_FILES.settings));
}

/** Validates registry.json, returning an empty registry only when the file is absent. */
export async function readRegistry(
  dir: FileSystemDirectoryHandle,
): Promise<Registry> {
  const text = await readOptionalText(dir, DATA_FILES.registry);
  if (text === undefined) return createEmptyRegistry();
  return parseRegistry(parseJsonText(text, DATA_FILES.registry, 'REGISTRY_CORRUPT'));
}

/**
 * Reads `chats/<slug>/messages.json` (read-only, used by the Phase 2 HUD).
 * Missing/corrupt files map to `CHAT_READ_FAILED` / `CHAT_EMPTY`.
 */
export async function readSavedChatMessages(
  dir: FileSystemDirectoryHandle,
  slug: string,
): Promise<Message[]> {
  let chatsDir: FileSystemDirectoryHandle;
  let chatDir: FileSystemDirectoryHandle;
  try {
    chatsDir = await dir.getDirectoryHandle(DATA_FILES.chatsDir);
    chatDir = await chatsDir.getDirectoryHandle(slug);
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new AppError('CHAT_READ_FAILED', `Chat folder "${slug}" not found`);
    }
    throw error;
  }
  const text = await readTextFile(chatDir, DATA_FILES.messages);
  if (text === undefined) {
    throw new AppError('CHAT_READ_FAILED', `chats/${slug}/${DATA_FILES.messages} not found`);
  }
  const raw = parseJsonText(text, DATA_FILES.messages, 'CHAT_READ_FAILED');
  if (!Array.isArray(raw)) {
    throw new AppError('CHAT_READ_FAILED', 'messages.json must be an array');
  }
  const messages = normalizeMessages(raw);
  if (messages.length === 0) {
    throw new AppError('CHAT_EMPTY', 'messages.json has no valid messages');
  }
  return messages;
}

/** Writes registry.json through registry.tmp.json (see `writeJsonFile`). */
export async function writeRegistry(
  dir: FileSystemDirectoryHandle,
  registry: Registry,
): Promise<void> {
  await writeJsonFile(dir, DATA_FILES.registry, registry, {
    tempName: DATA_FILES.registryTmp,
  });
}

export interface ScaffoldResult {
  folderName: string;
  profile: Profile;
  settings: Settings;
  registry: Registry;
}

/**
 * Creates chats/, backups/, README.md, profile.json, settings.json and
 * registry.json. Existing files are validated and preserved:
 * - profile: user name/preferences are kept, language is set to the wizard's.
 * - settings: active flag and token limits are kept (active stays false only
 *   on a brand-new folder).
 * - registry: existing chats are kept.
 */
export async function scaffoldFolder(
  dir: FileSystemDirectoryHandle,
  language: Language,
): Promise<ScaffoldResult> {
  // 1. Read and validate before writing anything, so a corrupt registry aborts
  //    the operation without touching existing files.
  const [profileText, settingsText, registryText] = await Promise.all([
    readOptionalText(dir, DATA_FILES.profile),
    readOptionalText(dir, DATA_FILES.settings),
    readOptionalText(dir, DATA_FILES.registry),
  ]);

  const existingProfile =
    profileText === undefined
      ? null
      : parseProfile(parseJsonText(profileText, DATA_FILES.profile));
  const settings =
    settingsText === undefined
      ? createDefaultSettings()
      : parseSettings(parseJsonText(settingsText, DATA_FILES.settings));
  const registry =
    registryText === undefined
      ? createEmptyRegistry()
      : parseRegistry(parseJsonText(registryText, DATA_FILES.registry, 'REGISTRY_CORRUPT'));

  const profile: Profile = {
    schema_version: SCHEMA_VERSION,
    language,
    user: existingProfile?.user ?? { ...createDefaultProfile(language).user },
  };

  // 2. Create directories and write files.
  await ensureDirectory(dir, DATA_FILES.chatsDir);
  await ensureDirectory(dir, DATA_FILES.backupsDir);
  await writeJsonFile(dir, DATA_FILES.profile, profile);
  await writeJsonFile(dir, DATA_FILES.settings, settings);
  await writeRegistry(dir, registry);
  await writeTextFile(dir, DATA_FILES.readme, buildDiskReadme(language));

  return { folderName: dir.name, profile, settings, registry };
}

/**
 * Updates profile.language, keeping the rest of profile.json intact, and
 * regenerates README.md so the copy inside the user's folder follows the
 * language picked in step 2.
 */
export async function writeProfileLanguage(
  dir: FileSystemDirectoryHandle,
  language: Language,
): Promise<Profile> {
  const existing = await readProfileIfExists(dir);
  const profile: Profile = {
    schema_version: SCHEMA_VERSION,
    language,
    user: existing?.user ?? { name: '', preferences: '' },
  };
  await writeJsonFile(dir, DATA_FILES.profile, profile);
  await writeTextFile(dir, DATA_FILES.readme, buildDiskReadme(language));
  return profile;
}

/** Persists settings.active and returns the updated settings. */
export async function writeSettingsActive(
  dir: FileSystemDirectoryHandle,
  active: boolean,
): Promise<Settings> {
  const current = await readSettings(dir);
  const settings: Settings = { ...current, active };
  await writeJsonFile(dir, DATA_FILES.settings, settings);
  return settings;
}

export interface SavedChatInfo {
  slug: string;
  tokens_est: number;
  meta: ChatMeta;
  registry: Registry;
}

export function normalizeMessages(messages: unknown): Message[] {
  if (!Array.isArray(messages)) return [];
  const result: Message[] = [];
  for (const raw of messages) {
    if (!isRecord(raw)) continue;
    if (raw.role !== 'user' && raw.role !== 'assistant') continue;
    if (typeof raw.text !== 'string') continue;
    if (!isFiniteNumber(raw.create_time)) continue;
    result.push({
      role: raw.role,
      text: raw.text,
      create_time: Math.floor(raw.create_time),
    });
  }
  return result;
}

/**
 * Saves one chat:
 * 1. Validates and normalizes the payload.
 * 2. Reuses the existing slug when the id is already registered; otherwise
 *    allocates the first free `<date>_<title>` slug (checking both registry and
 *    disk for collisions).
 * 3. Writes messages.json and meta.json.
 * 4. Updates registry.json through registry.tmp.json.
 */
export async function saveChatToDirectory(
  dir: FileSystemDirectoryHandle,
  chat: Chat,
): Promise<SavedChatInfo> {
  if (!isRecord(chat)) throw new AppError('BAD_REQUEST', 'chat must be an object');
  const id = typeof chat.id === 'string' ? chat.id.trim() : '';
  if (!id.startsWith('dom:')) throw new AppError('BAD_REQUEST', 'chat.id must start with "dom:"');

  const title =
    (typeof chat.title === 'string' ? chat.title.replace(/\s+/g, ' ').trim() : '') ||
    'Chat';
  const messages = normalizeMessages(chat.messages);
  if (messages.length === 0) {
    throw new AppError('BAD_REQUEST', 'chat.messages has no valid messages');
  }

  const earliest = Math.min(...messages.map((message) => message.create_time));
  const date = isValidDateStamp(chat.date) ? chat.date : toDateStamp(earliest);
  const tokensEst = estimateChatTokens(messages);

  const registry = await readRegistry(dir);
  const existingIndex = registry.chats.findIndex((entry) => entry.id === id);
  const existing = existingIndex >= 0 ? registry.chats[existingIndex] : undefined;
  const chatsDir = await ensureDirectory(dir, DATA_FILES.chatsDir);

  const usedSlugs = new Set(
    registry.chats.filter((entry) => entry.id !== id).map((entry) => entry.slug),
  );

  let slug: string;
  if (existing) {
    // Updating a known chat keeps its original folder, even if the title changed.
    slug = existing.slug;
  } else {
    slug = nextAvailableSlug(date, title, usedSlugs);
    // Also avoid clobbering folders that exist on disk but not in the registry.
    while (await directoryExists(chatsDir, slug)) {
      usedSlugs.add(slug);
      slug = nextAvailableSlug(date, title, usedSlugs);
    }
  }

  const chatDir = await chatsDir.getDirectoryHandle(slug, { create: true });
  const savedAt = new Date().toISOString();
  const meta: ChatMeta = {
    id,
    title,
    date,
    messages: messages.length,
    tokens_est: tokensEst,
    saved_at: savedAt,
  };

  await writeJsonFile(chatDir, DATA_FILES.messages, messages);
  await writeJsonFile(chatDir, DATA_FILES.meta, meta);

  const entry: RegistryChat = {
    id,
    slug,
    title,
    date,
    messages: messages.length,
    tokens_est: tokensEst,
  };
  const chats =
    existingIndex >= 0
      ? registry.chats.map((item, index) => (index === existingIndex ? entry : item))
      : [...registry.chats, entry];

  const updatedRegistry: Registry = {
    schema_version: SCHEMA_VERSION,
    provider: PROVIDER,
    updated_at: new Date().toISOString(),
    chats,
  };
  await writeRegistry(dir, updatedRegistry);

  return { slug, tokens_est: tokensEst, meta, registry: updatedRegistry };
}
