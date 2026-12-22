// End-to-end smoke test for InjectContext v0.1.0 in real Chrome (headless=new).
// Real extension (dist/), real content script, real service worker, real
// IndexedDB; only the DeepSeek page (synthetic SPA served via CDP Fetch) and
// the native folder picker (stubbed with an OPFS directory handle) are simulated.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { connect, listTargets, newTab, sleep, waitFor } from './cdp.mjs';
import {
  SHOTS,
  connectToServiceWorker,
  launch,
  openExtensionPage,
  openPage,
} from './env.mjs';
import { DEEPSEEK_HTML, DEEPSEEK_START_URL } from './page-html.mjs';
import { walkWizard } from './walk.mjs';
import { verifyDisk } from './verify.mjs';
import {
  READ_HANDLE_FILES_EXPR,
  READ_PAGE_OPFS_EXPR,
  clickText,
  count,
  texts,
  waitStep,
} from './helpers.mjs';

const PORT = 9345;
const env = await launch(PORT);
let ds;
let wiz;
let pop;
let sw;
let wiz2;

const rememberFolderExpr = `(() => {
  const callouts = Array.from(document.querySelectorAll('#step-panel .callout')).map((c) => ({
    cls: c.className,
    text: c.textContent.trim().replace(/\\s+/g, ' '),
  }));
  const decisive = callouts.find((c) => /callout--(success|error|warning)/.test(c.cls));
  return decisive
    ? { ...decisive, buttons: Array.from(document.querySelectorAll('.folder-actions .btn')).map((b) => b.textContent.trim()) }
    : null;
})()`;

try {
  // -------------------------------------------------------------------------
  // 1. Synthetic DeepSeek tab (Fetch interception serves the local SPA HTML)
  // -------------------------------------------------------------------------
  const dsTarget = await newTab(PORT, 'about:blank');
  ds = await connect(dsTarget.webSocketDebuggerUrl);
  await ds.send('Page.enable');
  await ds.send('Runtime.enable');
  await ds.viewport(1280, 900);
  await ds.send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://chat.deepseek.com/*', requestStage: 'Request' }],
  });
  let docsFulfilled = 0;
  let othersFulfilled = 0;
  ds.on('Fetch.requestPaused', (params) => {
    const isDoc = params.resourceType === 'Document';
    const request = isDoc
      ? {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' },
          ],
          body: Buffer.from(DEEPSEEK_HTML, 'utf8').toString('base64'),
        }
      : { requestId: params.requestId, responseCode: 204, responseHeaders: [] };
    ds.send('Fetch.fulfillRequest', request)
      .then(() => {
        if (isDoc) docsFulfilled += 1;
        else othersFulfilled += 1;
      })
      .catch((error) => console.error('[ds] fulfill failed:', error.message));
  });
  await ds.send('Page.navigate', { url: DEEPSEEK_START_URL });
  await waitFor(() => ds.evaluate('window.__IC_READY__ === true'), {
    timeout: 15000,
    label: 'synthetic DeepSeek page',
  });
  const dsState = await ds.evaluate(
    `({ href: location.href, links: Array.from(document.querySelectorAll('a[href^="/a/chat/s/"]')).map((a) => a.title) })`,
  );
  console.log(
    `[ds] synthetic page ready: links=${JSON.stringify(dsState.links)} docsServed=${docsFulfilled} otherRequests=${othersFulfilled}`,
  );
  assert.equal(dsState.links.length, 3);
  await sleep(600); // let the content script inject at document_idle

  // -------------------------------------------------------------------------
  // 2. Wizard: welcome -> language -> folder -> scan -> save -> activate
  // -------------------------------------------------------------------------
  sw = await connectToServiceWorker(env);
  wiz = await openExtensionPage(env, sw, 'wizard.html', { width: 1280, height: 900 });
  let walkResult;
  try {
    walkResult = await walkWizard(wiz.cdp, 'phase1');
  } catch (error) {
    await wiz.cdp.screenshot(join(SHOTS, '99-phase1-failure.png')).catch(() => {});
    console.error('[phase1] wizard exceptions:', JSON.stringify(wiz.cdp.exceptions));
    throw error;
  }
  console.log('[phase1] walk complete; estimated tokens label:', walkResult.tokensText);
  assert.deepEqual(wiz.cdp.exceptions, [], 'uncaught exceptions in the wizard page');

  // The wizard closes its own tab after activation (window.close + tabs.remove).
  await waitFor(
    async () => !(await listTargets(PORT)).some((t) => t.id === wiz.target.id),
    { timeout: 10000, interval: 200, label: 'wizard tab closed after activation' },
  );
  console.log('[phase1] wizard tab closed after activation');

  // -------------------------------------------------------------------------
  // 3. Service worker: badge + mirrored state
  // -------------------------------------------------------------------------
  sw.close();
  sw = await connectToServiceWorker(env);
  const badge = await sw.evaluate('chrome.action.getBadgeText({})');
  const storage = await sw.evaluate('chrome.storage.local.get(null)');
  console.log(
    `[sw] badge=${JSON.stringify(badge)} cachedState=${JSON.stringify(storage.cachedState)} preferredLanguage=${storage.preferredLanguage} fsMode=${storage.fsMode}`,
  );
  assert.equal(badge, 'ON');
  assert.equal(storage.preferredLanguage, 'en');
  assert.equal(storage.fsMode, 'directory');
  assert.equal(storage.cachedState.active, true);
  assert.equal(storage.cachedState.registryCount, 2);
  assert.equal(storage.cachedState.registryIds.length, 2);
  assert.equal(storage.cachedState.folderName, 'injectcontext-data');
  assert.equal(storage.cachedState.folderMode, 'directory');
  assert.equal(storage.cachedState.folderPermission, 'granted');
  assert.equal(storage.cachedState.language, 'en');

  // -------------------------------------------------------------------------
  // 4. Popup: active status, provider, registry count, folder, Scan button
  // -------------------------------------------------------------------------
  pop = await openExtensionPage(env, sw, 'popup.html', { width: 352, height: 640 });
  await waitFor(async () => (await count(pop.cdp, '.popup-rows')) > 0, {
    timeout: 10000,
    label: 'popup ready view',
  });
  const popupState = await pop.cdp.evaluate(`(() => ({
    lang: document.documentElement.lang,
    pill: (document.querySelector('.status-pill')?.textContent || '').trim(),
    pillClass: document.querySelector('.status-pill')?.className || '',
    rows: Array.from(document.querySelectorAll('.popup-row')).map((row) => ({
      label: (row.querySelector('.popup-row__label')?.textContent || '').trim(),
      text: (row.querySelector('.popup-row__value')?.textContent || '').trim().replace(/\\s+/g, ' '),
      number: (row.querySelector('.popup-row__number')?.textContent || '').trim(),
      unit: (row.querySelector('.popup-row__unit')?.textContent || '').trim(),
      warning: Boolean(row.querySelector('.badge--warning')),
    })),
    note: (document.querySelector('.popup__note')?.textContent || '').trim(),
    button: (document.querySelector('.popup__actions .btn')?.textContent || '').trim(),
  }))()`);
  console.log('[popup]', JSON.stringify(popupState));
  assert.equal(popupState.lang, 'en');
  assert.equal(popupState.pill, 'Active');
  assert.ok(popupState.pillClass.includes('status-pill--active'));
  assert.deepEqual(popupState.rows, [
    { label: 'Provider', text: 'chat.deepseek.com', number: '', unit: '', warning: false },
    { label: 'Saved chats', text: '2chats', number: '2', unit: 'chats', warning: false },
    { label: 'Folder', text: 'injectcontext-data', number: '', unit: '', warning: false },
    { label: 'HUD', text: 'Active on DeepSeek', number: '', unit: '', warning: false },
  ]);
  assert.equal(popupState.note, 'Phase 2 · HUD active on DeepSeek');
  assert.equal(popupState.button, 'Scan');
  await pop.cdp.screenshot(join(SHOTS, '11-popup-active.png'));
  console.log('[shot] 11-popup-active.png');

  // -------------------------------------------------------------------------
  // 5. On-disk contract: read the OPFS folder through the stored handle
  // -------------------------------------------------------------------------
  const handleFiles = await pop.cdp.evaluate(READ_HANDLE_FILES_EXPR);
  const pageFiles = await pop.cdp.evaluate(READ_PAGE_OPFS_EXPR);
  const viaHandle = Object.keys(handleFiles.files ?? {}).length;
  const viaPage = Object.keys(pageFiles.files ?? {}).length;
  console.log(
    `[opfs] stored handle=${JSON.stringify(handleFiles.handle)} permission=${handleFiles.permission} error=${handleFiles.error} files=${viaHandle}; page-root files=${viaPage} error=${pageFiles.error}`,
  );
  assert.ok(viaHandle > 0 || viaPage > 0, 'destination folder is empty');
  let diskResult;
  if (viaHandle > 0) diskResult = verifyDisk(handleFiles.files, handleFiles.dirs, 'stored handle');
  if (viaPage > 0) diskResult = verifyDisk(pageFiles.files, pageFiles.dirs, 'page opfs root');
  if (viaHandle > 0 && viaPage > 0) {
    assert.deepEqual(
      Object.keys(pageFiles.files).sort(),
      Object.keys(handleFiles.files).sort(),
      'stored handle and page OPFS root expose different files',
    );
  }
  console.log('[verify] disk contract OK:', JSON.stringify(diskResult));

  // -------------------------------------------------------------------------
  // 6. Scan: popup opens a new wizard tab that boots directly at step 4
  //    (language, folder and activation are already saved)
  // -------------------------------------------------------------------------
  await clickText(pop.cdp, '.popup__actions .btn', 'Scan');
  const wiz2Target = await waitFor(
    async () => {
      const targets = await listTargets(PORT);
      return (
        targets.find(
          (t) =>
            t.type === 'page' &&
            t.url === `chrome-extension://${env.extId}/wizard.html`,
        ) ?? null
      );
    },
    { timeout: 10000, interval: 200, label: 'new wizard tab opened from the popup' },
  );
  wiz2 = await connect(wiz2Target.webSocketDebuggerUrl);
  await wiz2.send('Page.enable');
  await wiz2.send('Runtime.enable');
  await wiz2.viewport(1280, 900);
  await waitStep(wiz2, 'Scan DeepSeek chats', 20000);
  const wiz2State = await wiz2.evaluate(`(() => ({
    lang: document.documentElement.lang,
    title: document.title,
    pill: (document.querySelector('.status-pill')?.textContent || '').trim(),
    activeClass: Boolean(document.querySelector('.status-pill--active')),
    hasPhasePill: Boolean(document.querySelector('.phase-pill')),
    currentStep: (document.querySelector('.stepper__item.is-current .stepper__label')?.textContent || '').trim(),
    doneSteps: document.querySelectorAll('.stepper__item.is-done').length,
    stepKicker: (document.querySelector('.step-kicker')?.textContent || '').trim().replace(/\\s+/g, ' '),
    langActive: (document.querySelector('.lang-switch__btn.is-active')?.textContent || '').trim(),
    footer: (document.querySelector('.wizard-footer')?.textContent || '').trim().replace(/\\s+/g, ' '),
  }))()`);
  console.log('[wizard2] booted:', JSON.stringify(wiz2State));
  assert.equal(wiz2State.lang, 'en');
  assert.equal(wiz2State.title, 'Wizard — InjectContext');
  assert.equal(wiz2State.pill, 'Active');
  assert.equal(wiz2State.activeClass, true);
  assert.equal(wiz2State.hasPhasePill, false, 'the phase pill was removed from the top bar');
  assert.equal(wiz2State.currentStep, 'Scan');
  assert.equal(wiz2State.doneSteps, 3);
  assert.ok(wiz2State.stepKicker.includes('Step 4 of 6'), wiz2State.stepKicker);
  assert.equal(wiz2State.langActive, 'EN');
  assert.ok(wiz2State.footer.includes('Everything happens in your browser. No servers, no telemetry.'));
  assert.ok(wiz2State.footer.includes('v0.1.0'));
  await wiz2.screenshot(join(SHOTS, '12-wizard-scan-step.png'));
  console.log('[shot] 12-wizard-scan-step.png');

  // The scan starts automatically and already-saved chats are flagged.
  const scan2 = await waitFor(
    async () => {
      const state = await wiz2.evaluate(`(() => {
        const rows = document.querySelectorAll('.chat-row').length;
        const err = document.querySelector('#step-panel .callout--error');
        return { rows, error: err ? err.textContent.trim().replace(/\\s+/g, ' ') : '' };
      })()`);
      if (state.rows > 0) return { ok: true, rows: state.rows };
      if (state.error) return { ok: false, error: state.error };
      return null;
    },
    { timeout: 30000, label: 'second scan results' },
  );
  if (!scan2.ok) {
    await wiz2.screenshot(join(SHOTS, '99-scan2-failure.png')).catch(() => {});
    throw new Error('Second scan failed: ' + scan2.error);
  }
  const titles2 = await texts(wiz2, '.chat-row .chat-title');
  const badges2 = await texts(wiz2, '.chat-row .badge');
  console.log('[wizard2] second scan:', JSON.stringify(titles2), JSON.stringify(badges2));
  assert.deepEqual(titles2, ['Paella recipe', 'Trip to Japan', 'Project ideas']);
  assert.deepEqual(badges2, ['Already saved', 'Already saved', 'New']);
  const stepperState = await wiz2.evaluate(`Array.from(document.querySelectorAll('.stepper__btn')).map((b) => b.disabled)`);
  assert.deepEqual(stepperState, [false, false, false, true, true, true]);
  await wiz2.screenshot(join(SHOTS, '13-scan-resaved.png'));
  console.log('[shot] 13-scan-resaved.png');

  assert.deepEqual(pop.cdp.exceptions, [], 'uncaught exceptions in the popup page');

  // -------------------------------------------------------------------------
  // 7. HUD on the synthetic DeepSeek tab (Phase 2/3)
  //    The DeepSeek tab was opened before activation and never reloaded: the
  //    HUD must appear reactively through chrome.storage.onChanged.
  // -------------------------------------------------------------------------
  const hudExpr = `(() => {
    const host = document.getElementById('injectcontext-hud-root');
    if (!host || !host.shadowRoot) return null;
    const root = host.shadowRoot;
    const q = (sel) => root.querySelector(sel);
    const panel = q('.hud-panel');
    const pill = q('.hud-pill');
    const select = q('.hud-select');
    const status = q('.hud-status');
    const primary = q('.hud-actions .hud-btn--primary');
    const modal = q('.hud-modal-backdrop');
    const composer = document.getElementById('composer');
    return {
      host: {
        position: host.style.position,
        right: host.style.right,
        bottom: host.style.bottom,
        zIndex: host.style.zIndex,
        pointerEvents: host.style.pointerEvents,
      },
      hosts: document.querySelectorAll('#injectcontext-hud-root').length,
      pageLeak: document.querySelector('.hud-pill') !== null,
      collapsed: panel.classList.contains('is-hidden'),
      pillHidden: pill.classList.contains('is-hidden'),
      pillLabel: (q('.hud-pill__label')?.textContent || '').trim(),
      pillTokens: (q('.hud-pill__tokens')?.textContent || '').trim(),
      title: (q('.hud-title')?.textContent || '').trim(),
      budget: (q('.hud-budget')?.textContent || '').trim(),
      options: Array.from(select.options).map((o) => o.textContent.trim()),
      selectDisabled: select.disabled,
      status: (status.textContent || '').trim(),
      statusHidden: status.hidden,
      statusClass: status.className,
      errorHidden: q('.hud-error').hidden,
      errorText: (q('.hud-error__text')?.textContent || '').trim(),
      retryHidden: q('.hud-retry').hidden,
      loadDisabled: primary.disabled,
      loadText: (primary.textContent || '').trim(),
      modalHidden: modal.hidden,
      modalTitle: (q('.hud-modal__title')?.textContent || '').trim(),
      modalText: q('.hud-textarea')?.value || '',
      modalReadOnly: q('.hud-textarea')?.readOnly === true,
      copyText: (q('.hud-modal__actions .hud-btn--primary')?.textContent || '').trim(),
      modalFeedback: (q('.hud-modal__feedback')?.textContent || '').trim(),
      composerValue: composer ? composer.value : null,
      composerFocused: document.activeElement === composer,
      path: location.pathname,
      messages: document.querySelectorAll('.ds-message').length,
      sendClicks: window.__sendClicks,
      enterEvents: window.__enterEvents,
    };
  })()`;
  const hud = async () => ds.evaluate(hudExpr);
  const pickHudOption = (title) =>
    ds.evaluate(`(() => {
      const root = document.getElementById('injectcontext-hud-root').shadowRoot;
      const select = root.querySelector('.hud-select');
      const option = Array.from(select.options).find((o) => o.textContent.trim().startsWith(${JSON.stringify(title)}));
      if (!option) return false;
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
  const hudLog = (label, state) => {
    const summary = {
      ...state,
      modalText: state.modalText ? `[${state.modalText.length} chars]` : '',
      composerValue: state.composerValue ? `[${state.composerValue.length} chars]` : state.composerValue,
    };
    console.log(`[hud] ${label}:`, JSON.stringify(summary));
  };

  await ds.evaluate(`(() => {
    window.__sendClicks = 0;
    window.__enterEvents = 0;
    document.getElementById('send').addEventListener('click', () => { window.__sendClicks += 1; });
    document.addEventListener('keydown', (event) => { if (event.key === 'Enter') window.__enterEvents += 1; });
    document.getElementById('composer').value = '';
    return true;
  })()`);

  // HUD appears mounted, collapsed and isolated on the existing chat.
  await waitFor(
    async () => {
      const state = await hud();
      return state && state.options.length === 3 && state.pillLabel === 'Context' ? state : null;
    },
    { timeout: 10000, interval: 150, label: 'HUD mounted on the existing chat' },
  );
  const hudInitial = await hud();
  hudLog('collapsed', hudInitial);
  assert.equal(hudInitial.hosts, 1);
  assert.equal(hudInitial.pageLeak, false, 'HUD internals must stay inside the Shadow DOM');
  assert.equal(hudInitial.host.position, 'fixed');
  assert.equal(hudInitial.host.right, '16px');
  assert.equal(hudInitial.host.bottom, '16px');
  assert.equal(hudInitial.host.zIndex, '2147483647');
  assert.equal(hudInitial.host.pointerEvents, 'none');
  assert.equal(hudInitial.collapsed, true);
  assert.equal(hudInitial.pillHidden, false);
  assert.equal(hudInitial.pillTokens, '—');
  assert.equal(hudInitial.title, 'Context to load');
  assert.equal(hudInitial.budget, 'Max context: 64K · Usable budget: 44.8K (70%)');
  assert.equal(hudInitial.options[0], 'Choose a chat…');
  assert.match(hudInitial.options[1], /^Paella recipe \(≈[\d.]+K? tok\)$/);
  assert.match(hudInitial.options[2], /^Trip to Japan \(≈[\d.]+K? tok\)$/);
  assert.equal(hudInitial.selectDisabled, true);
  assert.equal(hudInitial.loadDisabled, true);
  assert.equal(hudInitial.errorHidden, true);
  assert.equal(hudInitial.modalHidden, true);
  assert.equal(hudInitial.composerValue, '');
  await ds.screenshot(join(SHOTS, '15-hud-collapsed.png'));
  console.log('[shot] 15-hud-collapsed.png');

  // Expand the panel with a real click on the pill.
  await ds.evaluate(
    `(() => { document.getElementById('injectcontext-hud-root').shadowRoot.querySelector('.hud-pill').click(); return true; })()`,
  );
  await waitFor(async () => ((await hud())?.collapsed === false ? true : null), {
    timeout: 5000,
    label: 'HUD panel expanded',
  });
  const hudExpanded = await hud();
  hudLog('expanded', hudExpanded);
  assert.equal(hudExpanded.pillHidden, true);
  assert.equal(hudExpanded.selectDisabled, false);
  assert.equal(hudExpanded.loadDisabled, true);
  assert.equal(hudExpanded.statusHidden, true);
  await ds.screenshot(join(SHOTS, '16-hud-expanded.png'));
  console.log('[shot] 16-hud-expanded.png');

  // Select the saved "Paella recipe" chat: 100% preview, no truncation.
  assert.equal(await pickHudOption('Paella recipe'), true);
  await waitFor(
    async () => {
      const state = await hud();
      return state && /^100% will be loaded \(≈[\d.]+K?\)$/.test(state.status) && !state.loadDisabled
        ? state
        : null;
    },
    { timeout: 8000, interval: 120, label: 'HUD 100% preview for Paella recipe' },
  );
  const hudSelected = await hud();
  hudLog('selected', hudSelected);
  assert.equal(hudSelected.statusClass.includes('hud-status--ok'), true);
  assert.equal(hudSelected.pillTokens === '—', false, 'pill shows the selected chat tokens once collapsed');
  assert.equal(hudSelected.loadText, 'Load into chat');

  // Load into the composer: text pasted and focused, never sent.
  await ds.evaluate(
    `(() => { document.getElementById('injectcontext-hud-root').shadowRoot.querySelector('.hud-actions .hud-btn--primary').click(); return true; })()`,
  );
  await waitFor(
    async () => {
      const state = await hud();
      return state && state.composerValue?.includes('[Fin del contexto]') && state.loadText === 'Loaded ✓'
        ? state
        : null;
    },
    { timeout: 8000, interval: 120, label: 'HUD context pasted into the composer' },
  );
  const hudLoaded = await hud();
  hudLog('loaded', hudLoaded);
  const paella = hudLoaded.composerValue;
  assert.ok(paella.startsWith('[Contexto de conversación previa — InjectContext]\n\n'));
  // Instructions go ABOVE --- RESUMEN ---: continuation, only read the context,
  // role adoption, " - n" name and latest-decisions rule.
  assert.ok(paella.includes('--- INSTRUCCIONES ---'));
  assert.ok(
    paella.indexOf('--- INSTRUCCIONES ---') < paella.indexOf('--- RESUMEN ---'),
    'instructions must come before the summary',
  );
  assert.ok(paella.includes('Esta conversación es la continuación de otro chat.'));
  assert.ok(paella.includes('Lee y guarda únicamente el contexto que se incluye a continuación'));
  assert.ok(paella.includes('Toma el rol adecuado según el contexto del chat'));
  assert.ok(paella.includes('ingeniero en software senior experto en desarrollo web'));
  assert.ok(paella.includes('docente con experiencia impartiendo clases de inglés'));
  assert.ok(paella.includes('el mismo nombre del chat anterior seguido de " - n"'));
  assert.ok(paella.includes('solo los cambios y decisiones más recientes'));
  assert.ok(paella.includes('no lo consideres activo en el proyecto'));
  assert.ok(paella.includes('se habló alguna vez pero que ya no está en el proyecto'));
  assert.ok(paella.includes('confirma que estás listo para el siguiente mensaje'));
  assert.ok(paella.includes('--- RESUMEN ---\n[summary] Título: Paella recipe - 1\nInicio: '));
  assert.ok(paella.includes('--- MENSAJES ---\n[user] How do I make paella?'));
  assert.ok(paella.includes('[assistant] Use bomba rice and saffron.'));
  assert.ok(paella.includes('[user] And for vegans?'));
  assert.ok(paella.includes('[assistant] Swap seafood for mushrooms and beans.'));
  assert.ok(paella.trimEnd().endsWith('[Fin del contexto]'));
  assert.equal(paella.includes('secret'), false, 'thinking blocks must never be injected');
  assert.equal(paella.includes('Contexto truncado'), false);
  assert.equal(hudLoaded.composerFocused, true, 'composer must be focused after insertion');
  assert.equal(hudLoaded.modalHidden, true);
  assert.equal(hudLoaded.errorHidden, true);
  assert.equal(hudLoaded.sendClicks, 0, 'the send button must never be clicked');
  assert.equal(hudLoaded.enterEvents, 0, 'no Enter/Submit event may be dispatched');
  await ds.screenshot(join(SHOTS, '17-hud-loaded.png'));
  console.log('[shot] 17-hud-loaded.png');
  await sleep(500);
  const afterWait = await hud();
  assert.equal(afterWait.composerValue, paella, 'no auto-send after loading');
  assert.equal(afterWait.sendClicks, 0);
  assert.equal(afterWait.enterEvents, 0);
  // The "Loaded ✓" confirmation reverts to the primary label after ~2 s.
  await waitFor(async () => ((await hud())?.loadText === 'Load into chat' ? true : null), {
    timeout: 5000,
    interval: 150,
    label: 'Loaded feedback reverted',
  });

  // Copy fallback modal when the composer is not usable (hidden).
  await ds.evaluate(
    `(() => { const composer = document.getElementById('composer'); composer.value = ''; composer.style.display = 'none'; return true; })()`,
  );
  await ds.evaluate(
    `(() => { document.getElementById('injectcontext-hud-root').shadowRoot.querySelector('.hud-actions .hud-btn--primary').click(); return true; })()`,
  );
  await waitFor(
    async () => {
      const state = await hud();
      return state && !state.modalHidden && state.errorText === 'Could not insert the text' ? state : null;
    },
    { timeout: 8000, interval: 120, label: 'copy fallback modal opened' },
  );
  const hudModal = await hud();
  hudLog('copy-modal', hudModal);
  assert.equal(hudModal.errorHidden, false);
  assert.equal(hudModal.errorText, 'Could not insert the text');
  assert.equal(hudModal.retryHidden, true);
  assert.equal(hudModal.modalTitle, 'Could not insert the text');
  assert.equal(hudModal.modalReadOnly, true);
  // This is the second load of "Paella recipe": the context name advances to " - 2".
  assert.equal(
    hudModal.modalText,
    paella.replace('Título: Paella recipe - 1', 'Título: Paella recipe - 2'),
    'the modal offers the same context text with the incremented " - n" suffix',
  );
  assert.equal(hudModal.copyText, 'Copy');
  assert.equal(hudModal.modalFeedback, '');
  assert.equal(hudModal.loadText, 'Load into chat');
  assert.equal(hudModal.composerValue, '');
  await ds.screenshot(join(SHOTS, '18-hud-copy-modal.png'));
  console.log('[shot] 18-hud-copy-modal.png');

  // Real mouse click on "Copy": either the Clipboard API succeeds or the
  // manual-copy hint is shown (headless clipboard permission can vary).
  const copyRect = await ds.evaluate(`(() => {
    const root = document.getElementById('injectcontext-hud-root').shadowRoot;
    const rect = root.querySelector('.hud-modal__actions .hud-btn--primary').getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  await ds.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: copyRect.x, y: copyRect.y });
  await ds.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: copyRect.x,
    y: copyRect.y,
    button: 'left',
    clickCount: 1,
  });
  await ds.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: copyRect.x,
    y: copyRect.y,
    button: 'left',
    clickCount: 1,
  });
  const copied = await waitFor(
    async () => {
      const state = await hud();
      if (!state) return null;
      if (state.copyText === 'Copied ✓' || state.modalFeedback) return state;
      return null;
    },
    { timeout: 5000, interval: 120, label: 'copy button feedback' },
  );
  hudLog('after-copy', copied);
  const copySucceeded = copied.copyText === 'Copied ✓' && copied.modalFeedback === 'Copied ✓';
  if (!copySucceeded) {
    assert.equal(copied.modalFeedback, 'Could not copy. Select the text and press Ctrl+C.');
    assert.equal(copied.copyText, 'Copy');
  }
  console.log('[hud] clipboard result:', copySucceeded ? 'Copied ✓' : 'manual-copy hint (clipboard unavailable in headless)');

  // Close the modal with its button (the panel stays expanded), then restore
  // the composer.
  await ds.evaluate(
    `(() => { document.getElementById('injectcontext-hud-root').shadowRoot.querySelector('.hud-modal__actions .hud-btn--secondary').click(); return true; })()`,
  );
  await waitFor(async () => ((await hud())?.modalHidden === true ? true : null), {
    timeout: 5000,
    label: 'copy modal closed',
  });
  const hudClosed = await hud();
  assert.equal(hudClosed.collapsed, false);
  assert.equal(hudClosed.errorHidden, false);
  await ds.evaluate(
    `(() => { const composer = document.getElementById('composer'); composer.style.display = ''; composer.value = ''; return true; })()`,
  );

  // SPA navigation to a new chat ("/") keeps a single HUD mounted.
  await ds.evaluate(
    `(() => { document.getElementById('new-chat').click(); return true; })()`,
  );
  await waitFor(
    async () => {
      const state = await hud();
      return state && state.path === '/' && state.messages === 0 ? state : null;
    },
    { timeout: 5000, interval: 120, label: 'new chat route rendered' },
  );
  await sleep(250);
  assert.equal((await hud()).hosts, 1, 'HUD must not be duplicated after SPA navigation');
  assert.equal((await hud()).collapsed, false);

  assert.equal(await pickHudOption('Trip to Japan'), true);
  await waitFor(
    async () => {
      const state = await hud();
      return state && /^100% will be loaded \(≈[\d.]+K?\)$/.test(state.status) && !state.loadDisabled
        ? state
        : null;
    },
    { timeout: 8000, interval: 120, label: 'HUD preview for Trip to Japan on the new chat' },
  );
  await ds.evaluate(
    `(() => { document.getElementById('injectcontext-hud-root').shadowRoot.querySelector('.hud-actions .hud-btn--primary').click(); return true; })()`,
  );
  await waitFor(
    async () => {
      const state = await hud();
      return state && state.composerValue?.includes('[Fin del contexto]') && state.loadText === 'Loaded ✓'
        ? state
        : null;
    },
    { timeout: 8000, interval: 120, label: 'context loaded in the new chat' },
  );
  const hudNewChat = await hud();
  hudLog('new-chat-loaded', hudNewChat);
  assert.equal(hudNewChat.path, '/');
  assert.ok(hudNewChat.composerValue.startsWith('[Contexto de conversación previa — InjectContext]\n\n'));
  assert.ok(hudNewChat.composerValue.includes('--- INSTRUCCIONES ---'));
  assert.ok(
    hudNewChat.composerValue.indexOf('--- INSTRUCCIONES ---') <
      hudNewChat.composerValue.indexOf('--- RESUMEN ---'),
  );
  assert.ok(hudNewChat.composerValue.includes('[summary] Título: Trip to Japan - 1'));
  assert.ok(hudNewChat.composerValue.includes('[user] Where should I go in Japan?'));
  assert.ok(hudNewChat.composerValue.includes('[assistant] Start in Kyoto, then take the train to Nara.'));
  assert.equal(hudNewChat.composerValue.includes('secret'), false);
  assert.equal(hudNewChat.composerFocused, true);
  assert.equal(hudNewChat.sendClicks, 0);
  assert.equal(hudNewChat.enterEvents, 0);
  assert.equal((await hud()).hosts, 1);
  await ds.screenshot(join(SHOTS, '19-hud-new-chat.png'));
  console.log('[shot] 19-hud-new-chat.png');

  // -------------------------------------------------------------------------
  // 8. HUD refreshes when another chat is saved (no DeepSeek reload)
  //    The wizard tab (already open at step 4) saves "Project ideas"; the HUD
  //    on the DeepSeek tab must list it without remounting or reloading.
  // -------------------------------------------------------------------------
  const pickedProjectIdeas = await wiz2.evaluate(`(() => {
    const row = Array.from(document.querySelectorAll('.chat-row')).find(
      (item) => (item.querySelector('.chat-title')?.textContent || '').trim() === 'Project ideas',
    );
    const checkbox = row?.querySelector('input[type="checkbox"]');
    if (!checkbox) return false;
    checkbox.click();
    return checkbox.checked;
  })()`);
  assert.equal(pickedProjectIdeas, true, 'Project ideas checkbox selected in the wizard');
  // Remember the HUD host DOM node: if the page reloaded or the HUD remounted,
  // this reference would no longer match after the save.
  await ds.evaluate(`(() => {
    window.__icHudHost = document.getElementById('injectcontext-hud-root');
    return Boolean(window.__icHudHost);
  })()`);
  await clickText(wiz2, '.step-footer .btn', 'Next');
  await waitStep(wiz2, 'Confirm and save', 5000);
  await clickText(wiz2, '.step-footer .btn', 'Save 1 chat');
  const save3 = await waitFor(
    async () => {
      const state = await wiz2.evaluate(`(() => {
        const ok = document.querySelector('#step-panel .callout--success');
        const err = document.querySelector('#step-panel .callout--error');
        return {
          done: ok ? ok.textContent.trim().replace(/\\s+/g, ' ') : '',
          error: err ? err.textContent.trim().replace(/\\s+/g, ' ') : '',
        };
      })()`);
      if (state.done.includes('Save complete')) return state;
      if (state.error) throw new Error('Third chat save failed: ' + state.error);
      return null;
    },
    { timeout: 30000, interval: 200, label: 'third chat saved from the wizard' },
  );
  console.log('[wizard2] third save:', JSON.stringify(save3));
  const refreshed = await waitFor(
    async () => {
      const state = await hud();
      return state && state.options.length === 4 ? state : null;
    },
    { timeout: 10000, interval: 200, label: 'HUD refreshed with the newly saved chat' },
  );
  hudLog('registry-refreshed', refreshed);
  assert.equal(refreshed.hosts, 1, 'HUD must not be remounted to refresh');
  // Reading "Project ideas" navigated the synthetic SPA to its chat (expected);
  // the HUD host node is the same and the page was never reloaded.
  const afterRefresh = await ds.evaluate(`({
    sameHost: document.getElementById('injectcontext-hud-root') === window.__icHudHost,
    path: location.pathname,
  })`);
  assert.equal(afterRefresh.sameHost, true, 'the HUD refreshed in place without reloading DeepSeek');
  assert.ok(
    afterRefresh.path === '/' || afterRefresh.path.startsWith('/a/chat/s/'),
    `unexpected path after refresh: ${afterRefresh.path}`,
  );
  assert.equal(refreshed.options[0], 'Choose a chat…');
  assert.match(refreshed.options[3], /^Project ideas \(≈[\d.]+K? tok\)$/);
  assert.equal(refreshed.selectDisabled, false);
  assert.deepEqual(wiz2.exceptions, [], 'uncaught exceptions in the second wizard page');
  await ds.screenshot(join(SHOTS, '20-hud-refreshed-registry.png'));
  console.log('[shot] 20-hud-refreshed-registry.png');

  console.log('[exceptions] ds:', JSON.stringify(ds.exceptions), 'sw:', JSON.stringify(sw.exceptions));

  console.log('\n=== E2E SMOKE TEST PASSED ===');
  console.log('summary:', JSON.stringify({ walk: walkResult, disk: diskResult, badge }));
} catch (error) {
  console.error('\n=== E2E SMOKE TEST FAILED ===');
  console.error(error);
  if (wiz) {
    await wiz.cdp.screenshot(join(SHOTS, '99-failure-wizard.png')).catch(() => {});
    console.error('[failure] wizard exceptions:', JSON.stringify(wiz.cdp.exceptions));
  }
  if (wiz2) {
    await wiz2.screenshot(join(SHOTS, '99-failure-wizard2.png')).catch(() => {});
    console.error('[failure] wizard2 exceptions:', JSON.stringify(wiz2.exceptions));
  }
  if (pop) {
    await pop.cdp.screenshot(join(SHOTS, '99-failure-popup.png')).catch(() => {});
    console.error('[failure] popup exceptions:', JSON.stringify(pop.cdp.exceptions));
  }
  process.exitCode = 1;
} finally {
  for (const cdp of [wiz?.cdp, wiz2, pop?.cdp, ds, sw]) {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
  }
  await env.stop();
}
