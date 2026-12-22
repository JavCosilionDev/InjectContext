import type { WizardContext } from '../context';
import { h } from '../dom';
import { button, callout, stepFooter, stepHeader } from '../ui';

/** Step 1 — Welcome. Explains the three Phase 1 actions and starts the wizard. */
export function renderStep1(root: HTMLElement, ctx: WizardContext): void {
  const { tr } = ctx;

  const bullets = [
    { title: tr('step1.bullet1.title'), desc: tr('step1.bullet1.desc') },
    { title: tr('step1.bullet2.title'), desc: tr('step1.bullet2.desc') },
    { title: tr('step1.bullet3.title'), desc: tr('step1.bullet3.desc') },
  ];

  root.append(
    stepHeader(ctx, tr('step1.title'), tr('step1.lead')),
    h(
      'ol',
      { class: 'welcome-points' },
      bullets.map((bullet, index) =>
        h(
          'li',
          { class: 'welcome-point' },
          h('span', { class: 'welcome-point__number', text: String(index + 1), 'aria-hidden': 'true' }),
          h(
            'div',
            { class: 'welcome-point__body' },
            h('h3', { class: 'welcome-point__title', text: bullet.title }),
            h('p', { class: 'welcome-point__desc', text: bullet.desc }),
          ),
        ),
      ),
    ),
    callout('info', tr('step1.note')),
    stepFooter(
      button(tr('step1.start'), {
        variant: 'primary',
        onClick: () => ctx.goTo(2),
      }),
    ),
  );
}
