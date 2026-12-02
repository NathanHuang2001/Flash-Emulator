import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { Readable } from 'node:stream';
import { createSafeFetch, BlockedError } from './ssrf.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// SSRF guard. Blocking is the default. Tests / local dev against a loopback
// upstream can set app.locals.allowPrivateHosts = true or ALLOW_PRIVATE_HOSTS=1,
// which falls back to plain fetch. app.locals.safeFetch can inject a guarded fetch.
const defaultSafeFetch = createSafeFetch();
const allowPrivate = () => app.locals.allowPrivateHosts === true || process.env.ALLOW_PRIVATE_HOSTS === '1';
const proxyFetch = (url, init) =>
  allowPrivate() ? fetch(url, init) : (app.locals.safeFetch || defaultSafeFetch)(url, init);

// Parse JSON bodies for POST endpoints
app.use(express.json());

// Serve all static assets (index.html, cpu.js, memory.js, renderer.js, input.js, main.js, etc.)
app.use(express.static(__dirname));

// POST /proxy/html — fetch remote HTML on behalf of the browser (avoids CORS)
app.post('/proxy/html', async (req, res) => {
  const { url } = req.body ?? {};

  if (!url) {
    return res.status(400).json({ error: 'missing_url', url });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15_000);

  try {
    const upstream = await proxyFetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!upstream.ok) {
      return res.status(200).json({
        error: 'http_error',
        status: upstream.status,
        url,
      });
    }

    // Stream into buffer, enforcing 10 MB cap
    const MAX_BYTES = 10 * 1024 * 1024;
    const reader = upstream.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BYTES) {
        reader.cancel();
        return res.status(400).json({ error: 'too_large', url });
      }
      chunks.push(value);
    }

    const buffer = Buffer.concat(chunks.map(c => Buffer.from(c)));
    const html = buffer.toString('utf8');
    const body = { html };
    try {
      const u = new URL(upstream.url);
      if (u.protocol === 'http:' || u.protocol === 'https:') body.finalUrl = u.href;
    } catch { /* no usable final URL */ }
    return res.status(200).json(body);
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof BlockedError) {
      return res.status(200).json({ error: 'blocked', url });
    }
    if (err.name === 'AbortError') {
      return res.status(200).json({ error: 'timeout', url });
    }
    return res.status(200).json({ error: 'fetch_failed', url });
  }
});

// GET /proxy/swf?url=<absolute-swf-url> — stream SWF binary to browser with CORS header
app.get('/proxy/swf', async (req, res) => {
  const { url } = req.query;

  if (!url) {
    return res.status(400).json({ error: 'missing_url' });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);

  try {
    const upstream = await proxyFetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'http_error' });
    }

    // CORS header required by Requirement 6.2
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Preserve Flash content type per Requirement 6.3
    res.setHeader('Content-Type', 'application/x-shockwave-flash');

    // Forward Content-Length if present so the browser can track progress
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    // Pipe the web ReadableStream to the Express response via Node Readable
    Readable.from(upstream.body).pipe(res);
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof BlockedError) {
      return res.status(403).json({ error: 'blocked' });
    }
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: 'timeout' });
    }
    return res.status(502).json({ error: 'fetch_failed' });
  }
});

if (process.argv[1] && __filename === resolve(process.argv[1])) {
  app.listen(PORT, () => {
    console.log(`Flash Emulator server running at http://localhost:${PORT}`);
  });
}

export { app };
