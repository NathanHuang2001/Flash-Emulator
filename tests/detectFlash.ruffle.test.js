/** @jest-environment jsdom */
/**
 * detectFlash / pageUsesRuffle: pages that already embed Ruffle.
 */
import { describe, it, expect } from '@jest/globals';
import { detectFlash, pageUsesRuffle, FlashAnalyzer, MAX_SCRIPT_LENGTH } from '../analyzer.js';

const BASE = 'https://example.com/dir/page.html';
const D = 'https://example.com/dir/';

describe('Ruffle custom elements', () => {
  it('ruffle-embed / ruffle-object / ruffle-player: src, then data, then param', () => {
    expect(detectFlash('<ruffle-embed src="game.swf"></ruffle-embed>', BASE)).toEqual([D + 'game.swf']);
    expect(detectFlash('<ruffle-object data="d.swf" src="s.swf"></ruffle-object>', BASE)).toEqual([D + 's.swf']);
    expect(detectFlash('<ruffle-object data="d.swf"></ruffle-object>', BASE)).toEqual([D + 'd.swf']);
    expect(detectFlash('<ruffle-object><param name="movie" value="m.swf"></ruffle-object>', BASE)).toEqual([D + 'm.swf']);
    expect(detectFlash('<ruffle-player><param name="src" value="p.swf"></ruffle-player>', BASE)).toEqual([D + 'p.swf']);
  });

  it('accepts URLs without a .swf extension', () => {
    expect(detectFlash('<ruffle-embed src="/movie?id=5"></ruffle-embed>', BASE)).toEqual(['https://example.com/movie?id=5']);
  });
});

describe('type-based object/embed', () => {
  it('accepts vnd.adobe.flash.movie regardless of extension', () => {
    expect(detectFlash('<embed type="application/vnd.adobe.flash.movie" src="g.bin">', BASE)).toEqual([D + 'g.bin']);
    expect(detectFlash('<object type="application/x-shockwave-flash" data="g2"></object>', BASE)).toEqual([D + 'g2']);
  });
});

describe('Ruffle API in scripts', () => {
  const s = (code) => `<script>${code}</script>`;

  it('player.load with single and double quotes', () => {
    expect(detectFlash(s(`const player = ruffle.createPlayer(); player.load("a.swf");`), BASE)).toEqual([D + 'a.swf']);
    expect(detectFlash(s(`player.load('b.swf?x=1#h')`), BASE)).toEqual([D + 'b.swf?x=1#h']);
    expect(detectFlash(s('player.load(`c.swf`)'), BASE)).toEqual([D + 'c.swf']);
  });

  it('ignores template literals with interpolation', () => {
    expect(detectFlash(s('player.load(`${base}/c.swf`)'), BASE)).toEqual([]);
  });

  it('.load({ url }) and url: forms', () => {
    expect(detectFlash(s(`p.load({ url: "u.swf", autoplay: "on" })`), BASE)).toEqual([D + 'u.swf']);
    expect(detectFlash(s(`window.RufflePlayer = window.RufflePlayer || {}; window.RufflePlayer.config = { url: 'v.swf' };`), BASE))
      .toEqual([D + 'v.swf']);
  });

  it('RufflePlayer.newest() scripts yield any quoted .swf', () => {
    const code = `const r = RufflePlayer.newest(); const files = ["x.swf", 'y.swf']; r.createPlayer();`;
    expect(detectFlash(s(code), BASE)).toEqual([D + 'x.swf', D + 'y.swf']);
  });

  it('non-Ruffle script with plain .swf strings and no load/url is ignored', () => {
    expect(detectFlash(s(`var list = ["z.swf"];`), BASE)).toEqual([]);
  });

  it('attribute values using the API', () => {
    expect(detectFlash(`<button onclick="player.load('attr.swf')">go</button>`, BASE)).toEqual([D + 'attr.swf']);
  });

  it('oversized scripts are ignored without throwing', () => {
    const big = `player.load("big.swf");` + ' '.repeat(MAX_SCRIPT_LENGTH);
    expect(detectFlash(s(big), BASE)).toEqual([]);
  });

  it('odd input does not throw', () => {
    expect(() => detectFlash(s(`player.load("unterminated.swf`), BASE)).not.toThrow();
    expect(detectFlash(s(`ruffle "\\`), BASE)).toEqual([]);
  });
});

describe('Ruffle runtime exclusion and dedupe', () => {
  it('script tags and runtime files are not returned', () => {
    const html = `<script src="https://unpkg.com/@ruffle-rs/ruffle"></script>
      <script src="ruffle.js"></script>
      <ruffle-embed src="/pkg/ruffle_web_bg.wasm"></ruffle-embed>
      <ruffle-embed src="https://cdn.example.com/ruffle.js"></ruffle-embed>
      <ruffle-embed src="real.swf"></ruffle-embed>`;
    expect(detectFlash(html, BASE)).toEqual([D + 'real.swf']);
  });

  it('dedupes with a normal embed of the same SWF; top-level patterns come first', () => {
    const html = `<ruffle-embed src="g.swf"></ruffle-embed><script>p.load("h.swf")</script><embed type="application/x-shockwave-flash" src="G.swf">`;
    expect(detectFlash(html, BASE)).toEqual([D + 'G.swf', D + 'h.swf']);
  });
});

describe('pageUsesRuffle', () => {
  it('detects tags, script src and API usage', () => {
    expect(pageUsesRuffle('<ruffle-embed></ruffle-embed>')).toBe(true);
    expect(pageUsesRuffle('<script src="https://unpkg.com/@ruffle-rs/ruffle"></script>')).toBe(true);
    expect(pageUsesRuffle('<script src="/js/ruffle.js"></script>')).toBe(true);
    expect(pageUsesRuffle('<script>window.RufflePlayer.config = {}</script>')).toBe(true);
    expect(pageUsesRuffle('<script>ruffle.createPlayer()</script>')).toBe(true);
  });
  it('is false otherwise', () => {
    expect(pageUsesRuffle('<embed src="a.swf"><p>ruffle fur</p>')).toBe(false);
    expect(pageUsesRuffle(undefined)).toBe(false);
  });
});

describe('status text', () => {
  const run = async (html, opts = {}) => {
    const statusBar = document.createElement('div');
    const a = new FlashAnalyzer({
      elements: { urlInput: document.createElement('input'), analyzeBtn: document.createElement('button'), statusBar, flashList: document.createElement('ul') },
      fetchHtml: async () => ({ ok: true, html }),
      ...opts,
    });
    a.onSelect = () => {};
    await a.analyze('https://example.com/p');
    return statusBar.textContent;
  };

  it('appends suffix after the URL when found', async () => {
    expect(await run('<ruffle-embed src="a.swf"></ruffle-embed>'))
      .toBe('Found 1 Flash item on https://example.com/p (page embeds Ruffle)');
  });
  it('explains runtime-set SWFs when none found', async () => {
    expect(await run('<script src="ruffle.js"></script><script>p.load(url)</script>'))
      .toBe('No Flash content found on https://example.com/p (page embeds Ruffle, but the SWF URL is set at runtime and could not be read)');
  });
  it('keeps the plain format otherwise and honours an injected pageUsesRuffle', async () => {
    expect(await run('<embed type="application/x-shockwave-flash" src="a.swf">'))
      .toBe('Found 1 Flash item on https://example.com/p');
    expect(await run('<p>x</p>', { pageUsesRuffle: () => false })).toBe('No Flash content found on https://example.com/p');
  });
});
