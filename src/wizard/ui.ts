import { AppError, errorMessage } from '../lib/errors';
import type { ErrorCode, ErrorPayload } from '../messages/contracts';
import type { Child } from './dom';
import { h, svgIcon } from './dom';
import type { WizardContext } from './context';

/** Shared presentational helpers for the wizard steps. */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonOptions {
  variant?: ButtonVariant;
  disabled?: boolean;
  id?: string;
  onClick?: () => void;
  ariaLabel?: string;
  title?: string;
}

export function button(label: string, options: ButtonOptions = {}): HTMLButtonElement {
  return h('button', {
    type: 'button',
    class: `btn btn--${options.variant ?? 'secondary'}`,
    text: label,
    ...(options.id ? { id: options.id } : {}),
    ...(options.disabled ? { disabled: true } : {}),
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.title ? { title: options.title } : {}),
    on: options.onClick ? { click: options.onClick } : undefined,
  });
}

export function stepHeader(ctx: WizardContext, title: string, lead?: string): HTMLElement {
  return h(
    'header',
    { class: 'step-header' },
    h('h2', { class: 'step-title', tabIndex: -1, text: title }),
    lead ? h('p', { class: 'step-lead', text: lead }) : null,
  );
}

export function stepFooter(...children: Child[]): HTMLElement {
  const visible = children.flat().filter(Boolean);
  return h('footer', { class: 'step-footer' }, h('div', { class: 'step-footer__spacer' }), ...visible.map((child) => child as Child));
}

export function callout(kind: 'info' | 'success' | 'warning' | 'error', ...children: Child[]): HTMLElement {
  return h(
    'div',
    {
      class: `callout callout--${kind}`,
      role: kind === 'error' ? 'alert' : 'status',
    },
    ...children,
  );
}

export function spinner(label?: string): HTMLElement {
  return h(
    'span',
    { class: 'spinner-wrap' },
    h('span', { class: 'spinner', 'aria-hidden': 'true' }),
    label ? h('span', { text: label }) : null,
  );
}

export function badge(label: string, kind: 'neutral' | 'success' | 'info' | 'warning' = 'neutral'): HTMLElement {
  return h('span', { class: `badge badge--${kind}`, text: label });
}

/** Converts unknown errors thrown by messaging helpers into an ErrorPayload. */
export function errorToPayload(error: unknown, fallback: ErrorCode = 'INTERNAL_ERROR'): ErrorPayload {
  if (error instanceof AppError) return error.toPayload();
  const message = errorMessage(error);
  if (message === 'BACKGROUND_TIMEOUT') return { code: 'BACKGROUND_TIMEOUT' };
  if (message === 'BACKGROUND_NO_RESPONSE') {
    return { code: 'INTERNAL_ERROR', detail: message };
  }
  return { code: fallback, detail: message };
}

/** Brand mark shared by the wizard top bar and the popup header. */
export function brandMark(size = 32): SVGElement {
  const icon = svgIcon(`<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="ic-brand-gradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#2563eb"/>
        <stop offset="1" stop-color="#7c3aed"/>
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#ic-brand-gradient)"/>
    <path d="M10 11.5h7.5a4 4 0 0 1 0 8H12l-2 2.5v-10.5z" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M22 9.5v6" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="22" cy="19.5" r="1.5" fill="#ffffff"/>
  </svg>`);
  icon.classList.add('brand-mark');
  return icon;
}

/** Folder structure shown in step 3 and documented in the disk README. */
export const FOLDER_TREE = `injectcontext-data/
├─ README.md
├─ profile.json
├─ settings.json
├─ registry.json
├─ chats/
│  └─ <YYYY-MM-DD>_<slug>/
│     ├─ meta.json
│     └─ messages.json
└─ backups/`;
