/**
 * Property 14: fetch_failed maps to HTTP 502 on both endpoints.
 * Upstream failures that are neither BlockedError nor AbortError (network
 * errors, the 6th redirect) are injected through app.locals.safeFetch.
 *
 * **Validates: Requirements 8.9, 14.11, 14.13**
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import fc from 'fast-check';
import request from 'supertest';
import { app } from '../server.js';

const NETWORK_CODES = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN'];

/** Non-block, non-timeout failures: network errors and the 6th redirect. */
const failureArb = fc.oneof(
  fc.record({
    kind: fc.constantFrom('Error', 'TypeError', 'RangeError'),
    message: fc.string({ maxLength: 40 }),
    code: fc.constantFrom(...NETWORK_CODES),
  }).map(({ kind, message, code }) => {
    const Ctor = { Error, TypeError, RangeError }[kind];
    const err = new Ctor(message);
    err.cause = Object.assign(new Error('socket'), { code });
    return err;
  }),
  fc.constant(null).map(() => new Error('too many redirects')),
);

const urlArb = fc
  .tuple(
    fc.constantFrom('http', 'https'),
    fc.stringMatching(/^[a-z]{1,10}$/),
    fc.stringMatching(/^[a-z0-9]{0,10}$/),
  )
  .map(([scheme, host, path]) => `${scheme}://${host}.example.com/${path}`);

let savedAllow;
let savedEnv;

beforeAll(() => {
  savedAllow = app.locals.allowPrivateHosts;
  savedEnv = process.env.ALLOW_PRIVATE_HOSTS;
  app.locals.allowPrivateHosts = false;
  delete process.env.ALLOW_PRIVATE_HOSTS;
});

afterAll(() => {
  app.locals.allowPrivateHosts = savedAllow;
  if (savedEnv !== undefined) process.env.ALLOW_PRIVATE_HOSTS = savedEnv;
  delete app.locals.safeFetch;
});

describe('Property 14: fetch_failed maps to HTTP 502 on both endpoints', () => {
  it('POST /proxy/html returns 502 { error: "fetch_failed", url }', async () => {
    await fc.assert(
      fc.asyncProperty(failureArb, urlArb, async (err, url) => {
        app.locals.safeFetch = async () => { throw err; };
        const res = await request(app).post('/proxy/html').send({ url });
        expect(res.status).toBe(502);
        expect(res.body).toEqual({ error: 'fetch_failed', url });
      }),
      { numRuns: 100 },
    );
  });

  it('GET /proxy/swf returns 502 { error: "fetch_failed" }', async () => {
    await fc.assert(
      fc.asyncProperty(failureArb, urlArb, async (err, url) => {
        app.locals.safeFetch = async () => { throw err; };
        const res = await request(app).get('/proxy/swf').query({ url });
        expect(res.status).toBe(502);
        expect(res.body).toEqual({ error: 'fetch_failed' });
      }),
      { numRuns: 100 },
    );
  });
});
