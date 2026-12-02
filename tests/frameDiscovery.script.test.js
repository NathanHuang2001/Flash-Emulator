/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { findFrames, scanFrames, extractScriptFrameUrls, MAX_FRAME_DEPTH } from '../analyzer.js';

const PAGE = 'https://flash-games.io/happy-wheels';
const EMBED = 'https://flash-games.io/happy-wheels.embed';
const GAME = 'https://games-online.io/game/HappyWheels/';

const pageHtml = `<html><body><iframe src="/happy-wheels.embed"></iframe></body></html>`;
const embedHtml = `<html><body><div id="x"></div><script>
  var frame_game = document.createElement('iframe');
  frame_game.setAttribute('src','${GAME}');
  // var old = '<iframe width="100%" src="https://games-online.io/game/Old/"></iframe>';
  var ad = document.createElement('iframe'); ad.setAttribute('src', 'https://ads.example.com/x');
  var ad2 = document.createElement('iframe'); ad2.setAttribute('src', 'https://securepubads.g.doubleclick.net/x');
</script></body></html>`;
const gameHtml = `<script src="Build/UnityLoader.js"></script>
<script>UnityLoader.instantiate("gameContainer", "Build/HappyWheels.json", {});</script>`;

describe('script-created frame discovery', () => {
  it('finds setAttribute and commented iframe strings, skipping ad hosts', () => {
    const { urls } = findFrames(embedHtml, EMBED);
    expect(urls).toEqual([GAME, 'https://games-online.io/game/Old/']);
  });

  it('handles .src on createElement vars and relative URLs', () => {
    const t = `var f = document.createElement("iframe"); f.src = "play/index.html"; img.src = "a.png"; other.src="x/y";`;
    expect(extractScriptFrameUrls(t)).toEqual(['play/index.html']);
    expect(findFrames(`<script>${t}</script>`, 'https://a.com/g/').urls).toEqual(['https://a.com/g/play/index.html']);
  });

  it('rejects unsafe schemes and same-URL frames', () => {
    const t = `var f=document.createElement('iframe'); f.setAttribute('src','javascript:alert(1)'); f.setAttribute('src','data:text/html,x'); f.setAttribute('src','about:blank'); f.src='blob:x';`;
    expect(extractScriptFrameUrls(t)).toEqual([]);
    expect(findFrames(`<script>var f=document.createElement('iframe');f.src='${EMBED}'</script>`, EMBED).urls).toEqual([]);
  });

  it('allows depth 5 and reaches the games-online page via scanFrames', async () => {
    expect(MAX_FRAME_DEPTH).toBe(5);
    const pages = { [EMBED]: embedHtml, [GAME]: gameHtml };
    const calls = [];
    const scan = await scanFrames({
      html: pageHtml,
      pageUrl: PAGE,
      fetchHtml: async (u) => { calls.push(u); return pages[u] ? { ok: true, html: pages[u] } : { ok: false }; },
      detectItems: () => [],
    });
    expect(calls).toContain(GAME);
    expect(scan.webglItems).toEqual([expect.objectContaining({ engine: 'unity', pageUrl: GAME })]);
  });
});
