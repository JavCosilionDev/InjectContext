import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { STORAGE_KEYS } from '../src/lib/constants';
import type { Chat, Registry } from '../src/lib/types';

// Simulate a developer enabling the fallback flag in src/lib/flags.ts.
vi.mock('../src/lib/flags', () => ({
  FS_DOWNLOAD_FALLBACK_ENABLED: true,
  DOWNLOAD_FALLBACK_ROOT: 'InjectContext',
}));

const {
  assertFallbackEnabled,
  downloadTextFile,
  getDownloadChatMessages,
  getDownloadMirror,
  initDownloadMirror,
  saveChatToDownloads,
  setDownloadsActive,
  updateDownloadProfileLanguage,
} = await import('../src/background/fallback');

interface DownloadCall {
  url: string;
  filename: string;
  conflictAction?: string;
  saveAs?: boolean;
}

let downloads: DownloadCall[] = [];

function decodeFile(call: DownloadCall): string {
  const comma = call.url.indexOf(',');
  return decodeURIComponent(call.url.slice(comma + 1));
}

function downloadJson(call: DownloadCall): unknown {
  return JSON.parse(decodeFile(call));
}

function filesDownloaded(): string[] {
  return downloads.map((call) => call.filename);
}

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
  title: 'Mi chat de prueba',
  date: '2026-12-21',
  messages: [{ role: 'user', text: 'Otro', create_time: 1_766_300_002_000 }],
};

beforeEach(async () => {
  downloads = [];
  (fakeBrowser as unknown as { downloads: unknown }).downloads = {
    download: vi.fn(async (options: DownloadCall) => {
      downloads.push(options);
      return downloads.length;
    }),
  };
  await fakeBrowser.storage.local.clear();
});

describe('download fallback (flag enabled)', () => {
  it('accepts fallback operations when the flag is on', () => {
    expect(() => assertFallbackEnabled()).not.toThrow();
  });

  it('downloads UTF-8 text as a data URL with the InjectContext prefix', async () => {
    const id = await downloadTextFile('carpeta/archivo.txt', 'Hola ñandú');
    expect(id).toBe(1);
    expect(downloads[0]?.filename).toBe('InjectContext/carpeta/archivo.txt');
    expect(downloads[0]?.url.startsWith('data:text/plain;charset=utf-8,')).toBe(true);
    expect(decodeFile(downloads[0]!)).toBe('Hola ñandú');
    expect(downloads[0]?.conflictAction).toBe('overwrite');
  });

  it('initializes the base files once and only refreshes README/profile on language change', async () => {
    const first = await initDownloadMirror('es');
    expect(filesDownloaded()).toEqual([
      'InjectContext/README.md',
      'InjectContext/profile.json',
      'InjectContext/settings.json',
      'InjectContext/registry.json',
    ]);
    expect(first.profile.language).toBe('es');
    expect(first.settings).toMatchObject({
      active: false,
      provider: 'chat.deepseek.com',
      context_max_tokens: 64000,
      reserve_ratio: 0.3,
    });
    expect(first.registry.chats).toEqual([]);
    expect(downloadJson(downloads[1]!)).toEqual(first.profile);
    expect(downloadJson(downloads[2]!)).toEqual(first.settings);
    expect(downloadJson(downloads[3]!)).toEqual(first.registry);
    expect((await getDownloadMirror())?.profile.language).toBe('es');

    // Idempotent re-run in the same language: nothing is downloaded again.
    downloads = [];
    await initDownloadMirror('es');
    expect(downloads).toHaveLength(0);

    // Language change: only profile.json and README.md are refreshed.
    await initDownloadMirror('en');
    expect(filesDownloaded()).toEqual(['InjectContext/profile.json', 'InjectContext/README.md']);
    expect((await getDownloadMirror())?.profile.language).toBe('en');
  });

  it('saves chats as JSON downloads, updates the registry and mirrors it locally', async () => {
    await initDownloadMirror('es');
    downloads = [];

    const saved = await saveChatToDownloads(CHAT_A);
    expect(saved.slug).toBe('2026-12-21_mi-chat-de-prueba');
    expect(saved.tokens_est).toBeGreaterThan(0);
    expect(filesDownloaded()).toEqual([
      'InjectContext/chats/2026-12-21_mi-chat-de-prueba/messages.json',
      'InjectContext/chats/2026-12-21_mi-chat-de-prueba/meta.json',
      'InjectContext/registry.json',
    ]);
    expect(downloadJson(downloads[0]!)).toEqual(CHAT_A.messages);
    expect(downloadJson(downloads[1]!)).toEqual(saved.meta);
    const registry = downloadJson(downloads[2]!) as Registry;
    expect(registry.chats).toHaveLength(1);
    expect(registry.chats[0]).toMatchObject({
      id: CHAT_A.id,
      slug: saved.slug,
      title: CHAT_A.title,
      date: '2026-12-21',
      messages: 2,
      tokens_est: saved.tokens_est,
    });

    const mirror = await getDownloadMirror();
    expect(mirror?.registry).toEqual(registry);
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror)).toHaveProperty(
      STORAGE_KEYS.downloadMirror,
    );

    // Re-saving the same id reuses its slug; a new id with the same title gets -2.
    downloads = [];
    const again = await saveChatToDownloads({ ...CHAT_A, title: 'Renombrado' });
    expect(again.slug).toBe(saved.slug);
    const second = await saveChatToDownloads(CHAT_B);
    expect(second.slug).toBe('2026-12-21_mi-chat-de-prueba-2');
    const registryAfter = (await getDownloadMirror())?.registry as Registry;
    expect(registryAfter.chats).toHaveLength(2);
    expect(registryAfter.chats[0]?.title).toBe('Renombrado');
    expect(registryAfter.chats[1]?.slug).toBe(second.slug);
  });

  it('persists settings.active and profile language through downloads + mirror', async () => {
    await initDownloadMirror('es');
    downloads = [];

    const settings = await setDownloadsActive(true);
    expect(settings.active).toBe(true);
    expect(filesDownloaded()).toEqual(['InjectContext/settings.json']);
    expect(downloadJson(downloads[0]!)).toEqual(settings);
    expect((await getDownloadMirror())?.settings.active).toBe(true);

    downloads = [];
    const profile = await updateDownloadProfileLanguage('en');
    expect(profile.language).toBe('en');
    expect(filesDownloaded()).toEqual(['InjectContext/profile.json', 'InjectContext/README.md']);
    expect((await getDownloadMirror())?.profile.language).toBe('en');

    // Same language again: only profile.json is re-downloaded.
    downloads = [];
    await updateDownloadProfileLanguage('en');
    expect(filesDownloaded()).toEqual(['InjectContext/profile.json']);
  });

  it('rejects invalid chat payloads', async () => {
    await initDownloadMirror('es');
    await expect(
      saveChatToDownloads({ ...CHAT_A, id: 'not-dom' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(saveChatToDownloads({ ...CHAT_A, messages: [] })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('mirrors messages in storage (not on disk) so the HUD can read them in downloads mode', async () => {
    await initDownloadMirror('es');
    downloads = [];

    const savedA = await saveChatToDownloads(CHAT_A);
    const savedB = await saveChatToDownloads(CHAT_B);
    const savedA2 = await saveChatToDownloads({
      ...CHAT_A,
      messages: [
        ...CHAT_A.messages,
        { role: 'user', text: 'Tercera', create_time: 1_766_300_002_000 },
      ],
    });
    expect(savedA2.slug).toBe(savedA.slug);

    // On disk, messages.json is still the plain messages array (schema v1).
    const messagesDownloads = downloads.filter((call) =>
      call.filename.endsWith('/messages.json'),
    );
    expect(messagesDownloads).toHaveLength(3);
    expect(downloadJson(messagesDownloads[2]!)).toHaveLength(3);

    // In chrome.storage.local the mirror keeps the messages per chat id.
    expect(await getDownloadChatMessages(CHAT_A.id)).toHaveLength(3);
    expect(await getDownloadChatMessages(CHAT_B.id)).toEqual(CHAT_B.messages);
    expect(await getDownloadChatMessages(savedB.slug)).toBeNull();
    expect(await getDownloadChatMessages('dom:no-existe')).toBeNull();
    const stored = await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror);
    const mirror = stored[STORAGE_KEYS.downloadMirror] as {
      messages?: Record<string, unknown>;
      registry: Registry;
    };
    expect(Object.keys(mirror.messages ?? {}).sort()).toEqual([CHAT_A.id, CHAT_B.id].sort());
    expect(mirror.registry.chats).toHaveLength(2);
  });

  it('returns null when messages are absent or the mirror does not exist', async () => {
    expect(await getDownloadChatMessages(CHAT_A.id)).toBeNull();
    await initDownloadMirror('es');
    expect(await getDownloadChatMessages(CHAT_A.id)).toBeNull();

    // A corrupt mirrored entry is sanitized by normalizeMessages.
    await saveChatToDownloads(CHAT_A);
    const stored = await fakeBrowser.storage.local.get(STORAGE_KEYS.downloadMirror);
    const mirror = stored[STORAGE_KEYS.downloadMirror] as {
      messages: Record<string, unknown>;
      [key: string]: unknown;
    };
    mirror.messages[CHAT_A.id] = [
      { role: 'user', text: 'Válido', create_time: 5 },
      { role: 'system', text: 'descartado', create_time: 6 },
    ];
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.downloadMirror]: mirror });
    expect(await getDownloadChatMessages(CHAT_A.id)).toEqual([
      { role: 'user', text: 'Válido', create_time: 5 },
    ]);
  });
});
