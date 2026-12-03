/**
 * SSRF guard tests. No real DNS: resolvers/transports are injected.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { app } from '../server.js';
import { isBlockedIp, assertPublicUrl, createSafeFetch, BlockedError } from '../ssrf.js';

const resolverFor = (map) => async (host) => {
  if (!map[host]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
  return map[host].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};

describe('isBlockedIp', () => {
  it.each([
    '127.0.0.1', '127.255.0.9', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1',
    '192.88.99.1', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  ])('blocks %s', (ip) => expect(isBlockedIp(ip)).toBe(true));

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s', (ip) => expect(isBlockedIp(ip)).toBe(false));
});

describe('assertPublicUrl', () => {
  const resolver = resolverFor({
    'public.test': ['93.184.216.34'],
    'mixed.test': ['93.184.216.34', '10.0.0.5'],
    'meta.test': ['169.254.169.254'],
  });

  it('accepts a public-looking host and returns the validated address', async () => {
    const r = await assertPublicUrl('https://public.test/a.swf', { resolver });
    expect(r.address).toBe('93.184.216.34');
  });

  it.each([
    'http://127.0.0.1/x', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/',
    'http://localhost/', 'http://LOCALHOST:3000/', 'http://foo.localhost/', 'http://[::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://0x7f.1/', 'http://2130706433/',
    'ftp://public.test/x', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url',
  ])('blocks %s', async (u) => {
    await expect(assertPublicUrl(u, { resolver })).rejects.toBeInstanceOf(BlockedError);
  });

  it('blocks when ANY resolved address is private', async () => {
    await expect(assertPublicUrl('http://mixed.test/', { resolver })).rejects.toBeInstanceOf(BlockedError);
    await expect(assertPublicUrl('http://meta.test/', { resolver })).rejects.toBeInstanceOf(BlockedError);
  });

  it('propagates DNS failures as non-blocked errors', async () => {
    const p = assertPublicUrl('http://nxdomain.test/', { resolver });
    await expect(p).rejects.not.toBeInstanceOf(BlockedError);
  });
});

describe('createSafeFetch', () => {
  const resolver = resolverFor({ 'public.test': ['93.184.216.34'], 'other.test': ['93.184.216.35'] });
  const redirect = (to) => new Response(null, { status: 302, headers: { location: to } });

  it('pins the validated address into the transport', async () => {
    let seen;
    const f = createSafeFetch({
      resolver,
      transport: async (url, o) => { seen = o; return new Response('ok'); },
    });
    await f('http://public.test/');
    expect(seen.address).toBe('93.184.216.34');
  });

  it('exposes the final hop URL on response.url', async () => {
    const f = createSafeFetch({
      resolver,
      transport: async (url) => (url.pathname === '/dir' ? redirect('/dir/') : new Response('ok')),
    });
    expect((await f('http://public.test/dir')).url).toBe('http://public.test/dir/');
  });

  it('blocks a redirect to a private IP', async () => {
    const f = createSafeFetch({
      resolver,
      transport: async (url) =>
        url.hostname === 'public.test' ? redirect('http://169.254.169.254/latest') : new Response('secret'),
    });
    await expect(f('http://public.test/')).rejects.toBeInstanceOf(BlockedError);
  });

  it('follows public redirects and stops after 5 hops', async () => {
    // Exactly 5 redirects are followed; the 6th response is a redirect that is not followed.
    let n = 0;
    const f = createSafeFetch({
      resolver,
      transport: async () => (n++ < 5 ? redirect('http://other.test/next') : new Response('done')),
    });
    expect(await (await f('http://public.test/')).text()).toBe('done');
    expect(n).toBe(6);

    let m = 0;
    const loop = createSafeFetch({
      resolver,
      transport: async () => { m++; return redirect('http://other.test/'); },
    });
    const err = await loop('http://public.test/').catch((e) => e);
    expect(err.message).toMatch(/too many redirects/);
    expect(err).not.toBeInstanceOf(BlockedError);
    expect(m).toBe(6);
  });
});

describe('proxy endpoints (guard on by default)', () => {
  it.each(['http://127.0.0.1:1/x', 'http://169.254.169.254/', 'http://10.0.0.1/', 'http://localhost/',
    'http://[::1]/', 'ftp://example.com/x'])('POST /proxy/html blocks %s', async (url) => {
    const res = await request(app).post('/proxy/html').send({ url });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ error: 'blocked', url });
  });

  it.each(['http://127.0.0.1:1/a.swf', 'http://169.254.169.254/a.swf', 'http://10.0.0.1/a.swf',
    'http://localhost/a.swf', 'http://[::1]/a.swf', 'file:///etc/passwd'])('GET /proxy/swf blocks %s', async (url) => {
    const res = await request(app).get('/proxy/swf').query({ url });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'blocked' });
  });

  it('blocks a redirect to a private IP through the endpoints', async () => {
    app.locals.safeFetch = createSafeFetch({
      resolver: resolverFor({ 'public.test': ['93.184.216.34'] }),
      transport: async () => new Response(null, { status: 301, headers: { location: 'http://127.0.0.1/' } }),
    });
    try {
      const html = await request(app).post('/proxy/html').send({ url: 'http://public.test/' });
      expect(html.body).toEqual({ error: 'blocked', url: 'http://public.test/' });
      const swf = await request(app).get('/proxy/swf').query({ url: 'http://public.test/a.swf' });
      expect(swf.status).toBe(403);
    } finally {
      delete app.locals.safeFetch;
    }
  });
});
