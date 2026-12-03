/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import {
  scanFrames, detectFlashItems,
  MAX_FRAMES_PER_PAGE, MAX_FRAME_DEPTH, MAX_SRCDOC_PER_PAGE, MAX_SRCDOC_DEPTH,
} from '../analyzer.js';

// Feature: flash-player-analyzer, Property 20: Frame and srcdoc limits
// **Validates: Requirements 10.3, 10.9, 10.10, 10.11, 10.12, 10.13, 10.16**

const P = 'https://site.example/index.html';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const frameTag = (u) => `<iframe src="${u}"></iframe>`;
const srcdocTag = (inner) => `<iframe srcdoc="${esc(inner)}"></iframe>`;
const embed = (n) => `<embed src="https://cdn.example/${n}.swf">`;

/** Run scanFrames over a page map, recording every fetched URL. */
async function run(pages, html = pages[P], detectItems = detectFlashItems) {
  const fetched = [];
  const result = await scanFrames({
    html, pageUrl: P,
    fetchHtml: async (url) => {
      fetched.push(url);
      const h = pages[url];
      return h === undefined ? { ok: false, message: 'blocked' } : { ok: true, html: h };
    },
    detectItems,
  });
  return { fetched, result };
}

describe('Property 20: Frame and srcdoc limits', () => {
  it('fetches the first 5 non-ad, non-duplicate frames; ads and duplicates take no slot', async () => {
    const entry = fc.oneof(
      fc.constant({ kind: 'ad' }),
      fc.record({ kind: fc.constant('dup'), of: fc.nat(), variant: fc.constantFrom('case', 'hash') }),
      fc.constant({ kind: 'real' }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(entry, { maxLength: 20 }), async (entries) => {
        const real = [];
        const tags = [];
        let id = 0;
        for (const e of entries) {
          if (e.kind === 'ad') {
            tags.push(frameTag(`https://ads${id}.example.com/x${id++}.html`));
          } else if (e.kind === 'dup' && real.length) {
            const base = real[e.of % real.length];
            tags.push(frameTag(e.variant === 'case' ? base.toUpperCase().replace('HTTPS://', 'https://') : `${base}#frag`));
          } else {
            const u = `https://site.example/real${id++}.html`;
            real.push(u);
            tags.push(frameTag(u));
          }
        }
        const pages = { [P]: tags.join('') };
        for (const u of real) pages[u] = '';
        const { fetched } = await run(pages);
        const frames = fetched.filter((u) => u !== P);
        expect(frames.sort()).toEqual(real.slice(0, MAX_FRAMES_PER_PAGE).sort());
      }),
      { numRuns: 100 },
    );
  });

  it('scans at most 5 srcdoc documents without fetching, independent of the child-frame limit', async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat(9), fc.nat(8), async (nSrcdoc, nFrames) => {
        const srcdocs = Array.from({ length: nSrcdoc }, (_, i) => srcdocTag(embed(`sd${i}`))).join('');
        const frameUrls = Array.from({ length: nFrames }, (_, i) => `https://site.example/f${i}.html`);
        const pages = { [P]: srcdocs + frameUrls.map(frameTag).join('') };
        for (const u of frameUrls) pages[u] = '';
        const { fetched, result } = await run(pages);
        expect(fetched).toHaveLength(Math.min(nFrames, MAX_FRAMES_PER_PAGE));
        const urls = result.items.map((i) => i.url);
        expect(urls).toHaveLength(Math.min(nSrcdoc, MAX_SRCDOC_PER_PAGE));
      }),
      { numRuns: 100 },
    );
  });

  it('scans nested srcdoc documents only to depth 3 and skips the rest silently', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 7 }), async (depth) => {
        let inner = '';
        for (let k = depth; k >= 1; k--) inner = embed(`lvl${k}`) + (inner ? srcdocTag(inner) : '');
        const pages = { [P]: srcdocTag(inner) };
        // Report only each document's own leading embed, so a document counts once
        // even though detectFlashItems also looks inside nested attribute markup.
        const own = (markup) => {
          const m = /^<embed src="([^"]+)">/.exec(markup);
          return m ? [{ url: m[1] }] : [];
        };
        const { fetched, result } = await run(pages, pages[P], own);
        expect(fetched).toEqual([]);
        expect(result.items.map((i) => i.url).sort()).toEqual(
          Array.from({ length: Math.min(depth, MAX_SRCDOC_DEPTH) }, (_, i) => `https://cdn.example/lvl${i + 1}.swf`),
        );
      }),
      { numRuns: 100 },
    );
  });

  it('limits frame depth to 5 and does not let srcdoc nesting add depth', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 9 }), fc.boolean(), async (chain, withSrcdoc) => {
        const pages = {};
        const u = (k) => `https://site.example/c${k}.html`;
        const body = (k) =>
          (withSrcdoc ? srcdocTag(srcdocTag(embed(`s${k}`))) : '') + (k < chain ? frameTag(u(k + 1)) : '');
        pages[P] = (withSrcdoc ? srcdocTag(srcdocTag(embed('s0'))) : '') + frameTag(u(1));
        for (let k = 1; k <= chain; k++) pages[u(k)] = body(k);
        const { fetched } = await run(pages);
        const fetchedChain = fetched.filter((x) => x !== P);
        expect(fetchedChain).toHaveLength(Math.min(chain, MAX_FRAME_DEPTH));
        expect(fetchedChain).not.toContain(u(MAX_FRAME_DEPTH + 1));
      }),
      { numRuns: 100 },
    );
  });
});
