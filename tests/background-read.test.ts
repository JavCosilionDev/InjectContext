import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ReadChatRequest } from '../src/messages/contracts';

/**
 * Regression tests for relaying READ_CHAT_REQUEST to the DeepSeek tab.
 *
 * Live verification (2026-12-22) showed that DeepSeek's virtualized transcript
 * only mounts `.ds-message` rows while the tab is visible (`visibilityState
 * === 'visible'`). During the wizard's save step the DeepSeek tab is in the
 * background, so reads timed out with CHAT_NOT_READABLE. The background now
 * activates the DeepSeek tab (and focuses its window) for the duration of the
 * read and restores the user's tab/window afterwards.
 */

interface FakeTab {
  id: number;
  windowId: number;
  active: boolean;
  discarded: boolean;
  lastAccessed: number;
  url: string;
}

let tabs: FakeTab[];
let activeTabId: number;
let focusedWindowId: number;
let events: string[];
let tabsApi: {
  query: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
};
let windowsApi: {
  WINDOW_ID_NONE: number;
  getLastFocused: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

const DEEPSEEK_URL =
  'https://chat.deepseek.com/a/chat/s/11111111-1111-4111-8111-111111111111';

function installBrowserStubs(): void {
  tabsApi = {
    query: vi.fn(async (query: { url?: string; windowId?: number; active?: boolean }) => {
      let result = tabs.map((tab) => ({ ...tab }));
      if (query.url) result = result.filter((tab) => tab.url.startsWith('https://chat.deepseek.com/'));
      if (typeof query.windowId === 'number') {
        result = result.filter((tab) => tab.windowId === query.windowId);
      }
      if (query.active) result = result.filter((tab) => tab.active);
      return result;
    }),
    update: vi.fn(async (tabId: number, props: { active?: boolean }) => {
      events.push(`tabs.update:${tabId}:${props.active ? 'active' : 'other'}`);
      if (props.active === true) {
        const target = tabs.find((tab) => tab.id === tabId);
        if (target) {
          for (const tab of tabs) {
            if (tab.windowId === target.windowId) tab.active = tab.id === tabId;
          }
          activeTabId = tabId;
        }
      }
      return { ...(tabs.find((tab) => tab.id === tabId) ?? {}) };
    }),
    get: vi.fn(async (tabId: number) => {
      const tab = tabs.find((item) => item.id === tabId);
      if (!tab) throw new Error(`No tab with id: ${tabId}.`);
      return { ...tab };
    }),
    sendMessage: vi.fn(async (tabId: number, request: ReadChatRequest) => {
      // Record whether the DeepSeek tab was really active/visible at read time.
      events.push(`sendMessage:${tabId}:active=${activeTabId}:req=${request.requestId}`);
      return {
        type: 'READ_CHAT_RESPONSE',
        requestId: request.requestId,
        ok: true,
        id: request.id,
        title: 'Chat',
        date: '2026-12-22',
        messages: [
          { role: 'user', text: 'Hola', create_time: 1 },
          { role: 'assistant', text: 'Respuesta', create_time: 2 },
        ],
      };
    }),
  };
  windowsApi = {
    WINDOW_ID_NONE: -1,
    getLastFocused: vi.fn(async () => ({ id: focusedWindowId })),
    update: vi.fn(async (windowId: number, props: { focused?: boolean }) => {
      events.push(`windows.update:${windowId}:${props.focused ? 'focused' : 'other'}`);
      if (props.focused) focusedWindowId = windowId;
      return { id: windowId };
    }),
  };
  (fakeBrowser as unknown as { tabs: unknown }).tabs = tabsApi;
  (fakeBrowser as unknown as { windows: unknown }).windows = windowsApi;
}

beforeEach(() => {
  events = [];
  activeTabId = 20;
  focusedWindowId = 1;
  tabs = [
    {
      id: 10,
      windowId: 1,
      active: false,
      discarded: false,
      lastAccessed: 100,
      url: DEEPSEEK_URL,
    },
    {
      id: 20,
      windowId: 1,
      active: true,
      discarded: false,
      lastAccessed: 300,
      url: `chrome-extension://test/wizard.html`,
    },
  ];
  installBrowserStubs();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const { handleReadChat, handleScanHeaders } = await import('../src/background/index');

function readRequest(id = 'dom:1111111111111111', requestId = 'req-read'): ReadChatRequest {
  return { type: 'READ_CHAT_REQUEST', requestId, id };
}

describe('READ_CHAT_REQUEST tab visibility (live-DOM regression)', () => {
  it('activates the DeepSeek tab while reading and restores the wizard tab afterwards', async () => {
    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({
      type: 'READ_CHAT_RESPONSE',
      requestId: 'req-read',
      ok: true,
      title: 'Chat',
    });
    expect(events).toEqual([
      'tabs.update:10:active',
      'windows.update:1:focused',
      'sendMessage:10:active=10:req=req-read',
      'tabs.update:20:active',
    ]);
    expect(activeTabId).toBe(20);
    expect(focusedWindowId).toBe(1);
  });

  it('restores the previous tab when the content script returns a business error', async () => {
    tabsApi.sendMessage.mockImplementation(async (tabId: number, request: ReadChatRequest) => {
      events.push(`sendMessage:${tabId}:active=${activeTabId}:req=${request.requestId}`);
      return {
        type: 'READ_CHAT_RESPONSE',
        requestId: request.requestId,
        ok: false,
        error: { code: 'CHAT_NOT_READABLE' },
      };
    });

    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({
      ok: false,
      error: { code: 'CHAT_NOT_READABLE' },
    });
    // Business errors are not retried, but the tab is still restored.
    expect(tabsApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      'tabs.update:10:active',
      'windows.update:1:focused',
      'sendMessage:10:active=10:req=req-read',
      'tabs.update:20:active',
    ]);
    expect(activeTabId).toBe(20);
  });

  it('restores the previous tab after channel failures and retries once (re-activating the tab)', async () => {
    let attempts = 0;
    tabsApi.sendMessage.mockImplementation(async (tabId: number, request: ReadChatRequest) => {
      attempts += 1;
      events.push(`sendMessage:${tabId}:active=${activeTabId}:attempt=${attempts}`);
      if (attempts === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
      return {
        type: 'READ_CHAT_RESPONSE',
        requestId: request.requestId,
        ok: true,
        id: request.id,
        title: 'Chat',
        date: '2026-12-22',
        messages: [{ role: 'user', text: 'Hola', create_time: 1 }],
      };
    });

    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({ ok: true });
    expect(attempts).toBe(2);
    expect(events).toEqual([
      'tabs.update:10:active',
      'windows.update:1:focused',
      'sendMessage:10:active=10:attempt=1',
      'tabs.update:20:active',
      'tabs.update:10:active',
      'windows.update:1:focused',
      'sendMessage:10:active=10:attempt=2',
      'tabs.update:20:active',
    ]);
    expect(activeTabId).toBe(20);
  });

  it('does not touch tabs or windows when the DeepSeek tab is already active and focused', async () => {
    activeTabId = 10;
    tabs[0]!.active = true;
    tabs[1]!.active = false;

    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({ ok: true });
    expect(tabsApi.update).not.toHaveBeenCalled();
    expect(windowsApi.update).not.toHaveBeenCalled();
    expect(events).toEqual(['sendMessage:10:active=10:req=req-read']);
  });

  it('focuses the DeepSeek window when it is not focused, then gives focus back', async () => {
    // DeepSeek lives in window 2; the focused window is 1 (the wizard).
    tabs = [
      {
        id: 10,
        windowId: 2,
        active: true,
        discarded: false,
        lastAccessed: 100,
        url: DEEPSEEK_URL,
      },
      {
        id: 20,
        windowId: 1,
        active: true,
        discarded: false,
        lastAccessed: 300,
        url: `chrome-extension://test/wizard.html`,
      },
    ];
    activeTabId = 10;
    focusedWindowId = 1;

    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({ ok: true });
    expect(tabsApi.update).not.toHaveBeenCalled();
    expect(events).toEqual([
      'windows.update:2:focused',
      'sendMessage:10:active=10:req=req-read',
      'windows.update:1:focused',
    ]);
    expect(focusedWindowId).toBe(1);
  });

  it('still reads when tab activation is unavailable (best effort)', async () => {
    tabsApi.update.mockRejectedValue(new Error('Tabs cannot be edited right now'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const response = await handleReadChat(readRequest());
    expect(response).toMatchObject({ ok: true });
    expect(tabsApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  });

  it('scan requests never switch tabs (sidebar headers are readable in the background)', async () => {
    tabsApi.sendMessage.mockImplementation(async (tabId: number, request: { requestId: string }) => {
      events.push(`sendMessage:${tabId}:active=${activeTabId}:type=scan`);
      return {
        type: 'SCAN_HEADERS_RESPONSE',
        requestId: request.requestId,
        ok: true,
        headers: [],
        hasMore: false,
        scanned: 0,
        capReached: false,
      };
    });

    const response = await handleScanHeaders({
      type: 'SCAN_HEADERS_REQUEST',
      requestId: 'req-scan',
      reset: true,
    });
    expect(response).toMatchObject({ ok: true, headers: [] });
    expect(tabsApi.update).not.toHaveBeenCalled();
    expect(windowsApi.update).not.toHaveBeenCalled();
    expect(events).toEqual(['sendMessage:10:active=20:type=scan']);
  });
});
