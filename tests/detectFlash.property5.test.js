/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 5: Flash detection covers all four patterns
 * **Validates: Requirements 3.1, 3.2**
 */

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://example.com/dir/page.html';
const FLASH_TYPE = 'application/x-shockwave-flash';

// Safe file stem: letters/digits only
const stemArb = fc.stringMatching(/^[a-z][a-z0-9]{0,11}$/);
const extArb = fc.constantFrom('swf', 'SWF', 'Swf');
const fileArb = fc.tuple(stemArb, extArb).map(([s, e]) => `${s}.${e}`);

// Each builder returns { html, expected } where expected is the resolved URL
const builders = [
  // Pattern 1: object[type] with data
  (f) => `<object type="${FLASH_TYPE}" data="${f}"></object>`,
  // Pattern 1: object[type] with <param name="movie">
  (f) => `<object type="${FLASH_TYPE}"><param name="movie" value="${f}"></object>`,
  // Pattern 2: embed[type] with src
  (f) => `<embed type="${FLASH_TYPE}" src="${f}">`,
  // Pattern 3: object with param movie, no type
  (f) => `<object><param name="movie" value="${f}"></object>`,
  // Pattern 4: arbitrary element with src ending .swf
  (f) => `<div src="${f}"></div>`,
  // Pattern 4: arbitrary element with data ending .swf
  (f) => `<span data="${f}"></span>`,
];

describe('Feature: flash-player-analyzer, Property 5: Flash detection covers all four patterns', () => {
  it('returns a non-empty array containing the resolved URL for any matching pattern', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: builders.length - 1 }),
        fileArb,
        (idx, file) => {
          const html = `<html><body><p>x</p>${builders[idx](file)}</body></html>`;
          const result = detectFlash(html, BASE);
          const expected = new URL(file, BASE).href;
          expect(result.length).toBeGreaterThan(0);
          expect(result.map((u) => u.toLowerCase())).toContain(expected.toLowerCase());
        }
      ),
      { numRuns: 100 }
    );
  });

  it('detects every distinct SWF when multiple patterns are mixed in one document', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(stemArb, { minLength: 1, maxLength: 6 }),
        (stems) => {
          const files = stems.map((s) => `${s}.swf`);
          const html = files.map((f, i) => builders[i % builders.length](f)).join('\n');
          const result = detectFlash(html, BASE).map((u) => u.toLowerCase());
          for (const f of files) {
            expect(result).toContain(new URL(f, BASE).href.toLowerCase());
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
