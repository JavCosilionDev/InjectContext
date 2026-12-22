// Launch Chrome (headless=new), load the unpacked extension from dist/ through
// the browser-level CDP `Extensions.loadUnpacked` command (branded Chrome 160
// ignores --load-extension) and expose small helpers to open pages and talk to
// targets.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, httpJson, newTab, listTargets, sleep, waitFor } from './cdp.mjs';

export const PROJECT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
export const CHROME =
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const DIST = `${PROJECT}/dist`;
export const SHOTS = `${PROJECT}/e2e/shots`;

export async function launch(port) {
  mkdirSync(SHOTS, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), 'ic-e2e-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      // Required by Chrome >= 137 for Extensions.loadUnpacked over CDP.
      '--enable-unsafe-extension-debugging',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const version = await waitFor(async () => {
    try {
      const value = await httpJson(port, '/json/version');
      return value && value.Browser ? value : null;
    } catch {
      return null;
    }
  }, { timeout: 20000, interval: 250, label: 'Chrome DevTools endpoint' });

  const browser = await connect(version.webSocketDebuggerUrl);
  const loaded = await browser.send('Extensions.loadUnpacked', { path: DIST });
  const extId = loaded?.id;
  if (!extId) throw new Error(`Extensions.loadUnpacked returned no id: ${JSON.stringify(loaded)}`);

  const sw = await waitFor(async () => {
    const targets = await listTargets(port);
    return (
      targets.find(
        (t) => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`,
      ) ?? null
    );
  }, { timeout: 15000, interval: 250, label: `service worker of ${extId}` });

  const env = {
    port,
    profile,
    chrome,
    browser,
    extId,
    swTarget: sw,
    async stop() {
      try {
        browser.close();
      } catch {
        // ignore
      }
      try {
        chrome.kill();
      } catch {
        // ignore
      }
      await sleep(600);
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        // ignore (Chrome may still hold a lock for a moment)
      }
    },
  };
  console.log(`[env] Chrome ready on :${port}, extension ${extId} (${version.Browser})`);
  return env;
}

/** Opens a regular http(s)/about: tab and attaches CDP. */
export async function openPage(env, url, { width = 1280, height = 900 } = {}) {
  const target = await newTab(env.port, url);
  const cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.viewport(width, height);
  return { target, cdp, url };
}

export function extensionUrl(env, path) {
  return `chrome-extension://${env.extId}/${path.replace(/^\//, '')}`;
}

export async function connectToServiceWorker(env) {
  const cdp = await connect((await findSwTarget(env)).webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  return cdp;
}

export async function findSwTarget(env) {
  const targets = await listTargets(env.port);
  const sw = targets.find(
    (t) => t.type === 'service_worker' && t.url === `chrome-extension://${env.extId}/background.js`,
  );
  if (!sw) throw new Error(`service worker for ${env.extId} is not running`);
  return sw;
}

/**
 * Opens one of the extension's own pages (wizard.html / popup.html) in a real
 * tab, created by the service worker exactly like the popup's "Reconfigure"
 * button does. `/json/new?url=chrome-extension://...` does not work in Chrome,
 * and a plain about:blank tab cannot navigate to extension pages.
 */
export async function openExtensionPage(env, swCdp, path, { width = 1280, height = 900 } = {}) {
  const url = extensionUrl(env, path);
  const before = new Set((await listTargets(env.port)).map((t) => t.id));
  const created = await swCdp.evaluate(
    `chrome.tabs.create({ url: ${JSON.stringify(url)}, active: true })`,
  );
  // `/json/list` exposes DevTools target ids, not the numeric tab id returned by
  // chrome.tabs.create, so match the freshly created page by URL + new id.
  const target = await waitFor(async () => {
    const targets = await listTargets(env.port);
    return (
      targets.find((t) => t.type === 'page' && !before.has(t.id) && t.url === url) ?? null
    );
  }, { timeout: 10000, interval: 150, label: `extension page ${path}` });
  const cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.viewport(width, height);
  return { target, cdp, url, tabId: created.id };
}

export { httpJson, listTargets, sleep, waitFor };
