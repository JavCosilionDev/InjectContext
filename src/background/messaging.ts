import { browser } from 'wxt/browser';
import {
  type BackgroundRequest,
  type BackgroundResponse,
  MESSAGE_RETRIES,
  createRequestId,
  isBackgroundRequest,
} from '../messages/contracts';

export * from '../messages/contracts';

/**
 * Sends a typed request to the background service worker and waits for its
 * response. Extension messaging has no built-in timeout, so a promise that
 * never settles would freeze a wizard step forever.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type BackgroundRequestPayload = DistributiveOmit<BackgroundRequest, 'requestId'>;

/**
 * Sends a request without `requestId`; a fresh id is attached automatically.
 * Example: `sendRequest<GetStateResponse>({ type: 'GET_STATE' })`.
 */
export async function sendRequest<T extends BackgroundResponse>(
  payload: BackgroundRequestPayload,
  timeoutMs?: number,
): Promise<T> {
  const message = { ...payload, requestId: createRequestId() } as BackgroundRequest;
  return sendToBackground<T>(message, timeoutMs);
}

export async function sendToBackground<T extends BackgroundResponse>(
  request: BackgroundRequest,
  timeoutMs?: number,
): Promise<T> {
  const response = await withTimeout(
    browser.runtime.sendMessage(request) as Promise<BackgroundResponse | undefined>,
    timeoutMs,
    'BACKGROUND_TIMEOUT',
  );
  if (!response) {
    throw new Error('BACKGROUND_NO_RESPONSE');
  }
  return response as T;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  label: string,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Retries one time when the first attempt times out or the channel closes.
 * Business errors returned by the content script (`ok: false`) are NOT retried
 * here because they represent a definitive answer (login required, no chats…).
 */
export async function withSingleRetry<T>(
  operation: (attempt: number) => Promise<T>,
  isRetryable: (result: T) => boolean,
): Promise<T> {
  let lastResult = await operation(0);
  for (let attempt = 1; attempt <= MESSAGE_RETRIES; attempt += 1) {
    if (!isRetryable(lastResult)) return lastResult;
    lastResult = await operation(attempt);
  }
  return lastResult;
}

export { isBackgroundRequest };
