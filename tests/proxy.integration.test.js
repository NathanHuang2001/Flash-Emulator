/**
 * Integration tests for the proxy endpoints in server.js.
 * Validates: Requirements 2.1-2.6, 6.1-6.8, 8.9, 8.11, 14.5, 14.9-14.11, 14.13
 *
 * @jest-environment node
 */
import { jest, describe, it, expect, beforeAll, afterAll, afterEach } from '@jest/globals';
import http from 'node:http';
import request from 'supertest';
import { app } from '../server.js';
import { createSafeFetch } from '../ssrf.js';

let upstream;
let upstreamHangClosed;
let base;
const TEN_MB = 10 * 1024 * 1024;
const SWF_BYTES = Buffer.from([0x46, 0x57, 0x53, 0x09, 0x00, 0xff, 0x10, 0x20]);

beforeAll(async () => {
  app.locals.allowPrivateHosts = true; // mock upstream is on 127.0.0.1
  upstream = http.createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>héllo</body></html>');
    } else if (req.url === '/dir/page') {
      res.writeHead(301, { Location: '/dir/page/' });
      res.end();
    } else if (req.url === '/dir/page/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<p>redirected</p>');
    } else if (req.url === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(Buffer.alloc(TEN_MB + 1024, 0x61));
    } else if (req.url === '/movie.swf') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(SWF_BYTES);
    } else if (req.url === '/huge.swf') {
      res.writeHead(200, { 'Content-Length': String(60 * 1024 * 1024) });
      res.write(SWF_BYTES);
      setTimeout(() => res.destroy(), 200);
    } else if (req.url === '/chunked.swf') {
      // No Content-Length (chunked transfer encoding)
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.write(Buffer.alloc(6, 1));
      res.end(Buffer.alloc(6, 2));
    } else if (req.url === '/hang.swf') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.write(SWF_BYTES);
      req.socket.on('close', () => upstreamHangClosed && upstreamHangClosed());
    } else if (req.url === '/empty.swf') {
      res.writeHead(204);
      res.end();
    } else if (req.url === '/boom') {
      res.writeHead(500);
      res.end('boom');
    } else {
      res.writeHead(404);
      res.end('nope');
    }
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${upstream.address().port}`;
});

afterAll(async () => {
  upstream.closeAllConnections?.();
  await new Promise(r => upstream.close(r));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('POST /proxy/html', () => {
  it('returns 400 missing_url when url is absent', async () => {
    const res = await request(app).post('/proxy/html').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('missing_url');
  });

  it('returns 200 { html } with UTF-8 body on success', async () => {
    const res = await request(app).post('/proxy/html').send({ url: `${base}/page` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ html: '<html><body>héllo</body></html>', finalUrl: `${base}/page` });
  });

  it('returns finalUrl of the redirect target after following a 301', async () => {
    const res = await request(app).post('/proxy/html').send({ url: `${base}/dir/page` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ html: '<p>redirected</p>', finalUrl: `${base}/dir/page/` });
  });

  it('returns finalUrl equal to the requested URL when not redirected', async () => {
    const res = await request(app).post('/proxy/html').send({ url: `${base}/dir/page/` });
    expect(res.body.finalUrl).toBe(`${base}/dir/page/`);
  });

  it('returns http_error payload with status 404 and url (HTTP 200)', async () => {
    const url = `${base}/missing`;
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ error: 'http_error', status: 404, url });
  });

  it('returns http_error payload for upstream 500', async () => {
    const url = `${base}/boom`;
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ error: 'http_error', status: 500, url });
  });

  it('returns too_large (HTTP 400) when body exceeds 10 MB', async () => {
    const url = `${base}/big`;
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'too_large', url });
  });

  it('returns timeout payload when the fetch is aborted', async () => {
    const url = 'http://example.invalid/slow';
    const err = new Error('aborted');
    err.name = 'AbortError';
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(err);
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ error: 'timeout', url });
  });

  it('aborts the upstream request via the 15 s AbortController signal', async () => {
    const url = 'http://example.invalid/slow';
    let captured;
    jest.spyOn(globalThis, 'fetch').mockImplementation((u, opts) => {
      captured = opts.signal;
      return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
    await request(app).post('/proxy/html').send({ url });
    expect(captured).toBeInstanceOf(AbortSignal);
  });

  it('returns fetch_failed payload on network error', async () => {
    const url = 'http://127.0.0.1:1/unreachable';
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'fetch_failed', url });
  });
});

describe('GET /proxy/swf', () => {
  it('returns 400 missing_url when url is absent', async () => {
    const res = await request(app).get('/proxy/swf');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('missing_url');
  });

  it('serves the buffered SWF with CORS header and Flash content type', async () => {
    const res = await request(app)
      .get('/proxy/swf')
      .query({ url: `${base}/movie.swf` })
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['content-type']).toBe('application/x-shockwave-flash');
    expect(Buffer.compare(res.body, SWF_BYTES)).toBe(0);
  });

  it('rejects a SWF whose downloaded size exceeds the cap with 413', async () => {
    app.locals.maxSwfBytes = 4;
    const res = await request(app).get('/proxy/swf').query({ url: `${base}/movie.swf` });
    delete app.locals.maxSwfBytes;
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'too_large' });
  });
  it('returns 502 when the upstream response has no body', async () => {
    const res = await request(app).get('/proxy/swf').query({ url: `${base}/empty.swf` });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'fetch_failed' });
  });
  it('mirrors upstream 404', async () => {
    const res = await request(app).get('/proxy/swf').query({ url: `${base}/missing.swf` });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'http_error' });
  });

  it('mirrors upstream 500', async () => {
    const res = await request(app).get('/proxy/swf').query({ url: `${base}/boom` });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'http_error' });
  });

  it('returns 504 timeout when the fetch is aborted', async () => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(err);
    const res = await request(app).get('/proxy/swf').query({ url: 'http://example.invalid/a.swf' });
    expect(res.status).toBe(504);
    expect(res.body).toEqual({ error: 'timeout' });
  });

  it('returns 502 fetch_failed on network error', async () => {
    const res = await request(app).get('/proxy/swf').query({ url: 'http://127.0.0.1:1/a.swf' });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'fetch_failed' });
  });
});

describe('GET /proxy/swf buffering (Req 6.6-6.8, 8.9, 8.11, 14.5, 14.9-14.11, 14.13)', () => {
  const rawBody = (res) =>
    res.buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', c => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  afterEach(() => {
    delete app.locals.maxSwfBytes;
    delete app.locals.safeFetch;
    app.locals.allowPrivateHosts = true;
  });

  it('returns 413 too_large with no SWF headers when an over-limit body has no Content-Length', async () => {
    app.locals.maxSwfBytes = 10;
    const res = await request(app).get('/proxy/swf').query({ url: `${base}/chunked.swf` });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'too_large' });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['content-type']).not.toMatch(/shockwave/);
  });

  it('does not return 413 for a small body whose declared Content-Length is huge', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(SWF_BYTES, { status: 200, headers: { 'content-length': String(60 * 1024 * 1024) } })
    );
    const res = await rawBody(request(app).get('/proxy/swf').query({ url: 'http://example.invalid/a.swf' }));
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, SWF_BYTES)).toBe(0);
  });

  it('sets Content-Length equal to the buffered body size', async () => {
    const res = await rawBody(request(app).get('/proxy/swf').query({ url: `${base}/chunked.swf` }));
    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBe('12');
    expect(res.body.length).toBe(12);
  });

  describe('redirect limit (injected safeFetch)', () => {
    const FINAL = Buffer.from('FWSfinal');
    const makeSafeFetch = (redirects) =>
      createSafeFetch({
        resolver: async () => [{ address: '93.184.216.34', family: 4 }],
        transport: async (url) => {
          const n = Number(url.pathname.split('/').pop());
          if (n < redirects) {
            return new Response(null, { status: 302, headers: { location: `/r/${n + 1}` } });
          }
          return new Response(url.pathname.startsWith('/html') ? '<p>ok</p>' : FINAL, { status: 200 });
        },
      });
    const setup = (redirects) => {
      app.locals.allowPrivateHosts = false;
      app.locals.safeFetch = makeSafeFetch(redirects);
    };

    it('succeeds with exactly 5 redirects on /proxy/swf', async () => {
      setup(5);
      const res = await rawBody(request(app).get('/proxy/swf').query({ url: 'http://example.com/r/0' }));
      expect(res.status).toBe(200);
      expect(Buffer.compare(res.body, FINAL)).toBe(0);
    });

    it('returns 502 fetch_failed on the 6th redirect on /proxy/swf', async () => {
      setup(6);
      const res = await request(app).get('/proxy/swf').query({ url: 'http://example.com/r/0' });
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: 'fetch_failed' });
    });

    it('succeeds with exactly 5 redirects on /proxy/html', async () => {
      setup(5);
      const res = await request(app).post('/proxy/html').send({ url: 'http://example.com/r/0' });
      expect(res.status).toBe(200);
      expect(res.body.html).toBeDefined();
    });

    it('returns 502 fetch_failed on the 6th redirect on /proxy/html', async () => {
      setup(6);
      const url = 'http://example.com/r/0';
      const res = await request(app).post('/proxy/html').send({ url });
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: 'fetch_failed', url });
    });
  });

  it('aborts the upstream request when the client disconnects during buffering', async () => {
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const closed = new Promise(r => { upstreamHangClosed = r; });
      const clientReq = http.get({
        host: '127.0.0.1',
        port: server.address().port,
        path: `/proxy/swf?url=${encodeURIComponent(`${base}/hang.swf`)}`,
      });
      clientReq.on('error', () => {});
      await new Promise(r => setTimeout(r, 300)); // let the server start buffering
      clientReq.destroy();
      await Promise.race([
        closed,
        new Promise((_, rej) => setTimeout(() => rej(new Error('upstream not aborted')), 5000)),
      ]);
    } finally {
      upstreamHangClosed = undefined;
      await new Promise(r => server.close(r));
    }
  });
});
