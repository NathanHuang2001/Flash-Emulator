import { describe, it, expect } from '@jest/globals';
import { detectWebGL, webglBadge } from '../analyzer.js';

const URL_ = 'https://www.officegamespot.com/gunbloodwestern.html';
const finalHtml = `<script src="libs/createjs-2015.11.26.min.js"></script><script src="gbwesternhtmlgd.js"></script><canvas id="canvas" width="720" height="450"></canvas><script>var canvas, stage, exportRoot, anim_container, dom_overlay_container;</script>`;

describe('detectWebGL createjs', () => {
  it('detects the Animate export fixture', () => {
    const r = detectWebGL(finalHtml, URL_);
    expect(r).toEqual([expect.objectContaining({ engine: 'createjs', pageUrl: URL_, loaderUrl: 'https://www.officegamespot.com/libs/createjs-2015.11.26.min.js' })]);
    expect(webglBadge('createjs')).toBe('CreateJS');
  });

  it.each([
    '<script>createjs.Ticker.addEventListener("tick", f);</script>',
    '<script>stage = new createjs.Stage(canvas);</script>',
    '<script>var comp=AdobeAn.getComposition("X");</script>',
    '<script>var lib = {}; lib.properties = {w:1};</script>',
    '<script src="https://cdn.createjs.com/createjs.min.js"></script>',
  ])('detects via %s when a canvas exists', (snippet) => {
    expect(detectWebGL(`<canvas id="c"></canvas>${snippet}`, URL_).map((r) => r.engine)).toEqual(['createjs']);
  });

  it('does not fire without a canvas', () => {
    expect(detectWebGL('<script src="createjs.min.js"></script><script>createjs.Ticker.x()</script>', URL_)).toEqual([]);
  });

  it('returns [] for a canvas page without createjs', () => {
    expect(detectWebGL('<canvas id="c"></canvas><script>var x=1;</script>', URL_)).toEqual([]);
  });
});
