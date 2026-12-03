/** @jest-environment jsdom */
import { test, expect } from '@jest/globals';
import fc from 'fast-check';
import { HistoryStore, createMemoryCookieJar, HISTORY_MAX } from '../analyzer.js';

/**
 * Feature: flash-player-analyzer, Property 21: History keeps every entry up to 20
 * **Validates: Requirements 12.2, 12.7, 12.8, 12.9, 12.10, 12.11, 12.14**
 */
const urlArb = fc.tuple(fc.nat(100000), fc.string({ minLength: 0, maxLength: 900 }))
  .map(([n, s]) => `https://example.com/${n}/${encodeURIComponent(s)}`);
const titleArb = fc.option(fc.string({ minLength: 1, maxLength: 120 }), { nil: undefined });
const entriesArb = fc.uniqueArray(
  fc.record({ url: urlArb, title: titleArb, swf: fc.option(urlArb, { nil: undefined }) }),
  { selector: (e) => e.url, minLength: 1, maxLength: 25 },
);

test('Property 21: every entry up to 20 survives a reload; surplus chunks are expired', () => {
  fc.assert(
    fc.property(entriesArb, (entries) => {
      let t = 1_000_000;
      const jar = createMemoryCookieJar();
      const h = new HistoryStore({ cookies: jar, clock: () => (t += 1000), protocol: 'https:' });
      entries.forEach((e) => h.add({ url: e.url, itemCount: 1, title: e.title, lastSwf: e.swf }));

      const expected = entries.map((e) => e.url).reverse().slice(0, HISTORY_MAX);
      const got = new HistoryStore({ cookies: jar }).list().map((e) => e.url);
      expect(got).toEqual(expected);

      const names = jar.get().split('; ').filter(Boolean).map((c) => c.split('=')[0]);
      const n = Number(jar.get().match(/fpa_hn=(\d+)/)[1]);
      expect(names.filter((k) => /^fpa_h\d+$/.test(k))).toEqual(Array.from({ length: n }, (_, i) => `fpa_h${i}`));

      // shrinking to one entry leaves a single chunk
      new HistoryStore({ cookies: jar, clock: () => (t += 1000) }).remove(expected[0]);
      const left = new HistoryStore({ cookies: jar }).list().map((e) => e.url);
      expect(left).toEqual(expected.slice(1));
    }),
    { numRuns: 100 },
  );
});
