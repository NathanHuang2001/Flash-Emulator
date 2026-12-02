/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { detectFlash, detectFlashItems, FlashAnalyzer, _resetRuffleState } from '../analyzer.js';

const B = 'https://site.example/page/';

describe('detectFlashItems', () => {
  it('reads <param name="flashvars"> (case-insensitive name) and base param', () => {
    const html = `<object data="g.swf" type="application/x-shockwave-flash">
      <param name="FlashVars" value="a=1&amp;b=2"><param name="base" value="/assets/"></object>`;
    expect(detectFlashItems(html, B)).toEqual([
      { url: 'https://site.example/page/g.swf', flashvars: 'a=1&b=2', base: 'https://site.example/assets/' },
    ]);
  });

  it('reads flashvars attribute on <embed> and <ruffle-embed>', () => {
    const html = `<embed src="a.swf" flashvars="x=1"><ruffle-embed src="b.swf" flashvars="y=2" base="http://cdn.example/"></ruffle-embed>`;
    expect(detectFlashItems(html, B)).toEqual([
      { url: 'https://site.example/page/a.swf', flashvars: 'x=1' },
      { url: 'https://site.example/page/b.swf', flashvars: 'y=2', base: 'http://cdn.example/' },
    ]);
  });

  it('leaves the SWF query string in the URL and does not treat it as flashvars', () => {
    const [item] = detectFlashItems('<embed src="a.swf?id=5">', B);
    expect(item).toEqual({ url: 'https://site.example/page/a.swf?id=5' });
  });

  it('handles Y8-style markup inside an attribute value', () => {
    const inner = `<object type='application/x-shockwave-flash' data='https://cdn.example/g.swf'><param name='flashvars' value='k=v&amp;z=1'></object>`;
    const html = `<div async_content="${inner.replace(/"/g, '&quot;')}"></div>`;
    expect(detectFlashItems(html, B)).toEqual([{ url: 'https://cdn.example/g.swf', flashvars: 'k=v&z=1' }]);
  });

  it('for duplicates keeps the first occurrence position and the first flashvars', () => {
    const html = `<embed src="a.swf"><embed src="b.swf"><embed src="A.swf" flashvars="one=1"><embed src="a.swf" flashvars="two=2">`;
    expect(detectFlashItems(html, B)).toEqual([
      { url: 'https://site.example/page/a.swf', flashvars: 'one=1' },
      { url: 'https://site.example/page/b.swf' },
    ]);
  });

  it('detectFlash output is the same URL list', () => {
    const html = `<embed src="a.swf" flashvars="x=1"><object data="b.swf"></object><embed src="a.swf">`;
    expect(detectFlash(html, B)).toEqual(detectFlashItems(html, B).map((i) => i.url));
    expect(detectFlash(html, B)).toEqual(['https://site.example/page/a.swf', 'https://site.example/page/b.swf']);
  });
});

describe('playItem parameters', () => {
  let player;
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<div id="status-bar"></div><div id="player-panel"></div>';
    _resetRuffleState();
    window.RufflePlayer = {
      newest: () => ({
        createPlayer: () => {
          player = document.createElement('ruffle-player');
          player.load = jest.fn().mockResolvedValue(undefined);
          return player;
        },
      }),
    };
  });

  async function play(item) {
    const a = new FlashAnalyzer({ fetchHtml: async () => ({ ok: true, html: '' }), detectFlash: () => [] });
    const p = a.playItem(item);
    await new Promise((r) => setTimeout(r, 0));
    document.querySelector('script').dispatchEvent(new Event('load'));
    await p;
  }

  it('passes parameters and base when present', async () => {
    await play({ absoluteUrl: 'https://x/a.swf', proxyUrl: '/proxy/swf?url=a', flashvars: 'a=1', base: 'https://x/' });
    expect(player.load).toHaveBeenCalledWith({ url: '/proxy/swf?url=a', parameters: 'a=1' });
    expect(player.config).toEqual({ letterbox: 'off', scale: 'showAll', base: 'https://x/' });
  });

  it('keeps the plain string load call otherwise', async () => {
    await play({ absoluteUrl: 'https://x/a.swf', proxyUrl: '/proxy/swf?url=a' });
    expect(player.load).toHaveBeenCalledWith('/proxy/swf?url=a');
    expect(player.config).toEqual({ letterbox: 'off', scale: 'showAll' });
  });
});
