/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { FlashAnalyzer, _resetRuffleState } from '../analyzer.js';

const PAGE = 'https://site.example/index.html';
const flush = () => new Promise((r) => setTimeout(r, 0));
const ruffleScripts = () => Array.from(document.querySelectorAll('script')).filter((s) => s.src.includes('ruffle'));

function setup(html, webgl) {
  document.head.innerHTML = '';
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>' +
    '<div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  _resetRuffleState();
  window.RufflePlayer = {
    newest: () => ({ createPlayer: () => { const el = document.createElement('ruffle-player'); el.load = jest.fn().mockResolvedValue(); return el; } }),
  };
  return new FlashAnalyzer({
    fetchHtml: async () => ({ ok: true, html }),
    detectWebGL: () => webgl,
  });
}
const swf = (n) => `<embed src="${n}.swf">`;
const GL = [{ engine: 'unity' }];

describe('auto-select Ruffle first', () => {
  it('1 Flash + 1 WebGL selects the Flash item and uses Ruffle, no iframe', async () => {
    const a = setup(swf('a'), GL);
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(2);
    expect(a.state.items[1].kind).toBe('webgl');
    expect(a.state.selectedIndex).toBe(0);
    expect(ruffleScripts()).toHaveLength(1);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('2 Flash + 1 WebGL selects the first Flash item (task 23.2)', async () => {
    const a = setup(swf('a') + swf('b'), GL);
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(3);
    expect(a.state.selectedIndex).toBe(0);
    expect(a.state.items[0].kind).not.toBe('webgl');
    expect(ruffleScripts()).toHaveLength(1);
  });

  it('3 Flash + 2 WebGL selects the first Flash item', async () => {
    const a = setup(swf('a') + swf('b') + swf('c'), [{ engine: 'unity' }, { engine: 'unity', pageUrl: 'https://site.example/game2' }]);
    await a.analyze(PAGE);
    expect(a.state.items).toHaveLength(5);
    expect(a.state.items.filter((i) => i.kind === 'webgl')).toHaveLength(2);
    expect(a.state.selectedIndex).toBe(0);
    expect(a.state.items[0].kind).not.toBe('webgl');
  });

  it('Remembered_URL overrides the first-Flash rule (Flash and WebGL present)', async () => {
    const a = setup(swf('a') + swf('b'), GL);
    a.history.add({ url: PAGE, itemCount: 3, lastSwf: 'https://site.example/b.swf' });
    await a.analyze(PAGE);
    expect(a.state.items[a.state.selectedIndex].absoluteUrl).toBe('https://site.example/b.swf');
    expect(a.state.selectedIndex).toBe(1);
  });

  it('Remembered_URL can select the WebGL item', async () => {
    const a = setup(swf('a') + swf('b'), GL);
    a.history.add({ url: PAGE, itemCount: 3, lastSwf: PAGE });
    await a.analyze(PAGE);
    expect(a.state.items[a.state.selectedIndex].kind).toBe('webgl');
  });

  it('a Remembered_URL matching no Item falls back to the rest of the precedence', async () => {
    const a = setup(swf('a') + swf('b'), GL);
    a.history.add({ url: PAGE, itemCount: 3, lastSwf: 'https://site.example/gone.swf' });
    await a.analyze(PAGE);
    expect(a.state.selectedIndex).toBe(0);
  });

  it('2 Flash only, no Remembered_URL: nothing is selected', async () => {
    const a = setup(swf('a') + swf('b'), []);
    await a.analyze(PAGE);
    expect(a.state.selectedIndex).toBeNull();
  });

  it('WebGL only (1 item) is auto-selected', async () => {
    const a = setup('', GL);
    await a.analyze(PAGE);
    expect(a.state.selectedIndex).toBe(0);
    expect(document.querySelector('iframe')).not.toBeNull();
  });

  it('1 Flash only is auto-selected', async () => {
    const a = setup(swf('a'), []);
    await a.analyze(PAGE);
    expect(a.state.selectedIndex).toBe(0);
    expect(ruffleScripts()).toHaveLength(1);
  });

  it('selecting the WebGL item after auto-play swaps to an iframe', async () => {
    const a = setup(swf('a'), GL);
    await a.analyze(PAGE);
    ruffleScripts()[0].dispatchEvent(new Event('load'));
    await flush();
    a.selectItem(1);
    expect(a.state.selectedIndex).toBe(1);
    const panel = document.getElementById('player-panel');
    expect(panel.querySelectorAll('ruffle-player')).toHaveLength(0);
    expect(panel.querySelector('iframe')).not.toBeNull();
    expect(document.getElementById('flash-list').children).toHaveLength(2);
  });
});
