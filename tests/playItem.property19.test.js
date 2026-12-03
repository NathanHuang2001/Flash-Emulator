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
