/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 10: Flash List rendering preserves order
 *
 * **Validates: Requirements 4.1, 4.2**
 */

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer } from '../analyzer.js';

const PAGE = 'https://example.com/page.html';

// Arbitrary absolute URLs; duplicates allowed since the injected detectFlash
// bypasses deduplication and rendering must still preserve every entry.
const urlArb = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    fc.stringMatching(/^[a-z0-9]{1,10}$/),
    fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/)
  )
  .map(([scheme, host, name]) => `${scheme}://${host}.example/${name}.swf`);

describe('Property 10: Flash List rendering preserves order', () => {
  it('renders each absoluteUrl in <li> elements in the same order as the input', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(urlArb, { minLength: 1, maxLength: 20 }), async (urls) => {
        document.body.innerHTML = '<ul id="flash-list"></ul>';
        const analyzer = new FlashAnalyzer({
          fetchHtml: async () => ({ ok: true, html: '<html></html>' }),
          detectFlash: () => urls,
        });

        await analyzer.analyze(PAGE);

        const lis = Array.from(document.querySelectorAll('#flash-list li'));
        expect(lis.map((li) => li.textContent)).toEqual(urls);
        expect(lis.map((li) => li.dataset.index)).toEqual(urls.map((_, i) => String(i)));
      }),
      { numRuns: 100 }
    );
  });
});
