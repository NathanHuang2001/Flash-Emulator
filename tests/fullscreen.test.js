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
  await a.playItem({ absoluteUrl: 'http://x/b.swf', proxyUrl: '/proxy/swf?url=y' });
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

test('visible when fullscreen is not enabled; disabled only without a Player', async () => {
  const { a, btn } = setup({ enabled: false });
  expect(btn.hidden).toBe(false);
  expect(btn.disabled).toBe(true);
  await a.playItem(item);
  expect(btn.hidden).toBe(false);
  expect(btn.disabled).toBe(false);
});

test('no fullscreen API shows "Fullscreen unavailable."', async () => {
  const { a, player, btn } = setup();
  await a.playItem(item);
  player.requestFullscreen = undefined;
  player.webkitRequestFullscreen = undefined;
  btn.click();
  await new Promise((r) => setTimeout(r, 0));
  expect(document.getElementById('status-bar').textContent).toContain('Fullscreen unavailable.');
});

test('rejected fullscreen request shows "Fullscreen unavailable."', async () => {
  const { a, player, btn } = setup();
  await a.playItem(item);
  player.requestFullscreen = jest.fn(async () => { throw new Error('denied'); });
  btn.click();
  await new Promise((r) => setTimeout(r, 0));
  expect(player.requestFullscreen).toHaveBeenCalled();
  expect(document.getElementById('status-bar').textContent).toContain('Fullscreen unavailable.');
});

test('API is chosen at request time (webkit fallback, then standard)', async () => {
  const { a, player } = setup();
  await a.playItem(item);
  const std = player.requestFullscreen;
  player.requestFullscreen = undefined;
  player.webkitRequestFullscreen = jest.fn(async () => {});
  await a.toggleFullscreen();
  expect(player.webkitRequestFullscreen).toHaveBeenCalledTimes(1);
  // The standard API appears later and is picked up on the next request.
  player.requestFullscreen = std;
  await a.toggleFullscreen();
  expect(std).toHaveBeenCalledTimes(1);
  expect(player.webkitRequestFullscreen).toHaveBeenCalledTimes(1);
});

test.each(['fullscreenchange', 'webkitfullscreenchange'])(
  'label and aria-pressed follow %s', async (evt) => {
    const { a, btn } = setup();
    await a.playItem(item);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    document.webkitFullscreenElement = document.body;
    document.dispatchEvent(new Event(evt));
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('Exit fullscreen');
    expect(btn.textContent).toBe('Exit fullscreen');
    delete document.webkitFullscreenElement;
    document.dispatchEvent(new Event(evt));
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('Fullscreen');
  });
