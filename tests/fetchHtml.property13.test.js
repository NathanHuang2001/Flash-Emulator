/**
 * Feature: flash-player-analyzer, Property 13: Error payloads map to the specified message
 * **Validates: Requirements 2.5, 2.9, 2.10, 2.11**
 */

import { describe, it, expect, afterEach, jest } from '@jest/globals';
import fc from 'fast-check';
import { fetchHtml } from '../analyzer.js';

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

const url = 'http://example.com/page';
const httpStatus = fc.integer({ min: 100, max: 599 });
const errorCode = fc.constantFrom('http_error', 'timeout', 'too_large', 'blocked', 'fetch_failed', 'weird_code');
const bodyStatus = fc.oneof(
  fc.integer({ min: -5, max: 700 }),
  fc.constantFrom(undefined, null, '404', 1.5, NaN),
);

/** Expected message per Requirement 2.5 for a JSON error body. */
function expected(error, status) {
  switch (error) {
    case 'http_error':
      return typeof status === 'number' && Number.isInteger(status) && status >= 100
        ? `HTTP ${status} from ${url}`
        : `Failed to fetch ${url}`;
    case 'timeout':
      return `Request timed out for ${url}`;
    case 'too_large':
      return `Response too large for ${url}`;
    default:
      return `Failed to fetch ${url}`;
  }
}

describe('Property 13: Error payloads map to the specified message', () => {
  it('maps any HTTP status with a JSON error body to the specified message', async () => {
    await fc.assert(
      fc.asyncProperty(httpStatus, errorCode, bodyStatus, async (httpCode, error, status) => {
        const body = { error };
        if (status !== undefined) body.status = status;
        global.fetch = jest.fn().mockResolvedValue({
          ok: httpCode >= 200 && httpCode < 300,
          status: httpCode,
          json: async () => body,
        });
        expect(await fetchHtml(url)).toMatchObject({ ok: false, message: expected(error, status) });
      }),
      { numRuns: 100 },
    );
  });

  it('maps any non-JSON body to Failed to fetch <url>', async () => {
    await fc.assert(
      fc.asyncProperty(httpStatus, fc.string(), async (httpCode, text) => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: httpCode >= 200 && httpCode < 300,
          status: httpCode,
          json: async () => { throw new SyntaxError(`Unexpected token in ${text}`); },
        });
        expect(await fetchHtml(url)).toMatchObject({ ok: false, message: `Failed to fetch ${url}` });
      }),
      { numRuns: 100 },
    );
  });
});
