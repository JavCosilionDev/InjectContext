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
  // 4. Popup: active status, provider, registry count, folder, Reconfigure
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
  ]);
  assert.equal(popupState.note, 'Phase 1 · HUD and injection in Phase 2');
  assert.equal(popupState.button, 'Reconfigure');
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
  // 6. Reconfigure: popup opens a new wizard tab reusing folder + registry
  // -------------------------------------------------------------------------
  await clickText(pop.cdp, '.popup__actions .btn', 'Reconfigure');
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
  await waitStep(wiz2, 'Welcome to InjectContext', 20000);
  const wiz2State = await wiz2.evaluate(`(() => ({
    lang: document.documentElement.lang,
    title: document.title,
    pill: (document.querySelector('.status-pill')?.textContent || '').trim(),
    activeClass: Boolean(document.querySelector('.status-pill--active')),
    phase: (document.querySelector('.phase-pill')?.textContent || '').trim(),
    langActive: (document.querySelector('.lang-switch__btn.is-active')?.textContent || '').trim(),
    footer: (document.querySelector('.wizard-footer')?.textContent || '').trim().replace(/\\s+/g, ' '),
  }))()`);
  console.log('[wizard2] booted:', JSON.stringify(wiz2State));
  assert.equal(wiz2State.lang, 'en');
  assert.equal(wiz2State.title, 'Wizard — InjectContext');
  assert.equal(wiz2State.pill, 'Active');
  assert.equal(wiz2State.activeClass, true);
  assert.equal(wiz2State.phase, 'Phase 1 · Local only');
  assert.equal(wiz2State.langActive, 'EN');
  assert.ok(wiz2State.footer.includes('Everything happens in your browser. No servers, no telemetry.'));
  assert.ok(wiz2State.footer.includes('v0.1.0'));
  await wiz2.screenshot(join(SHOTS, '12-wizard-reconfigured.png'));
  console.log('[shot] 12-wizard-reconfigured.png');

  await clickText(wiz2, '.step-footer .btn', 'Get started');
  await waitStep(wiz2, 'Choose your language', 5000);
  await clickText(wiz2, '.step-footer .btn', 'Next');
  await waitStep(wiz2, 'Destination folder', 5000);

  // Step 3 re-checks the remembered handle; if Chrome reports "prompt" the
  // wizard shows "Reconnect folder" and we grant permission with a click.
  let remembered = await waitFor(() => wiz2.evaluate(rememberFolderExpr), {
    timeout: 25000,
    interval: 200,
    label: 'remembered folder outcome',
  });
  console.log('[wizard2] remembered folder:', JSON.stringify(remembered));
  if (remembered.cls.includes('callout--warning') && remembered.buttons.includes('Reconnect folder')) {
    await clickText(wiz2, '.folder-actions .btn', 'Reconnect folder');
    remembered = await waitFor(async () => {
      const state = await wiz2.evaluate(rememberFolderExpr);
      return state && /callout--(success|error)/.test(state.cls) ? state : null;
    }, { timeout: 25000, interval: 200, label: 'reconnected folder outcome' });
    console.log('[wizard2] after reconnect:', JSON.stringify(remembered));
  }
  if (!remembered.cls.includes('callout--success')) {
    await wiz2.screenshot(join(SHOTS, '99-step3-remembered-failure.png')).catch(() => {});
    throw new Error('Remembered folder step failed: ' + JSON.stringify(remembered));
  }
  assert.ok(remembered.text.includes('Folder ready: injectcontext-data'), remembered.text);
  assert.ok(remembered.text.includes('already contains 2 chats'), remembered.text);
  await wiz2.screenshot(join(SHOTS, '13-folder-remembered.png'));
  console.log('[shot] 13-folder-remembered.png');

  await clickText(wiz2, '.step-footer .btn', 'Next');
  await waitStep(wiz2, 'Scan DeepSeek chats', 5000);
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
  await wiz2.screenshot(join(SHOTS, '14-scan-resaved.png'));
  console.log('[shot] 14-scan-resaved.png');

  assert.deepEqual(wiz2.exceptions, [], 'uncaught exceptions in the second wizard page');
  assert.deepEqual(pop.cdp.exceptions, [], 'uncaught exceptions in the popup page');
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
