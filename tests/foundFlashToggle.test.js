/** @jest-environment jsdom */
import { jest, test, expect, beforeEach } from '@jest/globals';
import { FlashAnalyzer } from '../analyzer.js';

function build(items) {
  document.body.innerHTML = `
    <form id="url-form"><input id="url-input" /><button id="analyze-btn"></button></form>
    <div id="status-bar"></div>
    <details id="flash-details" hidden><summary id="flash-summary"></summary><ul id="flash-list"></ul></details>
    <div id="player-panel"></div>`;
  const a = new FlashAnalyzer({
    fetchHtml: jest.fn(async () => ({ ok: true, html: '' })),
    detectFlash: () => items,
  });
  a.onSelect = jest.fn();
  return a;
}
const details = () => document.getElementById('flash-details');

beforeEach(() => { document.body.innerHTML = ''; });

test('found-Flash section stays collapsed after results arrive and opens on request', async () => {
  const a = build(['http://x/a.swf', 'http://x/b.swf']);
  expect(details().hidden).toBe(true);
  await a.analyze('https://p.com/1');
  expect(details().hidden).toBe(false);
  expect(details().open).toBe(false); // URLs are hidden until the user opens it
  expect(document.getElementById('flash-summary').textContent).toBe('Found Flash content (2 items)');
  expect(document.querySelectorAll('#flash-list li')).toHaveLength(2);
  details().open = true;
  expect(details().open).toBe(true);
});

test('single result auto-plays without opening the list', async () => {
  const a = build(['http://x/a.swf']);
  await a.analyze('https://p.com/1');
  expect(a.onSelect).toHaveBeenCalledTimes(1);
  expect(details().open).toBe(false);
  expect(document.getElementById('flash-summary').textContent).toBe('Found Flash content (1 item)');
});

test('section is hidden when nothing is found', async () => {
  const a = build([]);
  await a.analyze('https://p.com/1');
  expect(details().hidden).toBe(true);
});

test('status bar shows while searching and stays visible with the result message once items are found', async () => {
  const bar = () => document.getElementById('status-bar');
  const a = build(['http://x/a.swf', 'http://x/b.swf']);
  bar().hidden = true;
  let seenDuringSearch = null;
  a._fetchHtml = jest.fn(async () => {
    seenDuringSearch = { hidden: bar().hidden, text: bar().textContent };
    return { ok: true, html: '' };
  });
  await a.analyze('https://p.com/1');
  expect(seenDuringSearch).toEqual({ hidden: false, text: 'Analyzing https://p.com/1\u2026' });
  expect(bar().hidden).toBe(false);
  expect(bar().textContent).toContain('Found');
});

test('_renderStatus replaces control, and _clearStatus hides the bar', () => {
  const bar = () => document.getElementById('status-bar');
  const a = build([]);
  const c1 = document.createElement('button');
  a._renderStatus('one', { control: c1 });
  expect(bar().contains(c1)).toBe(true);
  a._renderStatus('two');
  expect(bar().contains(c1)).toBe(false);
  expect(bar().textContent).toBe('two');
  expect(bar().hidden).toBe(false);
  a._clearStatus();
  expect(bar().hidden).toBe(true);
  expect(bar().textContent).toBe('');
});

test('problems and empty results keep the status bar visible', async () => {
  const a = build([]);
  document.getElementById('status-bar').hidden = true;
  await a.analyze('https://p.com/1');
  expect(document.getElementById('status-bar').hidden).toBe(false);
  expect(document.getElementById('status-bar').textContent).toContain('No Flash content found');
  await a.analyze('not a url');
  expect(document.getElementById('status-bar').hidden).toBe(false);
});
