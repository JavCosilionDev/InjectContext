import { SELECTORS } from './selectors';

/**
 * DeepSeek composer helpers (Phase 2).
 *
 * InjectContext only WRITES text into the message input and focuses it. It
 * never clicks the send button and never dispatches Enter/Submit events, so
 * the user always reviews and sends the message manually.
 */

export type ComposerElement = HTMLTextAreaElement | HTMLElement;

function isTextarea(element: HTMLElement): element is HTMLTextAreaElement {
  return element.tagName === 'TEXTAREA';
}

function isContentEditable(element: HTMLElement): boolean {
  return (
    element.getAttribute('contenteditable') === 'true' || element.isContentEditable === true
  );
}

/**
 * True when the element can be used as the visible message composer. Hidden
 * fields, disabled/readonly inputs and anything inside the sidebar are ignored
 * (deepseek has other text fields, e.g. search).
 */
function isUsableComposer(element: HTMLElement, doc: Document): boolean {
  if (element.closest(SELECTORS.composerExcludedAncestors)) return false;
  if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (isTextarea(element)) {
    if (element.readOnly) return false;
  } else if (!isContentEditable(element)) {
    return false;
  }
  const view = doc.defaultView;
  if (view) {
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/**
 * Finds the message composer using the central `SELECTORS.composerCandidates`
 * list (supports `<textarea>` and `contenteditable` inputs).
 */
export function findComposer(doc: Document = document): ComposerElement | null {
  for (const selector of SELECTORS.composerCandidates) {
    const candidates = Array.from(doc.querySelectorAll<HTMLElement>(selector));
    for (const candidate of candidates) {
      if (isUsableComposer(candidate, doc)) {
        return isTextarea(candidate) ? candidate : candidate;
      }
    }
  }
  return null;
}

function dispatchInput(doc: Document, element: HTMLElement, text: string): void {
  const view = doc.defaultView ?? window;
  try {
    const EventCtor = view.InputEvent ?? view.Event;
    const event =
      EventCtor === view.InputEvent
        ? new view.InputEvent('input', {
            bubbles: true,
            inputType: 'insertText',
            data: text,
          })
        : new view.Event('input', { bubbles: true });
    element.dispatchEvent(event);
  } catch {
    element.dispatchEvent(new view.Event('input', { bubbles: true }));
  }
}

function matchesInsertedText(element: HTMLElement, text: string): boolean {
  if (text.length === 0) return true;
  const content = element.textContent ?? '';
  // Compare a prefix long enough to detect a silent failure without being
  // confused by contenteditable normalizing whitespace/newlines.
  const probe = text.replace(/\s+/g, ' ').trim().slice(0, 32);
  if (probe.length === 0) return content.trim().length > 0;
  return content.replace(/\s+/g, ' ').includes(probe);
}

/**
 * Inserts `text` into the DeepSeek composer and focuses it.
 *
 * - `<textarea>`: writes through the native value setter (so React-style
 *   controlled inputs notice the change) and dispatches `input`.
 * - `contenteditable`: focuses and tries `document.execCommand('insertText')`;
 *   if that is unavailable or fails, replaces `textContent` and dispatches an
 *   `InputEvent`.
 *
 * Returns `false` when no composer is found or the insertion cannot be
 * verified; the HUD then opens the manual copy modal as fallback.
 */
export function insertTextIntoComposer(text: string, doc: Document = document): boolean {
  const composer = findComposer(doc);
  if (!composer) return false;
  const view = doc.defaultView ?? window;

  try {
    if (isTextarea(composer)) {
      const proto = view.HTMLTextAreaElement?.prototype ?? HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(composer, text);
      } else {
        composer.value = text;
      }
      composer.dispatchEvent(new view.Event('input', { bubbles: true }));
      composer.focus();
      return composer.value === text;
    }

    // contenteditable branch
    composer.focus();
    let inserted = false;
    try {
      if (typeof doc.execCommand === 'function') {
        inserted = doc.execCommand('insertText', false, text);
      }
    } catch {
      inserted = false;
    }

    if (!inserted || !matchesInsertedText(composer, text)) {
      composer.textContent = text;
      dispatchInput(doc, composer, text);
    }
    composer.focus();
    return matchesInsertedText(composer, text);
  } catch {
    return false;
  }
}
