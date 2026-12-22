import { defineContentScript } from 'wxt/utils/define-content-script';
import { bootHud, registerContentMessageHandler } from '../content';

/**
 * WXT entrypoint for the DeepSeek content script.
 * WXT emits this as `/content-scripts/content.js` and adds the matching
 * `content_scripts` entry to the generated manifest.
 */
export default defineContentScript({
  matches: ['https://chat.deepseek.com/*'],
  runAt: 'document_idle',
  main() {
    registerContentMessageHandler();
    void bootHud();
  },
});
