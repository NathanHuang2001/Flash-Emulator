/**
 * Tests for deduplicateUrls() — Task 4.6
 * Validates: Requirements 3.4
 */

import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { deduplicateUrls } from '../analyzer.js';

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('deduplicateUrls — unit tests', () => {
  it('returns an empty array for empty input', () => {
    expect(deduplicateUrls([])).toEqual([]);
  });

  it('returns a single URL unchanged', () => {
    expect(deduplicateUrls(['http://example.com/a.swf'])).toEqual([
      'http://example.com/a.swf',
    ]);
  });

  it('removes an exact duplicate, keeping first occurrence', () => {
    const result = deduplicateUrls([
      'http://example.com/a.swf',
      'http://example.com/a.swf',
    ]);
    expect(result).toEqual(['http://example.com/a.swf']);
  });

  it('treats URLs differing only in case as duplicates', () => {
    const result = deduplicateUrls([
      'http://Example.COM/Flash.SWF',
      'http://example.com/flash.swf',
      'HTTP://EXAMPLE.COM/FLASH.SWF',
    ]);
    // Only the first occurrence is kept, with its original casing
    expect(result).toEqual(['http://Example.COM/Flash.SWF']);
  });

  it('preserves original casing of the first occurrence', () => {
    const result = deduplicateUrls([
      'http://EXAMPLE.com/Movie.swf',
      'http://example.com/movie.swf',
    ]);
    expect(result[0]).toBe('http://EXAMPLE.com/Movie.swf');
  });

  it('preserves insertion order of distinct URLs', () => {
    const urls = [
      'http://example.com/a.swf',
      'http://example.com/b.swf',
      'http://example.com/c.swf',
    ];
    expect(deduplicateUrls(urls)).toEqual(urls);
  });

  it('keeps first-occurrence order when mixed with duplicates', () => {
    const result = deduplicateUrls([
      'http://example.com/b.swf',
      'http://example.com/a.swf',
      'http://example.com/B.SWF', // duplicate of first
      'http://example.com/c.swf',
    ]);
    expect(result).toEqual([
      'http://example.com/b.swf',
      'http://example.com/a.swf',
      'http://example.com/c.swf',
    ]);
  });

  it('does not mutate the input array', () => {
    const input = ['http://example.com/a.swf', 'http://example.com/a.swf'];
    const copy = [...input];
    deduplicateUrls(input);
    expect(input).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// Property-based test — Property 4
// Validates: Requirements 3.4
// ---------------------------------------------------------------------------

describe('deduplicateUrls — Property 4: order-preserving, case-insensitive deduplication', () => {
  /**
   * Generator: builds a list that may contain duplicates introduced by case
   * variation, so the property has a realistic chance of hitting the dedupe path.
   */
  const urlArray = fc.array(
    fc.constantFrom(
      'http://example.com/a.swf',
      'http://EXAMPLE.COM/A.SWF',
      'http://example.com/b.swf',
      'http://Example.Com/B.Swf',
      'https://cdn.example.org/c.swf',
      'https://CDN.EXAMPLE.ORG/C.SWF',
    ),
    { minLength: 0, maxLength: 20 }
  );

  it('(a) every URL from input appears at most once in output', () => {
    fc.assert(
      fc.property(urlArray, (urls) => {
        const result = deduplicateUrls(urls);
        const keys = result.map((u) => u.toLowerCase());
        const uniqueKeys = new Set(keys);
        // No duplicates — Set size equals array length
        return uniqueKeys.size === result.length;
      })
    );
  });

  it('(b) first occurrence casing is preserved', () => {
    fc.assert(
      fc.property(urlArray, (urls) => {
        const result = deduplicateUrls(urls);
        // For each result URL, find its first occurrence in the input
        for (const resultUrl of result) {
          const firstOccurrence = urls.find(
            (u) => u.toLowerCase() === resultUrl.toLowerCase()
          );
          if (firstOccurrence !== resultUrl) return false;
        }
        return true;
      })
    );
  });

  it('(c) relative order of first occurrences is preserved', () => {
    fc.assert(
      fc.property(urlArray, (urls) => {
        const result = deduplicateUrls(urls);

        // Build the expected order by walking input and collecting first occurrences
        const seen = new Set();
        const expected = [];
        for (const url of urls) {
          const key = url.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            expected.push(url);
          }
        }

        // result must match expected exactly
        if (result.length !== expected.length) return false;
        return result.every((u, i) => u === expected[i]);
      })
    );
  });
});
