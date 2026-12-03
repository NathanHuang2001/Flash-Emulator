/** @jest-environment jsdom */
import fs from 'node:fs';
import { jest, test, expect, beforeEach, describe } from '@jest/globals';
import {
  FlashAnalyzer,
  HistoryStore,
  createMemoryCookieJar,
  formatRelativeTime,
  extractPageTitle,
  titleFromUrl,
  _resetRuffleState,
} from '../analyzer.js';

let t;
const clock = () => (t += 1000); // ms
const mk = (jar = createMemoryCookieJar(), opts = {}) =>
  new HistoryStore({ cookies: jar, clock, protocol: 'http:', ...opts });
const BIG = { maxChunks: 12, chunkSize: 3500 };
const page = (n) => `https://example.com/p${n}`;
const longUrl = (n, len = 1500) => `https://example.com/${n}/` + 'a%20é?x='.repeat(Math.ceil(len / 8)).slice(0, len);
/** Wrap a jar and record every raw cookie string written. */
const spyJar = () => {
  const inner = createMemoryCookieJar();
  const writes = [];
  return { get: () => inner.get(), set: (s) => { writes.push(s); inner.set(s); }, writes };
};
const names = (jar) => jar.get().split('; ').filter(Boolean).map((c) => c.split('=')[0]);

beforeEach(() => { t = 1_000_000; });

describe('game titles', () => {
  test('extractPageTitle reads, decodes, collapses and truncates', () => {
    expect(extractPageTitle('<html><head><TITLE lang="en">  A &lt;B&gt;\n C </TITLE>')).toBe('A <B> C');
    expect(extractPageTitle('<p>no title</p>')).toBeNull();
    expect(extractPageTitle('<title>   </title>')).toBeNull();
    const long = extractPageTitle(`<title>${'x'.repeat(200)}</title>`);
    expect(long).toHaveLength(60);
    expect(long.endsWith('\u2026')).toBe(true);
  });
  test('titleFromUrl names a game from the path, else the host', () => {
    expect(titleFromUrl('https://www.site.com/games/super-mario_bros.html')).toBe('Super Mario Bros');
    expect(titleFromUrl('https://www.site.com/play/12345')).toBe('site.com');
    expect(titleFromUrl('https://site.com/')).toBe('site.com');
    expect(titleFromUrl('https://site.com/index.php')).toBe('site.com');
    expect(titleFromUrl('not a url')).toBe('not a url');
  });
  test('HistoryStore keeps titles across add/setLastSwf and survives a reload', () => {
    const jar = createMemoryCookieJar();
    const h = mk(jar);
    h.add({ url: page(1), itemCount: 1, title: 'Cool Game' });
    h.setLastSwf(page(1), 'http://x/a.swf');
    h.add({ url: page(1), itemCount: 2 });
    expect(mk(jar).get(page(1))).toMatchObject({ title: 'Cool Game', lastSwf: 'http://x/a.swf', itemCount: 2 });
  });
});
describe('HistoryStore (cookies)', () => {
  test('adds newest first and dedupes by URL (moved to top)', () => {
    const h = mk();
    h.add({ url: page(1), itemCount: 1 });
    h.add({ url: page(2), itemCount: 2 });
    h.add({ url: page(1), itemCount: 3 });
    expect(h.list().map((e) => e.url)).toEqual([page(1), page(2)]);
    expect(h.list()[0].itemCount).toBe(3);
  });

  test('caps at 20 entries and drops the oldest', () => {
    const h = mk();
    for (let i = 0; i <= 20; i++) h.add({ url: page(i), itemCount: 1 });
    const urls = h.list().map((e) => e.url);
    expect(urls).toHaveLength(20);
    expect(urls[0]).toBe(page(20));
    expect(urls).not.toContain(page(0));
  });

  test('round-trips long URLs across several chunks, each under 3500 bytes', () => {
    const jar = spyJar();
    const h = mk(jar, BIG);
    const urls = [1, 2, 3, 4, 5].map((i) => longUrl(i));
    urls.forEach((u, i) => h.add({ url: u, itemCount: i + 1, lastSwf: `http://x/${i}.swf` }));
    const chunkWrites = jar.writes.filter((w) => /^fpa_h\d+=/.test(w));
    expect(Number(jar.get().match(/fpa_hn=(\d+)/)[1])).toBeGreaterThan(1);
    for (const w of chunkWrites) expect(w.split(';')[0].split('=')[1].length).toBeLessThanOrEqual(3500);
    const fresh = mk(jar, BIG).list();
    expect(fresh.map((e) => e.url)).toEqual([...urls].reverse());
    expect(fresh[0]).toMatchObject({ itemCount: 5, lastSwf: 'http://x/4.swf' });
    expect(fresh[0].timestamp).toBe(h.list()[0].timestamp);
  });

  test('write attributes: path, max-age, SameSite; Secure only on https', () => {
    for (const [protocol, secure] of [['http:', false], ['https:', true]]) {
      const jar = spyJar();
      mk(jar, { protocol }).add({ url: page(1), itemCount: 1 });
      expect(jar.writes.length).toBeGreaterThan(0);
      for (const w of jar.writes) {
        expect(w).toMatch(/; path=\/; max-age=31536000; SameSite=Lax/);
        expect(/; Secure$/.test(w)).toBe(secure);
      }
    }
  });

  test('over the chunk budget drops nothing and writes more chunks', () => {
    const jar = createMemoryCookieJar();
    const opts = { maxChunks: 2, chunkSize: 400 };
    const h = mk(jar, opts);
    const urls = [1, 2, 3, 4, 5, 6].map((i) => longUrl(i, 300));
    urls.forEach((u) => h.add({ url: u, itemCount: 1 }));
    const got = mk(jar, opts).list().map((e) => e.url);
    expect(got).toEqual(urls.slice().reverse());
    expect(names(jar).filter((n) => /^fpa_h\d+$/.test(n)).length).toBeGreaterThan(2);
  });

  test('over the chunk budget shortens titles before adding chunks', () => {
    const jar = createMemoryCookieJar();
    const opts = { maxChunks: 1, chunkSize: 600 };
    const h = mk(jar, opts);
    const title = 'T'.repeat(80);
    for (let i = 0; i < 4; i++) h.add({ url: page(i), itemCount: 1, title });
    expect(names(jar).filter((n) => /^fpa_h\d+$/.test(n))).toEqual(['fpa_h0']);
    const got = mk(jar, opts).list();
    expect(got).toHaveLength(4);
    expect(got[0].title.length).toBeLessThan(60);
  });

  test('stale higher-numbered chunk cookies are expired', () => {
    const jar = spyJar();
    const h = mk(jar, BIG);
    for (let i = 0; i < 5; i++) h.add({ url: longUrl(i), itemCount: 1 });
    const before = names(jar).filter((n) => /^fpa_h\d+$/.test(n)).length;
    expect(before).toBeGreaterThan(1);
    h.clear();
    h.add({ url: page(1), itemCount: 1 });
    expect(names(jar).filter((n) => /^fpa_h\d+$/.test(n))).toEqual(['fpa_h0']);
    // shrink without clear: stale chunks get an explicit max-age=0
    const jar2 = spyJar();
    const h2 = mk(jar2, BIG);
    for (let i = 0; i < 5; i++) h2.add({ url: longUrl(i), itemCount: 1 });
    jar2.writes.length = 0;
    for (let i = 0; i < 4; i++) h2.remove(longUrl(i));
    expect(jar2.writes.some((w) => /^fpa_h[1-9]=; .*max-age=0/.test(w))).toBe(true);
    const n = Number(jar2.get().match(/fpa_hn=(\d+)/)[1]);
    expect(names(jar2).filter((k) => /^fpa_h\d+$/.test(k))).toEqual(Array.from({ length: n }, (_, i) => `fpa_h${i}`));
    expect(n).toBeLessThan(before);
  });

  test('reads three or more chunks joined in order', () => {
    const entries = [1, 2, 3].map((i) => ({ u: page(i), n: i, t: 1000 + i }));
    const enc = encodeURIComponent(JSON.stringify(entries));
    const size = Math.ceil(enc.length / 4);
    const parts = [0, 1, 2, 3].map((i) => enc.slice(i * size, (i + 1) * size));
    const jar = createMemoryCookieJar();
    parts.forEach((p, i) => jar.set(`fpa_h${i}=${p}; path=/`));
    jar.set('fpa_hn=4; path=/');
    expect(mk(jar).list().map((e) => e.url)).toEqual([page(1), page(2), page(3)]);
  });

  test('missing, corrupt, partial or hostile cookies read as empty and never throw', () => {
    const cases = [
      '',
      'fpa_hn=1',
      'fpa_hn=1; fpa_h0=%7Bnot json',
      'fpa_hn=1; fpa_h0=%E0%A4%A',
      'fpa_hn=abc; fpa_h0=%5B%5D',
      'fpa_hn=99; fpa_h0=%5B%5D',
      'fpa_hn=2; fpa_h0=%5B',
      'fpa_hn=1; fpa_h0=%7B%7D',
      'fpa_hn=1; fpa_h0=%5B1%2Cnull%2C%7B%22u%22%3A5%7D%5D',
    ];
    for (const c of cases) {
      const jar = { get: () => c, set: () => {} };
      expect(mk(jar).list()).toEqual([]);
    }
    const throwing = { get: () => { throw new Error('x'); }, set: () => { throw new Error('x'); } };
    const h = mk(throwing);
    expect(h.list()).toEqual([]);
    expect(() => h.add({ url: page(1), itemCount: 1 })).not.toThrow();
    expect(() => h.clear()).not.toThrow();
  });

  test('a corrupt cookie is overwritten by the next write', () => {
    const jar = createMemoryCookieJar();
    jar.set('fpa_hn=1; path=/');
    jar.set('fpa_h0=%7Bbroken; path=/');
    const h = mk(jar);
    h.add({ url: page(1), itemCount: 1 });
    expect(mk(jar).list().map((e) => e.url)).toEqual([page(1)]);
  });

  test('blocked cookies: store keeps working in memory', () => {
    const blocked = { get: () => '', set: () => {} };
    const h = mk(blocked);
    h.add({ url: page(1), itemCount: 1 });
    h.add({ url: page(2), itemCount: 1 });
    expect(h.list().map((e) => e.url)).toEqual([page(2), page(1)]);
    h.remove(page(2));
    expect(h.list().map((e) => e.url)).toEqual([page(1)]);
  });

  test('setLastSwf updates and persists; unknown page is ignored', () => {
    const jar = createMemoryCookieJar();
    const h = mk(jar);
    h.add({ url: page(1), itemCount: 2 });
    expect(h.setLastSwf(page(1), 'http://x/b.swf')).toBe(true);
    expect(h.setLastSwf(page(1), 'http://x/b.swf')).toBe(false);
    expect(h.setLastSwf(page(9), 'http://x/b.swf')).toBe(false);
    expect(mk(jar).get(page(1)).lastSwf).toBe('http://x/b.swf');
    h.add({ url: page(1), itemCount: 3 }); // keeps lastSwf
    expect(h.get(page(1)).lastSwf).toBe('http://x/b.swf');
  });

  test('remove deletes one entry; clear expires every history cookie', () => {
    const jar = createMemoryCookieJar();
    const h = mk(jar);
    h.add({ url: page(1), itemCount: 1 });
    h.add({ url: page(2), itemCount: 1 });
    h.remove(page(1));
    expect(h.list().map((e) => e.url)).toEqual([page(2)]);
    for (let i = 0; i < 5; i++) h.add({ url: longUrl(i), itemCount: 1 });
    h.clear();
    expect(jar.get()).toBe('');
    expect(mk(jar).list()).toEqual([]);
  });

  test('never touches localStorage or Ruffle keys', () => {
    const proto = Object.getPrototypeOf(window.localStorage);
    const spies = ['getItem', 'setItem', 'removeItem', 'clear', 'key'].map((m) => jest.spyOn(proto, m));
    const jar = createMemoryCookieJar();
    const h = mk(jar);
    h.add({ url: page(1), itemCount: 1 });
    h.setLastSwf(page(1), 'http://x/a.swf');
    h.list();
    h.remove(page(1));
    h.clear();
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
    jest.restoreAllMocks();
  });

  test('document adapter writes real cookies', () => {
    const h = new HistoryStore({ cookies: document, clock, protocol: 'http:' });
    h.add({ url: page(1), itemCount: 1 });
    expect(document.cookie).toContain('fpa_hn=1');
    expect(new HistoryStore({ cookies: document }).list()[0].url).toBe(page(1));
    h.clear();
    expect(document.cookie).not.toContain('fpa_h');
  });
});

describe('helpers', () => {
  test('formatRelativeTime', () => {
    const now = 10_000_000_000;
    expect(formatRelativeTime(now - 5000, now)).toBe('just now');
    expect(formatRelativeTime(now - 5 * 60000, now)).toBe('5 min ago');
    expect(formatRelativeTime(now - 3 * 3600000, now)).toBe('3 h ago');
    expect(formatRelativeTime(now - 2 * 86400000, now)).toBe('2 d ago');
    expect(formatRelativeTime(0, now)).toBe('1970-01-01');
  });
});

describe('FlashAnalyzer + History UI', () => {
  const SWF = 'http://x/game.swf';
  let jar, history, analyzer, fetchHtml, play;

  function build(items = [SWF]) {
    document.body.innerHTML = `
      <form id="url-form"><input id="url-input" /><button id="analyze-btn"></button></form>
      <div id="status-bar"></div><ul id="flash-list"></ul>
      <button id="history-clear-btn">Clear all</button>
      <div id="history-section"><ul id="history-list"></ul></div>
      <div id="player-panel"></div>`;
    jar = createMemoryCookieJar();
    history = new HistoryStore({ cookies: jar, clock });
    fetchHtml = jest.fn(async () => ({ ok: true, html: '' }));
    analyzer = new FlashAnalyzer({
      history,
      fetchHtml,
      detectFlash: () => items,
    });
    play = jest.fn();
    analyzer.onSelect = play;
    analyzer.bindUI();
  }

  const rows = () => [...document.querySelectorAll('#history-list li.history-item')];

  test('shows empty state, then records a successful analysis in cookies', async () => {
    build();
    expect(document.getElementById('history-list').textContent).toContain('No history yet.');
    expect(document.getElementById('history-clear-btn').disabled).toBe(true);
    await analyzer.analyze(page(1));
    expect(rows()).toHaveLength(1);
    const row = rows()[0];
    expect(row.querySelector('.history-title').textContent).toBe('P1'); // no page <title>: named from the URL
    expect(row.querySelector('.history-host').textContent).toBe('example.com');
    expect(row.title).toBe(page(1));
    expect(row.querySelector('.history-count').textContent).toBe('1 SWF');
    expect(row.querySelector('.history-delete').getAttribute('aria-label')).toBe(`Remove ${page(1)} from history`);
    expect(row.querySelector('.history-badge').textContent).toBe('Continue'); // lastSwf saved
    expect(history.get(page(1)).lastSwf).toBe(SWF);
    expect(jar.get()).toContain('fpa_hn=1');
  });

  test('uses the page <title> as the game name and keeps it when re-analyzed without one', async () => {
    build();
    fetchHtml.mockResolvedValueOnce({ ok: true, html: '<title> Super &amp;  Mario\n World </title>' });
    await analyzer.analyze(page(1));
    expect(rows()[0].querySelector('.history-title').textContent).toBe('Super & Mario World');
    expect(history.get(page(1)).title).toBe('Super & Mario World');
    await analyzer.analyze(page(1)); // fetch now returns html with no <title>
    expect(rows()[0].querySelector('.history-title').textContent).toBe('Super & Mario World');
  });
  test('does not record pages with zero Flash items or failed fetches', async () => {
    build([]);
    await analyzer.analyze(page(1));
    fetchHtml.mockResolvedValueOnce({ ok: false, message: 'nope' });
    await analyzer.analyze(page(2));
    expect(history.list()).toEqual([]);
  });

  test('renders URLs as text, not HTML', async () => {
    build();
    const evil = 'https://e.com/<img/src=x/onerror=alert(1)>';
    await analyzer.analyze(evil);
    expect(document.querySelector('#history-list img')).toBeNull();
    expect(rows()[0].querySelector('.history-title').textContent).toBe('Onerror=Alert(1)>'); // last path segment, as text
    expect(rows()[0].title).toBe(evil);
  });

  test('clicking a row (and Enter/Space) refills the input and re-analyzes', async () => {
    build();
    await analyzer.analyze(page(1));
    await analyzer.analyze(page(2));
    fetchHtml.mockClear();
    const input = document.getElementById('url-input');
    const row1 = rows().find((r) => r.dataset.url === page(1));
    row1.click();
    expect(input.value).toBe(page(1));
    expect(fetchHtml).toHaveBeenCalledWith(page(1), expect.anything());
    await new Promise((r) => setTimeout(r, 0));
    rows().find((r) => r.dataset.url === page(2))
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(input.value).toBe(page(2));
    await new Promise((r) => setTimeout(r, 0));
    rows()[0].dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(fetchHtml).toHaveBeenCalledTimes(3);
  });

  test('shows the Ruffle saves note', () => {
    document.body.innerHTML = '<div id="x"></div>';
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain('Game progress is saved by Ruffle in this browser (local storage). Clearing history does not delete game saves.');
  });

  test('reopening a multi-item page resumes the last selected SWF', async () => {
    build(['http://x/a.swf', 'http://x/b.swf']);
    await analyzer.analyze(page(1));
    expect(play).not.toHaveBeenCalled();
    analyzer.selectItem(1);
    await analyzer.analyze(page(1));
    expect(play).toHaveBeenCalledTimes(2);
    expect(play.mock.calls[1][0].absoluteUrl).toBe('http://x/b.swf');
  });

  test('delete button removes only that row without reloading; Clear all empties', async () => {
    build();
    await analyzer.analyze(page(1));
    await analyzer.analyze(page(2));
    fetchHtml.mockClear();
    document.querySelector(`[aria-label="Remove ${page(2)} from history"]`).click();
    expect(fetchHtml).not.toHaveBeenCalled();
    expect(rows().map((r) => r.dataset.url)).toEqual([page(1)]);
    document.getElementById('history-clear-btn').click();
    expect(document.getElementById('history-list').textContent).toContain('No history yet.');
    expect(jar.get()).toBe('');
    expect(history.list()).toEqual([]);
  });

});
