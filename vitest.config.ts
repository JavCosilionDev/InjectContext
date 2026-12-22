import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'happy-dom',
    environmentOptions: {
      happyDOM: {
        // The content-script modules validate the page origin, so tests run on
        // the supported DeepSeek origin. Individual tests change the pathname.
        url: 'https://chat.deepseek.com/',
      },
    },
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
  },
});
