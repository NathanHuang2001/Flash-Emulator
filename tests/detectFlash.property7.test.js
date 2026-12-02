/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 7: Detection result is deduplicated
 * **Validates: Requirements 3.4**
 */

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://example.com/page.html';

const nameArb = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);

// Randomly change the case of each character
const caseVariant = (s) =>
  fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((flags) =>
    s.split('').map((c, i) => (flags[i] ? c.toUpperCase() : c)).join('')
  );

const elementFor = (kind, url) => {
  switch (kind) {
    case 0: return `<embed type="application/x-shockwave-flash" src="${url}">`;
    case 1: return `<object type="application/x-shockwave-flash" data="${url}"></object>`;
    case 2: return `<object><param name="movie" value="${url}"></object>`;
    default: return `<div data="${url}"></div>`;
  }
};

describe('Property 7: Detection result is deduplicated', () => {
  it('returns no duplicates under case-insensitive comparison', () => {
    const entryArb = nameArb.chain((name) =>
      fc.record({
        kind: fc.integer({ min: 0, max: 3 }),
        url: caseVariant(`${name}.swf`),
      })
    );
    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 0, maxLength: 12 }),
        fc.array(nameArb, { minLength: 1, maxLength: 3 }),
        (entries, dupNames) => {
          // Force duplicates by also repeating fixed names with varying kinds
          const extra = dupNames.flatMap((n) =>
            [0, 1, 2, 3].map((kind) => ({ kind, url: n + '.swf' }))
          );
          const html = [...entries, ...extra].map((e) => elementFor(e.kind, e.url)).join('\n');
          const result = detectFlash(html, BASE);
          const lowered = result.map((u) => u.toLowerCase());
          expect(new Set(lowered).size).toBe(lowered.length);
        }
      ),
      { numRuns: 100 }
    );
  });
});
