# Project Structure

Flat layout at the repository root.

| Path | Purpose |
| --- | --- |
| `server.js` | Express server, static file serving, `/proxy/html` and `/proxy/swf` endpoints. |
| `ssrf.js` | SSRF guard: IP classification, URL validation, redirect checks, safe fetch with the validated IP pinned to the connection. |
| `analyzer.js` | Client-side module (about 1,600 lines). Contains URL validation, SWF URL resolution and dedup, Flash/Ruffle/WebGL detection, `fetchHtml`, the `FlashAnalyzer` class, Ruffle loading, the global error handler, `HistoryStore` (cookie-based), and iframe scanning with ad filtering. |
| `index.html` | The UI. It loads `analyzer.js` as a module. |
| `tests/` | Jest tests, one file per feature. |
| `.kiro/steering/` | Steering docs. |
| `.kiro/specs/` | Specs. |

## Test naming
- `<feature>.test.js` for example-based tests (e.g. `detectFlash.embedded.test.js`).
- `<feature>.propertyN.test.js` for fast-check property tests (e.g. `validateUrl.property1.test.js`).
- `proxy.integration.test.js` and `ssrf.test.js` cover the server side.
- Add new tests beside the matching feature name.

## Notes
- `analyzer.js` is organized in sections that were added task by task, with header comments. Add new code to the relevant section and keep the existing comment style.
- Client code in `analyzer.js` must not import Node-only modules. Server-only code belongs in `server.js` or `ssrf.js`.
- `node_modules/` and `*.pem` are git-ignored.
