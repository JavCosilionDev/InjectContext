import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetChatDetectionForTests,
  detectChatReady,
  getCurrentChatId,
  onChatReady,
  type ChatReadyInfo,
} from '../src/content/deepseek/chat-detection';
import { buildChatId } from '../src/content/deepseek/sidebar';
import { stableHash, stableHashSync } from '../src/lib/hash';

const SESSION_A = '11111111-1111-4111-8111-111111111111';
const SESSION_B = '22222222-2222-4222-8222-222222222222';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await sleep(15);
  }
  throw new Error('Timed out waiting for condition');
}

function mountNewChatDom(): void {
  document.body.innerHTML = `
    <main>
      <div class="ds-virtual-list-items" id="transcript"></div>
      <textarea class="ds-scroll-area" id="composer"></textarea>
    </main>
  `;
}

function setRoute(path: string): void {
  window.history.replaceState({}, '', path);
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
  window.sessionStorage.clear();
});

afterEach(() => {
  __resetChatDetectionForTests();
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

describe('stable hash', () => {
  it('sync SHA-256 matches Web Crypto for short and long UTF-8 input', async () => {
    for (const input of ['', 'abc', 'deepseek:session:' + SESSION_A, 'ñandú 🚀 '.repeat(40)]) {
      expect(stableHashSync(input)).toBe(await stableHash(input));
      expect(stableHashSync(input, 8)).toHaveLength(8);
    }
  });
});

describe('getCurrentChatId', () => {
  it('returns null on new-chat routes', () => {
    expect(getCurrentChatId({ pathname: '/' })).toBeNull();
    expect(getCurrentChatId({ pathname: '/a/chat' })).toBeNull();
    expect(getCurrentChatId({ pathname: '/a/chat/' })).toBeNull();
  });

  it('matches the id created by the sidebar scanner for the same session', async () => {
    const expected = await buildChatId('Any title', { href: `/a/chat/s/${SESSION_A}` });
    expect(getCurrentChatId()).toBeNull();
    setRoute(`/a/chat/s/${SESSION_A}`);
    expect(getCurrentChatId()).toBe(expected);
    expect(getCurrentChatId()).toMatch(/^dom:[0-9a-f]{16}$/);
  });
});

describe('detectChatReady', () => {
  it('detects a ready new chat only when the transcript is empty and the composer exists', () => {
    setRoute('/');
    document.body.innerHTML = '<div class="ds-virtual-list-items"></div>';
    expect(detectChatReady()).toBeNull();
    mountNewChatDom();
    expect(detectChatReady()).toEqual({ kind: 'new', chatId: null });
    document.getElementById('transcript')!.innerHTML =
      '<div class="ds-message"><div class="ds-markdown">hola</div></div>';
    expect(detectChatReady()).toBeNull();
  });

  it('detects an existing chat only after messages are mounted', () => {
    setRoute(`/a/chat/s/${SESSION_A}`);
    mountNewChatDom();
    expect(detectChatReady()).toBeNull();
    document.getElementById('transcript')!.innerHTML =
      '<div class="ds-message"><div class="ds-collapsible-text">hola</div></div>';
    expect(detectChatReady()).toEqual({
      kind: 'existing',
      chatId: getCurrentChatId(),
      sessionId: SESSION_A,
    });
  });

  it('returns null for unrelated routes', () => {
    setRoute('/settings');
    mountNewChatDom();
    expect(detectChatReady()).toBeNull();
  });
});

describe('onChatReady', () => {
  it('fires once per chat, waits for messages, and follows pushState navigation', async () => {
    setRoute(`/a/chat/s/${SESSION_A}`);
    document.body.innerHTML = `
      <main>
        <div class="ds-virtual-list-items" id="transcript"></div>
        <textarea class="ds-scroll-area" id="composer"></textarea>
      </main>
    `;
    const events: ChatReadyInfo[] = [];
    const unsubscribe = onChatReady((info) => events.push(info));
    await sleep(120);
    expect(events).toHaveLength(0);

    // Existing chat: mounting messages triggers the observer once.
    document.getElementById('transcript')!.innerHTML =
      '<div class="ds-message"><div class="ds-markdown">uno</div></div>';
    await waitFor(() => events.length === 1);
    expect(events[0]).toMatchObject({ kind: 'existing', sessionId: SESSION_A });
    expect(events[0]?.chatId).toBe(getCurrentChatId());

    // More mutations inside the same chat must NOT fire again (idempotent).
    document.getElementById('transcript')!.insertAdjacentHTML(
      'beforeend',
      '<div class="ds-message"><div class="ds-markdown">dos</div></div>',
    );
    await sleep(160);
    expect(events).toHaveLength(1);

    // SPA navigation to a new chat: transcript empties, URL becomes "/".
    window.history.pushState({}, '', '/');
    document.getElementById('transcript')!.innerHTML = '';
    await waitFor(() => events.length === 2);
    expect(events[1]).toEqual({ kind: 'new', chatId: null });

    // Repeating pushState on the same new-chat route does not re-fire.
    window.history.pushState({}, '', '/a/chat');
    await sleep(140);
    expect(events).toHaveLength(2);

    // Opening another existing chat fires again for the new id.
    window.history.pushState({}, '', `/a/chat/s/${SESSION_B}`);
    document.getElementById('transcript')!.innerHTML =
      '<div class="ds-message"><div class="ds-markdown">otro</div></div>';
    await waitFor(() => events.length === 3);
    expect(events[2]).toMatchObject({ kind: 'existing', sessionId: SESSION_B });
    expect(events[2]?.chatId).toBe(await buildChatId('x', { href: `/a/chat/s/${SESSION_B}` }));

    unsubscribe();
  });

  it('fires for a new chat when the composer is ready and detects URL changes via replaceState', async () => {
    setRoute('/');
    mountNewChatDom();
    const events: ChatReadyInfo[] = [];
    const unsubscribe = onChatReady((info) => events.push(info));
    await waitFor(() => events.length === 1);
    expect(events[0]).toEqual({ kind: 'new', chatId: null });

    window.history.replaceState({}, '', `/a/chat/s/${SESSION_A}`);
    document.getElementById('transcript')!.innerHTML =
      '<div class="ds-message"><div class="ds-markdown">hola</div></div>';
    await waitFor(() => events.length === 2);
    expect(events[1]).toMatchObject({ kind: 'existing', sessionId: SESSION_A });
    unsubscribe();
  });
});
