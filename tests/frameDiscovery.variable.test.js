/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { findFrames, scanFrames, FlashAnalyzer, detectFlashItems } from '../analyzer.js';

const PAGE = 'https://flash-games.io/gunblood';
const EMBED = 'https://flash-games.io/gunblood.embed';
const GD = 'https://html5.gamedistribution.com/23a719c3577c4bd5902b17577bd97d24/?gd_sdk_referrer_url=https%3A%2F%2Fflash-games.io%2Fgunblood&mp_api_as3_url=https%3A%2F%2Fflash-games.io%2Fx';
const INDEX = 'https://html5.gamedistribution.com/rvvASMiM/23a719c3577c4bd5902b17577bd97d24/index.html';
const FINAL = 'https://www.officegamespot.com/gunbloodwestern.html';

const loaderHtml = `<body><iframe id=game frameborder=0 allow=autoplay allowfullscreen seamless scrolling=no></iframe><script type=text/javascript>(function(){ function GameLoader(){ this.init=function(){ this._gameId = "23a719c3577c4bd5902b17577bd97d24"; this._container = document.getElementById("game"); } this._loadGame = function(options){ var searchPart = formatTokenURLSearch(data); var gameSrc = "//html5.gamedistribution.com/rvvASMiM/23a719c3577c4bd5902b17577bd97d24/index.html" + searchPart; this._container.src = gameSrc; }} new GameLoader().init(); })();</script></body>`;
const indexHtml = `<iframe id="container" frameborder="0"></iframe><script type="application/javascript"> function getParentUrl(){ return document.referrer; } // Add the self-hosted game url as value of gameUrl.
 var gameUrl = '//www.officegamespot.com/gunbloodwestern.html'; document.getElementById('container').src = gameUrl + '?gd_sdk_referrer_url=' + getParentUrl(); </script>`;
const finalHtml = `<html><head><script src="libs/createjs-2015.11.26.min.js"></script><script src="gbwesternhtmlgd.js"></script></head><body><canvas id="canvas" width="720" height="450"></canvas><script>var canvas, stage, exportRoot, anim_container, dom_overlay_container; function init(){}</script></body></html>`;
const embedHtml = `<script>var f = document.createElement('iframe'); f.setAttribute('src','${GD}');</script>`;

describe('variable-indirection frame discovery', () => {
  it('resolves this._container.src = gameSrc (GameDistribution loader)', () => {
    expect(findFrames(loaderHtml, GD).urls).toEqual([INDEX]);
  });

  it('resolves getElementById(id).src = gameUrl + ... (index.html)', () => {
    expect(findFrames(indexHtml, INDEX).urls).toEqual([FINAL]);
  });

  it('ignores string literals not linked to an iframe src', () => {
    const html = `<iframe id="f"></iframe><script>var x = 'https://a.com/page.html'; var y = document.getElementById('f'); y.className = x;</script>`;
    expect(findFrames(html, PAGE).urls).toEqual([]);
    const noFrame = `<script>var x='https://a.com/page.html'; img.src = x;</script>`;
    expect(findFrames(noFrame, PAGE).urls).toEqual([]);
  });

  it('turns protocol-relative literals into https and supports setAttribute', () => {
    const html = `<script>var f = document.createElement('iframe'); var u = '//cdn.example.org/g/play.html'; f.setAttribute('src', u);</script>`;
    expect(findFrames(html, 'http://site.example/p').urls).toEqual(['https://cdn.example.org/g/play.html']);
  });

  it('keeps the ad filter', () => {
    const html = `<iframe id="a"></iframe><script>var u = '//securepubads.g.doubleclick.net/x.html'; document.getElementById('a').src = u;</script>`;
    expect(findFrames(html, PAGE).urls).toEqual([]);
  });

  it('follows the full chain to a single createjs item', async () => {
    const pages = { [EMBED]: embedHtml, [GD]: loaderHtml, [INDEX]: indexHtml, [FINAL]: finalHtml };
    const html = `<html><body><iframe src="/gunblood.embed"></iframe></body></html>`;
    const fetched = [];
    const scan = await scanFrames({
      html, pageUrl: PAGE, detectItems: detectFlashItems,
      fetchHtml: async (u) => { fetched.push(u); return pages[u] ? { ok: true, html: pages[u] } : { ok: false }; },
    });
    expect(fetched).toEqual([EMBED, GD, INDEX, FINAL]);
    expect(scan.webglItems).toEqual([expect.objectContaining({ engine: 'createjs', pageUrl: FINAL })]);

    const a = new FlashAnalyzer({
      fetchHtml: async (u) => (u === PAGE ? { ok: true, html } : pages[u] ? { ok: true, html: pages[u] } : { ok: false }),
    });
    const statuses = [];
    const orig = a._renderStatus.bind(a);
    a._renderStatus = (t) => { statuses.push(t); return orig(t); };
    await a.analyze(PAGE);
    expect(a.state.items).toEqual([expect.objectContaining({ kind: 'webgl', engine: 'createjs', absoluteUrl: FINAL })]);
    expect(statuses.some((t) => t.startsWith('Found 1 item on https://flash-games.io/gunblood (0 Flash, 1 WebGL)'))).toBe(true);
  });
});
