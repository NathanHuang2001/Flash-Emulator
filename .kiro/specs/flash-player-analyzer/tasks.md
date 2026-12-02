# Implementation Plan: Flash Player Analyzer

## Overview

Implement the Flash Player Analyzer feature on top of the existing CHIP-8 web emulator. The work is split into five sequential layers: project scaffolding, the Express proxy server, the client-side analyzer logic, UI integration, and Ruffle playback wiring. All code is plain JavaScript (ES Modules on the client, CommonJS/ESM on the server with Node.js + Express).

## Tasks

- [x] 1. Project scaffolding and dependencies
  - [x] 1.1 Initialise `package.json` and install runtime dependencies
    - Run `npm init -y` in the workspace root if no `package.json` exists
    - Install `express` and `node-fetch` (or rely on Node 18+ built-in `fetch`)
    - Install dev dependencies: `jest`, `fast-check`, `supertest`, `@jest/globals`
    - Add `"type": "module"` (or keep CommonJS and use `.cjs` extension for server) — match whatever the existing project uses
    - Add npm scripts: `"start": "node server.js"`, `"test": "node --experimental-vm-modules node_modules/.bin/jest"`
    - _Requirements: 2.1, 5.2_

  - [x] 1.2 Create the directory structure for tests
    - Create `tests/` directory with placeholder `tests/.gitkeep`
    - _Requirements: (all — test infrastructure)_

- [x] 2. Express proxy server (`server.js`)
  - [x] 2.1 Scaffold `server.js` with Express and static-file serving
    - Create `server.js` at workspace root
    - Import Express; serve `index.html` and all existing JS files as static assets from `/`
    - Start listening on port 3000 (or `process.env.PORT`)
    - _Requirements: 2.1_

  - [x] 2.2 Implement `POST /proxy/html` endpoint
    - Parse `{ url }` from JSON request body
    - Fetch the remote URL with a 15 000 ms `AbortController` timeout
    - Stream response into a buffer; abort and return `{ error: 'too_large', url }` if accumulated bytes exceed 10 MB
    - On HTTP 4xx/5xx from upstream, return `{ error: 'http_error', status, url }`
    - On timeout, return `{ error: 'timeout', url }`
    - On success, return `{ html: <utf8 string> }` with HTTP 200
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6_

  - [x] 2.3 Implement `GET /proxy/swf` endpoint
    - Read `url` from query string
    - Fetch SWF binary with a 30 000 ms `AbortController` timeout
    - Pipe upstream binary response to client; set `Access-Control-Allow-Origin: *` and preserve `Content-Type: application/x-shockwave-flash`
    - On HTTP 4xx/5xx, mirror the upstream status; return `{ error: 'http_error' }` JSON body
    - On timeout, return HTTP 504 with `{ error: 'timeout' }`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 2.4 Write integration tests for proxy endpoints
    - Use `supertest` against a real Express app instance (no live network — mock `fetch` with `jest.spyOn` or `undici` mock)
    - `POST /proxy/html` with valid URL → 200 `{ html: string }`
    - `POST /proxy/html` when upstream returns 404 → `{ error: 'http_error', status: 404, url }`
    - `POST /proxy/html` when upstream delays > 15 s → `{ error: 'timeout', url }`
    - `POST /proxy/html` when body > 10 MB → `{ error: 'too_large', url }`
    - `GET /proxy/swf?url=…` streams binary with correct CORS header
    - `GET /proxy/swf?url=…` when upstream 404s → HTTP 404
    - _Requirements: 2.1–2.6, 6.1–6.5_

- [x] 3. Checkpoint — proxy layer complete
  - Ensure all proxy integration tests pass, ask the user if questions arise.

- [x] 4. Client-side pure-logic helpers (`analyzer.js` — exported functions)
  - [x] 4.1 Implement `validateUrl(url)`
    - Export function that returns `{ valid: boolean, reason?: string }`
    - Accept any non-empty string starting with `http://` or `https://` followed by at least one non-whitespace character, length ≤ 2048
    - Return `{ valid: false, reason: 'A URL is required.' }` for empty input
    - Return `{ valid: false, reason: 'URL must begin with http:// or https://.' }` for wrong protocol
    - Return `{ valid: false, reason: 'URL exceeds maximum allowed length.' }` for > 2048 chars
    - _Requirements: 1.1, 1.2, 1.3, 1.6, 1.7_

  - [x] 4.2 Write property test for `validateUrl` — Property 1
    - **Property 1: Valid URL acceptance**
    - **Validates: Requirements 1.1, 1.2**
    - Use `fast-check`: generate strings that are non-empty, begin with `http://` or `https://` + at least one non-whitespace char, length ≤ 2048 → `validateUrl` returns `{ valid: true }`
    - Minimum 100 iterations

  - [x] 4.3 Write property test for `validateUrl` — Property 2
    - **Property 2: Invalid URL rejection**
    - **Validates: Requirements 1.2, 1.3, 1.6, 1.7**
    - Use `fast-check`: generate empty strings, strings without `http(s)://`, strings > 2048 chars, strings equal to bare scheme only → `validateUrl` returns `{ valid: false }` with non-empty `reason`
    - Minimum 100 iterations

  - [x] 4.4 Implement `resolveSwfUrl(raw, base)`
    - Export function wrapping `new URL(raw, base)` in a try/catch
    - Return absolute URL string on success, `null` on any error
    - _Requirements: 3.3, 3.6_

  - [x] 4.5 Write property test for `resolveSwfUrl` — Property 3
    - **Property 3: SWF URL resolution round-trip**
    - **Validates: Requirements 3.3**
    - Use `fast-check`: generate absolute URLs (with scheme + host) → `resolveSwfUrl(url, anyBase)` returns the input URL unchanged
    - Minimum 100 iterations

  - [x] 4.6 Implement `deduplicateUrls(urls)`
    - Export function that accepts `string[]` and returns `string[]`
    - Preserve insertion order; drop duplicates using case-insensitive full-URL comparison; keep the first occurrence's original casing
    - _Requirements: 3.4_

  - [x] 4.7 Write property test for `deduplicateUrls` — Property 4
    - **Property 4: Deduplication is order-preserving and case-insensitive**
    - **Validates: Requirements 3.4**
    - Use `fast-check`: generate URL arrays with mixed-case duplicates → each URL appears at most once, first-occurrence casing preserved, relative order of first occurrences unchanged
    - Minimum 100 iterations

  - [x] 4.8 Implement `detectFlash(html, baseUrl)`
    - Export function that parses `html` string via `DOMParser`, applies the four detection patterns in order, extracts SWF URLs per priority (`data` → `src` → `<param name="movie">`), resolves each with `resolveSwfUrl`, silently skips unresolvable entries, deduplicates result with `deduplicateUrls`, returns `string[]`
    - Detection patterns:
      1. `object[type="application/x-shockwave-flash"]`
      2. `embed[type="application/x-shockwave-flash"]`
      3. `object:has(param[name="movie"])`
      4. `[src$=".swf" i], [data$=".swf" i]`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.6_

  - [x] 4.9 Write property test for `detectFlash` — Property 5
    - **Property 5: Flash detection covers all four patterns**
    - **Validates: Requirements 3.1, 3.2**
    - Use `fast-check`: generate minimal HTML strings containing at least one of the four detection patterns with a valid `.swf` URL → `detectFlash` returns a non-empty array
    - Minimum 100 iterations

  - [x] 4.10 Write property test for `detectFlash` — Property 6
    - **Property 6: Detection skips elements with no valid SWF attribute**
    - **Validates: Requirements 3.2, 3.6**
    - Use `fast-check`: generate HTML with matching selector elements that have no `data`/`src`/`<param name="movie">` attribute → `detectFlash` returns an empty array for those elements
    - Minimum 100 iterations

  - [x] 4.11 Write property test for `detectFlash` — Property 7
    - **Property 7: Detection result is deduplicated**
    - **Validates: Requirements 3.4**
    - Use `fast-check`: generate HTML with duplicate Flash embed entries (same SWF URL, possibly differing in case) → `detectFlash` result contains each URL at most once
    - Minimum 100 iterations

  - [x] 4.12 Write unit tests for pure-logic helpers
    - `validateUrl`: empty string, `http://` only, `https://example.com` (valid), `ftp://…` (rejected), exactly 2048 chars (valid), 2049 chars (rejected)
    - `resolveSwfUrl`: absolute URL unchanged, relative path against base, `//` protocol-relative, malformed → `null`
    - `deduplicateUrls`: unique list unchanged, mixed-case collapse, order preserved
    - `detectFlash`: each of the four patterns individually; element with no SWF attribute skipped; duplicates removed
    - _Requirements: 1.1–1.7, 3.1–3.4, 3.6_

- [x] 5. Checkpoint — pure-logic layer complete
  - Ensure all unit and property tests pass for `validateUrl`, `resolveSwfUrl`, `deduplicateUrls`, and `detectFlash`. Ask the user if questions arise.

- [x] 6. `FlashAnalyzer` class and `fetchHtml` integration
  - [x] 6.1 Implement `fetchHtml(url)` inside `analyzer.js`
    - Call `POST /proxy/html` with `{ url }` JSON body
    - Map proxy error payloads to human-readable status strings:
      - `http_error` → `"HTTP <status> from <url>"`
      - `timeout` → `"Request timed out for <url>"`
      - `too_large` → `"Response too large for <url>"`
    - Return `{ ok: true, html }` on success or `{ ok: false, message }` on error
    - _Requirements: 2.1–2.6_

  - [x] 6.2 Implement `FlashAnalyzer` class
    - Constructor: initialize `AnalyzerState` (`status: 'idle'`, `items: []`, `selectedIndex: null`, `errorMessage: null`, `currentUrl: null`)
    - `async analyze(url)`: validate → disable controls → set status `'fetching'` → call `fetchHtml` → set status `'parsing'` → call `detectFlash` → build `FlashItem[]` (`absoluteUrl`, `proxyUrl`) → update state to `'done'` → render results
    - `abort()`: cancel in-progress fetch via `AbortController`; reset state to `'idle'`
    - _Requirements: 1.2–1.7, 2.1–2.6, 3.1–3.6, 4.1–4.6, 7.1–7.4_

  - [x] 6.3 Write property test for status text — Property 12
    - **Property 12: Success status text contains count and URL**
    - **Validates: Requirements 7.2**
    - Construct `FlashAnalyzer` with a stub DOM; run `analyze` with mocked `fetchHtml` returning HTML with N items → status bar text contains both N and the input URL
    - Minimum 100 iterations

- [x] 7. UI integration (`index.html` additions)
  - [x] 7.1 Add the analyzer HTML section to `index.html`
    - Below the existing emulator section add `#analyzer-section` containing:
      - `#url-form` with `#url-input` (`type="text"`, `maxlength="2048"`) and `#analyze-btn` (`type="submit"`)
      - `#status-bar` (`aria-live="polite"`)
      - `#flash-list` (`<ul>`, `aria-label="Discovered Flash content"`)
      - `#player-panel` (`<div>`, CSS `min-width: 550px; min-height: 400px`)
    - Do not modify or remove any existing emulator HTML
    - _Requirements: 1.1, 4.1, 4.2, 4.3, 7.4_

  - [x] 7.2 Add CSS for the analyzer section in `index.html`
    - Style `#analyzer-section`, `#url-form`, `#status-bar`, `#flash-list`, `#player-panel` to integrate with the existing dark theme (`#1a1a2e` background, `#a0c4ff` accent)
    - Ensure `#status-bar` is always visible regardless of list scroll or player content
    - Ensure `#player-panel` respects `min-width: 550px; min-height: 400px`
    - _Requirements: 5.3, 7.4_

  - [x] 7.3 Wire `analyzer.js` into `index.html` and handle form submission
    - Add `<script type="module" src="analyzer.js">` to `index.html`
    - In `analyzer.js`: attach submit listener to `#url-form`; call `flashAnalyzer.analyze(url)` on submit
    - Implement `renderResults(items, analyzedUrl)`: clear `#flash-list`; if zero items show "No Flash content found on `<url>`"; otherwise render `<li>` per item with the `absoluteUrl` as text and a click listener
    - Implement `renderStatus(message)`: set `#status-bar` text content
    - Disable/re-enable `#url-input` and `#analyze-btn` around the analysis lifecycle (req. 1.4, 1.5)
    - Show in-progress status: "Analyzing `<url>`…" during fetch/parse phases (req. 7.1)
    - _Requirements: 1.3–1.7, 4.1–4.6, 7.1–7.4_

  - [x] 7.4 Write property test for Flash List rendering — Property 10
    - **Property 10: Flash List rendering preserves order**
    - **Validates: Requirements 4.1, 4.2**
    - Use `fast-check` with jsdom: generate `FlashItem[]` arrays → call `renderResults` → verify `<li>` elements appear in the same order as input items
    - Minimum 100 iterations

  - [x] 7.5 Write property test for no auto-selection — Property 11
    - **Property 11: No auto-selection for multi-item lists**
    - **Validates: Requirements 4.3**
    - Use `fast-check` with jsdom: generate `FlashItem[]` arrays with length > 1 → after `renderResults`, `selectedIndex` remains `null`
    - Minimum 100 iterations

- [x] 8. Checkpoint — UI wiring complete
  - Ensure the page renders the analyzer section correctly when opened via `node server.js`. Confirm `#url-input`, `#analyze-btn`, `#status-bar`, `#flash-list`, and `#player-panel` are all present. Ask the user if questions arise.

- [x] 9. Ruffle playback integration
  - [x] 9.1 Implement lazy Ruffle CDN script injection
    - In `analyzer.js`, add a module-level `ruffleReady` flag (initially `false`) and `ruffleLoadPromise` (initially `null`)
    - `loadRuffle()`: if `ruffleReady` return resolved promise; if `ruffleLoadPromise` return it; else inject `<script src="https://unpkg.com/@ruffle-rs/ruffle">`, resolve on `load`, reject on `error` (set Status Bar to "Flash runtime unavailable. Playback blocked."), cache the promise in `ruffleLoadPromise`
    - _Requirements: 5.2, 5.5_

  - [x] 9.2 Implement SWF selection and player lifecycle
    - In the `<li>` click listener: call `loadRuffle()` → clear `#player-panel` (`innerHTML = ''`) → create Ruffle player via `window.RufflePlayer.newest().createPlayer()` → set `style.width = '550px'; style.height = '400px'` → append to `#player-panel` → call `player.load(proxyUrl)` → on rejection update Status Bar with `"Failed to load SWF: <swfUrl>"`
    - Auto-select when Flash List has exactly one item (call the same selection logic from `analyze()` after rendering)
    - _Requirements: 5.1, 5.3, 5.4, 5.6, 4.4_

  - [x] 9.3 Write unit tests for Ruffle lifecycle (smoke tests)
    - Ruffle `<script>` tag absent in DOM before first SWF selection
    - Ruffle `<script>` tag present after first SWF selection
    - `#player-panel` contains exactly one Ruffle player element after selection
    - `#player-panel` is cleared and recreated when a second SWF is selected
    - _Requirements: 5.2, 5.6_

- [x] 10. Global error handling
  - [x] 10.1 Add `window.onerror` handler in `analyzer.js`
    - On any unhandled JS exception during analysis, display `"Unexpected error during analysis of <url>"` in Status Bar and reset `AnalyzerState` to `idle`
    - Re-enable `#url-input` and `#analyze-btn` within 100 ms
    - _Requirements: 1.5, 7.3_

- [x] 11. Final checkpoint — all tests pass
  - Ensure all unit tests, property tests, and integration tests pass. Verify `npm test` exits with code 0. Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation at each layer
- Property tests validate universal correctness properties (fast-check, min 100 iterations each)
- Unit tests validate specific examples, boundaries, and error conditions
- The existing CHIP-8 emulator code (`cpu.js`, `memory.js`, `renderer.js`, `input.js`, `main.js`) must not be modified

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "4.1", "4.4", "4.6"] },
    { "id": 2, "tasks": ["2.2", "2.3", "4.2", "4.3", "4.5", "4.7", "4.8"] },
    { "id": 3, "tasks": ["2.4", "4.9", "4.10", "4.11", "4.12", "6.1"] },
    { "id": 4, "tasks": ["6.2", "7.1", "7.2"] },
    { "id": 5, "tasks": ["6.3", "7.3"] },
    { "id": 6, "tasks": ["7.4", "7.5", "9.1"] },
    { "id": 7, "tasks": ["9.2", "10.1"] },
    { "id": 8, "tasks": ["9.3"] }
  ]
}
```
