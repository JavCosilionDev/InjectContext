import { afterEach, describe, expect, it } from 'vitest';
import {
  assertDeepSeekPage,
  cleanInnerText,
  extractSessionIdFromHref,
  findChatScrollContainer,
  getAssistantMessageText,
  getChatLinks,
  getMessageElements,
  getSidebarExpandCandidates,
  getUserMessageText,
  getVirtualItemKey,
  hasLoginIndicators,
  hasVirtualMessageRows,
  isAssistantMessage,
  parseTimestamp,
  readElementTimestamp,
  readLinkDate,
} from '../src/content/deepseek/selectors';

function mount(html: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

afterEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

describe('page validation', () => {
  it('accepts the DeepSeek chat origin', () => {
    expect(assertDeepSeekPage()).toEqual({ ok: true });
    expect(
      assertDeepSeekPage(document, {
        protocol: 'https:',
        hostname: 'chat.deepseek.com',
        pathname: '/a/chat/s/abc',
      }),
    ).toEqual({ ok: true });
  });

  it('rejects other origins and non-https pages', () => {
    expect(
      assertDeepSeekPage(document, {
        protocol: 'http:',
        hostname: 'chat.deepseek.com',
        pathname: '/',
      }),
    ).toEqual({ ok: false, reason: 'UNSUPPORTED_PAGE' });
    expect(
      assertDeepSeekPage(document, {
        protocol: 'https:',
        hostname: 'example.com',
        pathname: '/',
      }),
    ).toEqual({ ok: false, reason: 'UNSUPPORTED_PAGE' });
  });

  it('detects the sign-in route and password forms', () => {
    expect(
      assertDeepSeekPage(document, {
        protocol: 'https:',
        hostname: 'chat.deepseek.com',
        pathname: '/sign_in',
      }),
    ).toEqual({ ok: false, reason: 'LOGIN_REQUIRED' });
    expect(hasLoginIndicators(document, { pathname: '/' })).toBe(false);
    mount('<form><input type="password" /></form>');
    expect(hasLoginIndicators(document, { pathname: '/' })).toBe(true);
  });
});

describe('chat links and sidebar', () => {
  it('extracts session ids from relative and absolute hrefs', () => {
    expect(extractSessionIdFromHref('/a/chat/s/ABC-123')).toBe('abc-123');
    expect(extractSessionIdFromHref('https://chat.deepseek.com/a/chat/s/abc-123?x=1')).toBe(
      'abc-123',
    );
    expect(extractSessionIdFromHref('/a/chat/s/')).toBeUndefined();
    expect(extractSessionIdFromHref('/other')).toBeUndefined();
  });

  it('returns only sidebar chat links, deduplicated and outside messages', () => {
    mount(`
      <aside>
        <a href="/a/chat/s/u1" title="Uno">Uno</a>
        <a href="/a/chat/s/u1" title="Duplicado">Duplicado</a>
        <a href="https://chat.deepseek.com/a/chat/s/u2" title="Dos">Dos</a>
        <a href="/settings">Ajustes</a>
        <div class="ds-message"><a href="/a/chat/s/citation">Cita</a></div>
      </aside>
    `);
    const hrefs = getChatLinks(document).map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual(['/a/chat/s/u1', 'https://chat.deepseek.com/a/chat/s/u2']);
  });

  it('finds sidebar expand candidates in priority order without duplicates', () => {
    mount(`
      <button aria-label="Toggle sidebar" id="a"></button>
      <div role="button" tabindex="0" id="generic1"></div>
      <div role="button" tabindex="0" id="generic2"></div>
    `);
    const ids = getSidebarExpandCandidates(document).map((element) => element.id);
    expect(ids).toEqual(['a', 'generic1', 'generic2']);
  });

  it('does not treat links inside messages as chat links', () => {
    mount('<div class="ds-message"><a href="/a/chat/s/u1">x</a></div>');
    expect(getChatLinks(document)).toHaveLength(0);
  });
});

describe('text extraction', () => {
  it('reads user text without UI noise and keeps paragraph breaks', () => {
    mount(`
      <div class="ds-message" id="m1">
        <div class="ds-collapsible-text">
          <p>Hola <button>Copiar</button></p>
          <p>Segunda línea</p>
        </div>
      </div>
    `);
    const message = document.getElementById('m1') as HTMLElement;
    expect(isAssistantMessage(message)).toBe(false);
    expect(getUserMessageText(message)).toBe('Hola\n\nSegunda línea');
  });

  it('reads assistant final answers and strips thinking blocks', () => {
    mount(`
      <div class="ds-message" id="m2">
        <div class="ds-think-content"><p>razonamiento secreto</p></div>
        <div class="ds-assistant-message-main-content">
          <div class="ds-markdown">
            <p>Respuesta <strong>final</strong></p>
            <ul><li>uno</li><li>dos</li></ul>
          </div>
        </div>
      </div>
    `);
    const message = document.getElementById('m2') as HTMLElement;
    expect(isAssistantMessage(message)).toBe(true);
    const text = getAssistantMessageText(message);
    expect(text).toBe('Respuesta final\n\n- uno\n\n- dos');
    expect(text).not.toContain('razonamiento');
    expect(text).not.toContain('secreto');
  });

  it('falls back to the full assistant turn minus thinking when no main content exists', () => {
    mount(`
      <div class="ds-message" id="m3">
        <div class="ds-think-content">piensa mucho</div>
        <div class="ds-markdown"><p>solo esto</p></div>
      </div>
    `);
    const message = document.getElementById('m3') as HTMLElement;
    const text = getAssistantMessageText(message);
    expect(text).toBe('solo esto');
    expect(text).not.toContain('piensa');
  });

  it('prefers the collapsible text wrapper for user turns', () => {
    mount(`
      <div class="ds-message" id="m4">
        <span class="fbb737a4">texto alternativo</span>
        <div class="ds-collapsible-text">texto preferido</div>
      </div>
    `);
    const message = document.getElementById('m4') as HTMLElement;
    expect(getUserMessageText(message)).toBe('texto preferido');
  });

  it('handles nested ds-message nodes by keeping only the outermost', () => {
    mount(`
      <div class="ds-message" id="outer">
        <div class="ds-collapsible-text">hola</div>
        <div class="ds-message" id="inner"><div class="ds-markdown">dentro</div></div>
      </div>
    `);
    expect(getMessageElements(document).map((element) => element.id)).toEqual(['outer']);
  });

  it('drops svg/style/script noise and collapses nbsp', () => {
    const container = mount(
      '<div id="x"><p>uno&nbsp;dos</p><svg><text>icono</text></svg><script>mal()</script><style>.a{}</style></div>',
    );
    expect(cleanInnerText(container.querySelector('#x') as HTMLElement)).toBe('uno dos');
  });
});

describe('virtual list and scroll containers', () => {
  it('reads virtual row keys from the closest keyed ancestor', () => {
    mount(`
      <div class="ds-virtual-list-items">
        <div data-virtual-list-item-key="row-7">
          <div class="ds-message" id="m5"><div class="ds-markdown">hola</div></div>
        </div>
      </div>
    `);
    const message = document.getElementById('m5') as HTMLElement;
    expect(getVirtualItemKey(message)).toBe('row-7');
    expect(hasVirtualMessageRows(document)).toBe(true);
    expect(getVirtualItemKey(document.body)).toBeUndefined();
  });

  it('finds the explicit virtual list scroll root', () => {
    mount(`
      <div class="ds-virtual-list ds-scroll-area" id="scroll">
        <div class="ds-virtual-list-items">
          <div data-virtual-list-item-key="1"><div class="ds-message"><div class="ds-markdown">hola</div></div></div>
        </div>
      </div>
    `);
    expect(findChatScrollContainer(document)?.id).toBe('scroll');
    expect(hasVirtualMessageRows(document)).toBe(true);
  });
});

describe('timestamps and dates', () => {
  it('parses epoch seconds, milliseconds, numeric strings and ISO strings', () => {
    expect(parseTimestamp(1_700_000_000)).toBe(1_700_000_000_000);
    expect(parseTimestamp(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(parseTimestamp('1700000000')).toBe(1_700_000_000_000);
    const iso = '2026-05-28T10:00:00.000Z';
    expect(parseTimestamp(iso)).toBe(Date.parse(iso));
    expect(parseTimestamp('')).toBeUndefined();
    expect(parseTimestamp('not a date')).toBeUndefined();
    expect(parseTimestamp(0)).toBeUndefined();
  });

  it('reads timestamps from attributes on the message or an ancestor', () => {
    mount(`
      <div data-timestamp="1700000000">
        <div class="ds-message" id="m6"><div class="ds-markdown">x</div></div>
      </div>
      <div class="ds-message" id="m7" data-create-time="2026-05-28T10:00:00.000Z">
        <div class="ds-markdown">y</div>
      </div>
      <div class="ds-message" id="m8">
        <time datetime="2026-05-28T10:00:00.000Z">ayer</time>
        <div class="ds-markdown">z</div>
      </div>
      <div class="ds-message" id="m9"><div class="ds-markdown">sin hora</div></div>
    `);
    expect(readElementTimestamp(document.getElementById('m6') as HTMLElement)).toBe(
      1_700_000_000_000,
    );
    expect(readElementTimestamp(document.getElementById('m7') as HTMLElement)).toBe(
      Date.parse('2026-05-28T10:00:00.000Z'),
    );
    expect(readElementTimestamp(document.getElementById('m8') as HTMLElement)).toBe(
      Date.parse('2026-05-28T10:00:00.000Z'),
    );
    expect(readElementTimestamp(document.getElementById('m9') as HTMLElement)).toBeUndefined();
  });

  it('reads optional YYYY-MM-DD dates from sidebar links', () => {
    mount(`
      <a id="l1" href="/a/chat/s/a" data-date="2026-12-21">A</a>
      <a id="l2" href="/a/chat/s/b" data-date="not-a-date">B</a>
      <a id="l3" href="/a/chat/s/c"><time datetime="2026-05-28T12:00:00">28 may</time></a>
    `);
    expect(readLinkDate(document.getElementById('l1') as HTMLElement)).toBe('2026-12-21');
    expect(readLinkDate(document.getElementById('l2') as HTMLElement)).toBeUndefined();
    expect(readLinkDate(document.getElementById('l3') as HTMLElement)).toBe('2026-05-28');
  });
});
