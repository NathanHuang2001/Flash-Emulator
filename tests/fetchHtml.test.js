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

  it('handles network failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('network'));
    const r = await fetchHtml(url);
    expect(r.ok).toBe(false);
    expect(r.message).toContain(url);
  });
});
