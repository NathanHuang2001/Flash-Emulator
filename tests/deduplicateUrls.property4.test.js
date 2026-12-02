/**
 * Property-based test for deduplicateUrls — Task 4.7, Property 4
 *
 * Feature: flash-player-analyzer, Property 4: Deduplication is order-preserving and case-insensitive
 *
 * For any list of SWF URL strings (possibly containing duplicates differing
 * only in case), deduplicateUrls(urls) SHALL return a list where:
 *   (a) every URL from the input appears at most once,
 *   (b) the first occurrence's original casing is preserved, and
 *   (c) the relative order of first occurrences is unchanged.
 *
 * Validates: Requirements 3.4
 */

import { describe, it } from '@jest/globals';
import fc from 'fast-check';
import { deduplicateUrls } from '../analyzer.js';

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/**
 * Build a URL string whose individual segments can be upper- or lower-cased
 * independently, so that generators can produce case variants of the same
 * logical URL (e.g. "http://example.com/a.swf" vs "HTTP://EXAMPLE.COM/A.SWF").
 *
 * A URL is built as:  scheme + "://" + host + "/" + path + ".swf"
 *
 * The *canonical* form uses the lower-case value; the *variant* flips each
 * character to upper-case, so the logical URL is identical but the string
 * differs.  This guarantees the generator always produces genuine case duplicates
 * rather than relying on random chance to pick the same value twice.
 */

/** Generates a lowercase path segment like "movie" or "assets/game" */
const pathSegment = fc.stringMatching(/^[a-z]{1,8}(\/[a-z]{1,8}){0,2}$/);

/** Generates a lowercase host like "example" or "cdn.assets" */
const hostSegment = fc.stringMatching(/^[a-z]{2,12}(\.[a-z]{2,6}){0,2}$/);

const scheme = fc.constantFrom('http', 'https');

/**
 * Produces a pair [canonical, variant] where:
 *   canonical — lowercase URL string
 *   variant   — uppercase URL string that is the same logical URL
 */
const urlPair = fc
  .tuple(scheme, hostSegment, pathSegment)
  .map(([s, host, path]) => {
    const canonical = `${s}://${host}/${path}.swf`;
    const variant = canonical.toUpperCase();
    return [canonical, variant];
  });

/**
 * Generates a URL array that may contain mixed-case duplicates.
 *
 * Strategy: pick N url-pairs, then build an array that contains each
 * canonical form plus zero or more of its case variants, shuffled.
 * This ensures the generator always exercises the deduplication logic.
 */
const urlArrayWithDuplicates = fc
  .array(urlPair, { minLength: 1, maxLength: 8 })
  .chain((pairs) => {
    // For each pair decide how many times to include the variant (0–3)
    const duplicateCountArbitrary = fc.array(
      fc.integer({ min: 0, max: 3 }),
      { minLength: pairs.length, maxLength: pairs.length }
    );
    return duplicateCountArbitrary.map((counts) => {
      const items = [];
      pairs.forEach(([canonical, variant], idx) => {
        // Always include the canonical form first (establishes first occurrence)
        items.push({ url: canonical, firstOf: canonical });
        // Optionally append case variants after
        for (let i = 0; i < counts[idx]; i++) {
          items.push({ url: variant, firstOf: canonical });
        }
      });
      return items;
    });
  })
  // Shuffle so first occurrences are not always at position 0
  .chain((items) =>
    fc.shuffledSubarray(items, { minLength: items.length, maxLength: items.length })
  )
  .map((items) => items.map((item) => item.url));

/**
 * A simpler generator: arbitrary arrays drawn from a fixed pool of URL
 * constants with known case variants.  Ensures a wide variety of orderings.
 */
const pooledUrlArray = fc.array(
  fc.constantFrom(
    'http://example.com/flash.swf',
    'HTTP://EXAMPLE.COM/FLASH.SWF',
    'http://Example.Com/Flash.Swf',
    'https://cdn.example.org/player.swf',
    'HTTPS://CDN.EXAMPLE.ORG/PLAYER.SWF',
    'https://Cdn.Example.Org/Player.Swf',
    'http://media.example.net/intro.swf',
    'HTTP://MEDIA.EXAMPLE.NET/INTRO.SWF',
    'http://assets.example.io/game.swf',
    'HTTP://ASSETS.EXAMPLE.IO/GAME.SWF',
  ),
  { minLength: 0, maxLength: 30 }
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Compute the expected deduplicated array by walking the input and collecting
 * each URL's first occurrence (case-insensitive key, original casing preserved).
 */
function expectedDedup(urls) {
  const seen = new Set();
  const result = [];
  for (const url of urls) {
    const key = url.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(url);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Property 4 — three sub-properties, two generators each
// ---------------------------------------------------------------------------

describe('Feature: flash-player-analyzer, Property 4: Deduplication is order-preserving and case-insensitive', () => {

  // ── (a) No duplicates in output ────────────────────────────────────────────

  describe('(a) every URL appears at most once in the output', () => {
    it('holds for mixed-case duplicate URL arrays (structured generator)', () => {
      fc.assert(
        fc.property(urlArrayWithDuplicates, (urls) => {
          const result = deduplicateUrls(urls);
          const keys = result.map((u) => u.toLowerCase());
          const unique = new Set(keys);
          return unique.size === result.length;
        }),
        { numRuns: 100 }
      );
    });

    it('holds for pooled URL arrays (pool generator)', () => {
      fc.assert(
        fc.property(pooledUrlArray, (urls) => {
          const result = deduplicateUrls(urls);
          const keys = result.map((u) => u.toLowerCase());
          const unique = new Set(keys);
          return unique.size === result.length;
        }),
        { numRuns: 100 }
      );
    });
  });

  // ── (b) First-occurrence casing preserved ──────────────────────────────────

  describe('(b) first occurrence casing is preserved in the output', () => {
    it('holds for mixed-case duplicate URL arrays (structured generator)', () => {
      fc.assert(
        fc.property(urlArrayWithDuplicates, (urls) => {
          const result = deduplicateUrls(urls);
          for (const resultUrl of result) {
            // The first element in the input whose lowercase matches must equal resultUrl
            const firstInInput = urls.find(
              (u) => u.toLowerCase() === resultUrl.toLowerCase()
            );
            if (firstInInput !== resultUrl) return false;
          }
          return true;
        }),
        { numRuns: 100 }
      );
    });

    it('holds for pooled URL arrays (pool generator)', () => {
      fc.assert(
        fc.property(pooledUrlArray, (urls) => {
          const result = deduplicateUrls(urls);
          for (const resultUrl of result) {
            const firstInInput = urls.find(
              (u) => u.toLowerCase() === resultUrl.toLowerCase()
            );
            if (firstInInput !== resultUrl) return false;
          }
          return true;
        }),
        { numRuns: 100 }
      );
    });
  });

  // ── (c) Relative order of first occurrences preserved ──────────────────────

  describe('(c) relative order of first occurrences is unchanged', () => {
    it('holds for mixed-case duplicate URL arrays (structured generator)', () => {
      fc.assert(
        fc.property(urlArrayWithDuplicates, (urls) => {
          const result = deduplicateUrls(urls);
          const expected = expectedDedup(urls);
          if (result.length !== expected.length) return false;
          return result.every((u, i) => u === expected[i]);
        }),
        { numRuns: 100 }
      );
    });

    it('holds for pooled URL arrays (pool generator)', () => {
      fc.assert(
        fc.property(pooledUrlArray, (urls) => {
          const result = deduplicateUrls(urls);
          const expected = expectedDedup(urls);
          if (result.length !== expected.length) return false;
          return result.every((u, i) => u === expected[i]);
        }),
        { numRuns: 100 }
      );
    });
  });
});
