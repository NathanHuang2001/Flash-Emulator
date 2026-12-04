/** @jest-environment jsdom */
/**
 * Task 31.2: auto-select at the end of a successful analysis reloads the
 * Loaded_Item (Req 5.11); user selection of it keeps the player (Req 5.9, 5.10);
 * failed/aborted/replaced analyses leave the player untouched (Req 12.12, 16.10).
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { FlashAnalyzer, _resetRuffleState, buildFallbackItems } from '../analyzer.js';

const PAGE = 'https://site.example/index.html';
const flush = () => new Promise((r) => setTimeout(r, 0));
const panel = () => document.getElementById('player-panel');

function dom() {
  document.head.innerHTML = '';
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>' +
    '<div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  _resetRuffleState();
  window.RufflePlayer = {
    newest: () => ({
      createPlayer: () => {
        const el = document.createElement('ruffle-player');
        el.load = jest.fn().mockResolvedValue();
        return el;
      },
    }),
  };
}

/** Run an analysis to completion, firing the Ruffle script load event when needed. */
async function run(a, url = PAGE) {
  const p = a.analyze(url);
  for (let i = 0; i < 3; i++) {
    await flush();
    document.querySelectorAll('script').forEach((s) => s.dispatchEvent(new Event('load')));
  }
  await p;
  await flush();
}

const swfHtml = '<embed src="a.swf">';
const twoSwfHtml = '<embed src="a.swf"><embed src="b.swf">';
const mk = (opts = {}) => new FlashAnalyzer({ fetchHtml: async () => ({ ok: true, html: swfHtml }), detectWebGL: () => [], ...opts });

/** Analyzer whose only Item is a Fallback_Item (Happy Wheels shape). */
const fallbackAnalyzer = () =>
  mk({
    fetchHtml: async () => ({ ok: true, html: '<iframe src="https://game.example/hw"></iframe>' }),
    findFrames: () => ({ urls: ['https://game.example/hw'], srcdocs: [] }),
    scanFrames: async () => ({
      items: [], webglItems: [], usesRuffle: false, framesScanned: 1,
      fallbackItems: buildFallbackItems([{ url: 'https://game.example/hw', slot: 0 }]),
    }),
  });

beforeEach(dom);

describe('auto-select reloads the Loaded_Item (5.11)', () => {
  it('re-analyzing the same URL with a Flash Item replaces the Ruffle player', async () => {
    const a = mk();
    await run(a);
    const first = panel().querySelector('ruffle-player');
    expect(first).not.toBeNull();
    expect(first.load).toHaveBeenCalledTimes(1);

    await run(a);
    const players = panel().querySelectorAll('ruffle-player');
    expect(players).toHaveLength(1);
    expect(players[0]).not.toBe(first);
    expect(panel().contains(first)).toBe(false);
    expect(players[0].load).toHaveBeenCalledTimes(1);
    expect(a._player).toBe(players[0]);
  });

  it('re-analyzing a page whose only Item is a Fallback_Item replaces the iframe', async () => {
    const a = fallbackAnalyzer();
    await run(a);
    const first = panel().querySelector('iframe');
    expect(first).not.toBeNull();
    expect(a.state.items).toHaveLength(1);

    await run(a);
    const frames = panel().querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0]).not.toBe(first);
    expect(panel().contains(first)).toBe(false);
  });

  it('re-analyzing a WebGL-only page replaces the iframe', async () => {
    const a = mk({ fetchHtml: async () => ({ ok: true, html: '' }), detectWebGL: () => [{ engine: 'unity' }] });
    await run(a);
    const first = panel().querySelector('iframe');
    expect(first).not.toBeNull();
    await run(a);
    const frames = panel().querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0]).not.toBe(first);
  });

  it('a Remembered_URL resume that picks the Loaded_Item reloads it', async () => {
    const a = mk({ fetchHtml: async () => ({ ok: true, html: twoSwfHtml }) });
    a.history.add({ url: PAGE, itemCount: 2, lastSwf: 'https://site.example/b.swf' });
    await run(a);
    expect(a.state.selectedIndex).toBe(1);
    const first = panel().querySelector('ruffle-player');
    expect(first).not.toBeNull();

    await run(a);
    expect(a.state.selectedIndex).toBe(1);
    const players = panel().querySelectorAll('ruffle-player');
    expect(players).toHaveLength(1);
    expect(players[0]).not.toBe(first);
    expect(panel().contains(first)).toBe(false);
  });

  it('auto-select calls onSelect with { force: true }; user selection does not', async () => {
    const a = mk();
    const calls = [];
    a.onSelect = (item, index, opts) => calls.push(opts);
    await run(a);
    a.selectItem(0);
    expect(calls).toEqual([{ force: true }, undefined]);
  });
});

describe('user selection of the Loaded_Item keeps the player (5.9, 5.10)', () => {
  it('click and keyboard selection keep the same Ruffle instance', async () => {
    const a = mk();
    await run(a);
    const player = panel().querySelector('ruffle-player');
    const removeSpy = jest.spyOn(player, 'remove');
    const li = document.querySelector('#flash-list li[data-index="0"]');
    expect(li).not.toBeNull();

    li.click();
    await flush();
    li.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    li.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    a.selectItem(0);
    await flush();

    expect(panel().querySelector('ruffle-player')).toBe(player);
    expect(panel().children).toHaveLength(1);
    expect(removeSpy).not.toHaveBeenCalled();
    expect(player.load).toHaveBeenCalledTimes(1);
  });

  it('a click on the Loaded_Item keeps the same Fallback_Item iframe', async () => {
    const a = fallbackAnalyzer();
    await run(a);
    const frame = panel().querySelector('iframe');
    document.querySelector('#flash-list li[data-index="0"]').click();
    await flush();
    expect(panel().querySelector('iframe')).toBe(frame);
    expect(panel().children).toHaveLength(1);
  });
});

describe('failed, aborted or replaced analyses leave the player untouched (12.12, 16.10)', () => {
  it('a failed re-analysis keeps the Ruffle player', async () => {
    let fail = false;
    const a = mk({ fetchHtml: async () => (fail ? { ok: false, message: 'boom' } : { ok: true, html: swfHtml }) });
    await run(a);
    const player = panel().querySelector('ruffle-player');
    fail = true;
    await run(a);
    expect(panel().querySelector('ruffle-player')).toBe(player);
    expect(panel().children).toHaveLength(1);
    expect(player.load).toHaveBeenCalledTimes(1);
  });

  it('a failed re-analysis keeps the Fallback_Item iframe', async () => {
    let fail = false;
    const a = fallbackAnalyzer();
    const ok = a._fetchHtml;
    a._fetchHtml = async (...args) => (fail ? { ok: false, message: 'boom' } : ok(...args));
    await run(a);
    const frame = panel().querySelector('iframe');
    fail = true;
    await run(a);
    expect(panel().querySelector('iframe')).toBe(frame);
  });

  it('an aborted re-analysis keeps the player', async () => {
    let release;
    let hold = false;
    const a = mk({
      fetchHtml: (url, o) =>
        hold ? new Promise((res) => { release = () => res({ ok: true, html: swfHtml }); }) : Promise.resolve({ ok: true, html: swfHtml }),
    });
    await run(a);
    const player = panel().querySelector('ruffle-player');
    hold = true;
    const p = a.analyze(PAGE);
    await flush();
    a.abort();
    release();
    await p;
    await flush();
    expect(panel().querySelector('ruffle-player')).toBe(player);
    expect(panel().children).toHaveLength(1);
    expect(player.load).toHaveBeenCalledTimes(1);
  });

  it('a Replaced_Analysis that ends without a result leaves the player in place', async () => {
    let releaseOld;
    let n = 0;
    const a = mk({
      fetchHtml: () => {
        n++;
        if (n === 2) return new Promise((res) => { releaseOld = () => res({ ok: true, html: swfHtml }); });
        if (n === 3) return Promise.resolve({ ok: false, message: 'boom' });
        return Promise.resolve({ ok: true, html: swfHtml });
      },
    });
    await run(a);
    const player = panel().querySelector('ruffle-player');
    const old = a.analyze(PAGE); // pending
    await flush();
    await a.analyze(PAGE); // replaces it and fails
    releaseOld();
    await old;
    await flush();
    expect(panel().querySelector('ruffle-player')).toBe(player);
    expect(panel().children).toHaveLength(1);
    expect(player.load).toHaveBeenCalledTimes(1);
  });
});
