/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { detectWebGL, MAX_SCRIPT_LENGTH } from '../analyzer.js';

const BASE = 'https://games-online.io/game/HappyWheels/';

describe('detectWebGL', () => {
  it('detects Unity classic (UnityLoader.js + instantiate .json)', () => {
    const html = `<html><head><script src="Build/UnityLoader.js"></script></head><body>
      <div id="gameContainer"></div>
      <script>var gameInstance = UnityLoader.instantiate("gameContainer", "Build/HappyWheels.json", {onProgress: UnityProgress});</script>
    </body></html>`;
    expect(detectWebGL(html, BASE)).toEqual([{
      engine: 'unity',
      pageUrl: BASE,
      loaderUrl: 'https://games-online.io/game/HappyWheels/Build/UnityLoader.js',
      buildUrl: 'https://games-online.io/game/HappyWheels/Build/HappyWheels.json',
    }]);
  });

  it('detects Unity modern', () => {
    const html = `<script src="Build/game.loader.js"></script><canvas id="c"></canvas><script>
      createUnityInstance(document.querySelector("#c"), {dataUrl: "Build/game.data", frameworkUrl: "Build/game.framework.js", codeUrl: "Build/game.wasm"});</script>`;
    const [r] = detectWebGL(html, BASE);
    expect(r.engine).toBe('unity-modern');
    expect(r.loaderUrl).toBe(`${BASE}Build/game.loader.js`);
    expect(r.buildUrl).toBe(`${BASE}Build/game.data`.replace('.data', '.data'));
  });

  it('detects .unityweb builds without a loader as unity', () => {
    expect(detectWebGL('<script>var u="a/b.datagz.unityweb";</script>', BASE)[0].engine).toBe('unity');
  });

  it('detects PlayCanvas, Godot and Construct', () => {
    expect(detectWebGL('<script src="https://code.playcanvas.com/playcanvas-stable.min.js"></script>', BASE)[0])
      .toMatchObject({ engine: 'playcanvas', loaderUrl: 'https://code.playcanvas.com/playcanvas-stable.min.js' });
    expect(detectWebGL('<script>var app = new pc.Application(canvas, {});</script>', BASE)[0].engine).toBe('playcanvas');
    expect(detectWebGL('<script src="game.js"></script><script>const e = new Godot({executable:"game", mainPack:"game.pck"});</script>', BASE)[0])
      .toMatchObject({ engine: 'godot', buildUrl: `${BASE}game.pck` });
    expect(detectWebGL('<script src="c3runtime.js"></script>', BASE)[0])
      .toMatchObject({ engine: 'construct', loaderUrl: `${BASE}c3runtime.js` });
  });

  it('flags a generic webgl context only with a canvas', () => {
    const script = `<script>var gl = c.getContext('webgl2');</script>`;
    expect(detectWebGL(`<canvas id="c"></canvas>${script}`, BASE)).toEqual([{ engine: 'html5', pageUrl: BASE }]);
    expect(detectWebGL(script, BASE)).toEqual([]);
  });

  it('returns [] for a plain canvas page, a Flash page, and non-text input', () => {
    expect(detectWebGL('<canvas></canvas><script>var ctx=c.getContext("2d")</script>', BASE)).toEqual([]);
    expect(detectWebGL('<object type="application/x-shockwave-flash" data="a.swf"></object>', BASE)).toEqual([]);
    expect(detectWebGL(undefined, BASE)).toEqual([]);
    expect(detectWebGL('', BASE)).toEqual([]);
    expect(detectWebGL(null, null)).toEqual([]);
  });

  it('does not throw on malformed input, bad base URL or oversized text', () => {
    expect(() => detectWebGL('<script src="UnityLoader.js', 'not a url')).not.toThrow();
    const big = 'x'.repeat(MAX_SCRIPT_LENGTH + 10) + 'UnityLoader.js';
    expect(detectWebGL(big, BASE)).toEqual([]); // beyond the inspected window
  });
});
