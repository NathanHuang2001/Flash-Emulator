/** @jest-environment jsdom */
/**
 * detectFlash / pageUsesRuffle: SWF URLs inside JSON scripts (e.g. Next.js __NEXT_DATA__).
 */
import { describe, it, expect } from '@jest/globals';
import { detectFlash, pageUsesRuffle, extractSwfUrlsFromScript } from '../analyzer.js';

const BASE = 'https://www.crazygames.com/game/mahjong-connect-1';
const SWF = 'https://files.crazygames.com/mahjong-connect-1/1/634cb851-8253-41dd-a7c8-23a22ddf468b.swf';

const page = (script) => `<html><body><script id="__NEXT_DATA__" type="application/json">${script}</script></body></html>`;

// JSON nested inside a JSON string: every inner quote is \"
const inner = `{"loaderType":"ruffle","loaderConfig":{"swfLocation":"${SWF}","loaderLocation":""}}`;
const nextData = JSON.stringify({ props: { pageProps: { game: { name: 'Mahjong', data: inner }, n: [1, 2, 3] } } });

describe('JSON scripts', () => {
  it('detects the CrazyGames escaped nested JSON structure', () => {
    expect(nextData).toContain('\\"swfLocation\\":\\"https:');
    const html = page(nextData);
    expect(detectFlash(html, BASE)).toEqual([SWF]);
    expect(pageUsesRuffle(html)).toBe(true);
  });

  it('handles the escaped form via the regex path when JSON.parse fails', () => {
    const broken = `{"a": ${JSON.stringify(inner)}, oops`;
    expect(extractSwfUrlsFromScript(broken)).toEqual([SWF]);
    expect(extractSwfUrlsFromScript(broken)[0]).not.toMatch(/\\$/);
  });

  it('plain JSON with swfLocation', () => {
    const html = page(JSON.stringify({ cfg: { swfLocation: '/games/a.swf?v=2' } }));
    expect(detectFlash(html, BASE)).toEqual(['https://www.crazygames.com/games/a.swf?v=2']);
  });

  it('any .swf under a ruffle loader object', () => {
    const html = page(JSON.stringify({ loader: 'ruffle', file: 'x/y.swf' }));
    expect(detectFlash(html, BASE)).toEqual(['https://www.crazygames.com/game/x/y.swf']);
  });

  it('decodes \\/, \\u002F and \\u0026 escapes', () => {
    const a = `<script>player.load("https:\\/\\/cdn.example.com\\/a.swf");</script>`;
    const b = `<script type="application/ld+json">{"movie":"https:\\u002F\\u002Fcdn.example.com\\u002Fb.swf?x=1\\u0026y=2"}</script>`;
    expect(detectFlash(a, BASE)).toEqual(['https://cdn.example.com/a.swf']);
    expect(detectFlash(b, BASE)).toEqual(['https://cdn.example.com/b.swf?x=1&y=2']);
    expect(extractSwfUrlsFromScript(`ruffle \\'https:\\/\\/e.com\\/c.swf?a=1&amp;b=2\\'`)).toEqual(['https://e.com/c.swf?a=1&b=2']);
  });

  it('ignores non-swf swfLocation values and unrelated JSON', () => {
    expect(detectFlash(page(JSON.stringify({ swfLocation: 'https://e.com/page.html', swf: '' })), BASE)).toEqual([]);
    expect(detectFlash(page(JSON.stringify({ other: 'https://e.com/a.swf' })), BASE)).toEqual([]);
  });

  it('malformed JSON does not throw', () => {
    const html = page('{"swfLocation": "https://e.com/ok.swf", broken');
    expect(() => detectFlash(html, BASE)).not.toThrow();
    expect(detectFlash(page('{"a": [1, 2,'), BASE)).toEqual([]);
  });

  it('bounds deeply nested and huge JSON', () => {
    const deep = '['.repeat(50) + JSON.stringify({ swfLocation: 'https://e.com/deep.swf' }) + ']'.repeat(50);
    expect(detectFlash(page(deep), BASE)).toEqual([]);
    const items = Array.from({ length: 30000 }, (_, i) => i);
    const huge = JSON.stringify({ items, late: { swfLocation: 'https://e.com/late.swf' } });
    expect(() => detectFlash(page(huge), BASE)).not.toThrow();
    expect(detectFlash(page(huge), BASE)).toEqual([]);
    const tooBig = JSON.stringify({ swfLocation: 'https://e.com/big.swf', pad: 'x'.repeat(600 * 1024) });
    expect(detectFlash(page(tooBig), BASE)).toEqual([]);
  });

  it('does not flag ordinary pages', () => {
    const html = '<html><body><script>var a = {"loaderType":"html5"};</script><p>hi</p></body></html>';
    expect(detectFlash(html, BASE)).toEqual([]);
    expect(pageUsesRuffle(html)).toBe(false);
    expect(pageUsesRuffle(page('{"loaderType":"unity"}'))).toBe(false);
  });
});
