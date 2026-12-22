/**
 * Tiny DOM builder used by the wizard instead of a UI framework. It keeps
 * templates type-checked, escapes text by construction and produces readable
 * event-handler code.
 */

export type Child = Node | string | number | false | null | undefined | Child[];

type EventMap = {
  [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void;
};

export interface ElementProps {
  class?: string;
  text?: string;
  /** Only for trusted, static markup (never user/DOM data). */
  html?: string;
  dataset?: Record<string, string>;
  on?: EventMap;
  [attribute: string]: unknown;
}

function appendChild(parent: Node, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const item of child) appendChild(parent, item);
    return;
  }
  if (child instanceof Node) {
    parent.appendChild(child);
  } else {
    parent.appendChild(document.createTextNode(String(child)));
  }
}

function isPropertyKey(key: string, element: HTMLElement): boolean {
  if (key === 'for' || key === 'list' || key === 'form') return false;
  return key in element;
}

/** Creates an element with props, event listeners and children. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') {
        element.className = String(value);
      } else if (key === 'text') {
        element.textContent = String(value);
      } else if (key === 'html') {
        element.innerHTML = String(value);
      } else if (key === 'dataset') {
        Object.assign(element.dataset, value as Record<string, string>);
      } else if (key === 'on') {
        for (const [eventName, handler] of Object.entries(value as EventMap)) {
          if (typeof handler === 'function') {
            element.addEventListener(eventName, handler as EventListener);
          }
        }
      } else if (isPropertyKey(key, element)) {
        (element as unknown as Record<string, unknown>)[key] = value;
      } else {
        element.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  appendChild(element, children);
  return element;
}

/** Removes all children from a node. */
export function clear(element: Element): void {
  element.replaceChildren();
}

/** Parses a trusted SVG string into an element. */
export function svgIcon(markup: string): SVGElement {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  const node = template.content.firstElementChild;
  if (!(node instanceof SVGElement)) {
    throw new Error('svgIcon expects an <svg> root');
  }
  return node;
}

/** Formats an integer for the current UI language. */
export function formatNumber(value: number, language: string): string {
  try {
    return new Intl.NumberFormat(language).format(value);
  } catch {
    return String(value);
  }
}
