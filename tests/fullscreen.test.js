/** @jest-environment jsdom */
import { jest, test, expect, beforeEach, afterEach } from '@jest/globals';
import { FlashAnalyzer, _resetRuffleState } from '../analyzer.js';

function setup({ enabled = true } = {}) {
  document.body.innerHTML = `
    <div id="status-bar"></div>
    <button id="fullscreen-btn" aria-label="Fullscreen" disabled><span class="fs-label">Fullscreen</span></button>
    <div id="player-panel"></div>`;
  let fsEl = null;
  Object.defineProperty(document, 'fullscreenEnabled', { value: enabled, configurable: true });
  Object.defineProperty(document, 'fullscreenElement', { get: () => fsEl, configurable: true });
  document.exitFullscreen = jest.fn(async () => {
    fsEl = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  const player = document.createElement('div');
  player.load = jest.fn(async () => {});
  player.requestFullscreen = jest.fn(async function () {
    fsEl = this;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  window.RufflePlayer = { newest: () => ({ createPlayer: () => player }) };
  const a = new FlashAnalyzer();
  a.bindUI();
  return { a, player, btn: document.getElementById('fullscreen-btn') };
}

const item = { absoluteUrl: 'http://x/a.swf', proxyUrl: '/proxy/swf?url=x' };

beforeEach(() => {
  _resetRuffleState();
  // Pretend Ruffle is already loaded by pre-resolving the script load.
  const orig = document.head.appendChild.bind(document.head);
  jest.spyOn(document.head, 'appendChild').mockImplementation((n) => {
    orig(n);
    if (n.tagName === 'SCRIPT') setTimeout(() => n.dispatchEvent(new Event('load')), 0);
    return n;
  });
});
afterEach(() => jest.restoreAllMocks());

test('disabled until playing, enabled after playItem', async () => {
  const { a, btn } = setup();
  expect(btn.disabled).toBe(true);
  await a.playItem(item);
  expect(btn.disabled).toBe(false);
});

test('disabled again when load fails', async () => {
  const { a, player, btn } = setup();
  await a.playItem(item);
  player.load.mockRejectedValueOnce(new Error('x'));
  await a.playItem(item);
  expect(btn.disabled).toBe(true);
});

test('click enters fullscreen, updates label; click again exits', async () => {
  const { a, player, btn } = setup();
  await a.playItem(item);
  btn.click();
  await Promise.resolve();
  expect(player.requestFullscreen).toHaveBeenCalled();
  expect(btn.getAttribute('aria-label')).toBe('Exit fullscreen');
  expect(btn.textContent).toBe('Exit fullscreen');
  btn.click();
  await Promise.resolve();
  expect(document.exitFullscreen).toHaveBeenCalled();
  expect(btn.getAttribute('aria-label')).toBe('Fullscreen');
});

test('hidden and disabled when fullscreen is not enabled', async () => {
  const { a, btn } = setup({ enabled: false });
  await a.playItem(item);
  expect(btn.hidden).toBe(true);
  expect(btn.disabled).toBe(true);
});
