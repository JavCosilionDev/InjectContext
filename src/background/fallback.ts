import { browser } from 'wxt/browser';
import {
  DATA_FILES,
  PROVIDER,
  SCHEMA_VERSION,
  STORAGE_KEYS,
  createDefaultProfile,
  createDefaultSettings,
  createEmptyRegistry,
} from '../lib/constants';
import { AppError, errorMessage } from '../lib/errors';
import { DOWNLOAD_FALLBACK_ROOT, FS_DOWNLOAD_FALLBACK_ENABLED } from '../lib/flags';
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
import { serializeJson } from './fs';

/**
 * chrome.downloads fallback (disabled by default).
 *
 * Enable it with `FS_DOWNLOAD_FALLBACK_ENABLED = true` in `src/lib/flags.ts`
 * if `showDirectoryPicker()` cannot be used. Files are downloaded to
 * `Downloads/InjectContext/` using data URLs. Chrome extensions cannot read
 * arbitrary files back, so profile/settings/registry are mirrored in
 * `chrome.storage.local` and re-downloaded on every change.
 *
 * Known limitations (documented in the development README):
 * - empty folders (`chats/`, `backups/`) only appear after the first file;
 * - existing random chat folders cannot be detected for slug collisions, only
 *   ids/slugs present in the mirrored registry;
 * - very large chats may hit Chrome's data-URL size limits.
 */

interface DownloadMirror {
  profile: Profile;
  settings: Settings;
  registry: Registry;
  /**
   * Messages of saved chats keyed by chat id. Chrome cannot read back files
   * from Downloads, so this in-extension copy lets the HUD work in downloads
   * fallback mode. It lives in chrome.storage.local only (not on disk).
   */
  messages?: Record<string, Message[]>;
}

export function assertFallbackEnabled(): void {
  if (!FS_DOWNLOAD_FALLBACK_ENABLED) {
    throw new AppError('BAD_REQUEST', 'Download fallback is disabled (FS_DOWNLOAD_FALLBACK_ENABLED=false)');
  }
}

function downloadPath(relativePath: string): string {
  return `${DOWNLOAD_FALLBACK_ROOT}/${relativePath}`;
}

/** Downloads UTF-8 text through a data URL (works from a service worker). */
export async function downloadTextFile(
  relativePath: string,
  content: string,
  mimeType = 'text/plain',
): Promise<number> {
  assertFallbackEnabled();
  const url = `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
  try {
    return await browser.downloads.download({
      url,
      filename: downloadPath(relativePath),
      conflictAction: 'overwrite',
      saveAs: false,
    });
  } catch (error) {
    throw new AppError('DOWNLOAD_FAILED', errorMessage(error));
  }
}

function downloadJson(relativePath: string, value: unknown): Promise<number> {
  return downloadTextFile(relativePath, serializeJson(value), 'application/json');
}

async function readMirror(): Promise<DownloadMirror | null> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.downloadMirror);
  const value = stored[STORAGE_KEYS.downloadMirror] as Partial<DownloadMirror> | undefined;
  if (!value || typeof value !== 'object') return null;
  if (!value.profile || !value.settings || !value.registry) return null;
  return value as DownloadMirror;
}

async function writeMirror(mirror: DownloadMirror): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });
}

export async function getDownloadMirror(): Promise<DownloadMirror | null> {
  return readMirror();
}

export async function initDownloadMirror(
  language: Language,
): Promise<{ profile: Profile; settings: Settings; registry: Registry }> {
  assertFallbackEnabled();
  const existing = await readMirror();
  if (existing) {
    // Idempotent re-run: the mirror already holds the source of truth, so do
    // not re-download every base file again. Only refresh README/profile when
    // the wizard language changed.
    if (existing.profile.language !== language) {
      const profile: Profile = { ...existing.profile, language };
      await downloadJson(DATA_FILES.profile, profile);
      await downloadTextFile(DATA_FILES.readme, buildDiskReadme(language), 'text/markdown');
      const updated: DownloadMirror = { ...existing, profile };
      await writeMirror(updated);
      return updated;
    }
    return {
      profile: existing.profile,
      settings: existing.settings,
      registry: existing.registry,
    };
  }
  const profile = createDefaultProfile(language);
  const settings = createDefaultSettings();
  const registry = createEmptyRegistry();

  await downloadTextFile(DATA_FILES.readme, buildDiskReadme(language), 'text/markdown');
  await downloadJson(DATA_FILES.profile, profile);
  await downloadJson(DATA_FILES.settings, settings);
  await downloadJson(DATA_FILES.registry, registry);
  await writeMirror({ profile, settings, registry });
  return { profile, settings, registry };
}

export async function updateDownloadProfileLanguage(language: Language): Promise<Profile> {
  assertFallbackEnabled();
  const mirror = await readMirror();
  const previousLanguage = mirror?.profile.language;
  const profile: Profile = {
    schema_version: SCHEMA_VERSION,
    language,
    user: mirror?.profile.user ?? { name: '', preferences: '' },
  };
  await downloadJson(DATA_FILES.profile, profile);
  if (previousLanguage !== language) {
    await downloadTextFile(DATA_FILES.readme, buildDiskReadme(language), 'text/markdown');
  }
  if (mirror) {
    await writeMirror({ ...mirror, profile });
  }
  return profile;
}

function normalizeMessages(messages: unknown): Message[] {
  if (!Array.isArray(messages)) return [];
  const result: Message[] = [];
  for (const raw of messages) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<Message>;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.text !== 'string') continue;
    if (typeof item.create_time !== 'number' || !Number.isFinite(item.create_time)) continue;
    result.push({
      role: item.role,
      text: item.text,
      create_time: Math.floor(item.create_time),
    });
  }
  return result;
}

export async function saveChatToDownloads(
  chat: Chat,
): Promise<{ slug: string; tokens_est: number; meta: ChatMeta }> {
  assertFallbackEnabled();
  if (!chat || typeof chat.id !== 'string' || !chat.id.startsWith('dom:')) {
    throw new AppError('BAD_REQUEST', 'chat.id must start with "dom:"');
  }
  const messages = normalizeMessages(chat.messages);
  if (messages.length === 0) {
    throw new AppError('BAD_REQUEST', 'chat.messages has no valid messages');
  }
  const title = (typeof chat.title === 'string' ? chat.title.trim() : '') || 'Chat';
  const earliest = Math.min(...messages.map((message) => message.create_time));
  const date = isValidDateStamp(chat.date) ? chat.date : toDateStamp(earliest);
  const tokensEst = estimateChatTokens(messages);

  const mirror = (await readMirror()) ?? {
    profile: createDefaultProfile('es'),
    settings: createDefaultSettings(),
    registry: createEmptyRegistry(),
  };
  const registry = mirror.registry;
  const existingIndex = registry.chats.findIndex((entry) => entry.id === chat.id);
  const existing = existingIndex >= 0 ? registry.chats[existingIndex] : undefined;
  const usedSlugs = new Set(
    registry.chats.filter((entry) => entry.id !== chat.id).map((entry) => entry.slug),
  );
  const slug = existing?.slug ?? nextAvailableSlug(date, title, usedSlugs);

  const meta: ChatMeta = {
    id: chat.id,
    title,
    date,
    messages: messages.length,
    tokens_est: tokensEst,
    saved_at: new Date().toISOString(),
  };
  const relativeDir = `${DATA_FILES.chatsDir}/${slug}`;
  await downloadJson(`${relativeDir}/${DATA_FILES.messages}`, messages);
  await downloadJson(`${relativeDir}/${DATA_FILES.meta}`, meta);

  const entry: RegistryChat = {
    id: chat.id,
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
  await downloadJson(DATA_FILES.registry, updatedRegistry);
  await writeMirror({
    ...mirror,
    registry: updatedRegistry,
    messages: { ...(mirror.messages ?? {}), [chat.id]: messages },
  });
  return { slug, tokens_est: tokensEst, meta };
}

/** Messages mirrored in chrome.storage.local for downloads fallback mode. */
export async function getDownloadChatMessages(id: string): Promise<Message[] | null> {
  const mirror = await readMirror();
  const raw = mirror?.messages?.[id];
  if (!raw) return null;
  return normalizeMessages(raw);
}

export async function setDownloadsActive(active: boolean): Promise<Settings> {
  assertFallbackEnabled();
  const mirror = (await readMirror()) ?? {
    profile: createDefaultProfile('es'),
    settings: createDefaultSettings(),
    registry: createEmptyRegistry(),
  };
  const settings: Settings = { ...mirror.settings, active };
  await downloadJson(DATA_FILES.settings, settings);
  await writeMirror({ ...mirror, settings });
  return settings;
}
