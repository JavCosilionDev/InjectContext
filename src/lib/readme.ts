import { EXTENSION_VERSION } from './constants';
import { t } from './i18n';
import type { Language } from './types';

/**
 * README.md written inside the user's data folder. It documents the on-disk
 * contract and how to run the wizard again, in the language selected in step 2.
 */
export function buildDiskReadme(language: Language): string {
  return t(language, 'diskReadme.content', { version: EXTENSION_VERSION }).trimEnd() + '\n';
}
