import { defineBackground } from 'wxt/utils/define-background';
import { main } from '../background';

/** WXT entrypoint emitted as `/background.js` (MV3 module service worker). */
export default defineBackground(() => {
  main();
});
