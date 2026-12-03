/**
 * Feature: flash-player-analyzer, Property 16: SWF 413 depends only on downloaded bytes
 * For any upstream SWF body of B bytes and any declared Content-Length (absent,
 * smaller, equal, larger), GET /proxy/swf responds 413 too_large with no SWF headers
 * when B exceeds the limit, otherwise 200 with Content-Length equal to B.
 * The limit is lowered via app.locals.maxSwfBytes to keep bodies small.
 *
 * **Validates: Requirements 6.6, 6.7, 6.8, 14.5, 14.10**
 *
 * @jest-environment node
 */
import { jest, describe, it, expect, beforeAll, afterAll, afterEach } from '@jest/globals';
import request from 'supertest';
import fc from 'fast-check';
import { app } from '../server.js';

const LIMIT = 256;

const binaryParser = (res, cb) => {
  const chunks = [];
  res.on('data', c => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

let prevAllow;
let prevMax;

beforeAll(() => {
  prevAllow = app.locals.allowPrivateHosts;
  prevMax = app.locals.maxSwfBytes;
  app.locals.allowPrivateHosts = true; // use plain fetch, which the test mocks
  app.locals.maxSwfBytes = LIMIT;
});

afterAll(() => {
  app.locals.allowPrivateHosts = prevAllow;
  app.locals.maxSwfBytes = prevMax;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Property 16: SWF 413 depends only on downloaded bytes', () => {
  it('returns 413 iff downloaded bytes exceed the limit, regardless of declared Content-Length', async () => {
    const sizeArb = fc.oneof(
      fc.integer({ min: 1, max: LIMIT * 3 }),
      fc.integer({ min: LIMIT - 2, max: LIMIT + 2 }),
    );
    const declaredArb = fc.record({
      mode: fc.constantFrom('absent', 'smaller', 'equal', 'larger'),
      delta: fc.integer({ min: 1, max: LIMIT * 2 }),
      chunk: fc.integer({ min: 1, max: 97 }),
    });

    await fc.assert(
      fc.asyncProperty(sizeArb, declaredArb, async (size, { mode, delta, chunk }) => {
        const body = Buffer.alloc(size);
        for (let i = 0; i < size; i++) body[i] = i % 251;

        const headers = {};
        if (mode === 'equal') headers['Content-Length'] = String(size);
        else if (mode === 'smaller') headers['Content-Length'] = String(Math.max(0, size - delta));
        else if (mode === 'larger') headers['Content-Length'] = String(size + delta);

        const stream = new ReadableStream({
          start(controller) {
            for (let off = 0; off < size; off += chunk) {
              controller.enqueue(new Uint8Array(body.subarray(off, Math.min(size, off + chunk))));
            }
            controller.close();
          },
        });
        jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(stream, { status: 200, headers }));

        const res = await request(app)
          .get('/proxy/swf')
          .query({ url: 'http://upstream.test/movie.swf' })
          .buffer(true)
          .parse(binaryParser);
        jest.restoreAllMocks();

        if (size > LIMIT) {
          expect(res.status).toBe(413);
          expect(JSON.parse(res.body.toString('utf8'))).toEqual({ error: 'too_large' });
          expect(res.headers['content-type']).not.toMatch(/shockwave/);
          expect(res.headers['access-control-allow-origin']).toBeUndefined();
        } else {
          expect(res.status).toBe(200);
          expect(res.headers['content-length']).toBe(String(size));
          expect(res.headers['content-type']).toBe('application/x-shockwave-flash');
          expect(res.headers['access-control-allow-origin']).toBe('*');
          expect(Buffer.compare(res.body, body)).toBe(0);
        }
      }),
      { numRuns: 100 },
    );
  });
});
