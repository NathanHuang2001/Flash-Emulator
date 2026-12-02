# Flash Player Analyzer

A web app that takes a page URL, finds the Flash content on it, and plays it in the browser using [Ruffle](https://ruffle.rs/). A small Node/Express server fetches pages and SWF files on the browser's behalf, which avoids CORS restrictions.

## Features

- Finds Flash content in a page's HTML: `<embed>`, `<object>`, inline scripts, JSON blobs, and AwayFL-style loaders.
- Scans iframes (including ones created by scripts) up to a bounded depth and count, and skips known ad URLs.
- Resolves relative and protocol-relative SWF URLs and removes duplicates.
- Detects pages that already use Ruffle or WebGL (CreateJS) content.
- Plays SWF files with Ruffle, loaded from a CDN. Fullscreen is supported.
- Keeps a history of the last 20 analyzed pages in cookies.
- Blocks server-side request forgery (SSRF) in the proxy. The guard rejects private, loopback, link-local, and reserved IPs, validates every redirect hop, and pins the validated IP to the connection to prevent DNS rebinding.

## Requirements

- Node.js 18 or later (the server uses the built-in `fetch`; ES modules and `--experimental-vm-modules` are used for tests)
- A modern browser
- Internet access, since Ruffle is loaded from `unpkg.com`

## Getting started

```bash
npm install
npm start
```

Open <http://localhost:3000>, enter a page URL that contains Flash content, and click **Analyze**.

### Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on. |
| `ALLOW_PRIVATE_HOSTS` | unset | Set to `1` to disable the SSRF guard. Use it only for local development against a loopback upstream. Never set it on a public deployment. |

## API

| Endpoint | Description |
| --- | --- |
| `POST /proxy/html` | JSON body `{ "url": "..." }`. Returns `{ html, finalUrl }` or `{ error }`. The response body is capped at 10 MB and the request times out after 15 s. |
| `GET /proxy/swf?url=<url>` | Streams the SWF with `Access-Control-Allow-Origin: *`. The request times out after 30 s. |

Errors are returned as `{ "error": "<code>" }`, where the code is one of `missing_url`, `http_error`, `too_large`, `blocked`, `timeout`, or `fetch_failed`.

## Project structure

| File | Purpose |
| --- | --- |
| `server.js` | Express server, static files, and the proxy endpoints. |
| `ssrf.js` | SSRF guard: IP checks, URL validation, and a safe `fetch`. |
| `analyzer.js` | Client-side logic: URL validation, Flash detection, frame scanning, Ruffle loading, and history. |
| `index.html` | The user interface. |
| `cpu.js`, `memory.js`, `renderer.js`, `input.js`, `main.js` | Early emulator scaffolding (CPU, memory, canvas renderer, input, main loop). |
| `tests/` | Jest unit, integration, and property-based tests. |

## Testing

```bash
npm test
```

Tests use [Jest](https://jestjs.io/), [fast-check](https://fast-check.dev/) for property-based tests, [supertest](https://github.com/ladjs/supertest) for the proxy endpoints, and jsdom for browser behavior.

## Security notes

- Do not commit `*.pem` files or other private keys. They are listed in `.gitignore`.
- The proxy fetches arbitrary URLs. If you deploy it publicly, keep the SSRF guard enabled and consider adding authentication and rate limiting.

## License

Released under the [MIT License](LICENSE).
