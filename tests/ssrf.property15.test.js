/**
 * Feature: flash-player-analyzer, Property 15: Redirect limit
 *
 * **Validates: Requirements 8.9, 8.10, 8.11, 8.12**
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { createSafeFetch, BlockedError } from '../ssrf.js';

const resolver = async () => [{ address: '93.184.216.34', family: 4 }];
const redirect = (to, status = 302) => new Response(null, { status, headers: { location: to } });
const STATUSES = [301, 302, 303, 307, 308];

/** Transport that redirects the first `n` requests and then answers 'final'. */
function chain(n, status) {
  const calls = [];
  const transport = async (url) => {
    calls.push(url.href);
    return calls.length <= n ? redirect(`/hop${calls.length}`, status) : new Response('final');
  };
  return { transport, calls };
}

describe('Property 15: Redirect limit', () => {
  it('N <= 5 redirects return the final response after following every hop', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 5 }), fc.constantFrom(...STATUSES), async (n, status) => {
        const { transport, calls } = chain(n, status);
        const res = await createSafeFetch({ resolver, transport })('http://public.test/');
        expect(await res.text()).toBe('final');
        expect(calls).toHaveLength(n + 1);
      }),
      { numRuns: 100 }
    );
  });

  it('N >= 6 redirects reject with an error that is not a BlockedError', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 6, max: 30 }), fc.constantFrom(...STATUSES), async (n, status) => {
        const { transport, calls } = chain(n, status);
        const err = await createSafeFetch({ resolver, transport })('http://public.test/').then(
          () => null,
          (e) => e
        );
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(BlockedError);
        expect(calls).toHaveLength(6);
      }),
      { numRuns: 100 }
    );
  });

  it('an unparseable Location rejects with BlockedError at any hop', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 5 }),
        fc.constantFrom('http://', 'http://[', 'https://[::1', 'http://a b.test/', 'http://%'),
        async (before, bad) => {
          let n = 0;
          const transport = async () => (n++ < before ? redirect('/ok') : redirect(bad));
          await expect(createSafeFetch({ resolver, transport })('http://public.test/')).rejects.toBeInstanceOf(
            BlockedError
          );
        }
      ),
      { numRuns: 100 }
    );
  });
});
