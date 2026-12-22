import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __drainReadQueueForTests,
  finalizeMessages,
  handleReadChatRequest,
} from '../src/content/deepseek/chat';
import {
  __resetScanStateForTests,
  buildChatId,
} from '../src/content/deepseek/sidebar';
import { toDateStamp } from '../src/lib/slug';

beforeEach(() => {
  document.body.innerHTML = '';
  __resetScanStateForTests();
  window.history.replaceState({}, '', '/');
});

afterEach(async () => {
  await __drainReadQueueForTests();
  document.body.innerHTML = '';
  __resetScanStateForTests();
  window.history.replaceState({}, '', '/');
});

describe('finalizeMessages', () => {
  it('synthesizes increasing timestamps from the capture time when none exist', () => {
    const capturedAt = 1_800_000_000_000;
    const result = finalizeMessages(
      [
        { role: 'user', text: 'uno' },
        { role: 'assistant', text: 'dos' },
        { role: 'user', text: 'tres' },
      ],
      capturedAt,
    );
    expect(result.map((message) => message.create_time)).toEqual([
      capturedAt,
      capturedAt + 1,
      capturedAt + 2,
    ]);
    expect(result.map((message) => message.text)).toEqual(['uno', 'dos', 'tres']);
  });

  it('anchors messages before the first real timestamp and continues after it', () => {
    const real = 1_700_000_000_000;
    const result = finalizeMessages(
      [
        { role: 'user', text: 'antes 1' },
        { role: 'assistant', text: 'antes 2' },
        { role: 'user', text: 'real', timestamp: real },
        { role: 'assistant', text: 'después 1' },
        { role: 'user', text: 'después 2' },
      ],
      1_800_000_000_000,
    );
    expect(result[0]?.create_time).toBe(real - 2);
    expect(result[1]?.create_time).toBe(real - 1);
    expect(result[2]?.create_time).toBe(real);
    expect(result[3]?.create_time).toBe(real + 1);
    expect(result[4]?.create_time).toBe(real + 2);
    for (let index = 1; index < result.length; index += 1) {
      expect(result[index]!.create_time).toBeGreaterThan(result[index - 1]!.create_time);
    }
  });

  it('preserves real timestamps when every message has one', () => {
    const result = finalizeMessages(
      [
        { role: 'user', text: 'a', timestamp: 1000 },
        { role: 'assistant', text: 'b', timestamp: 2000 },
      ],
      99_999,
    );
    expect(result.map((message) => message.create_time)).toEqual([1000, 2000]);
  });
});

function mountStaticConversation(sessionId: string): void {
  document.body.innerHTML = `
    <aside class="sidebar">
      <a href="/a/chat/s/${sessionId}" title="Actual">Actual</a>
    </aside>
    <div class="ds-virtual-list ds-scroll-area">
      <div class="ds-virtual-list-items">
        <div data-virtual-list-item-key="row-1">
          <div class="ds-message">
            <div class="ds-collapsible-text"><p>Hola, ¿qué tal?</p></div>
          </div>
        </div>
        <div data-virtual-list-item-key="row-2">
          <div class="ds-message">
            <div class="ds-think-content"><p>razonamiento privado</p></div>
            <div class="ds-assistant-message-main-content">
              <div class="ds-markdown"><p>Muy bien, gracias.</p></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

describe('handleReadChatRequest', () => {
  it('reads the already-open conversation, excludes thinking and returns typed metadata', async () => {
    const sessionId = 'current-session';
    window.history.replaceState({}, '', `/a/chat/s/${sessionId}`);
    mountStaticConversation(sessionId);

    const id = await buildChatId('Actual', { href: `/a/chat/s/${sessionId}` });
    const response = await handleReadChatRequest({
      type: 'READ_CHAT_REQUEST',
      requestId: 'read-1',
      id,
    });

    expect(response.requestId).toBe('read-1');
    expect(response.ok).toBe(true);
    if (!response.ok) return;

    expect(response.id).toBe(id);
    expect(response.title).toBe('Actual');
    expect(response.date).toBe(toDateStamp(new Date()));
    expect(response.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(response.messages[0]?.text).toBe('Hola, ¿qué tal?');
    expect(response.messages[1]?.text).toBe('Muy bien, gracias.');
    expect(response.messages[1]?.text).not.toContain('razonamiento');
    expect(response.messages[1]!.create_time).toBeGreaterThan(
      response.messages[0]!.create_time,
    );
  });

  it('navigates through the sidebar link (SPA) and reads the target conversation', async () => {
    const targetSession = 'target-session';
    document.body.innerHTML = `
      <aside class="sidebar">
        <a id="target-link" href="/a/chat/s/${targetSession}" title="Destino">Destino</a>
      </aside>
      <div id="transcript">
        <div class="ds-message"><div class="ds-collapsible-text">conversación anterior</div></div>
      </div>
    `;
    const link = document.getElementById('target-link') as HTMLAnchorElement;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      window.history.replaceState({}, '', `/a/chat/s/${targetSession}`);
      const transcript = document.getElementById('transcript');
      if (transcript) {
        transcript.innerHTML = `
          <div class="ds-message"><div class="ds-collapsible-text">pregunta nueva</div></div>
          <div class="ds-message"><div class="ds-assistant-message-main-content"><div class="ds-markdown">respuesta nueva</div></div></div>
        `;
      }
    });

    const id = await buildChatId('Destino', { href: `/a/chat/s/${targetSession}` });
    const response = await handleReadChatRequest({
      type: 'READ_CHAT_REQUEST',
      requestId: 'read-2',
      id,
    });

    expect(response.ok).toBe(true);
    if (!response.ok) return;
    expect(window.location.pathname).toBe(`/a/chat/s/${targetSession}`);
    expect(response.title).toBe('Destino');
    expect(response.messages.map((message) => message.text)).toEqual([
      'pregunta nueva',
      'respuesta nueva',
    ]);
  });

  it('returns CHAT_NOT_FOUND for an unknown id that is not in the sidebar', async () => {
    document.body.innerHTML = '<aside><a href="/a/chat/s/known" title="Conocido">Conocido</a></aside>';
    const response = await handleReadChatRequest({
      type: 'READ_CHAT_REQUEST',
      requestId: 'read-3',
      id: 'dom:0000000000000000',
    });
    expect(response.ok).toBe(false);
    if (response.ok) return;
    expect(response.error.code).toBe('CHAT_NOT_FOUND');
  });
});
