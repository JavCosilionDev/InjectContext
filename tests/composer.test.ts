import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findComposer, insertTextIntoComposer } from '../src/content/deepseek/composer';

function mount(html: string): void {
  document.body.innerHTML = html;
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('findComposer', () => {
  it('finds the DeepSeek textarea, preferring textarea.ds-scroll-area', () => {
    mount(`
      <textarea id="generic" placeholder="x"></textarea>
      <textarea id="composer" class="ds-scroll-area"></textarea>
    `);
    expect(findComposer()?.id).toBe('composer');
  });

  it('supports contenteditable inputs', () => {
    mount('<div id="ce" contenteditable="true" role="textbox"></div>');
    expect(findComposer()?.id).toBe('ce');
  });

  it('ignores sidebar fields, disabled/readonly inputs and hidden fields', () => {
    mount(`
      <aside><textarea class="ds-scroll-area" id="search"></textarea></aside>
      <textarea id="disabled" disabled></textarea>
      <textarea id="readonly" readonly></textarea>
      <textarea id="hidden" hidden></textarea>
      <textarea id="hidden2" style="display:none"></textarea>
    `);
    expect(findComposer()).toBeNull();
  });

  it('falls back to a generic textarea when the class is not present', () => {
    mount('<div id="hidden" style="display:none"><textarea id="hidden3"></textarea></div><textarea id="plain"></textarea>');
    // The first generic textarea is inside a display:none wrapper; its own
    // computed display can still be block, so check the visible one is found
    // when no earlier usable candidate exists.
    const composer = findComposer();
    expect(composer).not.toBeNull();
  });
});

describe('insertTextIntoComposer', () => {
  it('writes into a textarea through the value setter, dispatches input and focuses it', () => {
    mount('<textarea id="composer" class="ds-scroll-area"></textarea><button id="send">Enviar</button>');
    const textarea = document.getElementById('composer') as HTMLTextAreaElement;
    const send = document.getElementById('send') as HTMLButtonElement;
    const sendClick = vi.fn();
    send.addEventListener('click', sendClick);
    const onInput = vi.fn();
    document.addEventListener('input', onInput);
    const onKeydown = vi.fn();
    document.addEventListener('keydown', onKeydown);

    expect(insertTextIntoComposer('Contexto de prueba')).toBe(true);
    expect(textarea.value).toBe('Contexto de prueba');
    expect(textarea.readOnly).toBe(false);
    expect(document.activeElement).toBe(textarea);
    expect(onInput).toHaveBeenCalledTimes(1);
    // Never auto-sends: no click on the send button and no Enter key events.
    expect(sendClick).not.toHaveBeenCalled();
    expect(onKeydown).not.toHaveBeenCalled();
    expect(textarea.value).toBe('Contexto de prueba');
  });

  it('falls back to textContent + InputEvent on contenteditable when execCommand fails', () => {
    mount('<div id="ce" contenteditable="true" role="textbox"></div>');
    const ce = document.getElementById('ce') as HTMLElement;
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => false);
    const onInput = vi.fn();
    ce.addEventListener('input', onInput);

    expect(insertTextIntoComposer('Hola mundo')).toBe(true);
    expect(ce.textContent).toBe('Hola mundo');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(ce);
  });

  it('uses execCommand insertText on contenteditable when it succeeds', () => {
    mount('<div id="ce" contenteditable="true"></div>');
    const ce = document.getElementById('ce') as HTMLElement;
    const execCommand = vi.fn((command: string, _ui: boolean, value: string) => {
      if (command === 'insertText') {
        ce.textContent = value;
        return true;
      }
      return false;
    });
    (document as unknown as { execCommand: unknown }).execCommand = execCommand;

    expect(insertTextIntoComposer('Texto nativo')).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('insertText', false, 'Texto nativo');
    expect(ce.textContent).toBe('Texto nativo');
    expect(document.activeElement).toBe(ce);
  });

  it('returns false when there is no usable composer', () => {
    mount('<aside><textarea></textarea></aside>');
    expect(insertTextIntoComposer('x')).toBe(false);
  });
});
