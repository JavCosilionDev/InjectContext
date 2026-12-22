/**
 * Returns the first `length` hex characters of the SHA-256 digest of `input`.
 * Uses Web Crypto, available in content scripts, extension pages and the
 * service worker (all secure contexts).
 */
export async function stableHash(input: string, length = 16): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return hex.slice(0, length);
}
