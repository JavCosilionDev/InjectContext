import { defineConfig } from 'wxt';

const ICONS = {
  16: 'icons/16.png',
  48: 'icons/48.png',
  128: 'icons/128.png',
} as const;

export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',
  // Emit the loadable extension directly into `dist/` (no `chrome-mv3` subfolder).
  outDirTemplate: '.',
  targetBrowsers: ['chrome'],
  manifestVersion: 3,
  manifest: {
    name: 'InjectContext',
    version: '0.1.0',
    description:
      'Guarda chats de DeepSeek localmente y carga contexto en nuevos chats.',
    permissions: ['storage', 'downloads'],
    host_permissions: ['https://chat.deepseek.com/*'],
    action: {
      default_title: 'InjectContext',
      default_icon: ICONS,
    },
    icons: ICONS,
    // The wizard is opened as an extension tab. Keeping it web-accessible is a
    // contract requirement of v0.1.0 and lets the DeepSeek tab open it if needed.
    web_accessible_resources: [
      {
        resources: ['wizard.html'],
        matches: ['https://chat.deepseek.com/*'],
      },
    ],
  },
});
