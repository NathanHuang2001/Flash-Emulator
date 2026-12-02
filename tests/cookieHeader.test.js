/**
 * A full history cookie set (~6 KB) must not trigger 431 on the proxy.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import { app } from '../server.js';
import { HISTORY_CHUNK_MAX, HISTORY_CHUNK_SIZE } from '../analyzer.js';

describe('Cookie header size', () => {
  it('POST /proxy/html with a ~6 KB Cookie header is not rejected with 431', async () => {
    const cookie = Array.from({ length: HISTORY_CHUNK_MAX }, (_, i) =>
      `fpa_h${i}=${'a'.repeat(HISTORY_CHUNK_SIZE)}`).concat(`fpa_hn=${HISTORY_CHUNK_MAX}`).join('; ');
    expect(cookie.length).toBeLessThan(6500);
    const res = await request(app)
      .post('/proxy/html')
      .set('Cookie', cookie)
      .send({ url: 'not a url' });
    expect(res.status).not.toBe(431);
  });
});
