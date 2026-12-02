/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 11: No auto-selection for multi-item lists
 * **Validates: Requirements 4.3**
 */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer } from '../analyzer.js';

function makeDom() {
  return {
    urlInput: document.createElement('input'),
    analyzeBtn: document.createElement('button'),
    statusBar: document.createElement('div'),
    flashList: document.createElement('ul'),
  };
}

const pageUrl = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    fc.stringMatching(/^[a-z]{3,10}$/),
    fc.stringMatching(/^[a-z0-9]{0,8}$/)
  )
  .map(([scheme, host, path]) => `${scheme}://${host}.example.com/${path}`);

describe('Property 11: No auto-selection for multi-item lists', () => {
  it('selectedIndex stays null and no li is selected when more than one item is found', async () => {
    await fc.assert(
      fc.asyncProperty(pageUrl, fc.integer({ min: 2, max: 25 }), async (url, n) => {
        const elements = makeDom();
        const items = Array.from({ length: n }, (_, i) => `https://cdn.example.org/f${i}.swf`);
        let selectCalls = 0;
        const analyzer = new FlashAnalyzer({
          elements,
          fetchHtml: async () => ({ ok: true, html: '<html></html>' }),
          detectFlash: () => items,
        });
        analyzer.onSelect = () => {
          selectCalls++;
        };
        await analyzer.analyze(url);

        expect(analyzer.state.status).toBe('done');
        expect(analyzer.state.items).toHaveLength(n);
        expect(analyzer.state.selectedIndex).toBeNull();
        expect(selectCalls).toBe(0);
        expect(elements.flashList.querySelectorAll('li.selected')).toHaveLength(0);
      }),
      { numRuns: 100 }
    );
  });
});
