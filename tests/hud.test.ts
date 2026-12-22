import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  HUD_HOST_ID,
  __resetHudForTests,
  isHudMounted,
  mountHud,
  unmountHud,
} from '../src/content/hud';
import { describeError, detectInitialLanguage, t } from '../src/lib/i18n';
import {
  CONTEXT_MAX_CHARS,
  buildContext,
  buildContextTitle,
  buildSummary,
  computeUsefulTokenBudget,
  estimateChatTokens,
  estimateMessageTokens,
  formatCompactTokens,
  formatContextForInjection,
  percentageToPercent,
} from '../src/lib/tokens';
import type { Message, RegistryChat } from '../src/lib/types';
import type {
  BackgroundRequest,
  GetChatMessagesResponse,
  GetRegistryResponse,
} from '../src/messages/contracts';

const CHAT_SMALL: RegistryChat = {
  id: 'dom:1111111111111111',
  slug: '2026-12-20_sobre-nosotros',
  title: 'Sobre nosotros',
  date: '2026-12-20',
  messages: 4,
  tokens_est: 18_400,
};

const MESSAGES_SMALL: Message[] = [
  { role: 'user', text: '¿Qué es InjectContext?', create_time: 1_766_300_000_000 },
  {
    role: 'assistant',
    text: 'Una extensión local que guarda chats y reutiliza su contexto.',
    create_time: 1_766_300_001_000,
  },
  { role: 'user', text: '¿Dónde se guardan?', create_time: 1_766_300_002_000 },
  { role: 'assistant', text: 'En la carpeta que elijas de tu equipo.', create_time: 1_766_300_003_000 },
];

const MESSAGES_LONG: Message[] = [
  { role: 'user', text: 'mensaje antiguo uno '.repeat(25), create_time: 1 },
  { role: 'assistant', text: 'respuesta antigua dos '.repeat(25), create_time: 2 },
  { role: 'user', text: 'pregunta reciente tres '.repeat(25), create_time: 3 },
  { role: 'assistant', text: 'respuesta reciente cuatro '.repeat(25), create_time: 4 },
];

const CHAT_LONG: RegistryChat = {
  id: 'dom:2222222222222222',
  slug: '2026-12-19_chat-largo',
  title: 'Chat largo',
  date: '2026-12-19',
  messages: MESSAGES_LONG.length,
  tokens_est: estimateChatTokens(MESSAGES_LONG),
};

const SESSION_KEY = 'injectcontext.hud.collapsed';
const LOADED_TEXT = 'Cargado ✓';

/** Waits for chained microtasks and timer(0) ticks (sendRequest, renders). */
const flush = async (rounds = 4): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

type Handler = (message: BackgroundRequest) => unknown;

function stubBackground(handler: Handler): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (message: BackgroundRequest) => handler(message));
  (fakeBrowser.runtime as unknown as { sendMessage: unknown }).sendMessage = mock;
  return mock;
}

function registryResponse(
  message: BackgroundRequest,
  overrides: Partial<GetRegistryResponse> = {},
): GetRegistryResponse {
  return {
    type: 'GET_REGISTRY_RESPONSE',
    requestId: message.requestId,
    ok: true,
    active: true,
    language: 'es',
    context_max_tokens: 64_000,
    reserve_ratio: 0.3,
    chats: [CHAT_SMALL],
    folderMode: 'directory',
    folderName: 'injectcontext-data',
    ...overrides,
  };
}

function messagesResponse(
  message: BackgroundRequest,
  id: string,
  messages: Message[],
  overrides: Partial<Extract<GetChatMessagesResponse, { ok: true }>> = {},
): GetChatMessagesResponse {
  const chat = [CHAT_SMALL, CHAT_LONG].find((item) => item.id === id);
  return {
    type: 'GET_CHAT_MESSAGES_RESPONSE',
    requestId: message.requestId,
    ok: true,
    id,
    title: chat?.title ?? 'Chat',
    date: chat?.date,
    messages,
    ...overrides,
  };
}

function host(): HTMLElement | null {
  return document.getElementById(HUD_HOST_ID);
}

function shadow(): ShadowRoot {
  const element = host();
  if (!element?.shadowRoot) throw new Error('HUD is not mounted');
  return element.shadowRoot;
}

function q<T extends Element = HTMLElement>(selector: string): T {
  const element = shadow().querySelector(selector);
  if (!element) throw new Error(`Missing HUD element: ${selector}`);
  return element as T;
}

function qa<T extends Element = HTMLElement>(selector: string): T[] {
  return Array.from(shadow().querySelectorAll(selector)) as T[];
}

function selectChat(id: string): void {
  const select = q<HTMLSelectElement>('.hud-select');
  select.value = id;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function keydown(key: string): void {
  q('.hud').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function addComposer(): HTMLTextAreaElement {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<textarea id="composer" class="ds-scroll-area"></textarea>',
  );
  return document.getElementById('composer') as HTMLTextAreaElement;
}

function expectedContext(
  chat: RegistryChat,
  messages: Message[],
  maxTokens: number,
  reserve: number,
  loadCount = 1,
): string {
  const budget = computeUsefulTokenBudget({
    context_max_tokens: maxTokens,
    reserve_ratio: reserve,
  });
  const built = buildContext(messages, budget);
  return formatContextForInjection(
    built.included,
    buildSummary(messages, buildContextTitle(chat.title, loadCount)),
    built.truncated,
    built.percentage,
  );
}

let originalClipboard: PropertyDescriptor | undefined;
let originalInnerWidth: PropertyDescriptor | undefined;

function mockClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
}

function setInnerWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
}

beforeEach(async () => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
  window.sessionStorage.clear();
  await fakeBrowser.storage.local.clear();
  originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
});

afterEach(() => {
  __resetHudForTests();
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
  if (originalClipboard) {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
  if (originalInnerWidth) {
    Object.defineProperty(window, 'innerWidth', originalInnerWidth);
  } else {
    Reflect.deleteProperty(window, 'innerWidth');
  }
  vi.restoreAllMocks();
});

describe('HUD mount and collapse', () => {
  it('mounts once, fixed bottom-right with an isolated Shadow DOM, collapsed by default', async () => {
    const send = stubBackground((message) => registryResponse(message));

    expect(mountHud()).toBe(true);
    expect(mountHud()).toBe(false);
    expect(document.querySelectorAll(`#${HUD_HOST_ID}`)).toHaveLength(1);
    expect(isHudMounted()).toBe(true);

    const element = host()!;
    expect(element.style.position).toBe('fixed');
    expect(element.style.right).toBe('16px');
    expect(element.style.bottom).toBe('16px');
    expect(element.style.zIndex).toBe('2147483647');
    expect(element.style.pointerEvents).toBe('none');
    expect(element.shadowRoot).not.toBeNull();
    // Page selectors never see HUD internals (and vice versa).
    expect(document.querySelector('.hud-pill')).toBeNull();
    expect(document.querySelector('.hud-panel')).toBeNull();

    expect(q('.hud').getAttribute('role')).toBe('region');
    expect(q('.hud').getAttribute('aria-label')).toBe('InjectContext');
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(false);
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(true);
    expect(q('.hud-panel').getAttribute('aria-hidden')).toBe('true');
    // Before the registry answers, the HUD uses the browser language.
    const initialLanguage = detectInitialLanguage();
    expect(q('.hud-pill__label').textContent).toBe(t(initialLanguage, 'hud.pill'));
    expect(q('.hud-pill__tokens').textContent).toBe('—');
    expect(q('.hud-pill').getAttribute('aria-expanded')).toBe('false');

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ type: 'GET_REGISTRY' });

    await flush();

    expect(q('.hud-budget').textContent).toBe(
      'Contexto máximo: 64K · Presupuesto útil: 44.8K (70%)',
    );
    expect(q('.hud-title').textContent).toBe('Contexto a cargar');
    expect(q('.hud-label').textContent).toBe('Chat guardado');
    const options = qa<HTMLOptionElement>('.hud-select option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Elige un chat…',
      'Sobre nosotros (≈18.4K tok)',
    ]);
    expect(options.map((option) => option.value)).toEqual(['', CHAT_SMALL.id]);
    const loadButton = q<HTMLButtonElement>('.hud-actions .hud-btn--primary');
    expect(loadButton.textContent).toBe('Cargar en el chat');
    expect(loadButton.disabled).toBe(true);
    expect(q('.hud-error').hidden).toBe(true);
    expect(q('.hud-modal-backdrop').hidden).toBe(true);
  });

  it('expands on pill click, collapses with close/Escape and remembers state in sessionStorage', async () => {
    stubBackground((message) => registryResponse(message));
    mountHud();
    await flush();

    q<HTMLButtonElement>('.hud-pill').click();
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(false);
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(true);
    expect(q('.hud-pill').getAttribute('aria-expanded')).toBe('true');
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBe('expanded');

    keydown('Escape');
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(true);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBe('collapsed');

    q<HTMLButtonElement>('.hud-pill').click();
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(false);
    q<HTMLButtonElement>('.hud-close').click();
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(true);
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(false);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBe('collapsed');

    // A remount in the same tab session restores the remembered state.
    window.sessionStorage.setItem(SESSION_KEY, 'expanded');
    unmountHud();
    expect(isHudMounted()).toBe(false);
    mountHud();
    await flush();
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(false);
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(true);
  });

  it('starts collapsed on narrow viewports even if the session says expanded', async () => {
    stubBackground((message) => registryResponse(message));
    window.sessionStorage.setItem(SESSION_KEY, 'expanded');
    setInnerWidth(400);

    mountHud();
    await flush();

    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(true);
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(false);
  });

  it('applies the token settings returned by the registry', async () => {
    stubBackground((message) =>
      registryResponse(message, { context_max_tokens: 128_000, reserve_ratio: 0.25 }),
    );
    mountHud();
    await flush();
    expect(q('.hud-budget').textContent).toBe(
      'Contexto máximo: 128K · Presupuesto útil: 96K (75%)',
    );
  });

  it('shows an empty-registry message and disables the selector when there are no chats', async () => {
    stubBackground((message) => registryResponse(message, { chats: [] }));
    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();

    expect(q('.hud-status').textContent).toBe('No hay chats guardados en el registro.');
    expect(q('.hud-status').hidden).toBe(false);
    expect(q<HTMLSelectElement>('.hud-select').disabled).toBe(true);
    expect(qa('.hud-select option')).toHaveLength(1);
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(true);
    expect(q('.hud-error').hidden).toBe(true);
  });
});

describe('HUD selection and injection', () => {
  it('selects a chat, previews 100%, pastes into the composer, caches messages and never sends', async () => {
    const textarea = addComposer();
    document.body.insertAdjacentHTML('beforeend', '<button id="send" type="button">Enviar</button>');
    const sendButton = document.getElementById('send') as HTMLButtonElement;
    const sendClick = vi.fn();
    sendButton.addEventListener('click', sendClick);
    let enterCount = 0;
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') enterCount += 1;
    });

    const requestedIds: string[] = [];
    const send = stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, { chats: [CHAT_SMALL, CHAT_LONG] });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        requestedIds.push(message.id);
        return message.id === CHAT_SMALL.id
          ? messagesResponse(message, message.id, MESSAGES_SMALL)
          : messagesResponse(message, message.id, MESSAGES_LONG);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();

    // Before any selection the status is hidden and loading is disabled.
    expect(q('.hud-status').hidden).toBe(true);
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(true);

    selectChat(CHAT_SMALL.id);
    await flush();

    expect(requestedIds).toEqual([CHAT_SMALL.id]);
    const smallTokens = estimateChatTokens(MESSAGES_SMALL);
    expect(q('.hud-status').textContent).toBe(
      `Se cargará el 100% (≈${formatCompactTokens(smallTokens)})`,
    );
    expect(q('.hud-status').classList.contains('hud-status--ok')).toBe(true);
    expect(q('.hud-pill__tokens').textContent).toBe('≈18.4K');
    expect(q<HTMLSelectElement>('.hud-select').value).toBe(CHAT_SMALL.id);
    const loadButton = q<HTMLButtonElement>('.hud-actions .hud-btn--primary');
    expect(loadButton.disabled).toBe(false);
    expect(q('.hud-error').hidden).toBe(true);

    loadButton.click();
    await flush();

    expect(textarea.value).toBe(expectedContext(CHAT_SMALL, MESSAGES_SMALL, 64_000, 0.3));
    expect(textarea.value).toContain('[summary] Título: Sobre nosotros - 1');
    // The continuation/role/latest-changes instructions sit above the summary.
    expect(textarea.value).toContain('--- INSTRUCCIONES ---');
    expect(textarea.value).toContain('Esta conversación es la continuación de otro chat.');
    expect(textarea.value.indexOf('--- INSTRUCCIONES ---')).toBeLessThan(
      textarea.value.indexOf('--- RESUMEN ---'),
    );
    expect(textarea.value).toContain('--- MENSAJES ---');
    expect(textarea.value).toContain('[user] ¿Qué es InjectContext?');
    expect(textarea.value.trimEnd().endsWith('[Fin del contexto]')).toBe(true);
    expect(textarea.value).not.toContain('Contexto truncado');
    expect(document.activeElement).toBe(textarea);
    expect(q('.hud-actions .hud-btn--primary').textContent).toBe(LOADED_TEXT);
    expect(q('.hud-actions .hud-btn--primary').classList.contains('hud-btn--success')).toBe(true);
    expect(q('.hud-error').hidden).toBe(true);
    // Nothing is sent automatically: no click on send and no Enter key events.
    expect(sendClick).not.toHaveBeenCalled();
    expect(enterCount).toBe(0);
    expect(document.activeElement).not.toBe(sendButton);

    // Switching chats resets the "Cargado" feedback and loads the other chat.
    selectChat(CHAT_LONG.id);
    await flush();
    expect(requestedIds).toEqual([CHAT_SMALL.id, CHAT_LONG.id]);
    expect(requestedIds.filter((id) => id === CHAT_SMALL.id)).toHaveLength(1);
    expect(q('.hud-actions .hud-btn--primary').textContent).toBe('Cargar en el chat');
    expect(q('.hud-actions .hud-btn--primary').classList.contains('hud-btn--success')).toBe(false);

    // Going back to the first chat uses the in-memory cache: no new request.
    selectChat(CHAT_SMALL.id);
    await flush();
    expect(requestedIds).toEqual([CHAT_SMALL.id, CHAT_LONG.id]);
    expect(q('.hud-status').textContent).toBe(
      `Se cargará el 100% (≈${formatCompactTokens(smallTokens)})`,
    );
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(false);
    // Registry is only requested once on mount.
    const registryCalls = send.mock.calls.filter(
      (call) => (call[0] as BackgroundRequest).type === 'GET_REGISTRY',
    );
    expect(registryCalls).toHaveLength(1);
  });

  it('warns about truncation, pastes only the most recent messages plus the full-chat summary', async () => {
    const textarea = addComposer();
    const costs = MESSAGES_LONG.map((item) => estimateMessageTokens(item));
    const targetBudget = costs[2]! + costs[3]!;
    // reserve 0.30: floor(maxTokens * 0.7) must cover the last two messages
    // but stay well below adding the previous one.
    const contextMax = Math.ceil(targetBudget / 0.7);
    const budget = computeUsefulTokenBudget({
      context_max_tokens: contextMax,
      reserve_ratio: 0.3,
    });
    const built = buildContext(MESSAGES_LONG, budget);
    expect(built.truncated).toBe(true);
    expect(built.included).toHaveLength(2);
    expect(built.percentage).toBeGreaterThan(0);
    expect(built.percentage).toBeLessThan(1);

    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, {
          context_max_tokens: contextMax,
          reserve_ratio: 0.3,
          chats: [CHAT_LONG],
        });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        return messagesResponse(message, message.id, MESSAGES_LONG);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_LONG.id);
    await flush();

    const percent = percentageToPercent(built.percentage, true);
    expect(percent).toBeGreaterThanOrEqual(1);
    expect(percent).toBeLessThanOrEqual(99);
    const status = q('.hud-status');
    expect(status.textContent).toBe(
      `⚠ Se cargará el ${percent}% más reciente (≈${formatCompactTokens(built.tokensIncluded)} de ≈${formatCompactTokens(built.tokensTotal)})`,
    );
    expect(status.classList.contains('hud-status--warning')).toBe(true);

    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();

    const expected = expectedContext(CHAT_LONG, MESSAGES_LONG, contextMax, 0.3);
    expect(textarea.value).toBe(expected);
    expect(textarea.value).toContain(
      `[InjectContext] Contexto truncado: se incluyen los últimos ${percent}% de la conversación.`,
    );
    expect(textarea.value).not.toContain('últimos 100%');
    // The summary still describes the whole conversation (title + start).
    expect(textarea.value).toContain('Título: Chat largo - 1');
    expect(textarea.value).toContain('Inicio: mensaje antiguo uno');
    expect(textarea.value).toContain('Final: ');
    // The message block only contains the two most recent messages.
    const messagesBlock = textarea.value.split('--- MENSAJES ---\n')[1]!;
    expect(messagesBlock.startsWith(`[user] ${MESSAGES_LONG[2]!.text.trim()}`)).toBe(true);
    expect(messagesBlock).toContain(`[assistant] ${MESSAGES_LONG[3]!.text.trim()}`);
    expect(messagesBlock).not.toContain(MESSAGES_LONG[0]!.text);
    expect(messagesBlock).not.toContain(MESSAGES_LONG[1]!.text);
    expect(messagesBlock.indexOf('pregunta reciente tres')).toBeLessThan(
      messagesBlock.indexOf('respuesta reciente cuatro'),
    );
    expect(textarea.value.indexOf('Contexto truncado')).toBeLessThan(
      textarea.value.indexOf('[Fin del contexto]'),
    );
  });
});

describe('HUD character cap (DeepSeek "Content is too long")', () => {
  it('caps the whole injected message under the character limit and warns about truncation', async () => {
    const textarea = addComposer();
    const longChat: RegistryChat = {
      id: 'dom:9999999999999999',
      slug: '2026-12-22_chat-enorme',
      title: 'Chat enorme',
      date: '2026-12-22',
      messages: 30,
      tokens_est: 5_000,
    };
    const longMessages: Message[] = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      text:
        `${index % 2 === 0 ? 'Pregunta' : '✅ Respuesta'} ${index} 🚀 ` +
        'contenido '.repeat(180),
      create_time: 1_766_300_000_000 + index,
    }));
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, { chats: [longChat] });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        return messagesResponse(message, message.id, longMessages);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(longChat.id);
    await flush();

    expect(q('.hud-status').textContent).toMatch(/^⚠ Se cargará el \d+% más reciente/);
    expect(q('.hud-status').classList.contains('hud-status--warning')).toBe(true);

    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();

    const text = textarea.value;
    expect(text.length).toBeLessThanOrEqual(CONTEXT_MAX_CHARS);
    expect(text.length).toBeLessThan(40_000);
    expect(text).toContain('[summary] Título: Chat enorme - 1');
    expect(text).toContain('--- INSTRUCCIONES ---');
    expect(text).toContain('Contexto truncado');
    expect(text.trimEnd().endsWith('[Fin del contexto]')).toBe(true);
    // Emojis are stripped from both roles.
    expect(text).not.toContain('🚀');
    expect(text).not.toContain('✅');
    expect(text).toContain('[assistant] Respuesta 29 contenido');
    // The oldest messages were dropped to fit the character limit.
    expect(text).not.toContain('[user] Pregunta 0');
  });
});

describe('HUD context name counter (" - n")', () => {
  it('numbers each load of a saved chat (- 1, - 2...) per chat and persists it across remounts', async () => {
    const textarea = addComposer();
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, { chats: [CHAT_SMALL, CHAT_LONG] });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        return message.id === CHAT_SMALL.id
          ? messagesResponse(message, message.id, MESSAGES_SMALL)
          : messagesResponse(message, message.id, MESSAGES_LONG);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    const load = () => q<HTMLButtonElement>('.hud-actions .hud-btn--primary');

    selectChat(CHAT_SMALL.id);
    await flush();
    load().click();
    await flush();
    expect(textarea.value).toContain('[summary] Título: Sobre nosotros - 1');

    load().click();
    await flush();
    expect(textarea.value).toContain('[summary] Título: Sobre nosotros - 2');
    expect(textarea.value).toContain('--- INSTRUCCIONES ---');

    // A different saved chat has its own counter.
    selectChat(CHAT_LONG.id);
    await flush();
    load().click();
    await flush();
    expect(textarea.value).toContain('[summary] Título: Chat largo - 1');

    expect(await fakeBrowser.storage.local.get('contextLoadCounts')).toEqual({
      contextLoadCounts: { [CHAT_SMALL.id]: 2, [CHAT_LONG.id]: 1 },
    });

    // Remounting (a new HUD instance) keeps counting where it left off.
    __resetHudForTests();
    textarea.value = '';
    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_SMALL.id);
    await flush();
    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(textarea.value).toContain('[summary] Título: Sobre nosotros - 3');
  });
});

describe('HUD registry refresh without reload', () => {
  it('updates the chat select when cachedState changes after new chats are saved', async () => {
    let chats = [CHAT_SMALL];
    let registryCalls = 0;
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        registryCalls += 1;
        return registryResponse(message, { chats });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        return messagesResponse(message, message.id, MESSAGES_SMALL);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    expect(qa<HTMLOptionElement>('.hud-select option').map((option) => option.value)).toEqual([
      '',
      CHAT_SMALL.id,
    ]);
    expect(registryCalls).toBe(1);

    chats = [CHAT_SMALL, CHAT_LONG];
    await fakeBrowser.storage.local.set({
      cachedState: {
        active: true,
        registryCount: 2,
        registryIds: [CHAT_SMALL.id, CHAT_LONG.id],
      },
    });
    await flush(8);

    expect(registryCalls).toBe(2);
    expect(qa<HTMLOptionElement>('.hud-select option').map((option) => option.value)).toEqual([
      '',
      CHAT_SMALL.id,
      CHAT_LONG.id,
    ]);
    expect(q<HTMLSelectElement>('.hud-select').disabled).toBe(false);
    expect(q('.hud-pill__tokens').textContent).toBe('—');
    // The same HUD host stayed mounted: no reload/remount happened.
    expect(document.querySelectorAll(`#${HUD_HOST_ID}`)).toHaveLength(1);
  });

  it('reloads the selected chat messages and clears the cache after a registry update', async () => {
    const textarea = addComposer();
    let chats = [CHAT_SMALL];
    let smallMessages = MESSAGES_SMALL;
    let messageCalls = 0;
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') return registryResponse(message, { chats });
      if (message.type === 'GET_CHAT_MESSAGES') {
        messageCalls += 1;
        return messagesResponse(message, message.id, smallMessages);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_SMALL.id);
    await flush();
    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(textarea.value).toContain('[user] ¿Qué es InjectContext?');
    expect(messageCalls).toBe(1);

    // The same chat was updated on disk and the background patched cachedState.
    smallMessages = [
      ...MESSAGES_SMALL,
      { role: 'user', text: 'Mensaje nuevo guardado', create_time: 1_766_300_009_000 },
    ];
    chats = [CHAT_SMALL, CHAT_LONG];
    await fakeBrowser.storage.local.set({
      cachedState: {
        active: true,
        registryCount: 2,
        registryIds: [CHAT_SMALL.id, CHAT_LONG.id],
      },
    });
    await flush(10);

    expect(messageCalls).toBe(2);
    expect(q<HTMLSelectElement>('.hud-select').value).toBe(CHAT_SMALL.id);
    expect(q('.hud-status').textContent).toContain('Se cargará el 100%');
    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(textarea.value).toContain('[user] Mensaje nuevo guardado');
    expect(textarea.value).toContain('Título: Sobre nosotros - 2');
    // The refreshed messages are cached: a third load does not re-fetch.
    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(messageCalls).toBe(2);
    expect(textarea.value).toContain('Título: Sobre nosotros - 3');
  });

  it('ignores cachedState changes while the extension is inactive', async () => {
    let registryCalls = 0;
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        registryCalls += 1;
        return registryResponse(message);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });
    mountHud();
    await flush();
    await fakeBrowser.storage.local.set({ cachedState: { active: false } });
    await flush();
    expect(registryCalls).toBe(1);
  });
});

describe('HUD copy fallback modal', () => {
  function setupNoComposer(writeText: (text: string) => Promise<void>) {
    mockClipboard(writeText);
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') return registryResponse(message);
      if (message.type === 'GET_CHAT_MESSAGES') {
        return messagesResponse(message, message.id, MESSAGES_SMALL);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });
  }

  async function openModal(): Promise<void> {
    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_SMALL.id);
    await flush();
    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
  }

  it('opens the copy modal when no composer is available and copies the full context', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    setupNoComposer(writeText);

    await openModal();

    const backdrop = q<HTMLDivElement>('.hud-modal-backdrop');
    expect(backdrop.hidden).toBe(false);
    expect(backdrop.getAttribute('role')).toBe('dialog');
    expect(backdrop.getAttribute('aria-modal')).toBe('true');
    expect(q('.hud-modal__title').textContent).toBe('No se pudo insertar el texto');

    const modalTextarea = q<HTMLTextAreaElement>('.hud-textarea');
    const expected = expectedContext(CHAT_SMALL, MESSAGES_SMALL, 64_000, 0.3);
    expect(modalTextarea.readOnly).toBe(true);
    expect(modalTextarea.value).toBe(expected);

    expect(q('.hud-error').hidden).toBe(false);
    expect(q('.hud-error__text').textContent).toBe('No se pudo insertar el texto');
    expect(q('.hud-retry').hidden).toBe(true);
    expect(q('.hud-actions .hud-btn--primary').textContent).toBe('Cargar en el chat');
    expect(q('.hud-actions .hud-btn--primary').classList.contains('hud-btn--success')).toBe(false);

    // Copy button uses the Clipboard API and confirms inline + on the button.
    q<HTMLButtonElement>('.hud-modal__actions .hud-btn--primary').click();
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(expected);
    expect(q('.hud-modal__actions .hud-btn--primary').textContent).toBe('Copiado ✓');
    expect(q('.hud-modal__feedback').textContent).toBe('Copiado ✓');

    // Close button hides the modal but keeps the panel open.
    q<HTMLButtonElement>('.hud-modal__actions .hud-btn--secondary').click();
    expect(backdrop.hidden).toBe(true);
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(false);
  });

  it('Escape closes the modal first and only then collapses the panel', async () => {
    setupNoComposer(vi.fn(async () => undefined));
    await openModal();

    keydown('Escape');
    expect(q('.hud-modal-backdrop').hidden).toBe(true);
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(false);

    keydown('Escape');
    expect(q('.hud-panel').classList.contains('is-hidden')).toBe(true);
    expect(q('.hud-pill').classList.contains('is-hidden')).toBe(false);
  });

  it('shows a manual-copy hint when the Clipboard API fails', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('denied');
    });
    setupNoComposer(writeText);
    await openModal();

    q<HTMLButtonElement>('.hud-modal__actions .hud-btn--primary').click();
    await flush();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(q('.hud-modal__feedback').textContent).toBe(
      'No se pudo copiar. Selecciona el texto y pulsa Ctrl+C.',
    );
    expect(q('.hud-modal__actions .hud-btn--primary').textContent).toBe('Copiar');
    expect(q('.hud-modal-backdrop').hidden).toBe(false);
  });

  it('shows a manual-copy hint when navigator.clipboard is unavailable', async () => {
    setupNoComposer(vi.fn(async () => undefined));
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await openModal();

    q<HTMLButtonElement>('.hud-modal__actions .hud-btn--primary').click();
    await flush();

    expect(q('.hud-modal__feedback').textContent).toBe(
      'No se pudo copiar. Selecciona el texto y pulsa Ctrl+C.',
    );
  });
});

describe('HUD errors and retry', () => {
  it('shows the registry error with a retry action that reloads the registry', async () => {
    let registryCalls = 0;
    stubBackground((message) => {
      if (message.type !== 'GET_REGISTRY') throw new Error('Unexpected request');
      registryCalls += 1;
      if (registryCalls === 1) {
        return registryResponse(message, {
          ok: false,
          chats: [],
          error: { code: 'REGISTRY_CORRUPT' },
        });
      }
      return registryResponse(message);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();

    const errorBox = q<HTMLDivElement>('.hud-error');
    expect(errorBox.hidden).toBe(false);
    expect(errorBox.getAttribute('role')).toBe('alert');
    expect(q('.hud-error__text').textContent).toBe(describeError('es', 'REGISTRY_CORRUPT'));
    const retry = q<HTMLButtonElement>('.hud-retry');
    expect(retry.hidden).toBe(false);
    expect(retry.textContent).toBe('Reintentar');
    expect(q<HTMLSelectElement>('.hud-select').disabled).toBe(true);
    expect(q('.hud-status').hidden).toBe(true);
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(true);

    retry.click();
    await flush();

    expect(registryCalls).toBe(2);
    expect(errorBox.hidden).toBe(true);
    expect(retry.hidden).toBe(true);
    expect(q<HTMLSelectElement>('.hud-select').disabled).toBe(false);
    expect(qa<HTMLOptionElement>('.hud-select option').map((option) => option.value)).toEqual([
      '',
      CHAT_SMALL.id,
    ]);
  });

  it('shows a chat read error with retry, then recovers on the second read', async () => {
    let messageCalls = 0;
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') return registryResponse(message);
      if (message.type === 'GET_CHAT_MESSAGES') {
        messageCalls += 1;
        if (messageCalls === 1) {
          return {
            type: 'GET_CHAT_MESSAGES_RESPONSE',
            requestId: message.requestId,
            ok: false,
            error: { code: 'CHAT_READ_FAILED' },
          } satisfies GetChatMessagesResponse;
        }
        return messagesResponse(message, message.id, MESSAGES_SMALL);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_SMALL.id);
    await flush();

    expect(messageCalls).toBe(1);
    expect(q('.hud-status').hidden).toBe(true);
    expect(q('.hud-error').hidden).toBe(false);
    expect(q('.hud-error__text').textContent).toBe('No se pudo leer el chat');
    const retry = q<HTMLButtonElement>('.hud-retry');
    expect(retry.hidden).toBe(false);
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(true);

    retry.click();
    await flush();

    expect(messageCalls).toBe(2);
    expect(q('.hud-error').hidden).toBe(true);
    expect(retry.hidden).toBe(true);
    expect(q('.hud-status').textContent).toBe(
      `Se cargará el 100% (≈${formatCompactTokens(estimateChatTokens(MESSAGES_SMALL))})`,
    );
    expect(q<HTMLSelectElement>('.hud-select').value).toBe(CHAT_SMALL.id);
    expect(q<HTMLButtonElement>('.hud-actions .hud-btn--primary').disabled).toBe(false);
  });

  it('retries a failed message load from the load button without re-requesting the registry', async () => {
    const textarea = addComposer();
    let registryCalls = 0;
    let messageCalls = 0;
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        registryCalls += 1;
        return registryResponse(message);
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        messageCalls += 1;
        if (messageCalls === 1) {
          return {
            type: 'GET_CHAT_MESSAGES_RESPONSE',
            requestId: message.requestId,
            ok: false,
            error: { code: 'CHAT_EMPTY' },
          } satisfies GetChatMessagesResponse;
        }
        return messagesResponse(message, message.id, MESSAGES_SMALL);
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    selectChat(CHAT_SMALL.id);
    await flush();
    expect(q('.hud-error__text').textContent).toBe('No se pudo leer el chat');

    q<HTMLButtonElement>('.hud-retry').click();
    await flush();
    expect(messageCalls).toBe(2);
    expect(registryCalls).toBe(1);
    expect(q('.hud-error').hidden).toBe(true);

    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(textarea.value).toContain('[Fin del contexto]');
    // Messages were cached by the successful retry: no third request.
    expect(messageCalls).toBe(2);
  });
});

describe('HUD localization (English)', () => {
  it('renders every HUD string from the English dictionary', async () => {
    const textarea = addComposer();
    const chat: RegistryChat = {
      id: 'dom:3333333333333333',
      slug: '2026-12-18_about-us',
      title: 'About us',
      date: '2026-12-18',
      messages: MESSAGES_SMALL.length,
      tokens_est: 18_400,
    };
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, { language: 'en', chats: [chat] });
      }
      if (message.type === 'GET_CHAT_MESSAGES') {
        return messagesResponse(message, message.id, MESSAGES_SMALL, { title: 'About us' });
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    expect(q('.hud-pill__label').textContent).toBe('Context');
    expect(q('.hud-pill__tokens').textContent).toBe('—');
    expect(q('.hud-pill').getAttribute('aria-label')).toBe(
      'Expand the InjectContext context panel',
    );

    q<HTMLButtonElement>('.hud-pill').click();
    await flush();
    expect(q('.hud-title').textContent).toBe('Context to load');
    expect(q('.hud-label').textContent).toBe('Saved chat');
    expect(q('.hud-close').getAttribute('aria-label')).toBe('Collapse the context panel');
    expect(q('.hud-budget').textContent).toBe(
      'Max context: 64K · Usable budget: 44.8K (70%)',
    );
    expect(qa<HTMLOptionElement>('.hud-select option').map((option) => option.textContent)).toEqual([
      'Choose a chat…',
      'About us (≈18.4K tok)',
    ]);
    expect(q('.hud-actions .hud-btn--primary').textContent).toBe('Load into chat');

    selectChat(chat.id);
    await flush();
    expect(q('.hud-status').textContent).toBe(
      `100% will be loaded (≈${formatCompactTokens(estimateChatTokens(MESSAGES_SMALL))})`,
    );

    q<HTMLButtonElement>('.hud-actions .hud-btn--primary').click();
    await flush();
    expect(textarea.value).toContain('[summary] Título: About us - 1');
    expect(textarea.value).toContain('[Fin del contexto]');
    // The "Loaded" feedback is localized too.
    expect(q('.hud-actions .hud-btn--primary').textContent).toBe('Loaded ✓');
  });

  it('localizes the empty-registry status, error box and copy modal in English', async () => {
    mockClipboard(vi.fn(async () => undefined));
    stubBackground((message) => {
      if (message.type === 'GET_REGISTRY') {
        return registryResponse(message, {
          language: 'en',
          ok: false,
          chats: [],
          error: { code: 'REGISTRY_CORRUPT' },
        });
      }
      throw new Error(`Unexpected request: ${message.type}`);
    });

    mountHud();
    await flush();
    q<HTMLButtonElement>('.hud-pill').click();
    await flush();

    expect(q('.hud-error__text').textContent).toBe(describeError('en', 'REGISTRY_CORRUPT'));
    expect(q('.hud-retry').textContent).toBe('Retry');
    expect(qa<HTMLOptionElement>('.hud-select option').map((option) => option.textContent)).toEqual([
      'Choose a chat…',
    ]);
    expect(q('.hud-pill').getAttribute('aria-label')).toBe(
      'Expand the InjectContext context panel',
    );
    // Modal strings are rendered even while the modal is hidden.
    expect(q('.hud-modal__title').textContent).toBe('Could not insert the text');
    expect(q('.hud-modal__desc').textContent).toBe(
      'Copy the context and paste it manually into the chat:',
    );
    expect(q('.hud-modal__actions .hud-btn--primary').textContent).toBe('Copy');
    expect(q('.hud-modal__actions .hud-btn--secondary').textContent).toBe('Close');
  });
});
