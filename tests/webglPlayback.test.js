/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { FlashAnalyzer, _resetRuffleState } from '../analyzer.js';

const GAME = 'https://games-online.io/game/HappyWheels/';
const flush = () => new Promise((r) => setTimeout(r, 0));
const ruffleScripts = () => Array.from(document.querySelectorAll('script')).filter((s) => s.src.includes('ruffle'));

function setup(fetchImpl) {
  document.head.innerHTML = '';
  document.body.innerHTML =
    '<div id="status-bar"></div><ul id="flash-list"></ul><div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  _resetRuffleState();
  window.RufflePlayer = {
    newest: () => ({ createPlayer: () => { const el = document.createElement('ruffle-player'); el.load = jest.fn().mockResolvedValue(); return el; } }),
  };
  const a = new FlashAnalyzer({ fetchHtml: fetchImpl || (async () => ({ ok: true, html: '' })) });
  return a;
}
const gl = { kind: 'webgl', engine: 'unity', absoluteUrl: GAME, label: 'Unity WebGL game' };
const swf = { absoluteUrl: 'https://e.com/a.swf', proxyUrl: '/proxy/swf?url=a' };

describe('WebGL playback', () => {
  let a;
  beforeEach(() => { a = setup(); });

  it('creates one sandboxed iframe, no Ruffle, shows the open link, enables fullscreen', () => {
    a.state.items = [gl];
    a.selectItem(0);
    const panel = document.getElementById('player-panel');
    expect(panel.children).toHaveLength(1);
    const f = panel.firstElementChild;
    expect(f.tagName).toBe('IFRAME');
    expect(f.src).toBe(GAME);
    const sb = f.getAttribute('sandbox').split(' ');
    expect(sb).toEqual(expect.arrayContaining(['allow-scripts', 'allow-same-origin', 'allow-pointer-lock', 'allow-fullscreen', 'allow-popups', 'allow-forms']));
    expect(sb).not.toContain('allow-top-navigation');
    expect(f.getAttribute('allow')).toBe('fullscreen; autoplay; gamepad; clipboard-write');
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(ruffleScripts()).toHaveLength(0);
    const link = document.getElementById('webgl-open-link');
    expect(link.hidden).toBe(false);
    expect(link.href).toBe(GAME);
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.target).toBe('_blank');
    expect(document.getElementById('status-bar').textContent)
      .toBe(`Playing ${GAME} in an embedded frame. If it stays blank the site blocks embedding; use Open in new tab.`);
    expect(document.getElementById('fullscreen-btn').disabled).toBe(false);
  });

  it('omits allow-same-origin for our own origin', () => {
    a.state.items = [{ ...gl, absoluteUrl: `${location.origin}/g/` }];
    a.selectItem(0);
    expect(document.querySelector('iframe').getAttribute('sandbox')).not.toContain('allow-same-origin');
  });

  it('rejects non-http(s) URLs', async () => {
    for (const u of ['javascript:alert(1)', 'data:text/html,x', 'blob:abc']) {
      a.state.items = [{ ...gl, absoluteUrl: u }];
      a.selectItem(0);
      expect(document.querySelector('iframe')).toBeNull();
    }
  });

  it('switching back to Flash removes the iframe and hides the link', async () => {
    a.state.items = [gl, swf];
    a.selectItem(0);
    a.selectItem(1);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.getElementById('webgl-open-link').hidden).toBe(true);
    ruffleScripts()[0].dispatchEvent(new Event('load'));
    await flush();
    expect(document.getElementById('player-panel').firstElementChild.tagName.toLowerCase()).toBe('ruffle-player');
  });

  it('a webgl selection wins over a slower pending Ruffle load', async () => {
    a.state.items = [swf, gl];
    a.selectItem(0);
    a.selectItem(1);
    ruffleScripts()[0].dispatchEvent(new Event('load'));
    await flush();
    const panel = document.getElementById('player-panel');
    expect(panel.children).toHaveLength(1);
    expect(panel.firstElementChild.tagName).toBe('IFRAME');
  });

  it('renders badge for webgl and plain URL for Flash; statuses', () => {
    a._renderResults([swf, gl], 'https://p.com/');
    const lis = document.querySelectorAll('#flash-list li');
    expect(lis[0].textContent).toBe(swf.absoluteUrl);
    expect(lis[1].textContent).toBe(`[Unity] ${GAME}`);
  });
});

describe('analyze with WebGL', () => {
  const unity = '<script src="Build/UnityLoader.js"></script><script>UnityLoader.instantiate("g","Build/a.json")</script>';
  const status = () => document.getElementById('status-bar').textContent;

  it('lists a webgl item after Flash items with mixed status', async () => {
    const a = setup(async () => ({ ok: true, html: `<embed type="application/x-shockwave-flash" src="a.swf">${unity}` }));
    await a.analyze('https://p.com/x');
    expect(a.state.items.map((i) => i.kind)).toEqual([undefined, 'webgl']);
    expect(a.state.items[0]).not.toHaveProperty('kind');
    expect(status()).toContain('Found 2 items on https://p.com/x (1 Flash, 1 WebGL)');
  });

  it('auto-selects a single webgl item and records history', async () => {
    const a = setup(async () => ({ ok: true, html: unity }));
    await a.analyze('https://p.com/x');
    expect(document.querySelector('#player-panel iframe').src).toBe('https://p.com/x');
    expect(a.history.get('https://p.com/x').lastSwf).toBe('https://p.com/x');
  });

  it('keeps the Flash-only and empty status formats', async () => {
    let a = setup(async () => ({ ok: true, html: '<embed type="application/x-shockwave-flash" src="a.swf">' }));
    await a.analyze('https://p.com/x');
    expect(a.state.items.every((i) => i.kind === undefined)).toBe(true);
    a = setup(async () => ({ ok: true, html: '<p>hi</p>' }));
    await a.analyze('https://p.com/x');
    expect(status()).toBe('No Flash content found on https://p.com/x');
  });
});
