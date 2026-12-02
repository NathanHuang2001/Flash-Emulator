/** @jest-environment jsdom */
import { describe, it, expect } from '@jest/globals';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://www.y8.com/games/papas_cheeseria';
const SWF = 'https://img.y8.com/games/papas_cheeseria.swf?1521756792';

describe('detectFlash: query strings and embedded markup', () => {
  it('detects a SWF URL with a query string', () => {
    expect(detectFlash(`<embed src="${SWF}">`, BASE)).toEqual([SWF]);
    expect(detectFlash('<object data="/a.swf#x"></object>', BASE)).toEqual([
      'https://www.y8.com/a.swf#x',
    ]);
  });

  it('does not match non-swf URLs containing ".swf" mid-name', () => {
    expect(detectFlash('<embed src="/a.swfx">', BASE)).toEqual([]);
  });

  const y8 =
    `<div id="item-container" async_content="` +
    `<div class='item-root'><object classid='clsid:d27cdb6e-ae6d-11cf-96b8-444553540000' width='100%'>` +
    `<param name='movie' value='${SWF}' />` +
    `<embed src='${SWF}' width='100%'></object></div>"></div>`;

  it('detects SWF markup embedded in an attribute value, deduplicated', () => {
    expect(detectFlash(y8, BASE)).toEqual([SWF]);
  });

  it('lists top-level results before embedded ones', () => {
    const html = y8 + '<embed src="/top.swf">';
    expect(detectFlash(html, BASE)).toEqual(['https://www.y8.com/top.swf', SWF]);
  });
});
