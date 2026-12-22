import {
  DATA_FILES,
  HANDLE_DB_NAME,
  HANDLE_DB_VERSION,
  HANDLE_STORE_KEY,
  HANDLE_STORE_NAME,
} from '../lib/constants';
import { AppError, isNotFoundError } from '../lib/errors';
import type { FolderPermission } from '../lib/types';

/**
 * File System Access helpers.
 *
 * The directory handle lives in IndexedDB of the extension origin. That makes
 * it readable from the wizard (which must call `showDirectoryPicker` during a
 * user gesture) and from the background service worker (which performs all
 * writes). FileSystemHandle objects cannot travel through extension messages
 * because Chrome serializes messages as JSON, so IndexedDB is the bridge.
 */

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(HANDLE_DB_NAME, HANDLE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new AppError('INTERNAL_ERROR', 'IndexedDB open failed'));
  });
}

function runHandleTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openHandleDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE_NAME, mode);
        const store = tx.objectStore(HANDLE_STORE_NAME);
        const request = operation(store);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new AppError('INTERNAL_ERROR', 'IndexedDB request failed'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new AppError('INTERNAL_ERROR', 'IndexedDB transaction failed'));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new AppError('INTERNAL_ERROR', 'IndexedDB transaction aborted'));
        };
      }),
  );
}

/** Stores the user's folder handle under the shared `dirHandle` key. */
export async function saveDirectoryHandle(
  handle: FileSystemDirectoryHandle,
): Promise<void> {
  await runHandleTransaction('readwrite', (store) =>
    store.put(handle, HANDLE_STORE_KEY),
  );
}

export async function getDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const value = await runHandleTransaction<unknown>('readonly', (store) =>
    store.get(HANDLE_STORE_KEY),
  );
  return isDirectoryHandle(value) ? value : null;
}

export async function clearDirectoryHandle(): Promise<void> {
  await runHandleTransaction('readwrite', (store) => store.delete(HANDLE_STORE_KEY));
}

function isDirectoryHandle(value: unknown): value is FileSystemDirectoryHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'directory' &&
    typeof (value as { name?: unknown }).name === 'string'
  );
}

/**
 * Chrome's File System Access permission methods are not yet part of the
 * standard TypeScript DOM lib, so we describe the subset we use.
 */
interface PermissionCapableDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
}

/** Reads the current readwrite permission without prompting. */
export async function queryHandlePermission(
  handle: FileSystemDirectoryHandle,
): Promise<FolderPermission> {
  const capable = handle as PermissionCapableDirectoryHandle;
  if (typeof capable.queryPermission !== 'function') {
    throw new AppError(
      'FOLDER_PERMISSION_DENIED',
      'FileSystemDirectoryHandle.queryPermission is not available in this browser',
    );
  }
  try {
    return await capable.queryPermission({ mode: 'readwrite' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError('FOLDER_PERMISSION_DENIED', detail);
  }
}

/**
 * Requests readwrite permission. MUST be called from a user gesture in a
 * window context (wizard or popup), never from the service worker.
 */
export async function requestHandlePermission(
  handle: FileSystemDirectoryHandle,
): Promise<FolderPermission> {
  const capable = handle as PermissionCapableDirectoryHandle;
  if (typeof capable.requestPermission !== 'function') {
    throw new AppError(
      'FOLDER_PERMISSION_DENIED',
      'FileSystemDirectoryHandle.requestPermission is not available in this browser',
    );
  }
  try {
    return await capable.requestPermission({ mode: 'readwrite' });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError('FOLDER_PERMISSION_DENIED', detail);
  }
}

/**
 * Returns the remembered directory handle and guarantees readwrite permission.
 * Throws AppError with a specific code so callers can ask the user to
 * reauthorize the folder in the wizard.
 */
export async function requireDirectoryHandle(): Promise<FileSystemDirectoryHandle> {
  const handle = await getDirectoryHandle();
  if (!handle) throw new AppError('FOLDER_NOT_SELECTED');

  const permission = await queryHandlePermission(handle);
  if (permission === 'granted') return handle;
  if (permission === 'denied') {
    throw new AppError('FOLDER_PERMISSION_DENIED', `Folder "${handle.name}" permission denied`);
  }
  throw new AppError('FOLDER_PERMISSION_PROMPT', `Folder "${handle.name}" needs reauthorization`);
}

/** Ensures a subdirectory exists and returns its handle. */
export async function ensureDirectory(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<FileSystemDirectoryHandle> {
  try {
    return await parent.getDirectoryHandle(name, { create: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError('FOLDER_INIT_FAILED', `Cannot create directory "${name}": ${detail}`);
  }
}

export async function directoryExists(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await parent.getDirectoryHandle(name, { create: false });
    return true;
  } catch (error) {
    if (isNotFoundError(error)) return false;
    // SecurityError/NotAllowedError must not be mistaken for "free name".
    throw error;
  }
}

export async function fileExists(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await parent.getFileHandle(name, { create: false });
    return true;
  } catch (error) {
    if (isNotFoundError(error)) return false;
    throw error;
  }
}

/** Reads a UTF-8 text file, or returns `undefined` if it does not exist. */
export async function readTextFile(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<string | undefined> {
  try {
    const fileHandle = await parent.getFileHandle(name, { create: false });
    const file = await fileHandle.getFile();
    return await file.text();
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw error;
  }
}

/**
 * Writes UTF-8 text. `createWritable` writes to a swap file and only replaces
 * the target on `close()`, so an interrupted write does not truncate the old
 * file.
 */
export async function writeTextFile(
  parent: FileSystemDirectoryHandle,
  name: string,
  content: string,
): Promise<void> {
  let writable: FileSystemWritableFileStream | undefined;
  try {
    const fileHandle = await parent.getFileHandle(name, { create: true });
    writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  } catch (error) {
    if (writable) {
      try {
        await writable.abort();
      } catch {
        // Ignore abort errors; the original error is more useful.
      }
    }
    throw error;
  }
}

export async function removeEntryIfExists(
  parent: FileSystemDirectoryHandle,
  name: string,
): Promise<void> {
  try {
    await parent.removeEntry(name);
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
  }
}

/** Serializes pretty JSON with a trailing newline (the on-disk contract). */
export function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Writes a JSON file through a `.tmp` sibling:
 * 1. Write `name.tmp`, read it back and parse it.
 * 2. Write the validated content to `name`.
 * 3. Remove the temp file.
 *
 * The File System Access API does not expose a portable atomic rename, so this
 * is the closest safe equivalent: a crash can leave a `.tmp` file behind but
 * never a half-written target. For `registry.json` the temp name is fixed to
 * `registry.tmp.json` by the on-disk contract.
 */
export async function writeJsonFile(
  parent: FileSystemDirectoryHandle,
  name: string,
  value: unknown,
  options: { tempName?: string } = {},
): Promise<void> {
  const body = serializeJson(value);
  const tempName = options.tempName ?? `${name}.tmp`;

  await writeTextFile(parent, tempName, body);
  const readBack = await readTextFile(parent, tempName);
  if (readBack === undefined) {
    throw new AppError('SAVE_FAILED', `Temp file ${tempName} disappeared before verification`);
  }
  try {
    JSON.parse(readBack);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError('SAVE_FAILED', `Temp file ${tempName} is not valid JSON: ${detail}`);
  }

  await writeTextFile(parent, name, body);
  await removeEntryIfExists(parent, tempName);
}

/** Parses JSON text into an AppError with a file-specific message. */
export function parseJsonText(
  text: string,
  fileName: string,
  code: 'FILE_CORRUPT' | 'REGISTRY_CORRUPT' | 'CHAT_READ_FAILED' = 'FILE_CORRUPT',
): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AppError(code, `${fileName}: ${detail}`);
  }
}

export { DATA_FILES };
