/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 23: Unscannable Frame fallback
 * **Validates: Requirements 16.2, 16.3, 16.7, 16.8, 16.13, 16.14, 16.15, 16.16**
 */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  FlashAnalyzer, scanFrames, detectFlashItems, isFallbackFailure, FALLBACK_HTTP_STATUSES,
  buildFallbackItems, MAX_FRAMES_PER_PAGE,
} from '../analyzer.js';

const PAGE = 'https://site.example/index.html';
const norm = (u) => u.split('#')[0].toLowerCase();

const failureArb = fc.oneof(
  fc.integer({ min: 0, max: 599 }).map((status) => ({ code: 'http_error', status })),
  fc.constantFrom('timeout', 'fetch_failed', 'too_large', 'blocked', 'missing_url').map((code) => ({ code })),
  // bias toward the allowed statuses so both outcomes are well covered
  fc.constantFrom(...FALLBACK_HTTP_STATUSES, 404, 500).map((status) => ({ code: 'http_error', status })),
);

/** Reference oracle, written independently of isFallbackFailure. */
const allowed = (f) =>
  ['timeout', 'fetch_failed', 'too_large'].includes(f.code) ||
  (f.code === 'http_error' && [401, 403, 429, 503].includes(f.status));

// A Frame entry: index into a pool of 8 URLs, a spelling variant, whether the URL is a .swf
// that the page also embeds as a Flash item, and the failure of that URL.
const entryArb = fc.record({
  idx: fc.nat(7),
  variant: fc.constantFrom('plain', 'upper', 'hash'),
  asSwf: fc.boolean(),
});
const scenarioArb = fc.record({
  entries: fc.array(entryArb, { minLength: 0, maxLength: 14 }),
  failures: fc.array(failureArb, { minLength: 8, maxLength: 8 }),
  aborted: fc.boolean(),
});

/** Build the page HTML and the expected distinct frame URLs (first spelling wins). */
function build(entries) {
  const tags = [];
  const embeds = new Set();
  for (const e of entries) {
    // idx fixes the URL kind so spelling variants of one frame refer to the same resource
    const swf = e.idx % 2 === 0 ? e.asSwf : false;
    const path = swf ? `/g${e.idx}.swf` : `/f${e.idx}.html`;
    const base = `https://site.example${path}`;
    const spelled = e.variant === 'upper' ? `https://site.example${path.toUpperCase()}`
      : e.variant === 'hash' ? `${base}#x` : base;
    tags.push(`<iframe src="${spelled}"></iframe>`);
    if (swf) embeds.add(base);
  }
  const html = tags.join('') + [...embeds].map((u) => `<embed src="${u}">`).join('');
  return { html, embeds };
}

const failureOf = (failures, url) => failures[Number(/\/[fg](\d)\./i.exec(url)[1])];

function makeFetch(failures, fetched, onFetch) {
  return async (url) => {
    fetched.push(url);
    if (onFetch) onFetch();
    if (norm(url) === norm(PAGE)) return { ok: true, html: '' };
    return { ok: false, ...failureOf(failures, url) };
  };
}

describe('Property 23: Unscannable Frame fallback', () => {
  it('a Frame is a Fallback_Item iff its failure is allowed and the scan was not aborted', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ entries, failures, aborted }) => {
        const { html } = build(entries);
        const fetched = [];
        const controller = new AbortController();
        const result = await scanFrames({
          html, pageUrl: PAGE,
          fetchHtml: makeFetch(failures, fetched, aborted ? () => controller.abort() : undefined),
          detectItems: detectFlashItems,
          signal: controller.signal,
        });
        // Frame limit: at most MAX_FRAMES_PER_PAGE fetches, none repeated (case/fragment-insensitive)
        expect(fetched.length).toBeLessThanOrEqual(MAX_FRAMES_PER_PAGE);
        expect(new Set(fetched.map(norm)).size).toBe(fetched.length);
        if (aborted && fetched.length > 0) {
          expect(result.fallbackItems).toEqual([]);
          return;
        }
        const expected = fetched.filter((u) => allowed(failureOf(failures, u))).map(norm);
        expect(result.fallbackItems.map((i) => norm(i.absoluteUrl))).toEqual(expected);
        for (const i of result.fallbackItems) {
          expect(i.kind).toBe('webgl');
          expect(i.engine).toBe('frame');
        }
      }),
      { numRuns: 150 },
    );
  });

  it('after the item merge: no duplicate URL, no repeat of another Item, placed after all Flash and WebGL Items', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ entries, failures }) => {
        const { html } = build(entries);
        const fetched = [];
        const analyzer = new FlashAnalyzer({
          elements: {
            urlInput: document.createElement('input'),
            analyzeBtn: document.createElement('button'),
            statusBar: document.createElement('div'),
            flashList: document.createElement('ul'),
          },
          fetchHtml: async (url, opts) => {
            if (norm(url) === norm(PAGE)) return { ok: true, html, finalUrl: PAGE };
            return makeFetch(failures, fetched)(url, opts);
          },
        });
        await analyzer.analyze(PAGE);
        expect(analyzer.state.status).toBe('done');
        const items = analyzer.state.items;
        const isFb = (i) => i.kind === 'webgl' && i.engine === 'frame';
        const fb = items.filter(isFb);
        const others = items.filter((i) => !isFb(i));

        // Fallback_Items form a suffix of the list.
        const firstFb = items.findIndex(isFb);
        if (firstFb >= 0) expect(items.slice(firstFb).every(isFb)).toBe(true);

        // No duplicate URL among Fallback_Items, none repeats another Item.
        const fbKeys = fb.map((i) => norm(i.absoluteUrl));
        expect(new Set(fbKeys).size).toBe(fbKeys.length);
        const otherKeys = new Set(others.map((i) => norm(i.absoluteUrl)));
        for (const k of fbKeys) expect(otherKeys.has(k)).toBe(false);

        // Exactly the allowed, not-already-listed fetched frames are present.
        const expected = fetched
          .filter((u) => allowed(failureOf(failures, u)))
          .map(norm)
          .filter((k) => !otherKeys.has(k));
        expect(fbKeys).toEqual(expected);
        expect(fetched.length).toBeLessThanOrEqual(MAX_FRAMES_PER_PAGE);
      }),
      { numRuns: 150 },
    );
  });

  it('isFallbackFailure matches the allowed set for every generated failure', () => {
    fc.assert(
      fc.property(failureArb, (f) => {
        expect(isFallbackFailure(f.code, f.status)).toBe(allowed(f));
      }),
      { numRuns: 200 },
    );
  });

  it('buildFallbackItems drops duplicates that differ in case or fragment, keeping first order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ idx: fc.nat(5), variant: fc.constantFrom('plain', 'upper', 'hash') }), { maxLength: 15 }),
        (list) => {
          const frames = list.map((e, slot) => {
            const b = `https://site.example/p${e.idx}.html`;
            return { url: e.variant === 'upper' ? b.toUpperCase() : e.variant === 'hash' ? `${b}#z` : b, slot };
          });
          const out = buildFallbackItems(frames);
          const firstSeen = [];
          const keys = new Set();
          for (const f of frames) {
            if (!keys.has(norm(f.url))) { keys.add(norm(f.url)); firstSeen.push(f.url); }
          }
          expect(out.map((i) => i.absoluteUrl)).toEqual(firstSeen);
        },
      ),
      { numRuns: 100 },
    );
  });
});
