/**
 * Property-based tests for validateUrl() — Task 4.3
 * Feature: flash-player-analyzer
 * Property 2: Invalid URL rejection
 *
 * Validates: Requirements 1.2, 1.3, 1.6, 1.7
 *
 * Any input that is empty, lacks the http(s):// protocol, exceeds 2048
 * characters, or is a bare scheme with no host/path must be rejected by
 * validateUrl() with { valid: false } and a non-empty reason string.
 */

import { describe, it } from '@jest/globals';
import fc from 'fast-check';
import { validateUrl } from '../analyzer.js';

// ---------------------------------------------------------------------------
// Generators for invalid URL categories
// ---------------------------------------------------------------------------

/** Category 1 — empty string (Requirement 1.6) */
const emptyString = fc.constant('');

/**
 * Category 2 — non-empty strings that do NOT start with http:// or https://
 * (Requirement 1.2)
 *
 * We use fc.string() and filter out anything that accidentally starts with
 * a valid scheme so that every generated value genuinely lacks the protocol.
 */
const nonHttpString = fc
  .string({ minLength: 1 })
  .filter((s) => !s.startsWith('http://') && !s.startsWith('https://'));

/** Category 3 — strings that exceed the 2048-character maximum (Requirement 1.7) */
const tooLongString = fc.string({ minLength: 2049 });

/**
 * Category 4 — bare scheme with nothing after the separator (Requirement 1.2)
 * e.g. "http://" or "https://" — no host or path follows
 */
const bareScheme = fc.constantFrom('http://', 'https://');

/** Combined generator that picks uniformly from all four invalid categories */
const invalidUrl = fc.oneof(emptyString, nonHttpString, tooLongString, bareScheme);

// ---------------------------------------------------------------------------
// Property 2: Invalid URL rejection
// Validates: Requirements 1.2, 1.3, 1.6, 1.7
// ---------------------------------------------------------------------------

describe('Feature: flash-player-analyzer, Property 2: Invalid URL rejection', () => {
  it('returns { valid: false } with a non-empty reason for every invalid input', () => {
    fc.assert(
      fc.property(invalidUrl, (url) => {
        const result = validateUrl(url);

        // Must be rejected
        if (result.valid !== false) return false;

        // Must carry a non-empty human-readable reason
        if (typeof result.reason !== 'string') return false;
        if (result.reason.trim().length === 0) return false;

        return true;
      }),
      { numRuns: 100 }
    );
  });
});
