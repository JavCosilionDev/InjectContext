// Drives the InjectContext wizard through the complete Phase 1 flow using a
// stub for showDirectoryPicker that returns an OPFS directory handle.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { SHOTS } from './env.mjs';
import { sleep, waitFor } from './cdp.mjs';
import {
  clickSelector,
  clickText,
  count,
  text,
  texts,
  waitStep,
  waitText,
} from './helpers.mjs';

export async function walkWizard(cdp, tag) {
  const shot = async (name) => {
    // Step changes animate opacity for ~250 ms; wait so screenshots are crisp.
    await sleep(380);
    await cdp.screenshot(join(SHOTS, name));
    console.log(`[shot] ${name}`);
  };
  const log = (...parts) => console.log(`[${tag}]`, ...parts);

  // --- Step 1: welcome -----------------------------------------------------
  await waitFor(async () => (await text(cdp, '.step-title')) || null, {
    timeout: 20000,
    label: 'wizard boot',
  });
  log('booted', {
    lang: await cdp.evaluate('document.documentElement.lang'),
    title: await text(cdp, '.step-title'),
    documentTitle: await cdp.evaluate('document.title'),
  });

  if ((await cdp.evaluate('document.documentElement.lang')) !== 'en') {
    await clickText(cdp, '.lang-switch__btn', 'EN');
  }
  await waitStep(cdp, 'Welcome to InjectContext');
  assert.equal(await cdp.evaluate('document.activeElement?.className'), 'step-title');
  assert.equal(await text(cdp, '.status-pill'), 'Inactive');
  assert.equal(await count(cdp, '.stepper__item'), 6);
  await shot('01-welcome-en.png');

  // --- Step 2: language (immediate ES <-> EN re-render) ---------------------
  await clickText(cdp, '.step-footer .btn', 'Get started');
  await waitStep(cdp, 'Choose your language');
  await waitText(cdp, '.stepper__item.is-current .stepper__label', 'Language', 2000);

  // Radio card -> Spanish: the whole shell must switch immediately.
  await clickSelector(cdp, 'label.radio-card[data-language="es"] input');
  await waitStep(cdp, 'Elige el idioma', 3000);
  await waitText(cdp, '.stepper__item.is-current .stepper__label', 'Idioma', 2000);
  assert.equal(await cdp.evaluate('document.documentElement.lang'), 'es');
  assert.equal(await cdp.evaluate('document.title'), 'Asistente — InjectContext');
  assert.equal(await text(cdp, '.phase-pill'), 'Fase 1 · Solo local');
  await shot('02-language-es.png');

  // Radio card -> English: back to English right away.
  await clickSelector(cdp, 'label.radio-card[data-language="en"] input');
  await waitStep(cdp, 'Choose your language', 3000);
  await waitText(cdp, '.stepper__item.is-current .stepper__label', 'Language', 2000);
  assert.equal(await cdp.evaluate('document.documentElement.lang'), 'en');
  assert.equal(await cdp.evaluate('document.title'), 'Wizard — InjectContext');
  await shot('03-language-en.png');

  // --- Step 3: destination folder (OPFS stub for the native picker) ---------
  await clickText(cdp, '.step-footer .btn', 'Next');
  await waitStep(cdp, 'Destination folder');
  await waitFor(async () => (await text(cdp, '.folder-actions')).includes('Choose folder'), {
    timeout: 10000,
    label: 'folder status check (no folder yet)',
  });

  const pickerType = await cdp.evaluate(`(() => {
    window.__icPickerCalls = [];
    window.showDirectoryPicker = async (options) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('injectcontext-data', { create: true });
      window.__icPickerCalls.push({ name: dir.name, mode: options && options.mode });
      return dir;
    };
    return typeof window.showDirectoryPicker;
  })()`);
  assert.equal(pickerType, 'function');

  await clickText(cdp, '.scan-error-actions .btn, .folder-actions .btn', 'Choose folder');
  const folderOutcome = await waitFor(
    async () => {
      const state = await cdp.evaluate(`(() => {
        const callouts = Array.from(document.querySelectorAll('#step-panel .callout')).map((c) => ({
          cls: c.className,
          text: c.textContent.trim().replace(/\\s+/g, ' '),
        }));
        const decisive = callouts.find((c) => /callout--(success|error|warning)/.test(c.cls));
        return decisive ? decisive : null;
      })()`);
      return state;
    },
    { timeout: 30000, interval: 200, label: 'folder initialization outcome' },
  );
  log('folder outcome:', folderOutcome.cls, '::', folderOutcome.text.slice(0, 220));
  if (!folderOutcome.cls.includes('callout--success')) {
    await shot('03-folder-error.png');
    throw new Error(`Folder initialization failed: ${folderOutcome.cls} :: ${folderOutcome.text}`);
  }
  assert.ok(folderOutcome.text.includes('Folder ready: injectcontext-data'), folderOutcome.text);
  assert.equal(await cdp.evaluate('window.__icPickerCalls.length'), 1);
  await shot('04-folder-ready.png');

  // --- Step 4: scan and select ---------------------------------------------
  await clickText(cdp, '.step-footer .btn', 'Next');
  await waitStep(cdp, 'Scan DeepSeek chats');
  const scanOutcome = await waitFor(
    async () => {
      const state = await cdp.evaluate(`(() => {
        const rows = document.querySelectorAll('.chat-row').length;
        const err = document.querySelector('#step-panel .callout--error');
        return { rows, error: err ? err.textContent.trim().replace(/\\s+/g, ' ') : '' };
      })()`);
      if (state.rows > 0) return { ok: true, rows: state.rows };
      if (state.error) return { ok: false, error: state.error };
      return null;
    },
    { timeout: 30000, label: 'scan results' },
  );
  if (!scanOutcome.ok) {
    await shot('05-scan-error.png');
    throw new Error(`Scan failed: ${scanOutcome.error}`);
  }
  log('scan rows:', scanOutcome.rows);
  const titles = await texts(cdp, '.chat-row .chat-title');
  const dates = await texts(cdp, '.chat-row .chat-cell--date');
  const badges = await texts(cdp, '.chat-row .badge');
  log('titles:', JSON.stringify(titles), 'dates:', JSON.stringify(dates), 'badges:', JSON.stringify(badges));
  assert.deepEqual(titles, ['Paella recipe', 'Trip to Japan', 'Project ideas']);
  assert.deepEqual(dates, ['2026-12-20', '2026-12-19', '2026-12-18']);
  assert.deepEqual(badges, ['New', 'New', 'New']);
  await shot('05-scan.png');

  await clickSelector(cdp, '.chat-row .checkbox', 0);
  await clickSelector(cdp, '.chat-row .checkbox', 1);
  await waitText(cdp, '.scan-meta__count', 'Selected: 2', 3000);
  await shot('06-scan-selected.png');

  // --- Step 5: confirm and save ---------------------------------------------
  await clickText(cdp, '.step-footer .btn', 'Next');
  await waitStep(cdp, 'Confirm and save');
  assert.deepEqual(await texts(cdp, '.save-preview__item'), ['Paella recipe', 'Trip to Japan']);
  await shot('07-confirm.png');

  await clickText(cdp, '.step-footer .btn', 'Save 2 chats');
  await waitFor(async () => (await count(cdp, '.progress-card')) > 0, {
    timeout: 5000,
    interval: 100,
    label: 'save progress card',
  });
  await sleep(350);
  await shot('08-saving.png');

  const saveOutcome = await waitFor(
    async () => {
      const state = await cdp.evaluate(`(() => {
        const stats = Array.from(document.querySelectorAll('.stat')).map((s) => ({
          value: (s.querySelector('.stat__value')?.textContent || '').trim(),
          label: (s.querySelector('.stat__label')?.textContent || '').trim(),
        }));
        if (stats.length === 0) return null;
        const callouts = Array.from(document.querySelectorAll('#step-panel > .callout')).map((c) =>
          c.className + ' :: ' + c.textContent.trim().replace(/\\s+/g, ' ').slice(0, 160),
        );
        const rows = Array.from(document.querySelectorAll('.result-row')).map((r) =>
          r.textContent.trim().replace(/\\s+/g, ' ').slice(0, 200),
        );
        return { stats, callouts, rows };
      })()`);
      return state;
    },
    { timeout: 60000, interval: 200, label: 'save completion' },
  );
  log('save outcome:', JSON.stringify(saveOutcome));
  assert.deepEqual(saveOutcome.stats[0], { value: '2', label: 'Saved' });
  assert.deepEqual(saveOutcome.stats[1], { value: '0', label: 'Errors' });
  assert.equal(saveOutcome.stats[2].label, 'Estimated tokens');
  assert.match(saveOutcome.stats[2].value, /^≈ [\d,]+$/);
  assert.ok(
    saveOutcome.callouts.some((c) => c.includes('callout--success') && c.includes('Save complete.')),
    JSON.stringify(saveOutcome.callouts),
  );
  await shot('09-saved.png');

  // --- Step 6: activation ----------------------------------------------------
  await clickText(cdp, '.step-footer .btn', 'Continue');
  await waitStep(cdp, 'All set');
  assert.equal(await text(cdp, '.summary-card__primary'), '2 chats were saved in this session.');
  assert.equal(await text(cdp, '.summary-card__secondary'), 'The registry contains 2 chats.');
  await shot('10-activate.png');

  await clickText(cdp, '.step-footer .btn', 'Activate extension');
  await waitText(cdp, '.activate-status', 'Extension activated', 10000);
  await sleep(200);
  return { tokensText: saveOutcome.stats[2].value };
}
