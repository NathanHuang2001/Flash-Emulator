# Tech Stack

- Node.js 18+ (built-in `fetch`), ES modules (`"type": "module"`), plain JavaScript. There is no build step, bundler, or TypeScript.
- Server: Express 5.
- Client: vanilla JS in `analyzer.js` plus `index.html`. No frontend framework. Ruffle 0.8.0 is loaded from unpkg with an SRI hash (`RUFFLE_CDN_URL`, `RUFFLE_INTEGRITY`). When bumping the version, update the hash too.
- Tests: Jest 30 (with `jest-environment-jsdom`), `supertest`, and `fast-check` for property-based tests.

## Commands
```bash
npm install
npm start        # node server.js, http://localhost:3000
npm test         # node --experimental-vm-modules node_modules/jest/bin/jest.js
npm test -- tests/ssrf.test.js   # a single test file
```

## Configuration
- `PORT` (default 3000).
- `ALLOW_PRIVATE_HOSTS=1` disables the SSRF guard. Local development only.

## Proxy API
- `POST /proxy/html` with `{ url }` returns `{ html, finalUrl }`. Limits: 10 MB, 15 s total.
- `GET /proxy/swf?url=` streams the SWF with CORS `*`. Limits: 50 MB (413 above that), 30 s total.
- Errors are `{ error: code }`, where code is one of `missing_url`, `http_error`, `too_large`, `blocked`, `timeout`, `fetch_failed`.

## Conventions
- Use ES module `import`/`export`. Do not use `require`.
- Keep detection and helper logic as pure, exported functions in `analyzer.js` so it can be unit tested. Use named exports and exported constants for limits (e.g. `MAX_FRAMES_PER_PAGE`).
- Document functions with JSDoc, and reference the requirement they satisfy where one exists.
- All outbound server fetches go through the safe fetch in `ssrf.js`. Never call `fetch` directly on user-supplied URLs.
- Never commit secrets. `*.pem` files are git-ignored. Do not read or edit `Flash Emulator Key.pem`.
- Every behavior change needs a test in `tests/`. Use fast-check where a property is natural (e.g. URL validation, dedup).
