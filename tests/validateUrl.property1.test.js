/**
 * Property test for validateUrl() — Task 4.2
 * Feature: flash-player-analyzer, Property 1: Valid URL acceptance
 *
 * Validates: Requirements 1.1, 1.2
 */

import { describe, it } from '@jest/globals';
import fc from 'fast-check';
import { validateUrl } from '../analyzer.js';

// ---------------------------------------------------------------------------
// Property 1: Valid URL acceptance
//
// For any string that:
//   - begins with 'http://' or 'https://'
//   - is followed by at least one non-whitespace character
//   - has a total length ≤ 2048
//
// validateUrl() SHALL return { valid: true }.
//
// Validates: Requirements 1.1, 1.2
// ---------------------------------------------------------------------------

describe('Feature: flash-player-analyzer, Property 1: Valid URL acceptance', () => {
  /**
   * Generator: produces valid URL strings.
   *
   * Strategy:
   *   1. Pick a scheme prefix ('http://' or 'https://').
   *   2. Generate a host+path suffix of at least one non-whitespace char.
   *   3. Concatenate and constrain total length ≤ 2048.
   *
   * Using fc.webUrl() is the most idiomatic approach — it natively produces
   * well-formed http/https URLs and inherently satisfies all three constraints.
   */
  const validUrlArbitrary = fc.webUrl({
    validSchemes: ['http', 'https'],
    // webUrl() generates URLs with a host component, so the suffix is always ≥ 1 non-whitespace char.
  }).filter((url) => url.length <= 2048);

  it('accepts any valid http:// or https:// URL of at most 2048 characters', () => {
    fc.assert(
      fc.property(validUrlArbitrary, (url) => {
        const result = validateUrl(url);
        return result.valid === true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Alternative generator using manual composition.
   *
   * Builds URLs by concatenating a scheme with a non-whitespace suffix,
   * which more directly exercises the exact shape described by Requirements
   * 1.1 and 1.2 (any non-empty non-whitespace character after the scheme).
   */
  const manualUrlArbitrary = fc
    .tuple(
      fc.constantFrom('http://', 'https://'),
      // At least one non-whitespace character for the host/path.
      // \S matches any non-whitespace Unicode character.
      fc.stringMatching(/^\S+$/, { minLength: 1 })
    )
    .map(([scheme, suffix]) => scheme + suffix)
    .filter((url) => url.length <= 2048);

  it('accepts manually composed http:// or https:// URLs with a non-whitespace suffix', () => {
    fc.assert(
      fc.property(manualUrlArbitrary, (url) => {
        const result = validateUrl(url);
        return result.valid === true;
      }),
      { numRuns: 100 }
    );
  });
});
