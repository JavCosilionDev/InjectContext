import { describe, expect, it } from 'vitest';
import {
  DATA_FILES,
  DEFAULT_CONTEXT_MAX_TOKENS,
  DEFAULT_RESERVE_RATIO,
  PROVIDER,
  SCHEMA_VERSION,
} from '../src/lib/constants';
import { buildDiskReadme } from '../src/lib/readme';
import { toDateStamp } from '../src/lib/slug';
import type { Chat, Registry } from '../src/lib/types';
import {
  normalizeMessages,
  parseProfile,
  parseRegistry,
  parseSettings,
  readProfileIfExists,
  readRegistry,
  readSavedChatMessages,
  readSettings,
  saveChatToDirectory,
  scaffoldFolder,
  writeProfileLanguage,
  writeSettingsActive,
} from '../src/background/registry';
import { MemoryDirectoryHandle } from './helpers/memory-fs';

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
  messages: [{ role: 'user', text: 'Otro chat', create_time: 1_766_300_002_000 }],
};

function isAppErrorWithCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === code
  );
}

describe('validators', () => {
  it('parseProfile accepts valid profiles, normalizes user and keeps schema strict', () => {
    expect(
      parseProfile({ schema_version: 1, language: 'en', user: { name: 'Javier', preferences: 'x' } }),
    ).toEqual({
      schema_version: 1,
      language: 'en',
      user: { name: 'Javier', preferences: 'x' },
    });
    expect(parseProfile({ schema_version: 1, language: 'es' }).user).toEqual({
      name: '',
      preferences: '',
    });
    expect(() => parseProfile({ schema_version: 2, language: 'es' })).toThrow(/FILE_CORRUPT/);
    expect(() => parseProfile({ schema_version: 1, language: 'fr' })).toThrow(/FILE_CORRUPT/);
  });

  it('parseSettings enforces the defaults contract and canonical provider', () => {
    expect(
      parseSettings({
        schema_version: 1,
        active: true,
        provider: 'other',
        context_max_tokens: 64000,
        reserve_ratio: 0.3,
      }),
    ).toEqual({
      schema_version: 1,
      active: true,
      provider: PROVIDER,
      context_max_tokens: 64000,
      reserve_ratio: 0.3,
    });
    expect(() =>
      parseSettings({ schema_version: 1, active: 'yes', context_max_tokens: 1, reserve_ratio: 0 }),
    ).toThrow(/FILE_CORRUPT/);
    expect(() =>
      parseSettings({ schema_version: 1, active: true, context_max_tokens: 0, reserve_ratio: 0 }),
    ).toThrow(/FILE_CORRUPT/);
    expect(() =>
      parseSettings({ schema_version: 1, active: true, context_max_tokens: 1, reserve_ratio: 1 }),
    ).toThrow(/FILE_CORRUPT/);
  });

  it('parseRegistry rejects corrupt entries, unsafe slugs and duplicates', () => {
    const validEntry = {
      id: 'dom:aaaaaaaaaaaaaaaa',
      slug: '2026-12-21_hola',
      title: 'Hola',
      date: '2026-12-21',
      messages: 2,
      tokens_est: 10,
    };
    const registry = {
      schema_version: 1,
      provider: PROVIDER,
      updated_at: '2026-12-21T10:00:00.000Z',
      chats: [validEntry],
    };
    expect(parseRegistry(registry).chats).toHaveLength(1);
    expect(() => parseRegistry({ ...registry, schema_version: 2 })).toThrow(/REGISTRY_CORRUPT/);
    expect(() => parseRegistry({ ...registry, chats: {} })).toThrow(/REGISTRY_CORRUPT/);
    expect(() =>
      parseRegistry({ ...registry, chats: [validEntry, { ...validEntry }] }),
    ).toThrow(/duplicated id/);
    expect(() =>
      parseRegistry({
        ...registry,
        chats: [validEntry, { ...validEntry, id: 'dom:cccccccccccccccc' }],
      }),
    ).toThrow(/duplicated slug/);
    expect(() =>
      parseRegistry({ ...registry, chats: [{ ...validEntry, slug: '../escape' }] }),
    ).toThrow(/slug is invalid/);
    expect(() =>
      parseRegistry({ ...registry, chats: [{ ...validEntry, date: '2026-02-30' }] }),
    ).toThrow(/date is invalid/);
    expect(() =>
      parseRegistry({ ...registry, chats: [{ ...validEntry, tokens_est: -1 }] }),
    ).toThrow(/tokens_est is invalid/);
  });
});

describe('scaffoldFolder', () => {
  it('creates the complete on-disk contract for a fresh folder', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    const before = Date.now();
    const result = await scaffoldFolder(dir.asHandle(), 'es');

    expect(result.folderName).toBe('injectcontext-data');
    expect(dir.dirs.has('chats')).toBe(true);
    expect(dir.dirs.has('backups')).toBe(true);
    expect(dir.readText([DATA_FILES.readme])).toBe(buildDiskReadme('es'));
    expect(dir.readJson([DATA_FILES.profile])).toEqual({
      schema_version: SCHEMA_VERSION,
      language: 'es',
      user: { name: '', preferences: '' },
    });
    expect(dir.readJson([DATA_FILES.settings])).toEqual({
      schema_version: SCHEMA_VERSION,
      active: false,
      provider: PROVIDER,
      context_max_tokens: DEFAULT_CONTEXT_MAX_TOKENS,
      reserve_ratio: DEFAULT_RESERVE_RATIO,
    });
    const registry = dir.readJson([DATA_FILES.registry]) as Registry;
    expect(registry.schema_version).toBe(SCHEMA_VERSION);
    expect(registry.provider).toBe(PROVIDER);
    expect(registry.chats).toEqual([]);
    expect(Date.parse(registry.updated_at)).toBeGreaterThanOrEqual(before);

    // registry.json is written through registry.tmp.json, verified and removed.
    const ops = dir.operations;
    const tmpWrite = ops.indexOf('write:injectcontext-data/registry.tmp.json');
    const finalWrite = ops.indexOf('write:injectcontext-data/registry.json');
    const tmpRemove = ops.indexOf('remove:injectcontext-data/registry.tmp.json');
    expect(tmpWrite).toBeGreaterThanOrEqual(0);
    expect(finalWrite).toBeGreaterThan(tmpWrite);
    expect(tmpRemove).toBeGreaterThan(finalWrite);
    expect(dir.files.has('registry.tmp.json')).toBe(false);
  });

  it('preserves existing user data, settings and registry entries', async () => {
    const dir = new MemoryDirectoryHandle('existing');
    const existingChat = {
      id: 'dom:aaaaaaaaaaaaaaaa',
      slug: '2026-12-20_viejo',
      title: 'Viejo',
      date: '2026-12-20',
      messages: 4,
      tokens_est: 50,
    };
    dir.seedFile(
      DATA_FILES.profile,
      JSON.stringify({
        schema_version: 1,
        language: 'en',
        user: { name: 'Javier', preferences: 'respuestas breves' },
      }),
    );
    dir.seedFile(
      DATA_FILES.settings,
      JSON.stringify({
        schema_version: 1,
        active: true,
        provider: PROVIDER,
        context_max_tokens: 32000,
        reserve_ratio: 0.5,
      }),
    );
    dir.seedFile(
      DATA_FILES.registry,
      JSON.stringify({
        schema_version: 1,
        provider: PROVIDER,
        updated_at: '2026-12-20T00:00:00.000Z',
        chats: [existingChat],
      }),
    );

    const result = await scaffoldFolder(dir.asHandle(), 'es');
    expect(result.profile).toEqual({
      schema_version: 1,
      language: 'es',
      user: { name: 'Javier', preferences: 'respuestas breves' },
    });
    expect(result.settings.active).toBe(true);
    expect(result.settings.context_max_tokens).toBe(32000);
    expect(result.settings.reserve_ratio).toBe(0.5);
    expect(result.registry.chats).toEqual([existingChat]);
    expect(dir.readJson([DATA_FILES.registry])).toMatchObject({ chats: [existingChat] });
    expect(dir.readText([DATA_FILES.readme])).toBe(buildDiskReadme('es'));
    expect(dir.files.has('profile.tmp.json')).toBe(false);
    expect(dir.files.has('settings.tmp.json')).toBe(false);
  });

  it('aborts without touching files when registry.json is corrupt', async () => {
    const dir = new MemoryDirectoryHandle('broken');
    dir.seedFile(DATA_FILES.registry, '{ "schema_version": 1, "chats": [ oops');
    const original = dir.readText([DATA_FILES.registry]);

    await expect(scaffoldFolder(dir.asHandle(), 'es')).rejects.toSatisfy((error: unknown) =>
      isAppErrorWithCode(error, 'REGISTRY_CORRUPT'),
    );
    expect(dir.readText([DATA_FILES.registry])).toBe(original);
    expect(dir.dirs.has('chats')).toBe(false);
    expect(dir.files.has(DATA_FILES.profile)).toBe(false);
  });
});

describe('saveChatToDirectory', () => {
  async function scaffolded(): Promise<MemoryDirectoryHandle> {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');
    return dir;
  }

  it('writes messages/meta, updates registry and leaves no temp files', async () => {
    const dir = await scaffolded();
    const saved = await saveChatToDirectory(dir.asHandle(), CHAT_A);

    expect(saved.slug).toBe('2026-12-21_mi-chat-de-prueba');
    expect(saved.tokens_est).toBeGreaterThan(0);
    expect(saved.meta).toMatchObject({
      id: CHAT_A.id,
      title: CHAT_A.title,
      date: '2026-12-21',
      messages: 2,
      tokens_est: saved.tokens_est,
    });
    expect(Number.isNaN(Date.parse(saved.meta.saved_at))).toBe(false);

    const chatPath = [DATA_FILES.chatsDir, saved.slug];
    expect(dir.readJson([...chatPath, DATA_FILES.messages])).toEqual(CHAT_A.messages);
    expect(dir.readJson([...chatPath, DATA_FILES.meta])).toEqual(saved.meta);
    expect(dir.hasFile([...chatPath, 'messages.tmp.json'])).toBe(false);
    expect(dir.hasFile([...chatPath, 'meta.tmp.json'])).toBe(false);
    expect(dir.files.has(DATA_FILES.registryTmp)).toBe(false);

    const registry = dir.readJson([DATA_FILES.registry]) as Registry;
    expect(registry.chats).toEqual([
      {
        id: CHAT_A.id,
        slug: saved.slug,
        title: CHAT_A.title,
        date: '2026-12-21',
        messages: 2,
        tokens_est: saved.tokens_est,
      },
    ]);
    // The registry write went through registry.tmp.json after the chat files.
    const ops = dir.operations;
    const lastTmp = ops.lastIndexOf('write:injectcontext-data/registry.tmp.json');
    const lastRegistry = ops.lastIndexOf('write:injectcontext-data/registry.json');
    const lastRemove = ops.lastIndexOf('remove:injectcontext-data/registry.tmp.json');
    expect(lastTmp).toBeGreaterThan(-1);
    expect(lastRegistry).toBeGreaterThan(lastTmp);
    expect(lastRemove).toBeGreaterThan(lastRegistry);
  });

  it('derives the date from the earliest message when the chat has no date', async () => {
    const dir = await scaffolded();
    const chat: Chat = {
      id: 'dom:cccccccccccccccc',
      title: 'Sin fecha',
      messages: [{ role: 'user', text: 'Hola', create_time: new Date(2026, 4, 28, 12, 0).getTime() }],
    };
    const saved = await saveChatToDirectory(dir.asHandle(), chat);
    expect(saved.slug.startsWith(`${toDateStamp(chat.messages[0]!.create_time)}_sin-fecha`)).toBe(
      true,
    );
    expect(saved.meta.date).toBe('2026-05-28');
  });

  it('allocates -2, -3... for slug collisions between different chat ids', async () => {
    const dir = await scaffolded();
    const first = await saveChatToDirectory(dir.asHandle(), CHAT_A);
    const second = await saveChatToDirectory(dir.asHandle(), CHAT_B);
    expect(first.slug).toBe('2026-12-21_mi-chat-de-prueba');
    expect(second.slug).toBe('2026-12-21_mi-chat-de-prueba-2');

    const chatC: Chat = { ...CHAT_A, id: 'dom:cccccccccccccccc' };
    const third = await saveChatToDirectory(dir.asHandle(), chatC);
    expect(third.slug).toBe('2026-12-21_mi-chat-de-prueba-3');

    const registry = await readRegistry(dir.asHandle());
    expect(registry.chats.map((chat) => chat.slug)).toEqual([
      first.slug,
      second.slug,
      third.slug,
    ]);
  });

  it('avoids clobbering folders that exist on disk but are not in the registry', async () => {
    const dir = await scaffolded();
    const chatsDir = dir.dirs.get(DATA_FILES.chatsDir)!;
    chatsDir.seedDir('2026-12-21_mi-chat-de-prueba');

    const saved = await saveChatToDirectory(dir.asHandle(), CHAT_A);
    expect(saved.slug).toBe('2026-12-21_mi-chat-de-prueba-2');
  });

  it('updates an existing chat in place, keeping its slug and registry position', async () => {
    const dir = await scaffolded();
    const first = await saveChatToDirectory(dir.asHandle(), CHAT_A);
    await saveChatToDirectory(dir.asHandle(), CHAT_B);

    const updated: Chat = {
      ...CHAT_A,
      title: 'Título renombrado',
      messages: [
        ...CHAT_A.messages,
        { role: 'user', text: 'Tercera pregunta', create_time: 1_766_300_002_000 },
      ],
    };
    const second = await saveChatToDirectory(dir.asHandle(), updated);

    expect(second.slug).toBe(first.slug);
    expect(second.meta.title).toBe('Título renombrado');
    expect(second.meta.messages).toBe(3);
    expect(second.registry.chats).toHaveLength(2);
    expect(second.registry.chats[0]).toMatchObject({
      id: CHAT_A.id,
      slug: first.slug,
      title: 'Título renombrado',
      messages: 3,
    });
    expect(second.registry.chats[1]?.id).toBe(CHAT_B.id);
    expect(
      dir.readJson([DATA_FILES.chatsDir, first.slug, DATA_FILES.messages]),
    ).toEqual(updated.messages);
    expect(dir.dirs.get(DATA_FILES.chatsDir)?.dirs.size).toBe(2);
  });

  it('rejects invalid payloads and corrupt registries without overwriting anything', async () => {
    const dir = await scaffolded();
    await expect(
      saveChatToDirectory(dir.asHandle(), { ...CHAT_A, id: 'bad-id' }),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'BAD_REQUEST'));
    await expect(
      saveChatToDirectory(dir.asHandle(), { ...CHAT_A, messages: [] }),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'BAD_REQUEST'));
    await expect(
      saveChatToDirectory(dir.asHandle(), {
        ...CHAT_A,
        messages: [{ role: 'system' as never, text: 'ignorado', create_time: 1 }],
      }),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'BAD_REQUEST'));

    dir.seedFile(DATA_FILES.registry, 'not json');
    await expect(saveChatToDirectory(dir.asHandle(), CHAT_A)).rejects.toSatisfy(
      (error: unknown) => isAppErrorWithCode(error, 'REGISTRY_CORRUPT'),
    );
    expect(dir.readText([DATA_FILES.registry])).toBe('not json');
    expect(dir.dirs.get(DATA_FILES.chatsDir)?.dirs.size).toBe(0);
  });
});

describe('profile and settings helpers', () => {
  it('writeProfileLanguage keeps the user block and writeSettingsActive keeps limits', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');

    const profile = await writeProfileLanguage(dir.asHandle(), 'en');
    expect(profile).toEqual({
      schema_version: 1,
      language: 'en',
      user: { name: '', preferences: '' },
    });
    expect(await readProfileIfExists(dir.asHandle())).toEqual(profile);
    // Changing the language also refreshes README.md inside the folder.
    expect(dir.readText([DATA_FILES.readme])).toBe(buildDiskReadme('en'));

    const settings = await writeSettingsActive(dir.asHandle(), true);
    expect(settings).toEqual({
      schema_version: 1,
      active: true,
      provider: PROVIDER,
      context_max_tokens: DEFAULT_CONTEXT_MAX_TOKENS,
      reserve_ratio: DEFAULT_RESERVE_RATIO,
    });
    expect((await readSettings(dir.asHandle())).active).toBe(true);
    expect(dir.files.has('settings.tmp.json')).toBe(false);
  });

  it('returns null/defaults for absent files and throws on corrupt ones', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    expect(await readProfileIfExists(dir.asHandle())).toBeNull();
    expect((await readSettings(dir.asHandle())).active).toBe(false);
    expect((await readRegistry(dir.asHandle())).chats).toEqual([]);

    dir.seedFile(DATA_FILES.profile, '{ nope');
    await expect(readProfileIfExists(dir.asHandle())).rejects.toSatisfy((error: unknown) =>
      isAppErrorWithCode(error, 'FILE_CORRUPT'),
    );
  });
});

describe('readSavedChatMessages / normalizeMessages (Phase 2 HUD reads)', () => {
  it('reads the messages.json written by saveChatToDirectory', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');
    const saved = await saveChatToDirectory(dir.asHandle(), CHAT_A);

    const messages = await readSavedChatMessages(dir.asHandle(), saved.slug);
    expect(messages).toEqual(CHAT_A.messages);
  });

  it('normalizes valid entries and drops malformed ones', () => {
    expect(
      normalizeMessages([
        { role: 'user', text: 'Hola', create_time: 10.9 },
        { role: 'assistant', text: 'Respuesta', create_time: 20 },
        { role: 'system', text: 'descartado', create_time: 30 },
        { role: 'user', text: 42, create_time: 40 },
        { role: 'user', text: 'sin tiempo' },
        { role: 'user', text: 'tiempo inválido', create_time: Number.NaN },
        'texto suelto',
        null,
      ]),
    ).toEqual([
      { role: 'user', text: 'Hola', create_time: 10 },
      { role: 'assistant', text: 'Respuesta', create_time: 20 },
    ]);
    expect(normalizeMessages('not-an-array')).toEqual([]);
    expect(normalizeMessages(undefined)).toEqual([]);
  });

  it('maps missing folder, missing file, corrupt JSON and non-array payloads to CHAT_READ_FAILED', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');

    // Chat folder does not exist.
    await expect(readSavedChatMessages(dir.asHandle(), 'no-existe')).rejects.toSatisfy(
      (error: unknown) => isAppErrorWithCode(error, 'CHAT_READ_FAILED'),
    );

    const chatsDir = dir.dirs.get(DATA_FILES.chatsDir)!;
    const chatDir = chatsDir.seedDir('2026-12-21_sin-mensajes');
    // Folder exists but messages.json is missing.
    await expect(
      readSavedChatMessages(dir.asHandle(), '2026-12-21_sin-mensajes'),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'CHAT_READ_FAILED'));

    chatDir.seedFile(DATA_FILES.messages, '{ "role": "user", ');
    await expect(
      readSavedChatMessages(dir.asHandle(), '2026-12-21_sin-mensajes'),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'CHAT_READ_FAILED'));

    chatDir.seedFile(DATA_FILES.messages, JSON.stringify({ role: 'user', text: 'Hola' }));
    await expect(
      readSavedChatMessages(dir.asHandle(), '2026-12-21_sin-mensajes'),
    ).rejects.toSatisfy((error: unknown) => isAppErrorWithCode(error, 'CHAT_READ_FAILED'));
  });

  it('maps files without any valid message to CHAT_EMPTY and keeps valid ones', async () => {
    const dir = new MemoryDirectoryHandle('injectcontext-data');
    await scaffoldFolder(dir.asHandle(), 'es');
    const chatDir = dir.dirs.get(DATA_FILES.chatsDir)!.seedDir('2026-12-21_vacio');

    chatDir.seedFile(DATA_FILES.messages, '[]');
    await expect(readSavedChatMessages(dir.asHandle(), '2026-12-21_vacio')).rejects.toSatisfy(
      (error: unknown) => isAppErrorWithCode(error, 'CHAT_EMPTY'),
    );

    chatDir.seedFile(
      DATA_FILES.messages,
      JSON.stringify([{ role: 'system', text: 'no válido', create_time: 1 }]),
    );
    await expect(readSavedChatMessages(dir.asHandle(), '2026-12-21_vacio')).rejects.toSatisfy(
      (error: unknown) => isAppErrorWithCode(error, 'CHAT_EMPTY'),
    );

    chatDir.seedFile(
      DATA_FILES.messages,
      JSON.stringify([
        { role: 'user', text: 'Válido', create_time: 1 },
        { role: 'bogus', text: 'descartado', create_time: 2 },
      ]),
    );
    expect(await readSavedChatMessages(dir.asHandle(), '2026-12-21_vacio')).toEqual([
      { role: 'user', text: 'Válido', create_time: 1 },
    ]);
  });
});
