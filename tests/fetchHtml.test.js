/**
 * Tests for fetchHtml() — Task 6.1
 * Validates: Requirements 2.1–2.6
 */

import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { fetchHtml } from '../analyzer.js';

const realFetch = global.fetch;
const mockResponse = (body, status = 200) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
};

afterEach(() => {
  global.fetch = realFetch;
});

describe('fetchHtml', () => {
  const url = 'http://example.com/';

  it('POSTs the url as JSON and returns html on success', async () => {
    mockResponse({ html: '<p>hi</p>' });
    expect(await fetchHtml(url)).toEqual({ ok: true, html: '<p>hi</p>' });
    const [path, init] = global.fetch.mock.calls[0];
    expect(path).toBe('/proxy/html');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ url });
  });

  it('passes through a valid finalUrl', async () => {
    mockResponse({ html: '<p>hi</p>', finalUrl: 'http://example.com/dir/' });
    expect(await fetchHtml(url)).toEqual({ ok: true, html: '<p>hi</p>', finalUrl: 'http://example.com/dir/' });
  });

  it('omits finalUrl when missing or not an http(s) string', async () => {
    mockResponse({ html: '<p>hi</p>', finalUrl: 'javascript:alert(1)' });
    expect(await fetchHtml(url)).toEqual({ ok: true, html: '<p>hi</p>' });
    mockResponse({ html: '<p>hi</p>', finalUrl: 5 });
    expect(await fetchHtml(url)).toEqual({ ok: true, html: '<p>hi</p>' });
  });

  it('maps http_error (HTTP 200 body)', async () => {
    mockResponse({ error: 'http_error', status: 404, url });
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `HTTP 404 from ${url}` });
  });

  it('maps timeout', async () => {
    mockResponse({ error: 'timeout', url });
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Request timed out for ${url}` });
  });

  it('maps too_large (HTTP 400 body)', async () => {
    mockResponse({ error: 'too_large', url }, 400);
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Response too large for ${url}` });
  });

  it.each([[undefined], [0], [99], ['404'], [null]])('http_error with status %p maps to Failed to fetch', async (status) => {
    mockResponse({ error: 'http_error', status, url });
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Failed to fetch ${url}` });
  });

  it('reads error from a 502 fetch_failed body', async () => {
    mockResponse({ error: 'fetch_failed', url: 'http://final.example/' }, 502);
    expect(await fetchHtml(url)).toEqual({ ok: false, message: 'Failed to fetch http://final.example/' });
  });

  it('maps timeout from a non-2xx body', async () => {
    mockResponse({ error: 'timeout', url }, 504);
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Request timed out for ${url}` });
  });

  it('maps blocked and unknown codes to Failed to fetch', async () => {
    mockResponse({ error: 'blocked', url }, 403);
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Failed to fetch ${url}` });
    mockResponse({ error: 'weird_code' }, 500);
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Failed to fetch ${url}` });
  });

  it('maps a non-JSON body (HTML or empty) to Failed to fetch with the submitted url', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); },
    });
    expect(await fetchHtml(url)).toEqual({ ok: false, message: `Failed to fetch ${url}` });
  });

  it('re-throws AbortError', async () => {
    const e = new Error('aborted'); e.name = 'AbortError';
    global.fetch = jest.fn().mockRejectedValue(e);
    await expect(fetchHtml(url)).rejects.toBe(e);
  });

  it('handles network failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('network'));
    const r = await fetchHtml(url);
    expect(r.ok).toBe(false);
    expect(r.message).toContain(url);
  });
});
