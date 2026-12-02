/** @jest-environment jsdom */
/**
 * Property-based test for detectFlash — Task 4.10, Property 6
 *
 * Feature: flash-player-analyzer, Property 6: Detection skips elements with no valid SWF attribute
 *
 * Validates: Requirements 3.2, 3.6
 */

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://example.com/page.html';
const FLASH_TYPE = 'application/x-shockwave-flash';

// Optional harmless attributes (never data/src/param) to vary the markup
const extraAttrs = fc
  .array(
    fc.tuple(
      fc.constantFrom('id', 'class', 'width', 'height', 'title'),
      fc.stringMatching(/^[a-z0-9]{1,8}$/)
    ),
    { maxLength: 3 }
  )
  .map((pairs) => {
    const seen = new Set();
    return pairs
      .filter(([k]) => (seen.has(k) ? false : seen.add(k)))
      .map(([k, v]) => `${k}="${v}"`)
      .join(' ');
  });

// Non-movie params only (never name="movie")
const otherParams = fc
  .array(
    fc.tuple(
      fc.constantFrom('quality', 'bgcolor', 'wmode', 'allowscriptaccess'),
      fc.stringMatching(/^[a-z0-9]{1,8}$/)
    ),
    { maxLength: 3 }
  )
  .map((ps) => ps.map(([n, v]) => `<param name="${n}" value="${v}">`).join(''));

// Elements matching a detection selector but with no usable SWF source
const invalidElement = fc.oneof(
  fc.tuple(extraAttrs, otherParams).map(
    ([a, p]) => `<object type="${FLASH_TYPE}" ${a}>${p}</object>`
  ),
  extraAttrs.map((a) => `<embed type="${FLASH_TYPE}" ${a}>`),
  fc.tuple(extraAttrs, otherParams).map(([a, p]) => `<object ${a}>${p}<param name="movie"></object>`),
  // Unresolvable URL value
  fc.constantFrom('src', 'data').map(
    (attr) => `<embed type="${FLASH_TYPE}" ${attr}="http://">`
  ),
  fc.tuple(extraAttrs, otherParams).map(
    ([a, p]) => `<object type="${FLASH_TYPE}" ${a}>${p}<param name="movie" value="http://"></object>`
  )
);

describe('Feature: flash-player-analyzer, Property 6: Detection skips elements with no valid SWF attribute', () => {
  it('returns an empty array for documents containing only invalid Flash elements', () => {
    fc.assert(
      fc.property(fc.array(invalidElement, { minLength: 1, maxLength: 6 }), (els) => {
        const html = `<html><body>${els.join('\n')}</body></html>`;
        expect(detectFlash(html, BASE)).toEqual([]);
      }),
      { numRuns: 100 }
    );
  });

  it('does not include entries for invalid elements mixed with a valid one', () => {
    fc.assert(
      fc.property(
        fc.array(invalidElement, { minLength: 1, maxLength: 5 }),
        fc.array(invalidElement, { maxLength: 5 }),
        (before, after) => {
          const valid = `<embed type="${FLASH_TYPE}" src="good.swf">`;
          const html = `<body>${before.join('')}${valid}${after.join('')}</body>`;
          expect(detectFlash(html, BASE)).toEqual(['https://example.com/good.swf']);
        }
      ),
      { numRuns: 100 }
    );
  });
});
