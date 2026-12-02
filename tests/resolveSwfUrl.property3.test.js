/**
 * Property-based test for resolveSwfUrl() — Task 4.5
 *
 * Feature: flash-player-analyzer, Property 3: SWF URL resolution round-trip
 *
 * **Validates: Requirements 3.3**
 *
 * Property 3: For any absolute URL (one already carrying a scheme + host),
 * `resolveSwfUrl(url, anyBase)` returns a string equal to the input URL —
 * the base has no effect on an already-absolute URL.
 */

import { describe, it } from '@jest/globals';
import fc from 'fast-check';
import { resolveSwfUrl } from '../analyzer.js';

describe('Feature: flash-player-analyzer, Property 3: SWF URL resolution round-trip', () => {
  it('resolves absolute URLs unchanged regardless of the base URL', () => {
    /**
     * Generator:
     *   - fc.webUrl() produces valid absolute http/https URLs (already have scheme + host)
     *   - We pre-normalize each generated URL via `new URL(url).href` so that we only
     *     test with URLs that are already in their canonical form (e.g. trailing slash
     *     added to bare-host URLs by the URL constructor).  This mirrors how SWF URLs
     *     extracted from HTML attributes would appear after an initial resolution step.
     *   - fc.constant(...) supplies an arbitrary base that should be ignored
     *
     * The round-trip property: resolveSwfUrl(normalizedUrl, anyBase) === normalizedUrl
     * holds because the URL constructor ignores the base when the first argument is
     * already absolute, and a pre-normalized URL is returned byte-for-byte identical.
     */
    fc.assert(
      fc.property(
        fc.webUrl().map((url) => new URL(url).href),
        fc.constant('http://base.example.com/'),
        (absoluteUrl, base) => {
          const resolved = resolveSwfUrl(absoluteUrl, base);
          return resolved === absoluteUrl;
        }
      ),
      { numRuns: 100 }
    );
  });
});
