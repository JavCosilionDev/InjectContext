import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DATA_FILES, STORAGE_KEYS } from '../src/lib/constants';
import type { Chat, FolderPermission } from '../src/lib/types';
import type { GetRegistryRequest, GetChatMessagesRequest } from '../src/messages/contracts';
import { MemoryDirectoryHandle } from './helpers/memory-fs';

// Enable the downloads fallback (otherwise disabled) and mock the File System
// Access handle/permission layer so both folder modes can be exercised in
// happy-dom without IndexedDB.
vi.mock('../src/lib/flags', () => ({
  FS_DOWNLOAD_FALLBACK_ENABLED: true,
  DOWNLOAD_FALLBACK_ROOT: 'InjectContext',
}));

const fsMock = vi.hoisted(() => ({
  handle: null as FileSystemDirectoryHandle | null,
  permission: 'granted' as FolderPermission,
}));

vi.mock('../src/background/fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/background/fs')>();
  const { AppError } = await import('../src/lib/errors');
  return {
    ...actual,
    getDirectoryHandle: vi.fn(async () => fsMock.handle),
    requireDirectoryHandle: vi.fn(async () => {
      if (!fsMock.handle) throw new AppError('FOLDER_NOT_SELECTED');
      return fsMock.handle;
    }),
    queryHandlePermission: vi.fn(async () => fsMock.permission),
  };
});

const { handleGetChatMessages, handleGetRegistry } = await import(
  '../src/background/index'
);
const { initDownloadMirror, saveChatToDownloads, setDownloadsActive } = await import(
  '../src/background/fallback'
);
const { scaffoldFolder, saveChatToDirectory, writeSettingsActive } = await import(
  '../src/background/registry'
);

const CHAT_A: Chat = {
  id: 'dom:aaaaaaaaaaaaaaaa',
  title: 'Mi chat de prueba',
  date: '2026-12-21',
  messages: [
    { role: 'user', text: 'Hola', create_time: 1_766_300_000_000 },
    { role: 'assistant', text: 'Respuesta', create_time: 1_766_300_001_000 },
  ],
};

const CHAT_B: Chat = {
  id: 'dom:bbbbbbbbbbbbbbbb',
  title: 'Otro chat',
  date: '2026-12-20',
  messages: [{ role: 'user', text: 'Otro', create_time: 1_766_300_002_000 }],
};

function registryRequest(id = 'req-1'): GetRegistryRequest {
  return { type: 'GET_REGISTRY', requestId: id };
}

function messagesRequest(id: string, requestId = 'req-2'): GetChatMessagesRequest {
  return { type: 'GET_CHAT_MESSAGES', requestId, id };
}

function errorCode(response: Awaited<ReturnType<typeof handleGetChatMessages>>): string | undefined {
  return response.ok ? undefined : response.error.code;
}

let downloads: Array<{ filename: string; url: string }> = [];

beforeEach(async () => {
  downloads = [];
  fsMock.handle = null;
  fsMock.permission = 'granted';
  (fakeBrowser as unknown as { downloads: unknown }).downloads = {
    download: vi.fn(async (options: { filename: string; url: string }) => {
      downloads.push(options);
      return downloads.length;
    }),
  };
  await fakeBrowser.storage.local.clear();
});

describe('handleGetRegistry — downloads mode', () => {
  async function useDownloadsMode(): Promise<void> {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.fsMode]: 'downloads',
      [STORAGE_KEYS.preferredLanguage]: 'es',
    });
  }

  it('returns safe defaults plus FOLDER_NOT_SELECTED when no mirror exists', async () => {
    await useDownloadsMode();
    const response = await handleGetRegistry(registryRequest());
    expect(response).toMatchObject({
      type: 'GET_REGISTRY_RESPONSE',
      requestId: 'req-1',
      ok: false,
      active: false,
      language: 'es',
      context_max_tokens: 64_000,
      reserve_ratio: 0.3,
      chats: [],
      folderMode: 'downloads',
      error: { code: 'FOLDER_NOT_SELECTED' },
    });
  });

  it('reads active, language, token settings and chats from the mirror', async () => {
    await useDownloadsMode();
    await initDownloadMirror('en');
    await setDownloadsActive(true);
    await saveChatToDownloads(CHAT_A);
    await saveChatToDownloads(CHAT_B);

    // Customize the token settings in the mirrored settings.json.
    const stored = await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror);
    const mirror = stored[STORAGE_KEYS.downloadMirror] as {
      settings: Record<string, unknown>;
    };
    mirror.settings.context_max_tokens = 32_000;
    mirror.settings.reserve_ratio = 0.5;
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });

    const response = await handleGetRegistry(registryRequest());
    expect(response.ok).toBe(true);
    expect(response.error).toBeUndefined();
    expect(response.active).toBe(true);
    expect(response.language).toBe('en');
    expect(response.context_max_tokens).toBe(32_000);
    expect(response.reserve_ratio).toBe(0.5);
    expect(response.folderMode).toBe('downloads');
    expect(response.chats.map((chat) => chat.id)).toEqual([CHAT_A.id, CHAT_B.id]);
    expect(response.chats[0]).toMatchObject({ title: CHAT_A.title, messages: 2 });
    expect(response.chats[0]?.tokens_est).toBeGreaterThan(0);
  });

  it('reports REGISTRY_CORRUPT while still exposing active and token settings', async () => {
    await useDownloadsMode();
    await initDownloadMirror('es');
    await setDownloadsActive(true);
    const stored = await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror);
    const mirror = stored[STORAGE_KEYS.downloadMirror] as { registry: unknown };
    mirror.registry = { schema_version: 1, chats: 'not-an-array' };
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });

    const response = await handleGetRegistry(registryRequest());
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe('REGISTRY_CORRUPT');
    expect(response.active).toBe(true);
    expect(response.chats).toEqual([]);
    expect(response.context_max_tokens).toBe(64_000);
    expect(response.reserve_ratio).toBe(0.3);
  });
});

describe('handleGetChatMessages — downloads mode', () => {
  beforeEach(async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.fsMode]: 'downloads',
      [STORAGE_KEYS.preferredLanguage]: 'es',
    });
    await initDownloadMirror('es');
    await saveChatToDownloads(CHAT_A);
  });

  it('returns the mirrored messages of a registered chat', async () => {
    const response = await handleGetChatMessages(messagesRequest(CHAT_A.id, 'req-msg'));
    expect(response).toMatchObject({
      type: 'GET_CHAT_MESSAGES_RESPONSE',
      requestId: 'req-msg',
      ok: true,
      id: CHAT_A.id,
      title: CHAT_A.title,
      date: CHAT_A.date,
      messages: CHAT_A.messages,
    });
  });

  it('maps unknown, empty and invalid ids to stable error codes', async () => {
    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_B.id)))).toBe(
      'CHAT_NOT_FOUND',
    );
    expect(errorCode(await handleGetChatMessages(messagesRequest('   ')))).toBe(
      'BAD_REQUEST',
    );

    const stored = await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror);
    const mirror = stored[STORAGE_KEYS.downloadMirror] as {
      messages: Record<string, unknown>;
    };
    mirror.messages[CHAT_A.id] = [];
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });
    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_A.id)))).toBe(
      'CHAT_EMPTY',
    );

    delete mirror.messages[CHAT_A.id];
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });
    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_A.id)))).toBe(
      'CHAT_EMPTY',
    );
  });
});

describe('handleGetRegistry / handleGetChatMessages — directory mode', () => {
  beforeEach(async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.fsMode]: 'directory',
      [STORAGE_KEYS.preferredLanguage]: 'es',
    });
  });

  it('returns safe defaults when no folder handle is stored', async () => {
    fsMock.handle = null;
    const response = await handleGetRegistry(registryRequest());
    expect(response).toMatchObject({
      ok: false,
      active: false,
      language: 'es',
      chats: [],
      folderMode: 'directory',
      context_max_tokens: 64_000,
      reserve_ratio: 0.3,
      error: { code: 'FOLDER_NOT_SELECTED' },
    });
    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_A.id)))).toBe(
      'FOLDER_NOT_SELECTED',
    );
  });

  it('reports a pending permission without reading the folder', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    fsMock.handle = dir.asHandle();
    fsMock.permission = 'prompt';

    const response = await handleGetRegistry(registryRequest());
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe('FOLDER_PERMISSION_PROMPT');
    expect(response.folderName).toBe('injectcontext-data');
    expect(response.chats).toEqual([]);
    expect(response.active).toBe(false);
  });

  it('reads settings, language, registry and messages from the folder', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');
    const saved = await saveChatToDirectory(dir.asHandle(), CHAT_A);
    const settings = dir.readJson([DATA_FILES.settings]) as Record<string, unknown>;
    dir.seedFile(
      DATA_FILES.settings,
      JSON.stringify({ ...settings, context_max_tokens: 32_000, reserve_ratio: 0.5 }),
    );
    dir.seedFile(
      DATA_FILES.profile,
      JSON.stringify({
        schema_version: 1,
        language: 'en',
        user: { name: 'Javier', preferences: '' },
      }),
    );
    await writeSettingsActive(dir.asHandle(), true);
    fsMock.handle = dir.asHandle();
    fsMock.permission = 'granted';

    const registry = await handleGetRegistry(registryRequest());
    expect(registry.ok).toBe(true);
    expect(registry.error).toBeUndefined();
    expect(registry.active).toBe(true);
    expect(registry.language).toBe('en');
    expect(registry.context_max_tokens).toBe(32_000);
    expect(registry.reserve_ratio).toBe(0.5);
    expect(registry.folderName).toBe('injectcontext-data');
    expect(registry.folderMode).toBe('directory');
    expect(registry.chats).toHaveLength(1);
    expect(registry.chats[0]).toMatchObject({
      id: CHAT_A.id,
      slug: saved.slug,
      title: CHAT_A.title,
    });

    const messages = await handleGetChatMessages(messagesRequest(CHAT_A.id, 'req-m'));
    expect(messages).toMatchObject({
      ok: true,
      requestId: 'req-m',
      id: CHAT_A.id,
      title: CHAT_A.title,
      date: CHAT_A.date,
      messages: CHAT_A.messages,
    });

    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_B.id)))).toBe(
      'CHAT_NOT_FOUND',
    );

    // Removing messages.json of a registered chat surfaces CHAT_READ_FAILED.
    const chatDir = dir.dirs.get(DATA_FILES.chatsDir)!.dirs.get(saved.slug)!;
    chatDir.files.delete(DATA_FILES.messages);
    expect(errorCode(await handleGetChatMessages(messagesRequest(CHAT_A.id)))).toBe(
      'CHAT_READ_FAILED',
    );
  });

  it('reports REGISTRY_CORRUPT while keeping active and token settings readable', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');
    await writeSettingsActive(dir.asHandle(), true);
    dir.seedFile(DATA_FILES.registry, '{ "schema_version": 1, "chats": [ oops');
    fsMock.handle = dir.asHandle();
    fsMock.permission = 'granted';

    const response = await handleGetRegistry(registryRequest());
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe('REGISTRY_CORRUPT');
    expect(response.active).toBe(true);
    expect(response.chats).toEqual([]);
    expect(response.context_max_tokens).toBe(64_000);
    expect(response.reserve_ratio).toBe(0.3);
  });
});
