/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import {
  isFallbackFailure, FALLBACK_HTTP_STATUSES, buildFallbackItems, scanFrames, webglBadge,
  detectFlashItems, FlashAnalyzer, _resetRuffleState,
} from '../analyzer.js';

// Task 29.4: Unscannable Frame fallback (Requirement 16)

const PAGE = 'https://site.example/index.html';
const flush = () => new Promise((r) => setTimeout(r, 0));
const frameHtml = (...urls) => urls.map((u) => `<iframe src="${u}"></iframe>`).join('');
const fail = (code, status = 0) => ({ ok: false, message: 'x', code, status });
const httpFail = (status) => fail('http_error', status);

/** Run the real scanFrames with a fetch stub keyed by URL. */
function scan(html, responses, extra = {}) {
  const fetchHtml = jest.fn(async (url) => (typeof responses === 'function' ? responses(url) : responses[url]));
  return scanFrames({
    html, pageUrl: PAGE, fetchHtml, detectItems: detectFlashItems, ...extra,
  }).then((r) => ({ ...r, fetchHtml }));
}

describe('isFallbackFailure / FALLBACK_HTTP_STATUSES', () => {
  it('lists the allowed statuses', () => {
    expect([...FALLBACK_HTTP_STATUSES]).toEqual([401, 403, 429, 503]);
  });
  it('accepts allowed failures', () => {
    for (const s of [401, 403, 429, 503]) expect(isFallbackFailure('http_error', s)).toBe(true);
    for (const c of ['timeout', 'fetch_failed', 'too_large']) expect(isFallbackFailure(c, 0)).toBe(true);
  });
  it('rejects the others', () => {
    for (const s of [404, 410, 500, 0, undefined]) expect(isFallbackFailure('http_error', s)).toBe(false);
    expect(isFallbackFailure('blocked', 0)).toBe(false);
    expect(isFallbackFailure('missing_url', 0)).toBe(false);
    expect(isFallbackFailure('bogus', 403)).toBe(false);
  });
});

describe('scanFrames fallbackItems', () => {
  const F = 'https://frame.example/game';
  const html = frameHtml(F);

  it.each([
    ['http 401', httpFail(401)], ['http 403', httpFail(403)], ['http 429', httpFail(429)],
    ['http 503', httpFail(503)], ['timeout', fail('timeout')], ['fetch_failed', fail('fetch_failed')],
    ['too_large', fail('too_large')],
  ])('%s gives one Fallback_Item', async (_n, res) => {
    const r = await scan(html, { [F]: res });
    expect(r.fallbackItems).toHaveLength(1);
    expect(r.fallbackItems[0].absoluteUrl).toBe(F);
  });

  it.each([
    ['blocked', fail('blocked')], ['http 404', httpFail(404)], ['http 410', httpFail(410)],
    ['http 500', httpFail(500)], ['http status 0', httpFail(0)], ['missing_url', fail('missing_url')],
  ])('%s gives none', async (_n, res) => {
    const r = await scan(html, { [F]: res });
    expect(r.fallbackItems).toEqual([]);
  });

  it('an ad Frame URL is never fetched and gives none', async () => {
    const ad = 'https://ad.doubleclick.net/frame';
    const r = await scan(frameHtml(ad), { [ad]: httpFail(403) });
    expect(r.fetchHtml).not.toHaveBeenCalled();
    expect(r.fallbackItems).toEqual([]);
  });

  it('a loaded Frame with no Items gives none', async () => {
    const r = await scan(html, { [F]: { ok: true, html: '<p>nothing</p>' } });
    expect(r.fallbackItems).toEqual([]);
    expect(r.framesScanned).toBe(1);
  });

  it('a scan aborted mid-scan discards everything', async () => {
    const ctl = new AbortController();
    const A = 'https://a.example/x';
    const B = 'https://b.example/y';
    const r = await scan(frameHtml(A, B), async (u) => {
      if (u === B) { ctl.abort(); return httpFail(403); }
      return httpFail(403);
    }, { signal: ctl.signal });
    expect(r.fallbackItems).toEqual([]);
    expect(r.items).toEqual([]);
    expect(r.webglItems).toEqual([]);
  });

  it('a Frame cancelled by a tiny budgetMs gives none', async () => {
    const fetchHtml = (url, { signal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(fail('timeout')));
    });
    const out = await scanFrames({
      html, pageUrl: PAGE, fetchHtml, detectItems: detectFlashItems, budgetMs: 5,
    });
    expect(out.fallbackItems).toEqual([]);
  });

  it('five failing Frames use five slots and no sixth is fetched', async () => {
    const urls = Array.from({ length: 6 }, (_, i) => `https://f${i}.example/g`);
    const r = await scan(frameHtml(...urls), () => httpFail(403));
    expect(r.fetchHtml).toHaveBeenCalledTimes(5);
    expect(r.fallbackItems.map((i) => i.absoluteUrl)).toEqual(urls.slice(0, 5));
  });
});

describe('Fallback_Item shape, dedup and ordering', () => {
  it('has the documented shape and keeps the requested URL (no finalUrl)', async () => {
    const F = 'https://frame.example/Game#x';
    const r = await scan(frameHtml(F), { [F]: { ...httpFail(403), finalUrl: 'https://other.example/' } });
    expect(r.fallbackItems).toEqual([{
      absoluteUrl: F, proxyUrl: '', kind: 'webgl', engine: 'frame', label: 'Embedded page (could not be scanned)',
    }]);
    expect(r.fallbackItems[0]).not.toHaveProperty('finalUrl');
  });

  it('buildFallbackItems dedups by case and fragment', () => {
    const out = buildFallbackItems([
      { url: 'https://a.example/G#1', slot: 0 }, { url: 'https://A.example/g#2', slot: 1 },
      { url: 'https://b.example/', slot: 2 },
    ]);
    expect(out.map((i) => i.absoluteUrl)).toEqual(['https://a.example/G#1', 'https://b.example/']);
  });

  it('Frames in slot order even when completion order differs', async () => {
    const A = 'https://a.example/'; const B = 'https://b.example/';
    const r = await scan(frameHtml(A, B), async (u) => {
      if (u === A) await new Promise((res) => setTimeout(res, 20));
      return httpFail(403);
    });
    expect(r.fallbackItems.map((i) => i.absoluteUrl)).toEqual([A, B]);
  });

  it('webglBadge("frame") is Frame', () => {
    expect(webglBadge('frame')).toBe('Frame');
  });
});

function setup({ pageHtml, fetchHtml, detectWebGL }) {
  document.head.innerHTML = '';
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>' +
    '<div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  _resetRuffleState();
  window.RufflePlayer = {
    newest: () => ({ createPlayer: () => { const el = document.createElement('ruffle-player'); el.load = jest.fn().mockResolvedValue(); return el; } }),
  };
  const opts = { fetchHtml: async (u, o) => fetchHtml(u, o) };
  if (detectWebGL) opts.detectWebGL = detectWebGL;
  return new FlashAnalyzer(opts);
}

describe('FlashAnalyzer integration', () => {
  beforeEach(() => { document.cookie = 'fa_history=; expires=Thu, 01 Jan 1970 00:00:00 GMT'; });

  it('Happy Wheels chain gives exactly one Fallback_Item for the inner URL', async () => {
    const OUTER = 'https://www.example.com/happy-wheels';
    const EMBED = 'https://www.example.com/happy-wheels.embed';
    const INNER = 'https://games-online.io/game/HappyWheels/';
    const fetchHtml = async (u) => {
      if (u === OUTER) return { ok: true, html: frameHtml('/happy-wheels.embed'), finalUrl: OUTER };
      if (u === EMBED) return { ok: true, html: frameHtml(INNER), finalUrl: EMBED };
      if (u === INNER) return httpFail(403);
      return fail('fetch_failed');
    };
    const a = setup({ fetchHtml });
    await a.analyze(OUTER);
    await flush();
    expect(a.state.items).toHaveLength(1);
    const it0 = a.state.items[0];
    expect(it0).toMatchObject({ absoluteUrl: INNER, kind: 'webgl', engine: 'frame', label: 'Embedded page (could not be scanned)' });
    expect(webglBadge(it0.engine)).toBe('Frame');
    expect(document.getElementById('flash-list').children[0].textContent).toBe(`[Frame] ${INNER}`);
    const status = document.getElementById('status-bar').textContent;
    expect(status).toContain(`Found 1 item on ${OUTER}`);
    expect(status).toContain('(0 Flash, 1 WebGL)');
    expect(status).toContain('(including 1 from embedded frames)');
  });

  it('a Fallback_Item alone is selected automatically; sandbox has no allow-top-navigation', async () => {
    const F = 'https://frame.example/game';
    const a = setup({ fetchHtml: async (u) => (u === PAGE ? { ok: true, html: frameHtml(F) } : httpFail(403)) });
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(1);
    expect(a.state.selectedIndex).toBe(0);
    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute('src')).toBe(F);
    const sb = iframe.getAttribute('sandbox');
    expect(sb).not.toContain('allow-top-navigation');
    expect(sb).toContain('allow-same-origin'); // different origin than the app
  });

  it('a Fallback_Item with a Flash_Item selects the Flash_Item and is listed after it', async () => {
    const F = 'https://frame.example/game';
    const html = '<embed src="a.swf">' + frameHtml(F);
    const a = setup({ fetchHtml: async (u) => (u === PAGE ? { ok: true, html } : httpFail(403)) });
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(2);
    expect(a.state.items[0].kind).not.toBe('webgl');
    expect(a.state.items[1].engine).toBe('frame');
    expect(a.state.selectedIndex).toBe(0);
  });

  it('is deduped against Flash and WebGL Items and ordered after them', async () => {
    const F1 = 'https://frame.example/one'; // also a WebGL item
    const F2 = 'https://frame.example/two'; // plain fallback
    const html = '<embed src="a.swf">' + frameHtml(F1, F2);
    const a = setup({
      fetchHtml: async (u) => (u === PAGE ? { ok: true, html } : httpFail(403)),
      detectWebGL: (h, base) => (base === PAGE ? [{ engine: 'unity', pageUrl: F1 }] : []),
    });
    await a.analyze(PAGE);
    const abs = a.state.items.map((i) => i.absoluteUrl);
    expect(abs).toEqual(['https://site.example/a.swf', F1, F2]);
    expect(a.state.items[1].engine).toBe('unity');
    expect(a.state.items[2].engine).toBe('frame');
  });

  it('a Fallback_Item whose URL equals a Flash Item URL is dropped', async () => {
    const F = 'https://frame.example/movie.swf';
    const html = `<embed src="${F}">` + frameHtml(F);
    const a = setup({ fetchHtml: async (u) => (u === PAGE ? { ok: true, html } : httpFail(403)) });
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(1);
    expect(a.state.items[0].kind).not.toBe('webgl');
  });
});
