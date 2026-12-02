/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { FlashAnalyzer } from '../analyzer.js';

const ORIG = 'https://h.example/a7/escaping-the-prison';
const FINAL = 'https://h.example/a7/escaping-the-prison/';
const ruffleHtml = `<html><body><div id="c"></div>
<script src="https://unpkg.com/@ruffle-rs/ruffle"></script>
<script>
  const ruffle = window.RufflePlayer.newest();
  const player = ruffle.createPlayer();
  document.getElementById("c").appendChild(player);
  player.load("escaping_the_prison.swf");
</script></body></html>`;

function setup(fetchHtml) {
  document.body.innerHTML =
    '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar"></div><ul id="flash-list"></ul>';
  return new FlashAnalyzer({ fetchHtml });
}
const urls = (a) => a.state.items.map((i) => i.absoluteUrl);

describe('relative URLs resolve against the final (post-redirect) URL', () => {
  it('main page: uses finalUrl as base', async () => {
    const a = setup(async () => ({ ok: true, html: ruffleHtml, finalUrl: FINAL }));
    await a.analyze(ORIG);
    expect(urls(a)).toEqual([FINAL + 'escaping_the_prison.swf']);
    expect(a.state.currentUrl).toBe(ORIG);
  });

  it('main page: without finalUrl keeps the old behaviour', async () => {
    const a = setup(async () => ({ ok: true, html: ruffleHtml }));
    await a.analyze(ORIG);
    expect(urls(a)).toEqual(['https://h.example/a7/escaping_the_prison.swf']);
  });

  it('frame: uses the frame\'s own finalUrl as base', async () => {
    const frameOrig = 'https://h.example/frames/game';
    const frameFinal = 'https://h.example/frames/game/';
    const pages = {
      [ORIG]: { ok: true, html: '<iframe src="/frames/game"></iframe>', finalUrl: FINAL },
      [frameOrig]: { ok: true, html: ruffleHtml, finalUrl: frameFinal },
    };
    const a = setup(async (u) => pages[u] || { ok: false, message: 'x' });
    await a.analyze(ORIG);
    expect(urls(a)).toEqual([frameFinal + 'escaping_the_prison.swf']);
    expect(a.state.items[0].sourceUrl).toBe(frameFinal);
  });

  it('frame: without finalUrl resolves against the frame URL as before', async () => {
    const frameOrig = 'https://h.example/frames/game';
    const pages = {
      [ORIG]: { ok: true, html: '<iframe src="/frames/game"></iframe>' },
      [frameOrig]: { ok: true, html: ruffleHtml },
    };
    const a = setup(async (u) => pages[u] || { ok: false, message: 'x' });
    await a.analyze(ORIG);
    expect(urls(a)).toEqual(['https://h.example/frames/escaping_the_prison.swf']);
  });

  it('does not rescan a frame pointing at the page\'s own final URL', async () => {
    const fetched = [];
    const a = setup(async (u) => {
      fetched.push(u);
      return { ok: true, html: u === ORIG ? '<iframe src="' + FINAL + '"></iframe>' : '', finalUrl: FINAL };
    });
    await a.analyze(ORIG);
    expect(fetched).toEqual([ORIG]);
  });
});
