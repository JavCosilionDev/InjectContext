import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { BackgroundRequest } from '../src/messages/contracts';
import { mountWizard } from '../src/wizard/wizard';
import { mountPopup } from '../src/popup/popup';

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

type Handler = (message: BackgroundRequest) => unknown;

function stubBackground(handler: Handler): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (message: BackgroundRequest) => handler(message));
  (fakeBrowser.runtime as unknown as { sendMessage: unknown }).sendMessage = mock;
  return mock;
}

function stateResponse(message: BackgroundRequest, overrides: Record<string, unknown> = {}): unknown {
  return {
    type: 'GET_STATE_RESPONSE',
    requestId: message.requestId,
    ok: true,
    active: false,
    provider: 'chat.deepseek.com',
    registryCount: 0,
    language: 'es',
    hasFolder: false,
    folderMode: 'directory',
    folderPermission: 'missing',
    ...overrides,
  };
}

function defaultHandler(
  overrides: Record<string, unknown> = {},
  scanHeaders: Array<{ id: string; title: string }> = [],
): Handler {
  return (message) => {
    switch (message.type) {
      case 'GET_STATE':
        return stateResponse(message, overrides);
      case 'SCAN_HEADERS_REQUEST':
        return {
          type: 'SCAN_HEADERS_RESPONSE',
          requestId: message.requestId,
          ok: true,
          headers: scanHeaders,
          hasMore: false,
          scanned: scanHeaders.length,
          capReached: false,
        };
      case 'SET_PROFILE':
        return {
          type: 'SET_PROFILE_RESPONSE',
          requestId: message.requestId,
          ok: true,
          language: message.language,
          persistedToFolder: false,
        };
      case 'GET_FOLDER_STATUS':
        return {
          type: 'GET_FOLDER_STATUS_RESPONSE',
          requestId: message.requestId,
          ok: true,
          exists: false,
          permission: 'missing',
          mode: 'directory',
        };
      case 'WIZARD_START':
        return {
          type: 'WIZARD_START_RESPONSE',
          requestId: message.requestId,
          ok: true,
          tabId: 42,
        };
      default:
        return undefined;
    }
  };
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Button "${text}" not found`);
  return match;
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  document.documentElement.lang = 'es';
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('wizard shell', () => {
  it('boots from GET_STATE, renders six steps and navigates with the stepper', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    const sendMessage = stubBackground(defaultHandler());

    const controller = mountWizard(root);
    await flush();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GET_STATE', requestId: expect.any(String) }),
    );
    expect(root.querySelectorAll('.stepper__item')).toHaveLength(6);
    expect(root.querySelector('.step-title')?.textContent).toBe('Bienvenido a InjectContext');
    expect(root.querySelector('.status-pill')?.textContent).toContain('Inactiva');
    expect(root.querySelector('.lang-switch__btn.is-active')?.textContent).toBe('ES');
    expect(document.documentElement.lang).toBe('es');
    expect(document.title).toBe('Asistente — InjectContext');
    expect(document.activeElement).toBe(root.querySelector('.step-title'));

    // Step 1 -> Step 2 with the primary button.
    buttonByText(root, 'Comenzar').click();
    expect(root.querySelector('.step-title')?.textContent).toBe('Elige el idioma');
    expect(root.querySelector('.stepper__item.is-current .stepper__label')?.textContent).toBe(
      'Idioma',
    );
    expect(root.querySelectorAll('.stepper__item.is-done')).toHaveLength(1);
    expect(document.activeElement).toBe(root.querySelector('.step-title'));

    // Stepper: going back is allowed; future steps are disabled.
    const stepButtons = root.querySelectorAll<HTMLButtonElement>('.stepper__btn');
    expect(stepButtons[0]?.disabled).toBe(false);
    expect(stepButtons[1]?.disabled).toBe(true);
    expect(stepButtons[4]?.disabled).toBe(true);
    stepButtons[0]!.click();
    expect(root.querySelector('.step-title')?.textContent).toBe('Bienvenido a InjectContext');
    expect(root.querySelectorAll('.stepper__item.is-done')).toHaveLength(0);

    // Step 1 -> 2 -> 3: entering step 3 checks the remembered folder.
    buttonByText(root, 'Comenzar').click();
    buttonByText(root, 'Siguiente').click();
    await flush();
    expect(root.querySelector('.step-title')?.textContent).toBe('Carpeta de destino');
    expect(root.textContent).toContain('Aún no has elegido ninguna carpeta.');
    const nextButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('.step-footer .btn'));
    expect(nextButtons.find((button) => button.textContent === 'Siguiente')?.disabled).toBe(true);
    expect(controller.ctx.state.step).toBe(3);
  });

  it('re-renders immediately when switching ES <-> EN and persists the language', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    const sendMessage = stubBackground(defaultHandler({ language: 'es' }));

    const controller = mountWizard(root);
    await flush();

    controller.ctx.goTo(2);
    expect(root.querySelector('.step-title')?.textContent).toBe('Elige el idioma');

    // Top-bar switch ES -> EN.
    const enButton = Array.from(root.querySelectorAll<HTMLButtonElement>('.lang-switch__btn')).find(
      (button) => button.textContent === 'EN',
    )!;
    enButton.click();
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Wizard — InjectContext');
    expect(root.querySelector('.step-title')?.textContent).toBe('Choose your language');
    expect(root.querySelector('.stepper__item.is-current .stepper__label')?.textContent).toBe(
      'Language',
    );
    expect(root.querySelector('.status-pill')?.textContent).toContain('Inactive');
    // The old "phase" pill was removed from the top bar.
    expect(root.querySelector('.phase-pill')).toBeNull();
    expect(root.querySelector('.lang-switch__btn.is-active')?.textContent).toBe('EN');
    expect(controller.ctx.state.language).toBe('en');
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SET_PROFILE', language: 'en' }),
    );
    await flush();

    // Radio cards switch EN -> ES just as immediately.
    const spanishRadio = root.querySelector<HTMLInputElement>('input[type="radio"][value="es"]')!;
    spanishRadio.checked = true;
    spanishRadio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.documentElement.lang).toBe('es');
    expect(root.querySelector('.step-title')?.textContent).toBe('Elige el idioma');
    expect(root.querySelector('.stepper__item.is-current .stepper__label')?.textContent).toBe(
      'Idioma',
    );
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SET_PROFILE', language: 'es' }),
    );
    await flush();
  });

  it('shows a localized error when the initial state cannot be read, and recovers on retry', async () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('es-ES');
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    let fail = true;
    stubBackground((message) => {
      if (message.type === 'GET_STATE' && fail) throw new Error('service worker asleep');
      return defaultHandler()(message);
    });

    mountWizard(root);
    await flush();
    expect(root.querySelector('.callout--error')?.textContent).toContain('No se pudo leer el estado');
    expect(root.querySelector('.callout__detail')).toBeNull();

    fail = false;
    buttonByText(root, 'Reintentar').click();
    await flush();
    expect(root.querySelector('.callout--error')).toBeNull();
    expect(root.querySelector('.step-title')?.textContent).toBe('Bienvenido a InjectContext');
  });

  it('boots directly at step 4 (Scan) when the folder is configured and permission is granted', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    stubBackground(
      defaultHandler(
        {
          active: true,
          language: 'es',
          registryCount: 1,
          registryIds: ['dom:guardado'],
          hasFolder: true,
          folderName: 'e2e-data',
          folderPermission: 'granted',
        },
        [
          { id: 'dom:guardado', title: 'Chat guardado' },
          { id: 'dom:nuevo', title: 'Chat nuevo' },
        ],
      ),
    );

    const controller = mountWizard(root);
    await flush();

    expect(controller.ctx.state.step).toBe(4);
    expect(root.querySelector('.step-title')?.textContent).toBe('Escanear chats de DeepSeek');
    expect(root.querySelector('.stepper__item.is-current .stepper__label')?.textContent).toBe(
      'Escaneo',
    );
    expect(root.querySelectorAll('.stepper__item.is-done')).toHaveLength(3);
    expect(root.querySelector('.phase-pill')).toBeNull();
    expect(controller.ctx.state.folder).toMatchObject({
      status: 'ready',
      mode: 'directory',
      permission: 'granted',
      name: 'e2e-data',
    });
    expect(controller.ctx.state.registryIds.has('dom:guardado')).toBe(true);
    // The scan starts automatically and already-saved chats are flagged.
    const rows = Array.from(root.querySelectorAll('.chat-row'));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.badge')?.textContent).toBe('Ya guardado');
    expect(rows[1]?.querySelector('.badge')?.textContent).toBe('Nuevo');
    const stepButtons = root.querySelectorAll<HTMLButtonElement>('.stepper__btn');
    expect(stepButtons[0]?.disabled).toBe(false); // can go back to review configuration
    expect(stepButtons[3]?.disabled).toBe(true); // future steps stay disabled
  });

  it('boots at step 3 (Folder) when the remembered folder only needs permission renewed', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app') as HTMLElement;
    stubBackground(
      defaultHandler({
        active: true,
        language: 'es',
        registryCount: 2,
        hasFolder: true,
        folderName: 'e2e-data',
        folderPermission: 'prompt',
      }),
    );

    const controller = mountWizard(root);
    await flush();

    expect(controller.ctx.state.step).toBe(3);
    expect(root.querySelector('.step-title')?.textContent).toBe('Carpeta de destino');
    expect(root.textContent).toContain('Carpeta recordada: e2e-data');
    expect(root.textContent).toContain('Reconectar carpeta');
  });
});

describe('popup', () => {
  it('shows active state, provider, registry count, folder and opens the wizard', async () => {
    document.body.innerHTML = '<div id="popup-root"></div>';
    const root = document.getElementById('popup-root') as HTMLElement;
    const sendMessage = stubBackground(
      defaultHandler({
        active: true,
        language: 'es',
        registryCount: 12,
        hasFolder: true,
        folderName: 'Mis chats',
        folderPermission: 'granted',
      }),
    );
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);

    mountPopup(root);
    await flush();

    expect(root.querySelector('.status-pill')?.textContent).toContain('Activa');
    expect(root.querySelector('.status-pill--active')).not.toBeNull();
    expect(root.textContent).toContain('chat.deepseek.com');
    expect(root.textContent).toContain('Mis chats');
    expect(root.querySelector('.popup-row__number')?.textContent).toBe('12');
    expect(root.textContent).toContain('Fase 2 · HUD activo en DeepSeek');
    expect(root.textContent).toContain('Activo en DeepSeek');
    expect(root.querySelector('.badge--warning')).toBeNull();

    const scanButton = buttonByText(root, 'Escanear');
    scanButton.click();
    // Optimistic "opening" state while the background creates the tab.
    expect(root.textContent).toContain('Abriendo…');
    await flush();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'WIZARD_START' }),
    );
    expect(closeSpy).toHaveBeenCalled();
  });

  it('localizes in English and flags a folder with pending permission', async () => {
    document.body.innerHTML = '<div id="popup-root"></div>';
    const root = document.getElementById('popup-root') as HTMLElement;
    stubBackground(
      defaultHandler({
        active: false,
        language: 'en',
        registryCount: 3,
        hasFolder: true,
        folderName: 'Saved chats',
        folderPermission: 'prompt',
      }),
    );

    mountPopup(root);
    await flush();

    expect(root.querySelector('.status-pill')?.textContent).toContain('Inactive');
    expect(root.textContent).toContain('Saved chats');
    expect(root.textContent).toContain('permission pending');
    expect(root.querySelector('.badge--warning')).not.toBeNull();
    expect(buttonByText(root, 'Scan')).toBeTruthy();
    expect(root.textContent).toContain('Phase 2 · HUD active on DeepSeek');
    expect(root.textContent).toContain('Inactive (activate the extension)');
  });

  it('shows a retryable error view when GET_STATE fails', async () => {
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('es-ES');
    document.body.innerHTML = '<div id="popup-root"></div>';
    const root = document.getElementById('popup-root') as HTMLElement;
    let fail = true;
    stubBackground((message) => {
      if (message.type === 'GET_STATE' && fail) throw new Error('boom');
      return defaultHandler({ active: true, registryCount: 1, hasFolder: false })(message);
    });

    mountPopup(root);
    await flush();
    expect(root.querySelector('.popup__error')?.textContent).toContain('No se pudo leer el estado');

    fail = false;
    buttonByText(root, 'Reintentar').click();
    await flush();
    expect(root.querySelector('.popup__error')).toBeNull();
    expect(root.querySelector('.status-pill')?.textContent).toContain('Activa');
    expect(root.textContent).toContain('Sin carpeta conectada');
  });
});
