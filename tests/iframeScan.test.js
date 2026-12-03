/** @jest-environment jsdom */
import { describe, it, expect, beforeEach } from '@jest/globals';
import { FlashAnalyzer, findFrameUrls, findFrames, scanFrames } from '../analyzer.js';

const P = 'https://site.example/index.html';
const swf = (n) => `<embed src="${n}.swf">`;

function setup(pages, extra = {}) {
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>';
  const fetched = [];
  const statuses = [];
  const fetchHtml = async (url, opts) => {
    fetched.push(url);
    if (opts && opts.signal && opts.signal.aborted) throw Object.assign(new Error('a'), { name: 'AbortError' });
    const html = pages[url];
    return html === undefined ? { ok: false, message: 'blocked' } : { ok: true, html };
  };
  const a = new FlashAnalyzer({ fetchHtml, ...extra });
  const bar = document.getElementById('status-bar');
  new MutationObserver(() => {}).observe(bar, { childList: true });
  const origRender = a._renderStatus.bind(a);
  a._renderStatus = (m) => { statuses.push(m); origRender(m); };
  return { a, fetched, statuses };
}
const urls = (a) => a.state.items.map((i) => i.absoluteUrl);

describe('findFrameUrls', () => {
  it('finds iframe/frame src and markup inside attribute values', () => {
    const html = `<iframe src="/a.html"></iframe>
      <div async_content="&lt;iframe src='https://other.example/c.html'&gt;&lt;/iframe&gt;"></div>`;
    expect(findFrameUrls(html, P)).toEqual([
      'https://site.example/a.html', 'https://other.example/c.html',
    ]);
    expect(findFrameUrls('<frameset><frame src="b.html"></frameset>', P)).toEqual(['https://site.example/b.html']);
  });

  it('skips blank, data:, javascript:, blob:, same page, duplicates and ad hosts', () => {
    const html = `<iframe src="about:blank"></iframe><iframe src="data:text/html,x"></iframe>
      <iframe src="javascript:void(0)"></iframe><iframe src="blob:https://x/1"></iframe>
      <iframe src="${P}#top"></iframe><iframe src="/a.html"></iframe><iframe src="/a.html"></iframe>
      <iframe src="https://googleads.g.doubleclick.net/x"></iframe>
      <iframe src="https://pagead2.googlesyndication.com/x"></iframe>
      <iframe src="https://www.googletagmanager.com/ns.html"></iframe>
      <iframe src="https://www.facebook.com/tr?id=1"></iframe><iframe src=""></iframe>`;
    expect(findFrameUrls(html, P)).toEqual(['https://site.example/a.html']);
  });

  it('returns srcdoc content', () => {
    expect(findFrames(`<iframe srcdoc="&lt;embed src='s.swf'&gt;"></iframe>`, P).srcdocs).toEqual(["<embed src='s.swf'>"]);
  });
});

describe('FlashAnalyzer frame scanning', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('merges page and frame results (page first), dedupes, tracks sourceUrl', async () => {
    const { a } = setup({
      [P]: `${swf('main')}<iframe src="/f1.html"></iframe><iframe src="/f2.html"></iframe>`,
      'https://site.example/f1.html': `${swf('one')}${swf('main')}`,
      'https://site.example/f2.html': swf('two'),
    });
    await a.analyze(P);
    expect(urls(a)).toEqual([
      'https://site.example/main.swf', 'https://site.example/one.swf', 'https://site.example/two.swf',
    ]);
    expect(a.state.items[0].sourceUrl).toBeUndefined();
    expect(a.state.items[1].sourceUrl).toBe('https://site.example/f1.html');
    expect(document.getElementById('status-bar').textContent).toBe(
      `Found 3 Flash items on ${P} (including 2 from embedded frames)`);
    expect(document.getElementById('flash-list').children[1].textContent).toBe('https://site.example/one.swf');
  });

  it('shows "Scanning frame n of m…" and re-enables controls afterwards', async () => {
    const { a, statuses } = setup({
      [P]: '<iframe src="/f1.html"></iframe><iframe src="/f2.html"></iframe>',
      'https://site.example/f1.html': swf('a'), 'https://site.example/f2.html': swf('b'),
    });
    const p = a.analyze(P);
    expect(document.getElementById('analyze-btn').disabled).toBe(true);
    await p;
    expect(statuses).toContain('Scanning frame 1 of 2…');
    expect(statuses).toContain('Scanning frame 2 of 2…');
    expect(document.getElementById('analyze-btn').disabled).toBe(false);
  });

  it('caps at 5 frames per page and depth 5', async () => {
    const pages = { [P]: Array.from({ length: 8 }, (_, i) => `<iframe src="/f${i}.html"></iframe>`).join('') };
    for (let i = 0; i < 8; i++) {
      pages[`https://site.example/f${i}.html`] = i === 0 ? '<iframe src="/d2.html"></iframe>' : swf(`s${i}`);
    }
    pages['https://site.example/d2.html'] = '<iframe src="/d3.html"></iframe>';
    pages['https://site.example/d3.html'] = '<iframe src="/d4.html"></iframe>';
    pages['https://site.example/d4.html'] = '<iframe src="/d5.html"></iframe>' + swf('deep');
    pages['https://site.example/d5.html'] = '<iframe src="/d6.html"></iframe>' + swf('mid');
    pages['https://site.example/d6.html'] = swf('toodeep');
    const { a, fetched } = setup(pages);
    await a.analyze(P);
    expect(fetched).toContain('https://site.example/d4.html');
    expect(fetched).toContain('https://site.example/d5.html');
    expect(fetched).not.toContain('https://site.example/d6.html');
    expect(fetched).not.toContain('https://site.example/f5.html');
    expect(urls(a)).toEqual(expect.arrayContaining(['https://site.example/deep.swf', 'https://site.example/mid.swf']));
    expect(urls(a)).not.toContain('https://site.example/toodeep.swf');
    expect(fetched.filter((u) => /\/f\d\.html$/.test(u))).toHaveLength(5);
  });

  it('skips failed/blocked frames silently', async () => {
    const { a } = setup({
      [P]: '<iframe src="/bad.html"></iframe><iframe src="/ok.html"></iframe>',
      'https://site.example/ok.html': swf('ok'),
    });
    await a.analyze(P);
    expect(a.state.status).toBe('done');
    expect(urls(a)).toEqual(['https://site.example/ok.swf']);
  });

  it('scans srcdoc directly without fetching', async () => {
    const { a, fetched } = setup({ [P]: `<iframe srcdoc="&lt;embed src='https://c.example/s.swf'&gt;"></iframe>` });
    await a.analyze(P);
    expect(fetched).toEqual([P]);
    expect(urls(a)).toEqual(['https://c.example/s.swf']);
  });

  it('detects Ruffle in a frame', async () => {
    const { a } = setup({
      [P]: '<iframe src="/f.html"></iframe>',
      'https://site.example/f.html': '<script src="https://unpkg.com/@ruffle-rs/ruffle"></script>' + swf('a'),
    });
    await a.analyze(P);
    expect(document.getElementById('status-bar').textContent).toMatch(/\(page embeds Ruffle\)$/);
  });

  it('abort cancels the scan', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { a, statuses } = setup({ [P]: '<iframe src="/f.html"></iframe>' }, {
      fetchHtml: async (url) => {
        if (url === P) return { ok: true, html: '<iframe src="/f.html"></iframe>' };
        await gate;
        return { ok: true, html: swf('late') };
      },
    });
    const p = a.analyze(P);
    await new Promise((r) => setTimeout(r, 10));
    a.abort();
    release();
    await p;
    expect(a.state.status).toBe('idle');
    expect(statuses.some((s) => s.startsWith('Found'))).toBe(false);
  });
});

describe('scanFrames', () => {
  it('discards all Frame-derived Items when the signal is aborted (10.5, 10.8)', async () => {
    const c = new AbortController();
    const r = await scanFrames({
      html: '<iframe src="/f.html"></iframe><iframe src="/g.html"></iframe>', pageUrl: P, signal: c.signal,
      fetchHtml: async () => { c.abort(); return { ok: true, html: 'x' }; },
      detectItems: () => [{ url: 'https://e.com/a.swf' }],
    });
    expect(r.items).toEqual([]);
    expect(r.webglItems).toEqual([]);
    expect(r.framesScanned).toBe(0);
  });

  it('keeps page-level results out of scanFrames and drops frame items when aborted mid-scan', async () => {
    const c = new AbortController();
    let calls = 0;
    const r = await scanFrames({
      html: Array.from({ length: 4 }, (_, i) => `<iframe src="/f${i}.html"></iframe>`).join(''),
      pageUrl: P, signal: c.signal,
      fetchHtml: async () => { if (++calls === 2) c.abort(); return { ok: true, html: 'x' }; },
      detectItems: () => [{ url: 'https://e.com/a.swf' }],
    });
    expect(r.items).toEqual([]);
    expect(r.framesScanned).toBe(0);
  });

  it('scans all 5 real frames on a page with 5 ads plus 5 real frames (10.3, 10.12)', async () => {
    const ads = Array.from({ length: 5 }, (_, i) => `<iframe src="https://ads${i}.example.com/a.html"></iframe>`).join('');
    const real = Array.from({ length: 5 }, (_, i) => `<iframe src="/r${i}.html"></iframe>`).join('');
    const pages = { [P]: ads + real };
    for (let i = 0; i < 5; i++) pages[`https://site.example/r${i}.html`] = swf(`r${i}`);
    const { a, fetched } = setup(pages);
    await a.analyze(P);
    expect(fetched.filter((u) => /\/r\d\.html$/.test(u))).toHaveLength(5);
    expect(fetched.some((u) => u.includes('ads'))).toBe(false);
    expect(urls(a)).toHaveLength(5);
  });

  it('limits concurrency to 3', async () => {
    let cur = 0, max = 0;
    await scanFrames({
      html: Array.from({ length: 5 }, (_, i) => `<iframe src="/f${i}.html"></iframe>`).join(''),
      pageUrl: P,
      fetchHtml: async () => {
        cur++; max = Math.max(max, cur);
        await new Promise((r) => setTimeout(r, 5));
        cur--;
        return { ok: true, html: '' };
      },
      detectItems: () => [],
    });
    expect(max).toBe(3);
  });
});
