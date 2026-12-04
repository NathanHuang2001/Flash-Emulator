/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 19: Re-selecting the Loaded_Item keeps the player
 * **Validates: Requirements 5.6, 5.9, 5.10, 5.11**
 */
import { describe, it, expect, beforeAll, jest } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer, loadRuffle, _resetRuffleState } from '../analyzer.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  document.head.innerHTML = '';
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
  const p = loadRuffle();
  document.querySelector('script').dispatchEvent(new Event('load'));
  await p;
});

function makeAnalyzer() {
  document.body.innerHTML =
    '<div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  return new FlashAnalyzer({});
}

const flashItem = (url) => ({ absoluteUrl: url, proxyUrl: `/proxy/swf?url=${encodeURIComponent(url)}` });
const webglItem = (url) => ({ kind: 'webgl', absoluteUrl: url, label: 'WebGL game' });
const mkItem = (kind, url) => (kind === 'webgl' ? webglItem(url) : flashItem(url));

const kindArb = fc.constantFrom('flash', 'webgl');
const pathArb = fc.stringMatching(/^[a-z]{1,8}$/);
const urlArb = pathArb.map((p) => `https://host.example.com/${p}.swf`);
/** Randomly flip the case of each letter. */
const recase = (s, bits) => Array.from(s).map((c, i) => (bits[i % bits.length] ? c.toUpperCase() : c.toLowerCase())).join('');

/** Analyzer wired to a fake page holding exactly one Item of the given kind. */
function makeAnalyzerWithPage(kind, fetchHtml) {
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>' +
    '<div class="player-wrap"><button id="fullscreen-btn" disabled><span class="fs-label"></span></button><div id="player-panel"></div></div>';
  return new FlashAnalyzer({
    fetchHtml,
    detectWebGL: () => (kind === 'webgl' ? [{ engine: 'unity' }] : []),
  });
}
const pageHtml = (kind, p) => (kind === 'webgl' ? '' : `<embed src="${p}.swf">`);
const okFetch = (kind, p) => async () => ({ ok: true, html: pageHtml(kind, p) });

describe('Property 19: User re-selection keeps the player, auto-select reloads it', () => {
  it('Feature: flash-player-analyzer, Property 19: user selectItem of the Loaded_Item keeps the same instance', async () => {
    await fc.assert(
      fc.asyncProperty(kindArb, pathArb, async (kind, p) => {
        const a = makeAnalyzerWithPage(kind, okFetch(kind, p));
        await a.analyze(`https://page.example.com/${p}.html`);
        await flush();
        const panel = document.getElementById('player-panel');
        const player = panel.firstElementChild;
        expect(player).not.toBeNull();
        expect(a._player).toBe(player);
        const removeSpy = jest.spyOn(player, 'remove');

        a.selectItem(0);
        await flush();

        expect(panel.children).toHaveLength(1);
        expect(panel.firstElementChild).toBe(player);
        expect(a._player).toBe(player);
        expect(removeSpy).not.toHaveBeenCalled();
        if (kind === 'flash') expect(player.load).toHaveBeenCalledTimes(1);
      }),
      { numRuns: 100 }
    );
  });

  it('Feature: flash-player-analyzer, Property 19: auto-select of the Loaded_Item creates one new instance and removes the old', async () => {
    await fc.assert(
      fc.asyncProperty(kindArb, pathArb, async (kind, p) => {
        const a = makeAnalyzerWithPage(kind, okFetch(kind, p));
        const url = `https://page.example.com/${p}.html`;
        await a.analyze(url);
        await flush();
        const panel = document.getElementById('player-panel');
        const old = panel.firstElementChild;
        expect(old).not.toBeNull();
        const loadedBefore = a._loadedItem;

        await a.analyze(url);
        await flush();

        expect(panel.children).toHaveLength(1);
        const fresh = panel.firstElementChild;
        expect(fresh).not.toBe(old);
        expect(old.isConnected).toBe(false);
        expect(panel.contains(old)).toBe(false);
        expect(a._player).toBe(fresh);
        expect(a._loadedItem.absoluteUrl).toBe(loadedBefore.absoluteUrl);
        if (kind === 'flash') {
          expect(fresh.tagName.toLowerCase()).toBe('ruffle-player');
          expect(fresh.load).toHaveBeenCalledTimes(1);
        } else {
          expect(fresh.tagName.toLowerCase()).toBe('iframe');
        }
      }),
      { numRuns: 100 }
    );
  });

  it('Feature: flash-player-analyzer, Property 19: failed, aborted, or replaced analyses leave the player unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(
        kindArb,
        pathArb,
        fc.constantFrom('failed', 'aborted', 'replaced'),
        async (kind, p, outcome) => {
          const calls = [];
          const fetchHtml = (url, { signal } = {}) =>
            new Promise((resolve, reject) => {
              const call = { resolve, reject };
              calls.push(call);
              if (signal) signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            });
          const a = makeAnalyzerWithPage(kind, fetchHtml);
          const url = `https://page.example.com/${p}.html`;
          const ok = { ok: true, html: pageHtml(kind, p) };

          const first = a.analyze(url);
          calls[0].resolve(ok);
          await first;
          await flush();
          const panel = document.getElementById('player-panel');
          const old = panel.firstElementChild;
          expect(old).not.toBeNull();
          const removeSpy = jest.spyOn(old, 'remove');

          if (outcome === 'failed') {
            const run = a.analyze(url);
            calls[1].resolve({ ok: false, message: 'boom' });
            await run;
          } else if (outcome === 'aborted') {
            const run = a.analyze(url);
            a.abort();
            await run;
          } else {
            const r1 = a.analyze(url); // replaced by r2 before it resolves
            const r2 = a.analyze(url);
            calls[1].resolve(ok); // stale success of the replaced run
            await r1;
            a.abort(); // r2 never succeeds
            await r2;
          }
          await flush();

          expect(panel.children).toHaveLength(1);
          expect(panel.firstElementChild).toBe(old);
          expect(a._player).toBe(old);
          expect(old.isConnected).toBe(true);
          expect(removeSpy).not.toHaveBeenCalled();
        }
      ),
      { numRuns: 100 }
    );
  });
});

describe('Property 19: Re-selecting the Loaded_Item keeps the player', () => {
  it('same kind and URL differing only in case keeps the same player instance', async () => {
    await fc.assert(
      fc.asyncProperty(kindArb, urlArb, fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }), async (kind, url, bits) => {
        const a = makeAnalyzer();
        await a.playItem(mkItem(kind, url));
        await flush();
        const panel = document.getElementById('player-panel');
        const player = a._player;
        expect(player).not.toBeNull();
        expect(panel.contains(player)).toBe(true);
        const removeSpy = jest.spyOn(player, 'remove');

        await a.playItem(mkItem(kind, recase(url, bits)));
        await flush();

        expect(a._player).toBe(player);
        expect(panel.contains(player)).toBe(true);
        expect(panel.children).toHaveLength(1);
        expect(removeSpy).not.toHaveBeenCalled();
        if (kind === 'flash') expect(player.load).toHaveBeenCalledTimes(1);
      }),
      { numRuns: 100 }
    );
  });

  it('an Item that differs in kind or URL replaces the player', async () => {
    await fc.assert(
      fc.asyncProperty(kindArb, urlArb, kindArb, urlArb, async (k1, u1, k2, u2) => {
        fc.pre(k1 !== k2 || u1.toLowerCase() !== u2.toLowerCase());
        const a = makeAnalyzer();
        await a.playItem(mkItem(k1, u1));
        await flush();
        const panel = document.getElementById('player-panel');
        const first = a._player;
        expect(first).not.toBeNull();

        await a.playItem(mkItem(k2, u2));
        await flush();

        expect(a._player).not.toBeNull();
        expect(a._player).not.toBe(first);
        expect(panel.contains(first)).toBe(false);
        expect(panel.contains(a._player)).toBe(true);
        expect(panel.children).toHaveLength(1);
      }),
      { numRuns: 100 }
    );
  });
});
