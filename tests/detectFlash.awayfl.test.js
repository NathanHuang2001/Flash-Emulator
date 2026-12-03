/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { detectFlash, detectFlashItems, detectWebGL, scanFrames } from '../analyzer.js';

const PAGE = 'https://flash-games.io/papas-freezeria';
const EMBED = 'https://flash-games.io/papas-freezeria.embed';
const AWAY = 'https://en.gameslol.net/data/awayjs/papa/freezeria.html';
const SWF = 'https://en.gameslol.net/data/1719.swf';

const awayHtml = `<html><head><title>AwayFL Player</title><script src="./js/loader.js"></script></head><body>
<script>
window.addEventListener("load", () => {
  config = { "title":"text_test","filename":"text_test","stageScaleMode":"showAll",
    "binary":[ {"name":"fonts.swf","path":"assets/fonts.swf","size":30506},
      {"name":"text_test","path":"../../1719.swf","size":2590,"resourceType":"GAME"} ],
    "runtime":"js/PapaSeries-18.js" };
  Loader.init(config);
  Loader.runGame((fill)=>{}, (instance)=>{})
})
</script></body></html>`;

describe('AwayFL config SWF extraction', () => {
  it('returns only the GAME swf, resolved against the page, excluding fonts.swf', () => {
    expect(detectFlash(awayHtml, AWAY)).toEqual([SWF]);
  });

  it('falls back to non-font .swf entries when no GAME entry exists', () => {
    const html = `<script>var c = {"binary":[{"name":"fonts.swf","path":"assets/fonts.swf"},{"name":"a","path":"a.swf?v=2"},{"name":"b","path":"sub/b.swf"}]};</script>`;
    expect(detectFlashItems(html, AWAY).map((i) => i.url)).toEqual([
      'https://en.gameslol.net/data/awayjs/papa/a.swf?v=2',
      'https://en.gameslol.net/data/awayjs/papa/sub/b.swf',
    ]);
  });

  it('orders GAME entries first and keeps non-GAME entries after them (Req 9.12)', () => {
    const html = `<script>var c = {"binary":[{"name":"fonts.swf","path":"assets/fonts.swf"},{"name":"a","path":"a.swf"},{"name":"g","path":"g.swf","resourceType":"GAME"},{"name":"b","path":"b.swf"}]};</script>`;
    expect(detectFlashItems(html, AWAY).map((i) => i.url)).toEqual([
      'https://en.gameslol.net/data/awayjs/papa/g.swf',
      'https://en.gameslol.net/data/awayjs/papa/a.swf',
      'https://en.gameslol.net/data/awayjs/papa/b.swf',
    ]);
  });

  it('does not throw on malformed config', () => {
    const html = `<script>var c = {"binary":[{"path":"x.swf" "resourceType":; {{ ]]</script><script>{"path":</script>`;
    expect(() => detectFlash(html, AWAY)).not.toThrow();
  });

  it('detectWebGL reports an awayfl entry for the page', () => {
    expect(detectWebGL(awayHtml, AWAY)).toEqual([expect.objectContaining({ engine: 'awayfl', pageUrl: AWAY })]);
  });

  it('finds both the Flash item and the awayfl item through a depth-3 frame chain', async () => {
    const pageHtml = `<html><body><iframe src="/papas-freezeria.embed"></iframe></body></html>`;
    const embedHtml = `<script>var f = document.createElement('iframe'); f.setAttribute('src','${AWAY}');</script>`;
    const pages = { [EMBED]: embedHtml, [AWAY]: awayHtml };
    const scan = await scanFrames({
      html: pageHtml,
      pageUrl: PAGE,
      fetchHtml: async (u) => (pages[u] ? { ok: true, html: pages[u] } : { ok: false }),
      detectItems: detectFlashItems,
    });
    expect(scan.items.map((i) => i.url)).toEqual([SWF]);
    expect(scan.webglItems).toEqual([expect.objectContaining({ engine: 'awayfl', pageUrl: AWAY })]);
  });
});
