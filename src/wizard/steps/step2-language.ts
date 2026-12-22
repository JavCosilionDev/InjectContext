import { describeError } from '../../lib/i18n';
import type { Language } from '../../lib/types';
import { sendRequest } from '../../background/messaging';
import type { SetProfileResponse } from '../../messages/contracts';
import type { WizardContext } from '../context';
import { h } from '../dom';
import { button, callout, errorToPayload, stepFooter, stepHeader } from '../ui';

/**
 * Step 2 — Language. Changing the radio immediately updates `state.language`,
 * re-renders the whole wizard in the new language and persists the choice via
 * SET_PROFILE (storage + profile.json when a folder is already connected).
 */
export function renderStep2(root: HTMLElement, ctx: WizardContext): void {
  const { tr, state } = ctx;

  const options: Array<{ value: Language; title: string; desc: string }> = [
    { value: 'es', title: tr('step2.spanish'), desc: tr('step2.spanishDesc') },
    { value: 'en', title: tr('step2.english'), desc: tr('step2.englishDesc') },
  ];

  const chooseLanguage = (language: Language): void => {
    changeLanguage(ctx, language);
  };

  root.append(
    stepHeader(ctx, tr('step2.title'), tr('step2.lead')),
    h(
      'fieldset',
      { class: 'language-fieldset' },
      h('legend', { class: 'sr-only', text: tr('step2.legend') }),
      h(
        'div',
        { class: 'language-grid', role: 'radiogroup', 'aria-label': tr('step2.legend') },
        options.map((option) => {
          const input = h('input', {
            type: 'radio',
            name: 'wizard-language',
            value: option.value,
            checked: state.language === option.value,
            on: {
              change: () => chooseLanguage(option.value),
            },
          });
          return h(
            'label',
            {
              class: `radio-card${state.language === option.value ? ' is-selected' : ''}`,
              dataset: { language: option.value },
            },
            input,
            h(
              'span',
              { class: 'radio-card__body' },
              h('span', { class: 'radio-card__title', text: option.title }),
              h('span', { class: 'radio-card__desc', text: option.desc }),
            ),
            h('span', { class: 'radio-card__mark', 'aria-hidden': 'true' }),
          );
        }),
      ),
    ),
    ...(state.profileError ? [callout('error', state.profileError)] : []),
    stepFooter(
      button(tr('common.back'), { variant: 'ghost', onClick: () => ctx.goTo(1) }),
      button(tr('common.next'), { variant: 'primary', onClick: () => ctx.goTo(3) }),
    ),
  );
}

/**
 * Switches the wizard language, re-renders immediately and persists the choice.
 * Shared by the step 2 radio cards and the top-bar language switch.
 */
export function changeLanguage(ctx: WizardContext, language: Language): void {
  if (language === ctx.state.language) return;
  ctx.state.language = language;
  ctx.state.profileError = undefined;
  // Immediate i18n: re-render header, stepper and this step in the new language.
  ctx.rerender();
  void persistLanguage(ctx, language);
}

async function persistLanguage(ctx: WizardContext, language: Language): Promise<void> {
  try {
    const response = await sendRequest<SetProfileResponse>({
      type: 'SET_PROFILE',
      language,
    });
    if (!response.ok && response.error) {
      // Only surface the error if the user is still on step 2 and has not
      // switched language again in the meantime.
      if (ctx.state.step === 2 && ctx.state.language === language) {
        ctx.state.profileError = describeError(
          ctx.state.language,
          response.error.code,
          response.error.detail,
        );
        ctx.rerenderIfStep(2);
      }
    }
  } catch (error) {
    if (ctx.state.step === 2 && ctx.state.language === language) {
      const payload = errorToPayload(error);
      ctx.state.profileError = describeError(
        ctx.state.language,
        payload.code,
        payload.detail,
      );
      ctx.rerenderIfStep(2);
    }
  }
}
