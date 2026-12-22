// DOM helpers for driving the wizard/popup pages through CDP.
import { waitFor, sleep } from './cdp.mjs';

export const sleepMs = sleep;

export async function text(cdp, selector) {
  return cdp.evaluate(`(document.querySelector(${JSON.stringify(selector)})?.textContent || '').trim()`);
}

export async function texts(cdp, selector) {
  return cdp.evaluate(
    `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map((el) => (el.textContent || '').trim())`,
  );
}

export async function count(cdp, selector) {
  return cdp.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

/** Clicks the first enabled element matching `selector` whose text equals (or contains) `label`. */
export async function clickText(cdp, selector, label, { exact = true, index = 0 } = {}) {
  const result = await cdp.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const wanted = ${JSON.stringify(label)};
    const describe = (n) => ((n.textContent || '').trim().replace(/\\s+/g, ' ') + ((n.disabled) ? ' [disabled]' : '')).slice(0, 60);
    let matches = nodes.filter((n) => (n.textContent || '').trim() === wanted);
    if (matches.length === 0) matches = nodes.filter((n) => (n.textContent || '').includes(wanted));
    const enabled = matches.filter((n) => !n.disabled);
    const target = enabled[${index}];
    if (!target) {
      return 'FAILED matches=' + JSON.stringify(matches.map(describe)) + ' all=' + JSON.stringify(nodes.map(describe));
    }
    target.click();
    return 'OK';
  })()`);
  if (result !== 'OK') throw new Error(`clickText(${selector}, ${JSON.stringify(label)}): ${result}`);
}

export async function clickSelector(cdp, selector, index = 0) {
  const result = await cdp.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const target = nodes[${index}];
    if (!target) return 'NOT_FOUND (count=' + nodes.length + ')';
    if (target.disabled) return 'DISABLED';
    target.click();
    return 'OK';
  })()`);
  if (result !== 'OK') throw new Error(`clickSelector(${selector}, ${index}): ${result}`);
}

export async function waitText(cdp, selector, expected, timeout = 20000) {
  return waitFor(
    async () => {
      const value = await cdp.evaluate(
        `(document.querySelector(${JSON.stringify(selector)})?.textContent || '').trim()`,
      );
      return value.includes(expected) ? value : null;
    },
    { timeout, label: `${selector} contains ${JSON.stringify(expected)}` },
  );
}

export async function waitStep(cdp, expectedTitle, timeout = 20000) {
  return waitFor(
    async () => {
      const value = await cdp.evaluate(
        `(document.querySelector('.step-title')?.textContent || '').trim()`,
      );
      return value === expectedTitle ? value : null;
    },
    { timeout, label: `step title ${JSON.stringify(expectedTitle)}` },
  );
}

export async function pageErrors(cdp) {
  return cdp.exceptions.slice();
}

/**
 * Reads the OPFS folder `injectcontext-data` using the directory handle stored
 * in the extension IndexedDB (the same handle the background worker uses).
 */
export const READ_HANDLE_FILES_EXPR = `(async () => {
  const out = { dirs: [], files: {} };
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('injectcontext', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('handles')) {
        request.result.createObjectStore('handles');
      }
    };
  });
  if (!db.objectStoreNames.contains('handles')) { db.close(); return { error: 'no handles store' }; }
  const handle = await new Promise((resolve, reject) => {
    const tx = db.transaction('handles', 'readonly');
    const request = tx.objectStore('handles').get('dirHandle');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  if (!handle) return { error: 'no dirHandle in IndexedDB' };
  out.handle = { name: handle.name, kind: handle.kind };
  try {
    out.permission = typeof handle.queryPermission === 'function'
      ? await handle.queryPermission({ mode: 'readwrite' })
      : 'no-queryPermission';
  } catch (error) {
    out.permission = 'error: ' + String(error);
  }
  async function walk(dir, prefix) {
    for await (const [name, child] of dir.entries()) {
      const path = prefix ? prefix + '/' + name : name;
      if (child.kind === 'directory') {
        out.dirs.push(path);
        await walk(child, path);
      } else {
        const file = await child.getFile();
        out.files[path] = await file.text();
      }
    }
  }
  await walk(handle, '');
  out.dirs.sort();
  return out;
})()`;

/**
 * Reads the OPFS folder `injectcontext-data` from the extension page's own
 * `navigator.storage.getDirectory()` (used to confirm the user-chosen folder
 * really contains the files when it was created from that page).
 */
export const READ_PAGE_OPFS_EXPR = `(async () => {
  const out = { dirs: [], files: {} };
  let base;
  try {
    const root = await navigator.storage.getDirectory();
    base = await root.getDirectoryHandle('injectcontext-data');
  } catch (error) {
    return { error: String(error) };
  }
  async function walk(dir, prefix) {
    for await (const [name, child] of dir.entries()) {
      const path = prefix ? prefix + '/' + name : name;
      if (child.kind === 'directory') {
        out.dirs.push(path);
        await walk(child, path);
      } else {
        const file = await child.getFile();
        out.files[path] = await file.text();
      }
    }
  }
  await walk(base, '');
  out.dirs.sort();
  return out;
})()`;
