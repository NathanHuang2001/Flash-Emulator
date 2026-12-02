/** @jest-environment jsdom */
/**
 * Tests for detectFlash(html, baseUrl) — Task 4.8
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.6
 */

import { describe, it, expect } from '@jest/globals';
import { detectFlash } from '../analyzer.js';

const BASE = 'https://example.com/page.html';

// ---------------------------------------------------------------------------
// Unit tests — one pattern at a time
// ---------------------------------------------------------------------------

describe('detectFlash — Pattern 1: <object type="application/x-shockwave-flash">', () => {
  it('extracts the data attribute', () => {
    const html = `<object type="application/x-shockwave-flash" data="movie.swf"></object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/movie.swf']);
  });

  it('falls back to src when data is absent', () => {
    const html = `<object type="application/x-shockwave-flash" src="game.swf"></object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/game.swf']);
  });

  it('falls back to <param name="movie"> when data and src are absent', () => {
    const html = `
      <object type="application/x-shockwave-flash">
        <param name="movie" value="anim.swf">
      </object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/anim.swf']);
  });

  it('skips element with no SWF attribute', () => {
    const html = `<object type="application/x-shockwave-flash"></object>`;
    expect(detectFlash(html, BASE)).toEqual([]);
  });
});

describe('detectFlash — Pattern 2: <embed type="application/x-shockwave-flash">', () => {
  it('extracts the src attribute', () => {
    const html = `<embed type="application/x-shockwave-flash" src="clip.swf">`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/clip.swf']);
  });

  it('falls back to data when src is absent', () => {
    const html = `<embed type="application/x-shockwave-flash" data="clip.swf">`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/clip.swf']);
  });

  it('skips element with no SWF attribute', () => {
    const html = `<embed type="application/x-shockwave-flash">`;
    expect(detectFlash(html, BASE)).toEqual([]);
  });
});

describe('detectFlash — Pattern 3: <object> with <param name="movie">', () => {
  it('extracts the param movie value', () => {
    const html = `
      <object>
        <param name="movie" value="intro.swf">
      </object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/intro.swf']);
  });

  it('skips when param value is absent', () => {
    const html = `
      <object>
        <param name="movie">
      </object>`;
    // value attribute is null → no URL
    expect(detectFlash(html, BASE)).toEqual([]);
  });

  it('does not double-count an object already matched by Pattern 1', () => {
    // This object matches both Pattern 1 (has type attr) and Pattern 3 (has param movie)
    const html = `
      <object type="application/x-shockwave-flash" data="movie.swf">
        <param name="movie" value="movie.swf">
      </object>`;
    // Should appear only once
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/movie.swf']);
  });
});

describe('detectFlash — Pattern 4: element with src/data ending in .swf', () => {
  it('matches a generic element with src ending in .swf', () => {
    const html = `<a src="http://cdn.example.org/flash.swf">link</a>`;
    expect(detectFlash(html, BASE)).toEqual(['http://cdn.example.org/flash.swf']);
  });

  it('matches a generic element with data ending in .swf', () => {
    const html = `<div data="https://cdn.example.org/game.swf"></div>`;
    expect(detectFlash(html, BASE)).toEqual(['https://cdn.example.org/game.swf']);
  });

  it('is case-insensitive for the .swf extension', () => {
    const html = `<embed src="movie.SWF">`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/movie.SWF']);
  });

  it('does not double-count elements matched by earlier patterns', () => {
    // embed[type=...] matches Pattern 2; the src also ends in .swf (Pattern 4)
    const html = `<embed type="application/x-shockwave-flash" src="clip.swf">`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/clip.swf']);
  });
});

// ---------------------------------------------------------------------------
// Resolution and deduplication
// ---------------------------------------------------------------------------

describe('detectFlash — URL resolution', () => {
  it('resolves a relative URL against baseUrl', () => {
    const html = `<embed type="application/x-shockwave-flash" src="../assets/game.swf">`;
    expect(detectFlash(html, 'https://example.com/sub/page.html')).toEqual([
      'https://example.com/assets/game.swf',
    ]);
  });

  it('leaves an already-absolute URL unchanged', () => {
    const html = `<embed type="application/x-shockwave-flash" src="https://cdn.example.org/movie.swf">`;
    expect(detectFlash(html, BASE)).toEqual(['https://cdn.example.org/movie.swf']);
  });

  it('skips a URL that cannot be resolved (req 3.6)', () => {
    // An entirely invalid raw value that new URL() cannot parse
    const html = `<embed type="application/x-shockwave-flash" src="http://">`;
    expect(detectFlash(html, BASE)).toEqual([]);
  });
});

describe('detectFlash — deduplication (req 3.4)', () => {
  it('deduplicates exact duplicate URLs across two elements', () => {
    const html = `
      <embed type="application/x-shockwave-flash" src="movie.swf">
      <object type="application/x-shockwave-flash" data="movie.swf"></object>`;
    expect(detectFlash(html, BASE)).toEqual(['https://example.com/movie.swf']);
  });

  it('deduplicates URLs that differ only in case', () => {
    const html = `
      <embed type="application/x-shockwave-flash" src="Movie.SWF">
      <embed type="application/x-shockwave-flash" src="movie.swf">`;
    // Only the first occurrence is kept
    const result = detectFlash(html, BASE);
    expect(result.length).toBe(1);
    expect(result[0].toLowerCase()).toBe('https://example.com/movie.swf');
  });

  it('returns multiple distinct URLs', () => {
    const html = `
      <embed type="application/x-shockwave-flash" src="a.swf">
      <embed type="application/x-shockwave-flash" src="b.swf">`;
    expect(detectFlash(html, BASE)).toEqual([
      'https://example.com/a.swf',
      'https://example.com/b.swf',
    ]);
  });
});

describe('detectFlash — empty and no-flash HTML', () => {
  it('returns empty array for empty HTML string', () => {
    expect(detectFlash('', BASE)).toEqual([]);
  });

  it('returns empty array when no Flash elements are present', () => {
    const html = `<html><body><p>Hello world</p></body></html>`;
    expect(detectFlash(html, BASE)).toEqual([]);
  });
});
