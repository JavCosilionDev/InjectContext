import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { __stopHudForTests, bootHud } from '../src/content';
import { __resetChatDetectionForTests } from '../src/content/deepseek/chat-detection';
import { HUD_HOST_ID } from '../src/content/hud';
import type { BackgroundRequest } from '../src/messages/contracts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHost(timeoutMs = 1200): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (document.getElementById(HUD_HOST_ID)) return true;
    await sleep(20);
  }
  return false;
}

function stubRegistry(active: boolean): void {
  (fakeBrowser.runtime as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
    async (message: BackgroundRequest) => ({
      type: 'GET_REGISTRY_RESPONSE',
      requestId: message.requestId,
      ok: true,
      active,
      language: 'es',
      context_max_tokens: 64_000,
      reserve_ratio: 0.3,
      chats: [],
      folderMode: 'directory',
    }),
  );
}

function mountNewChat(): void {
  document.body.innerHTML = `
    <main>
      <div class="ds-virtual-list-items" id="transcript"></div>
      <textarea class="ds-scroll-area" id="composer"></textarea>
    </main>
  `;
  window.history.replaceState({}, '', '/');
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
  window.sessionStorage.clear();
});

afterEach(() => {
  __stopHudForTests();
  __resetChatDetectionForTests();
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

describe('content script HUD boot', () => {
  it('mounts the HUD on a ready new chat when the extension is active', async () => {
    stubRegistry(true);
    mountNewChat();

    await bootHud();
    expect(await waitForHost()).toBe(true);
    expect(document.querySelectorAll(`#${HUD_HOST_ID}`)).toHaveLength(1);
  });

  it('mounts the HUD on a ready existing chat when the extension is active', async () => {
    stubRegistry(true);
    window.history.replaceState({}, '', '/a/chat/s/11111111-1111-4111-8111-111111111111');
    document.body.innerHTML = `
      <main>
        <div class="ds-virtual-list-items" id="transcript">
          <div class="ds-message"><div class="ds-markdown">hola</div></div>
        </div>
        <textarea class="ds-scroll-area" id="composer"></textarea>
      </main>
    `;

    await bootHud();
    expect(await waitForHost()).toBe(true);
  });

  it('does not mount anything when the extension is inactive', async () => {
    stubRegistry(false);
    mountNewChat();

    await bootHud();
    await sleep(180);
    expect(document.getElementById(HUD_HOST_ID)).toBeNull();
  });

  it('does not mount while the message list or the composer is missing, then mounts when ready', async () => {
    stubRegistry(true);
    // Route is a new chat, but there is no composer yet.
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = '<main><div class="ds-virtual-list-items"></div></main>';

    await bootHud();
    await sleep(160);
    expect(document.getElementById(HUD_HOST_ID)).toBeNull();

    document.body.insertAdjacentHTML('beforeend', '<textarea class="ds-scroll-area"></textarea>');
    expect(await waitForHost()).toBe(true);
  });
});
