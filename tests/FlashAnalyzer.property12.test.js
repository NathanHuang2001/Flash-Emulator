/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 12: Success status text contains count and URL
 * **Validates: Requirements 7.2**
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

describe('Property 12: Success status text contains count and URL', () => {
  it('status bar contains the item count and the analyzed URL (N >= 1)', async () => {
    await fc.assert(
      fc.asyncProperty(pageUrl, fc.integer({ min: 1, max: 20 }), async (url, n) => {
        const elements = makeDom();
        const items = Array.from({ length: n }, (_, i) => `https://cdn.example.org/f${i}.swf`);
        const analyzer = new FlashAnalyzer({
          elements,
          fetchHtml: async () => ({ ok: true, html: '<html></html>' }),
          detectFlash: () => items,
        });
        await analyzer.analyze(url);
        expect(analyzer.state.status).toBe('done');
        const text = elements.statusBar.textContent;
        expect(text).toContain(String(n));
        expect(text).toContain(url);
      }),
      { numRuns: 100 }
    );
  });

  it('status bar contains the analyzed URL when zero items are found', async () => {
    await fc.assert(
      fc.asyncProperty(pageUrl, async (url) => {
        const elements = makeDom();
        const analyzer = new FlashAnalyzer({
          elements,
          fetchHtml: async () => ({ ok: true, html: '<html></html>' }),
          detectFlash: () => [],
        });
        await analyzer.analyze(url);
        expect(elements.statusBar.textContent).toContain(url);
      }),
      { numRuns: 100 }
    );
  });
});
