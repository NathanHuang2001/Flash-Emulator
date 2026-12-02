/** @jest-environment jsdom */
/**
 * Unit tests for pure-logic helpers — Task 4.12
 * Validates: Requirements 1.1–1.7, 3.1–3.4, 3.6
 */

import { describe, it, expect } from '@jest/globals';
import {
  validateUrl,
  resolveSwfUrl,
  deduplicateUrls,
  detectFlash,
} from '../analyzer.js';

describe('validateUrl', () => {
  it('rejects empty string', () => {
    expect(validateUrl('').valid).toBe(false);
  });
  it('rejects "http://" only', () => {
    expect(validateUrl('http://').valid).toBe(false);
  });
  it('accepts https://example.com', () => {
    expect(validateUrl('https://example.com')).toEqual({ valid: true });
  });
  it('rejects ftp:// URLs', () => {
    expect(validateUrl('ftp://example.com/file').valid).toBe(false);
  });
  it('accepts exactly 2048 chars', () => {
    const url = 'https://example.com/' + 'a'.repeat(2048 - 'https://example.com/'.length);
    expect(url.length).toBe(2048);
    expect(validateUrl(url).valid).toBe(true);
  });
  it('rejects 2049 chars', () => {
    const url = 'https://example.com/' + 'a'.repeat(2049 - 'https://example.com/'.length);
    expect(url.length).toBe(2049);
    expect(validateUrl(url).valid).toBe(false);
  });
});

describe('resolveSwfUrl', () => {
  const base = 'https://example.com/dir/page.html';
  it('leaves absolute URL unchanged', () => {
    expect(resolveSwfUrl('http://other.org/a.swf', base)).toBe('http://other.org/a.swf');
  });
  it('resolves relative path against base', () => {
    expect(resolveSwfUrl('a.swf', base)).toBe('https://example.com/dir/a.swf');
  });
  it('resolves protocol-relative URL', () => {
    expect(resolveSwfUrl('//cdn.example.org/a.swf', base)).toBe('https://cdn.example.org/a.swf');
  });
  it('returns null for malformed input', () => {
    expect(resolveSwfUrl('http://', base)).toBeNull();
  });
});

describe('deduplicateUrls', () => {
  it('leaves a unique list unchanged', () => {
    const urls = ['http://a.com/1.swf', 'http://a.com/2.swf'];
    expect(deduplicateUrls(urls)).toEqual(urls);
  });
  it('collapses mixed-case duplicates keeping first casing', () => {
    expect(deduplicateUrls(['http://a.com/A.swf', 'http://a.com/a.SWF'])).toEqual([
      'http://a.com/A.swf',
    ]);
  });
  it('preserves order', () => {
    expect(deduplicateUrls(['c', 'a', 'c', 'b', 'a'])).toEqual(['c', 'a', 'b']);
  });
});

describe('detectFlash', () => {
  const base = 'https://example.com/page.html';
  it('pattern 1: object with flash type', () => {
    expect(
      detectFlash('<object type="application/x-shockwave-flash" data="a.swf"></object>', base)
    ).toEqual(['https://example.com/a.swf']);
  });
  it('pattern 2: embed with flash type', () => {
    expect(
      detectFlash('<embed type="application/x-shockwave-flash" src="b.swf">', base)
    ).toEqual(['https://example.com/b.swf']);
  });
  it('pattern 3: object with param movie', () => {
    expect(
      detectFlash('<object><param name="movie" value="c.swf"></object>', base)
    ).toEqual(['https://example.com/c.swf']);
  });
  it('pattern 4: generic element with src ending in .swf', () => {
    expect(detectFlash('<div src="d.swf"></div>', base)).toEqual(['https://example.com/d.swf']);
  });
  it('skips element with no SWF attribute', () => {
    expect(
      detectFlash('<object type="application/x-shockwave-flash"></object>', base)
    ).toEqual([]);
  });
  it('removes duplicates', () => {
    const html =
      '<embed type="application/x-shockwave-flash" src="a.swf"><div src="A.SWF"></div>';
    expect(detectFlash(html, base)).toEqual(['https://example.com/a.swf']);
  });
});
