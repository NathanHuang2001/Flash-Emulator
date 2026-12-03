/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import fc from 'fast-check';
import { pageUsesRuffle, detectFlashItems, extractSwfUrlsFromScript } from '../analyzer.js';

// Feature: flash-player-analyzer, Property 22: Ruffle detection by any signal, and GAME ordering
// **Validates: Requirements 9.6, 9.12**

const BASE = 'https://example.com/data/';

const filler = fc.stringMatching(/^[a-z ]{0,20}$/);

const signal = fc.oneof(
  // script reference
  fc.constantFrom('ruffle.js', '@ruffle-rs/ruffle', 'ruffle.rs/ruffle.js').map(
    (s) => `<script src="https://unpkg.com/${s}"></script>`,
  ),
  // custom tag
  fc.constantFrom('ruffle-embed', 'ruffle-object', 'ruffle-player').map((t) => `<${t} src="a.swf"></${t}>`),
  // API use
  fc.constantFrom(
    '<script>var p = window.RufflePlayer.newest();</script>',
    '<script>const r = ruffle.createPlayer();</script>',
    '<script>var r = window.RufflePlayer;</script>',
  ),
);

describe('Property 22: Ruffle detection by any signal, and GAME ordering', () => {
  it('pageUsesRuffle is true when any signal is present', () => {
    fc.assert(
      fc.property(filler, signal, filler, (a, s, b) => {
        expect(pageUsesRuffle(`<html><body>${a}${s}${b}</body></html>`)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('puts GAME .swf entries first, keeping discovery order within each group', () => {
    const entry = fc.record({ game: fc.boolean() });
    fc.assert(
      fc.property(fc.array(entry, { minLength: 1, maxLength: 8 }), (entries) => {
        const items = entries.map((e, i) => ({ ...e, path: `${e.game ? 'g' : 'o'}${i}.swf` }));
        const json = items
          .map((e) => `{"name":"n${e.path}","path":"${e.path}"${e.game ? ',"resourceType":"GAME"' : ''}}`)
          .join(',');
        const html = `<script>var c = {"binary":[{"name":"fonts.swf","path":"assets/fonts.swf"},${json}]};</script>`;
        const games = items.filter((e) => e.game).map((e) => e.path);
        const others = items.filter((e) => !e.game).map((e) => e.path);
        const expected = [...games, ...others];

        expect(detectFlashItems(html, BASE).map((i) => i.url)).toEqual(expected.map((p) => BASE + p));
        expect(extractSwfUrlsFromScript(html.slice(8, -9))).toEqual(expected);
      }),
      { numRuns: 100 },
    );
  });
});
