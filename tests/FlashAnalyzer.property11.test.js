/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 11: Auto-selection follows the precedence
 * **Validates: Requirements 4.3, 4.4, 4.8, 4.10, 11.4, 12.12**
 */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer, HistoryStore, createMemoryCookieJar } from '../analyzer.js';

const PAGE = 'https://site.example/index.html';

function makeDom() {
  return {
    urlInput: document.createElement('input'),
    analyzeBtn: document.createElement('button'),
    statusBar: document.createElement('div'),
    flashList: document.createElement('ul'),
  };
}

/**
 * Build an analyzer with `f` Flash Items and `w` WebGL Items. Returns the
 * analyzer plus the list of selections made through onSelect.
 */
function build(f, w, rememberedUrl) {
  const flashUrls = Array.from({ length: f }, (_, i) => `https://cdn.example.org/f${i}.swf`);
  const webglUrls = Array.from({ length: w }, (_, i) => `https://games.example.org/g${i}`);
  const elements = makeDom();
  const history = new HistoryStore({ cookies: createMemoryCookieJar() });
  if (rememberedUrl !== undefined) history.add({ url: PAGE, itemCount: 1, lastSwf: rememberedUrl });
  const analyzer = new FlashAnalyzer({
    elements,
    history,
    fetchHtml: async () => ({ ok: true, html: '<html></html>' }),
    detectFlash: () => flashUrls,
    detectWebGL: () => webglUrls.map((pageUrl) => ({ engine: 'unity', pageUrl })),
  });
  const selected = [];
  analyzer.onSelect = (item, index) => selected.push({ item, index });
  return { analyzer, elements, flashUrls, webglUrls, selected };
}

describe('Property 11: Auto-selection follows the precedence', () => {
  it('selects remembered, else first Flash with both kinds, else the only Item, else none', async () => {
    // remembered: 'none' = no entry, 'match' = URL of item at pick % total, 'miss' = URL matching no item
    const arb = fc.record({
      f: fc.integer({ min: 0, max: 4 }),
      w: fc.integer({ min: 0, max: 3 }),
      mode: fc.constantFrom('none', 'match', 'miss'),
      pick: fc.nat(100),
    });
    await fc.assert(
      fc.asyncProperty(arb, async ({ f, w, mode, pick }) => {
        const total = f + w;
        const all = [
          ...Array.from({ length: f }, (_, i) => `https://cdn.example.org/f${i}.swf`),
          ...Array.from({ length: w }, (_, i) => `https://games.example.org/g${i}`),
        ];
        let remembered;
        let rememberedIndex = -1;
        if (mode === 'match' && total > 0) {
          rememberedIndex = pick % total;
          remembered = all[rememberedIndex];
        } else if (mode === 'miss') {
          remembered = 'https://nowhere.example.net/none.swf';
        }
        const { analyzer, elements, selected } = build(f, w, remembered);
        await analyzer.analyze(PAGE);

        expect(analyzer.state.status).toBe('done');
        expect(analyzer.state.items).toHaveLength(total);

        let expected;
        if (rememberedIndex >= 0) expected = rememberedIndex;
        else if (f >= 1 && w >= 1) expected = 0; // first Flash_Item
        else if (total === 1) expected = 0;
        else expected = null;

        expect(analyzer.state.selectedIndex).toBe(expected);
        if (expected === null) {
          expect(selected).toHaveLength(0);
          expect(elements.flashList.querySelectorAll('li.selected')).toHaveLength(0);
        } else {
          expect(selected).toHaveLength(1);
          expect(selected[0].index).toBe(expected);
          expect(elements.flashList.querySelectorAll('li.selected')).toHaveLength(1);
        }
        if (expected === 0 && rememberedIndex < 0 && f >= 1 && w >= 1) {
          expect(selected[0].item.kind).not.toBe('webgl');
        }
      }),
      { numRuns: 100 }
    );
  });
});
