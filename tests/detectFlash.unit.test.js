/** @jest-environment jsdom */
/**
 * Quick unit tests for detectFlash — one per detection pattern.
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.6
 */
import { describe, it, expect } from '@jest/globals';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://example.com/dir/page.html';
const FLASH = 'application/x-shockwave-flash';

describe('detectFlash unit', () => {
  it('pattern 1: object data, then src, then param movie', () => {
    expect(detectFlash(`<object type="${FLASH}" data="a.swf" src="b.swf"></object>`, BASE))
      .toEqual(['https://example.com/dir/a.swf']);
    expect(detectFlash(`<object type="${FLASH}" src="b.swf"></object>`, BASE))
      .toEqual(['https://example.com/dir/b.swf']);
    expect(detectFlash(`<object type="${FLASH}"><param name="movie" value="c.swf"></object>`, BASE))
      .toEqual(['https://example.com/dir/c.swf']);
  });

  it('pattern 2: embed src, then data', () => {
    expect(detectFlash(`<embed type="${FLASH}" src="a.swf" data="b.swf">`, BASE))
      .toEqual(['https://example.com/dir/a.swf']);
    expect(detectFlash(`<embed type="${FLASH}" data="b.swf">`, BASE))
      .toEqual(['https://example.com/dir/b.swf']);
  });

  it('pattern 3: object with param movie, param first', () => {
    const html = `<object data="d.swf"><param name="movie" value="p.swf"></object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/dir/p.swf']);
  });

  it('pattern 4: any element with src/data ending in .swf (case-insensitive)', () => {
    expect(detectFlash(`<div data="X.SWF"></div><img src="/y.swf">`, BASE))
      .toEqual(['https://example.com/dir/X.SWF', 'https://example.com/y.swf']);
  });

  it('skips unresolvable URLs and deduplicates', () => {
    const html = `<embed type="${FLASH}" src="http://">
      <embed type="${FLASH}" src="a.swf"><embed src="A.SWF">`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/dir/a.swf']);
  });
});
