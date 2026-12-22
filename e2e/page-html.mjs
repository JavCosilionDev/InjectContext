// Synthetic DeepSeek chat page used by the E2E smoke test. It mirrors the DOM
// shape described in src/content/deepseek/selectors.ts (sidebar links,
// virtualized transcript rows, thinking blocks) and behaves like a tiny SPA:
// clicking a sidebar link pushes history and re-renders the transcript.

export const CHATS = {
  '11111111-1111-4111-8111-111111111111': {
    title: 'Paella recipe',
    date: '2026-12-20',
    rows: [
      { role: 'user', text: 'How do I make paella?' },
      {
        role: 'assistant',
        text: 'Use bomba rice and saffron.',
        thinking: 'secret chain of thought paella',
      },
      { role: 'user', text: 'And for vegans?' },
      {
        role: 'assistant',
        text: 'Swap seafood for mushrooms and beans.',
        thinking: 'secret vegan reasoning',
      },
    ],
  },
  '22222222-2222-4222-8222-222222222222': {
    title: 'Trip to Japan',
    date: '2026-12-19',
    rows: [
      { role: 'user', text: 'Where should I go in Japan?' },
      {
        role: 'assistant',
        text: 'Start in Kyoto, then take the train to Nara.',
        thinking: 'secret japan planning',
      },
    ],
  },
  '33333333-3333-4333-8333-333333333333': {
    title: 'Project ideas',
    date: '2026-12-18',
    rows: [
      { role: 'user', text: 'Give me a side project idea.' },
      {
        role: 'assistant',
        text: 'Build a local-first bookmark search tool.',
        thinking: 'secret idea brainstorming',
      },
    ],
  },
};

export const DEEPSEEK_START_URL =
  'https://chat.deepseek.com/a/chat/s/11111111-1111-4111-8111-111111111111';

const CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; color: #111; background: #fff; }
  .app { display: flex; min-height: 100vh; }
  aside.sidebar { width: 260px; flex: none; height: 100vh; overflow-y: auto; border-right: 1px solid #ddd; padding: 12px; background: #fafafa; }
  aside.sidebar a { display: block; padding: 10px 12px; margin-bottom: 6px; border-radius: 8px; color: #111; text-decoration: none; }
  aside.sidebar a[aria-current="page"] { background: #e0e7ff; font-weight: 600; }
  main { flex: 1; padding: 16px 24px; min-width: 0; }
  .ds-virtual-list.ds-scroll-area { height: 260px; overflow-y: auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 8px; }
  [data-virtual-list-item-key] { min-height: 130px; margin-bottom: 10px; }
  .ds-message { border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px; }
  .ds-think-content { color: #999; font-size: 12px; margin-bottom: 6px; }
  .ds-collapsible-text p, .ds-markdown p { margin: 0; }
  .composer { display: flex; gap: 8px; align-items: flex-end; margin-top: 14px; }
  .composer textarea { flex: 1; min-height: 90px; padding: 10px; border: 1px solid #cbd5e1; border-radius: 10px; font: inherit; resize: vertical; }
  .composer button { padding: 10px 16px; border: 0; border-radius: 10px; background: #2563eb; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
`;

const APP_SCRIPT = `
const CHATS = ${JSON.stringify(CHATS)};
const sidebar = document.getElementById('sidebar');
const transcript = document.getElementById('transcript');

function currentId() {
  const m = /^\\/a\\/chat\\/s\\/([^/?#]+)/.exec(location.pathname);
  return m ? m[1].toLowerCase() : null;
}

function renderSidebar() {
  const active = currentId();
  sidebar.innerHTML = '';
  const newChat = document.createElement('a');
  newChat.setAttribute('href', '/');
  newChat.setAttribute('title', 'New chat');
  newChat.setAttribute('id', 'new-chat');
  newChat.textContent = 'New chat';
  newChat.addEventListener('click', (event) => {
    event.preventDefault();
    history.pushState({}, '', '/');
    renderSidebar();
    renderChat();
  });
  sidebar.append(newChat);
  for (const [id, chat] of Object.entries(CHATS)) {
    const link = document.createElement('a');
    link.setAttribute('href', '/a/chat/s/' + id);
    link.setAttribute('title', chat.title);
    link.setAttribute('data-date', chat.date);
    link.textContent = chat.title;
    if (id === active) link.setAttribute('aria-current', 'page');
    link.addEventListener('click', (event) => {
      event.preventDefault();
      history.pushState({}, '', '/a/chat/s/' + id);
      renderSidebar();
      renderChat();
    });
    sidebar.append(link);
  }
}

function renderChat() {
  const id = currentId();
  const chat = CHATS[id];
  transcript.innerHTML = '<div class="ds-virtual-list-items"></div>';
  const list = transcript.firstElementChild;
  if (!chat) {
    document.title = 'New chat - DeepSeek';
    return;
  }
  document.title = chat.title + ' - DeepSeek';
  chat.rows.forEach((row, index) => {
    const holder = document.createElement('div');
    holder.setAttribute('data-virtual-list-item-key', id + '-row-' + index);
    const message = document.createElement('div');
    message.className = 'ds-message';
    if (row.role === 'user') {
      const wrap = document.createElement('div');
      wrap.className = 'ds-collapsible-text';
      const p = document.createElement('p');
      p.textContent = row.text;
      wrap.append(p);
      message.append(wrap);
    } else {
      const think = document.createElement('div');
      think.className = 'ds-think-content';
      const tp = document.createElement('p');
      tp.textContent = row.thinking;
      think.append(tp);
      const mainContent = document.createElement('div');
      mainContent.className = 'ds-assistant-message-main-content';
      const md = document.createElement('div');
      md.className = 'ds-markdown';
      const p = document.createElement('p');
      p.textContent = row.text;
      md.append(p);
      mainContent.append(md);
      message.append(think, mainContent);
    }
    holder.append(message);
    list.append(holder);
  });
  transcript.scrollTop = 0;
}

window.addEventListener('popstate', () => {
  renderSidebar();
  renderChat();
});

renderSidebar();
renderChat();
window.__IC_READY__ = true;
`;

export const DEEPSEEK_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>DeepSeek</title>
<style>${CSS}</style>
</head>
<body>
<div class="app">
  <aside class="sidebar ds-scroll-area" id="sidebar"></aside>
  <main>
    <h1 id="heading" style="font-size:18px;margin:0 0 12px">DeepSeek (synthetic test page)</h1>
    <div id="transcript" class="ds-virtual-list ds-scroll-area"></div>
    <div class="composer">
      <textarea id="composer" class="ds-scroll-area" placeholder="Message DeepSeek"></textarea>
      <button id="send" type="button">Send</button>
    </div>
  </main>
</div>
<script>${APP_SCRIPT}</script>
</body>
</html>
`;
