import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetScanStateForTests,
  buildChatId,
  extractChatTitle,
  handleScanHeadersRequest,
  lookupChatTarget,
  resolveChatTarget,
  scanSidebar,
} from '../src/content/deepseek/sidebar';

function setSidebar(html: string, className = 'sidebar ds-scroll-area'): HTMLElement {
  const sidebar = document.createElement('aside');
  sidebar.className = className;
  sidebar.innerHTML = html;
  document.body.append(sidebar);
  return sidebar;
}

beforeEach(() => {
  document.body.innerHTML = '';
  __resetScanStateForTests();
});

afterEach(() => {
  document.body.innerHTML = '';
  __resetScanStateForTests();
});

describe('buildChatId', () => {
  it('hashes the DeepSeek session UUID when the href exposes one', async () => {
    const a = await buildChatId('Título A', { href: '/a/chat/s/ABCDEF12-3456-7890-abcd-ef1234567890' });
    const b = await buildChatId('Otro título', { href: '/a/chat/s/abcdef12-3456-7890-abcd-ef1234567890' });
    const c = await buildChatId('Título A', { href: '/a/chat/s/different-session' });
    expect(a).toMatch(/^dom:[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('is deterministic and independent of the title when a session id exists', async () => {
    const seed = 'deepseek:session:session-xyz';
    const expected = await buildChatId('cualquier cosa', { href: `/a/chat/s/session-xyz` });
    const { stableHash } = await import('../src/lib/hash');
    expect(expected).toBe(`dom:${await stableHash(seed, 16)}`);
  });

  it('falls back to a normalized title + date hash when there is no session id', async () => {
    const a = await buildChatId('  Mi   Chat  ', { date: '2026-12-21' });
    const b = await buildChatId('mi chat', { date: '2026-12-21' });
    const c = await buildChatId('mi chat', { date: '2026-12-22' });
    expect(a).toMatch(/^dom:[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('extractChatTitle', () => {
  it('prefers a non-generic title attribute', () => {
    const link = document.createElement('a');
    link.setAttribute('title', 'Proyecto   secreto');
    link.textContent = 'otra cosa';
    expect(extractChatTitle(link)).toBe('Proyecto secreto');
  });

  it('skips generic menu labels and falls back to a session-based name', () => {
    const link = document.createElement('a');
    link.setAttribute('aria-label', 'More');
    link.textContent = 'Delete';
    expect(extractChatTitle(link, 'abcdef12-3456')).toBe('Chat abcdef12');
    expect(extractChatTitle(document.createElement('a'))).toBe('Chat chat');
  });

  it('uses an accessible aria-label when there is no title attribute', () => {
    const link = document.createElement('a');
    link.setAttribute('aria-label', 'Notas de la reunión');
    expect(extractChatTitle(link)).toBe('Notas de la reunión');
  });
});

describe('scanSidebar / handleScanHeadersRequest', () => {
  it('lists mounted chat links in order with ids, titles and optional dates', async () => {
    setSidebar(`
      <a href="/a/chat/s/u1" title="Primer chat" data-date="2026-12-20">Primer chat</a>
      <a href="/a/chat/s/u2" aria-label="Segundo chat">Segundo chat</a>
      <a href="/a/chat/s/u1" title="Duplicado">Duplicado</a>
      <a href="/settings">Ajustes</a>
      <a href="/a/chat/s/u3" title="Tercer chat">Tercer chat</a>
    `);

    const response = await scanSidebar({ reset: true, limit: 100 });
    expect(response.ok).toBe(true);
    if (!response.ok) return;
    expect(response.requestId).toBe('internal');
    expect(response.headers.map((header) => header.title)).toEqual([
      'Primer chat',
      'Segundo chat',
      'Tercer chat',
    ]);
    expect(response.headers[0]?.date).toBe('2026-12-20');
    expect(response.headers[1]?.date).toBeUndefined();
    expect(response.headers[0]?.id).toBe(
      await buildChatId('Primer chat', { href: '/a/chat/s/u1', date: '2026-12-20' }),
    );
    expect(response.scanned).toBe(3);
    expect(response.hasMore).toBe(false);
    expect(response.capReached).toBe(false);
  });

  it('keeps requestId from the incoming message and caches targets for reading', async () => {
    setSidebar(`
      <a href="/a/chat/s/session-one" title="Uno">Uno</a>
      <a href="/a/chat/s/session-two" title="Dos">Dos</a>
    `);
    const response = await handleScanHeadersRequest({
      type: 'SCAN_HEADERS_REQUEST',
      requestId: 'req-123',
      reset: true,
      limit: 100,
    });
    expect(response.requestId).toBe('req-123');
    expect(response.ok).toBe(true);
    if (!response.ok) return;

    const target = lookupChatTarget(response.headers[0]!.id);
    expect(target?.title).toBe('Uno');
    expect(target?.sessionId).toBe('session-one');
    expect(target?.href).toBe('https://chat.deepseek.com/a/chat/s/session-one');

    __resetScanStateForTests();
    const resolved = await resolveChatTarget(response.headers[1]!.id);
    expect(resolved?.title).toBe('Dos');
  });

  it('returns NO_CHATS when no links or expand controls exist', async () => {
    document.body.innerHTML = '<div>vacío</div>';
    const response = await scanSidebar({ reset: true });
    expect(response.ok).toBe(false);
    if (response.ok) return;
    expect(response.error.code).toBe('NO_CHATS');
  });

  it('expands a collapsed sidebar and then lists its chats', async () => {
    const toggle = document.createElement('button');
    toggle.setAttribute('aria-label', 'Toggle sidebar');
    toggle.addEventListener('click', () => {
      const sidebar = document.createElement('aside');
      sidebar.innerHTML = '<a href="/a/chat/s/late" title="Chat tardío">Chat tardío</a>';
      document.body.append(sidebar);
    });
    document.body.append(toggle);

    const response = await scanSidebar({ reset: true });
    expect(response.ok).toBe(true);
    if (!response.ok) return;
    expect(response.headers.map((header) => header.title)).toEqual(['Chat tardío']);
  });

  it('shares one in-flight scan between duplicate requests (retry after timeout)', async () => {
    setSidebar('<a href="/a/chat/s/u1" title="Uno">Uno</a>');
    const first = handleScanHeadersRequest({
      type: 'SCAN_HEADERS_REQUEST',
      requestId: 'first',
      reset: true,
      limit: 100,
    });
    const second = handleScanHeadersRequest({
      type: 'SCAN_HEADERS_REQUEST',
      requestId: 'second',
      reset: true,
      limit: 100,
    });
    const [a, b] = await Promise.all([first, second]);
    expect(a.requestId).toBe('first');
    expect(b.requestId).toBe('second');
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(b.headers).toEqual(a.headers);
  });
});
