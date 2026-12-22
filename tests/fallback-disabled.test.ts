import { describe, expect, it } from 'vitest';
import { FS_DOWNLOAD_FALLBACK_ENABLED } from '../src/lib/flags';
import { assertFallbackEnabled, downloadTextFile } from '../src/background/fallback';
import { handleInitFolder } from '../src/background/index';

describe('download fallback flag (default: disabled)', () => {
  it('is disabled by default', () => {
    expect(FS_DOWNLOAD_FALLBACK_ENABLED).toBe(false);
  });

  it('refuses fallback operations with BAD_REQUEST', async () => {
    expect(() => assertFallbackEnabled()).toThrow(/BAD_REQUEST/);
    await expect(downloadTextFile('README.md', 'hola')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('rejects INIT_FOLDER in downloads mode while the flag is off', async () => {
    const response = await handleInitFolder({
      type: 'INIT_FOLDER',
      requestId: 'req-1',
      language: 'es',
      mode: 'downloads',
    });
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe('BAD_REQUEST');
  });
});
