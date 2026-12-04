# Implementation Plan: Flash Player Analyzer

## Overview

Implement the Flash Player Analyzer. The work is split into five sequential layers: project scaffolding, the Express proxy server, the client-side analyzer logic, UI integration, and Ruffle playback wiring. Tasks 12 to 17 record features added afterwards. Tasks 18 to 28 implement the planned changes of design section 2.12 ("Planned changes vs. current code") that bring the code in line with the current requirements. Tasks 29 and 30 add the Unscannable Frame fallback (Requirement 16). All code is plain JavaScript (ES modules on both client and server, Node.js 18+ and Express 5, no build step). The CHIP-8 emulator this started from has been removed from the repository.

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
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6, 2.7, 14.1–14.4_

  - [x] 2.3 Implement `GET /proxy/swf` endpoint
    - Read `url` from query string
    - Fetch SWF binary with a 30 000 ms `AbortController` timeout
    - Deliver upstream binary response to client (streamed as first built; replaced by buffering in task 18.2); set `Access-Control-Allow-Origin: *` and preserve `Content-Type: application/x-shockwave-flash`
    - On HTTP 4xx/5xx, mirror the upstream status; return `{ error: 'http_error' }` JSON body
    - On timeout, return HTTP 504 with `{ error: 'timeout' }`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 14.6, 14.7, 14.12_

  - [x] 2.4 Write integration tests for proxy endpoints
    - Use `supertest` against a real Express app instance (no live network — mock `fetch` with `jest.spyOn` or `undici` mock)
    - `POST /proxy/html` with valid URL → 200 `{ html: string }`
    - `POST /proxy/html` when upstream returns 404 → `{ error: 'http_error', status: 404, url }`
    - `POST /proxy/html` when upstream delays > 15 s → `{ error: 'timeout', url }`
    - `POST /proxy/html` when body > 10 MB → `{ error: 'too_large', url }`
    - `GET /proxy/swf?url=…` streams binary with correct CORS header
    - `GET /proxy/swf?url=…` when upstream 404s → HTTP 404
    - Tests asserting `fetch_failed` with HTTP 200 and Content-Length-based 413 are updated in task 18.4
    - _Requirements: 2.1–2.4, 2.6, 2.7, 6.1–6.5, 14.1–14.3_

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
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.6, 3.7_

  - [x] 4.9 Write property test for `detectFlash` — Property 5
    - **Property 5: Flash detection covers all four patterns**
    - **Validates: Requirements 3.1, 3.2**
    - Use `fast-check`: generate minimal HTML strings containing at least one of the four detection patterns with a valid `.swf` URL → `detectFlash` returns a non-empty array
    - Minimum 100 iterations

  - [x] 4.10 Write property test for `detectFlash` — Property 6
    - **Property 6: Detection skips elements with no valid SWF attribute**
    - **Validates: Requirements 3.2, 3.6, 3.7**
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
    - _Requirements: 1.1–1.7, 3.1–3.4, 3.6, 3.7_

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
    - Status 0 guard and non-JSON/non-2xx handling are completed in task 19.1
    - _Requirements: 2.3–2.6, 2.8–2.10, 2.12_

  - [x] 6.2 Implement `FlashAnalyzer` class
    - Constructor: initialize `AnalyzerState` (`status: 'idle'`, `items: []`, `selectedIndex: null`, `errorMessage: null`, `currentUrl: null`)
    - `async analyze(url)`: validate → disable controls → set status `'fetching'` → call `fetchHtml` → set status `'parsing'` → call `detectFlash` → build `FlashItem[]` (`absoluteUrl`, `proxyUrl`) → update state to `'done'` → render results
    - `abort()`: cancel in-progress fetch via `AbortController`; reset state to `'idle'`
    - _Requirements: 1.2–1.7, 1.14, 2.1–2.6, 3.1–3.7, 4.1–4.6, 7.1–7.4_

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
    - _Requirements: 1.3–1.7, 4.1, 4.5, 4.6, 7.1–7.3, 7.11_

  - [x] 7.4 Write property test for Flash List rendering — Property 10
    - **Property 10: Flash List rendering preserves order**
    - **Validates: Requirements 4.1, 4.2**
    - Use `fast-check` with jsdom: generate `FlashItem[]` arrays → call `renderResults` → verify `<li>` elements appear in the same order as input items
    - Minimum 100 iterations

  - [x] 7.5 Write property test for no auto-selection — Property 11
    - **Property 11: No auto-selection for multi-item lists**
    - **Validates: Requirements 4.3**
    - Use `fast-check` with jsdom: generate `FlashItem[]` arrays with length > 1 → after `renderResults`, `selectedIndex` remains `null`
    - Covers only the "nothing selected" case. The full precedence property (design Property 11) is added in task 23.3
    - Minimum 100 iterations

- [x] 8. Checkpoint — UI wiring complete
  - Ensure the page renders the analyzer section correctly when opened via `node server.js`. Confirm `#url-input`, `#analyze-btn`, `#status-bar`, `#flash-list`, and `#player-panel` are all present. Ask the user if questions arise.

- [x] 9. Ruffle playback integration
  - [x] 9.1 Implement lazy Ruffle CDN script injection
    - In `analyzer.js`, add a module-level `ruffleReady` flag (initially `false`) and `ruffleLoadPromise` (initially `null`)
    - `loadRuffle()`: if `ruffleReady` return resolved promise; if `ruffleLoadPromise` return it; else inject `<script src="https://unpkg.com/@ruffle-rs/ruffle">`, resolve on `load`, reject on `error` (set Status Bar to "Flash runtime unavailable. Playback blocked."), cache the promise in `ruffleLoadPromise`
    - Set `ruffleReady = true` only in the script `load` handler; it stays `false` on `error` and while loading (playback gate)
    - The load-error message is routed through `_renderStatus` in task 20.4
    - _Requirements: 5.2, 5.5, 5.8, 5.14–5.16_

  - [x] 9.2 Implement SWF selection and player lifecycle
    - In the `<li>` click listener: call `loadRuffle()` → clear `#player-panel` (`innerHTML = ''`) → create Ruffle player via `window.RufflePlayer.newest().createPlayer()` → set `style.width = '550px'; style.height = '400px'` → append to `#player-panel` → call `player.load(proxyUrl)` → on rejection update Status Bar with `"Failed to load SWF: <swfUrl>"`
    - Block playback while `ruffleReady` is `false`: create no player and call no `player.load()` until `loadRuffle()` resolves; on rejection leave the Player_Panel empty
    - Auto-select when Flash List has exactly one item (call the same selection logic from `analyze()` after rendering)
    - _Requirements: 5.1, 5.3, 5.4, 5.5, 5.6, 4.4_

  - [x] 9.3 Write unit tests for Ruffle lifecycle (smoke tests)
    - Ruffle `<script>` tag absent in DOM before first SWF selection
    - Ruffle `<script>` tag present after first SWF selection
    - `#player-panel` contains exactly one Ruffle player element after selection
    - `#player-panel` is cleared and recreated when a second SWF is selected
    - No player is created and `player.load()` is not called before the script `load` event fires (loading phase)
    - After a script `error` event, no player is created, `ruffleReady` stays `false`, and the Status Bar shows the runtime-unavailable message
    - _Requirements: 5.2, 5.5, 5.6, 5.8_

- [x] 10. Global error handling
  - [x] 10.1 Add `window.onerror` handler in `analyzer.js`
    - On any unhandled JS exception during analysis, display `"Unexpected error during analysis of <url>"` in Status Bar and reset `AnalyzerState` to `idle`
    - Re-enable `#url-input` and `#analyze-btn` within 100 ms
    - _Requirements: 1.5, 7.3, 7.8_

- [x] 11. Final checkpoint — all tests pass
  - Ensure all unit tests, property tests, and integration tests pass. Verify `npm test` exits with code 0. Ask the user if questions arise.
- [x] 12. SSRF protection (`ssrf.js`)
  - [x] 12.1 Implement `isBlockedIp` and `assertPublicUrl` (private, loopback, link-local, multicast, reserved; IPv4, IPv6, IPv4-mapped)
  - [x] 12.2 Implement `createSafeFetch` with manual redirects (max 5), validation of every hop, and IP pinning through a custom `lookup`
  - [x] 12.3 Route both proxy endpoints through the guard; add `ALLOW_PRIVATE_HOSTS` and `app.locals.safeFetch` / `allowPrivateHosts` overrides
  - [x] 12.4 Return `blocked` errors (200 for HTML, 403 for SWF); make the proxy timeouts cover the whole download; add the 50 MB SWF cap (413, reworked to count downloaded bytes only in task 18.2)
  - [x] 12.5 Tests: `ssrf.test.js`, `proxy.integration.test.js`
  - _Requirements: 8.1–8.8, 8.10, 8.12, 2.7, 6.5, 14.4, 14.8_
- [x] 13. Extended Flash detection
  - [x] 13.1 `detectFlashItems` with `flashvars` and `base`, extra Flash MIME type, `.swf?query` URLs
  - [x] 13.2 Script, JSON, nested-markup, and AwayFL extraction; unsafe-scheme and Ruffle-runtime filtering (AwayFL GAME entries are ordered first instead of filtering the others in task 25.1)
  - [x] 13.3 `pageUsesRuffle` and the matching status text
  - [x] 13.4 `finalUrl` from the proxy as the base URL; pass `flashvars` and `base` to Ruffle
  - [x] 13.5 Tests: `detectFlash.*`, `flashvars`, `finalUrlBase`
  - _Requirements: 2.8, 9.1–9.11, 9.13–9.15_
- [x] 14. Frame scanning
  - [x] 14.1 `findFrames`, `extractScriptFrameUrls`, `extractIndirectFrameUrls`, `findFrameUrls`
  - [x] 14.2 `scanFrames` with limits (5 frames, depth 5, 3 concurrent, 20 s), abort support, `isAdUrl`, `mergeFlashItems` (srcdoc caps, slot rule, and abort discard are completed in tasks 24.1–24.3)
  - [x] 14.3 Tests: `frameDiscovery.*`, `iframeScan`
  - _Requirements: 10.1–10.7, 10.12–10.15, 7.9, 7.10_
- [x] 15. WebGL detection and playback
  - [x] 15.1 `detectWebGL` and `webglBadge`; list WebGL items with engine badges
  - [x] 15.2 Sandboxed iframe playback; select Flash first when exactly one Flash item and WebGL items are found (extended to one or more Flash items in task 23.2)
  - [x] 15.3 Tests: `detectWebGL.*`, `webglPlayback`, `autoSelectRuffleFirst`, `foundFlashToggle`
  - _Requirements: 11.1–11.3, 11.5–11.11, 7.5_
- [x] 16. History
  - [x] 16.1 `HistoryStore` on chunked cookies with memory fallback (the 2-chunk cap and entry dropping are replaced in task 27.1; the legacy cleanup is removed in task 27.2)
  - [x] 16.2 History panel (re-analyze, clear all); remember and resume the last selected SWF
  - [x] 16.3 Tests: `history`, `cookieHeader`
  - _Requirements: 12.1–12.5, 12.13–12.15, 4.7, 4.8_
- [x] 17. Fullscreen, Ruffle hardening, and layout
  - [x] 17.1 Fullscreen button with standard and `webkit` APIs (hiding the button by API support is removed in task 26.1)
  - [x] 17.2 Pin Ruffle to 0.8.0 with an SRI hash; fill the panel and follow the SWF aspect ratio
  - [x] 17.3 Tests: `fullscreen`, `ruffleLifecycle`, `globalError`
  - _Requirements: 13.2, 13.3, 13.7, 13.8, 5.2, 5.3, 5.14–5.17_
- [x] 18. Proxy contract changes (`server.js`, `ssrf.js`)
  - [x] 18.1 Return HTTP 502 for `fetch_failed` on `POST /proxy/html`
    - In `server.js`, change the `fetch_failed` branch (currently `res.status(200)`) to `res.status(502).json({ error: 'fetch_failed', url })`
    - Leave `http_error`, `blocked`, and `timeout` at HTTP 200, and `missing_url` and `too_large` at HTTP 400
    - _Requirements: 8.9, 14.4, 14.11_

  - [x] 18.2 Buffer `GET /proxy/swf` bodies before sending headers
    - In `server.js`, replace the `pipeline(... byteLimit ...)` path: read the upstream body into memory, counting actual bytes
    - When the count passes 50 MB, abort the upstream download and respond `413 { error: 'too_large' }` before any SWF header is sent
    - Remove the upstream `Content-Length` check and the `byteLimit` transform. The 413 decision uses downloaded bytes only
    - After the body completes within the limit, send `Access-Control-Allow-Origin: *`, `Content-Type: application/x-shockwave-flash`, and `Content-Length` set to the buffered size
    - Keep the `res.on('close')` abort so a client disconnect during buffering cancels the upstream request and clears the 30 s timer
    - Make the 50 MB limit injectable (for example `app.locals.maxSwfBytes`) so tests can use small bodies
    - _Requirements: 6.1–6.3, 6.5–6.8, 14.5, 14.9, 14.10_

  - [x] 18.3 Verify the 6th-redirect failure mapping in `ssrf.js` and `server.js`
    - Read `createSafeFetch`: the loop follows 5 redirects and throws a plain `Error('too many redirects')` on the 6th, which is not a `BlockedError`. Change code only if a check shows otherwise
    - Confirm both endpoints map a non-`BlockedError` failure to 502 `fetch_failed` and not to `blocked`
    - Confirm an unparseable `Location` throws `BlockedError`, and that a missing `Location` on a 3xx keeps returning the 3xx response (not covered by the requirements; leave unchanged)
    - _Requirements: 8.9, 8.10, 8.11, 8.12, 14.11, 14.13_

  - [x] 18.4 Update and extend `tests/proxy.integration.test.js`
    - Update the test `returns fetch_failed payload on network error`: expect HTTP 502 (not 200) with `{ error: 'fetch_failed', url }`
    - Update the test `rejects a SWF whose declared size exceeds the 50 MB cap with 413`: a declared `Content-Length` alone must no longer cause 413 (old behavior removed)
    - Add: over-limit body with no `Content-Length` → 413 `too_large` and no SWF headers
    - Add: small body with a huge declared `Content-Length` → 200 with the full body
    - Add: `Content-Length` of the 200 response equals the buffered body size
    - Add: a 6th redirect gives 502 `fetch_failed` on both endpoints, and exactly 5 redirects succeed (inject `app.locals.safeFetch`)
    - Add: client disconnect during buffering aborts the upstream request
    - Update the existing `streams the SWF` test name and assertions if they assume streaming
    - _Requirements: 6.6–6.8, 8.9, 8.11, 14.5, 14.9–14.11, 14.13_

  - [x] 18.5 Write property test for `fetch_failed` mapping — Property 14
    - **Property 14: fetch_failed maps to HTTP 502 on both endpoints**
    - **Validates: Requirements 8.9, 14.11, 14.13**
    - New file `tests/proxy.property14.test.js`. Use fast-check to generate non-block, non-timeout upstream failures (network errors, 6th redirect) through the injected `app.locals.safeFetch`
    - Minimum 100 iterations

  - [x] 18.6 Write property test for SWF 413 from downloaded bytes — Property 16
    - **Property 16: SWF 413 depends only on downloaded bytes**
    - **Validates: Requirements 6.6, 6.7, 6.8, 14.5, 14.10**
    - New file `tests/proxy.property16.test.js`. Generate body size B and declared `Content-Length` (absent, smaller, equal, larger) with the injected low limit; expect 413 with no SWF headers when B exceeds the limit, otherwise 200 with `Content-Length` equal to B
    - Minimum 100 iterations

  - [x] 18.7 Write redirect-limit tests — Property 15
    - **Property 15: Redirect limit**
    - **Validates: Requirements 8.9, 8.10, 8.11, 8.12**
    - New file `tests/ssrf.property15.test.js`: for N redirects, N ≤ 5 returns the final response and N ≥ 6 rejects with an error that is not a `BlockedError`; an unparseable `Location` rejects with `BlockedError`
    - Update `tests/ssrf.test.js` test `follows public redirects and stops after 5 hops` so it covers exactly 5 hops followed and the 6th failing
    - Minimum 100 iterations for the property

- [x] 19. `fetchHtml` response handling (`analyzer.js`)
  - [x] 19.1 Complete the `fetchHtml` error mapping
    - Add the `status >= 100` guard: `http_error` with a missing or `0` status maps to `Failed to fetch <url>`, never `HTTP 0 from <url>`
    - Always try to parse the body as JSON for any HTTP status; read `error` from non-2xx JSON bodies (including 502 `fetch_failed`)
    - Non-JSON body (empty, HTML, network failure) → `Failed to fetch <url>`; `blocked` and unknown codes → `Failed to fetch <url>`
    - Keep `AbortError` re-thrown; `<url>` is `data.url` when present, else the submitted URL
    - _Requirements: 2.5, 2.9, 2.10, 2.11, 2.12_

  - [x] 19.2 Write tests for `fetchHtml` — Property 13
    - **Property 13: Error payloads map to the specified message**
    - **Validates: Requirements 2.5, 2.9, 2.10, 2.11**
    - New file `tests/fetchHtml.property13.test.js` using fast-check over HTTP statuses, JSON bodies with `error` and optional `status`, and non-JSON bodies. Minimum 100 iterations
    - Update `tests/fetchHtml.test.js`: add 502 `fetch_failed` JSON, non-2xx non-JSON body, and `http_error` with status 0 cases
    - _Requirements: 2.5, 2.9–2.11_

- [x] 20. Status_Bar rules (`analyzer.js`, `index.html`)
  - [x] 20.1 Rework `_renderStatus` as the single message writer
    - Remove the `{ hide }` option and the `{ hide: items.length > 0 }` argument in `analyze()`. The bar is hidden only while it has no message
    - Keep state `{ message, control, timerId }`. A new message replaces the text, removes any previous control, clears any pending timer, and shows the bar
    - Support `{ control }` (an element appended to the bar) and an internal way to clear the bar and hide it
    - Route every writer through it (validation, `Analyzing…`, `Scanning frame…`, results, `Failed to load SWF`, WebGL embed errors, `Fullscreen unavailable.`, global-error message)
    - _Requirements: 7.2, 7.11, 7.12, 7.14, 4.12, 1.14_

  - [x] 20.2 Show `Analysis aborted.` for 5 seconds on abort
    - In `abort()`: replace the current message with `Analysis aborted.`, start a 5 s timer, and on expiry clear and hide the bar
    - A Replaced_Analysis (a newer `analyze()` aborting the previous controller) shows no such message
    - Other returns to `idle` (for example `handleGlobalError`) keep the current message
    - _Requirements: 7.8, 7.13, 7.14_

  - [x] 20.3 Pin the Status_Bar with sticky CSS
    - In `index.html`, style `#status-bar` with `position: sticky; top: 0` and a stacking order above the page content
    - Verify no ancestor sets an `overflow` value that disables sticky positioning
    - _Requirements: 7.4_

  - [x] 20.4 Send the Ruffle load error through `_renderStatus`
    - In `loadRuffle`, replace the direct `bar.textContent = RUFFLE_UNAVAILABLE_MESSAGE` write with a call to the analyzer's `_renderStatus` (for example a module-level status sink that `FlashAnalyzer` registers, or an `onError` callback)
    - Keep the failed tag removal and cache reset
    - _Requirements: 5.8, 7.12_

  - [x] 20.5 Write Status_Bar tests — Property 17
    - **Property 17: Status_Bar shows one message and hides only when empty**
    - **Validates: Requirements 5.19, 5.20, 7.12, 7.13, 7.14**
    - New file `tests/statusBar.property17.test.js` with fast-check and Jest fake timers: sequences of messages, timer expiries, and retry outcomes (the retry part may use a stub control until task 21.1)
    - New file `tests/statusBar.test.js`: replacement cancels the pending timer, `Analysis aborted.` removed after 5 s, bar hidden before the first message and after removal
    - Update `tests/foundFlashToggle.test.js` test `status bar shows while searching and hides once items are found`: the found-count message must now stay visible after success
    - Update `tests/ruffleLifecycle.test.js` for the load-error message through `_renderStatus`, and assert the pinned version in the URL, the `integrity` attribute, and `crossorigin="anonymous"`
    - _Requirements: 5.8, 5.14–5.17, 7.2, 7.12–7.14_

- [x] 21. Audio-blocked message and retry (`analyzer.js`)
  - [x] 21.1 Implement the audio-blocked message, retry control, and 10 s timer
    - First check how Ruffle 0.8.0 exposes audio-context state (design assumption in "Open questions"). If no usable hook exists, stop and ask before inventing a signal
    - When permission is granted but the autoplay policy blocks output, call `_renderStatus('Audio is blocked by the browser.', { control: retryButton })` and start a 10 s timer
    - Retry button: re-initiate the audio of the Loaded_Item. On success remove message and control and hide the bar. On failure redisplay both and restart the timer after cancelling the old one
    - Denied permission shows no message and the SWF keeps playing muted
    - _Requirements: 5.12, 5.13, 5.18, 5.19, 5.20, 7.12_

  - [x] 21.2 Write audio-blocked tests
    - New file `tests/audioBlocked.test.js` with Jest fake timers and a stub player: message and button shown, 10 s removal, a replacing message cancels the timer and removes the button, retry success hides the bar, retry failure redisplays and restarts the timer with only one timer pending, denied permission shows nothing
    - _Requirements: 5.12, 5.13, 5.18–5.20_

- [x] 22. Controls and input clearing (`analyzer.js`)
  - [x] 22.1 Clear the URL input on every Terminal_Event; keep it on validation rejection
    - Clear `#url-input` text and enable both controls together within 100 ms on success, failure (`_fail` from an analysis), abort, and `handleGlobalError`
    - Split validation rejection from `_fail`: show the message, keep the text, keep both controls enabled, start no fetch, and cause no Terminal_Event
    - _Requirements: 1.3, 1.5, 1.6, 1.7, 1.8, 1.10, 1.12, 1.13_

  - [x] 22.2 Handle a Replaced_Analysis without a Terminal_Event
    - When a newer `analyze()` supersedes a running one (for example `loadFromHistory` while analyzing), the older run must not enable the controls, clear the text, or change state
    - Controls stay disabled and the text unchanged until the newest analysis reaches its Terminal_Event. Check that the `stale()` guard covers the failure and `finally` paths
    - Make sure `_setControlsDisabled` changes `#url-input` and `#analyze-btn` in one synchronous block
    - _Requirements: 1.4, 1.9, 1.11, 1.14_

  - [x] 22.3 Write controls tests — Property 18
    - **Property 18: Controls change state together**
    - **Validates: Requirements 1.4, 1.5, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13**
    - New file `tests/controls.property18.test.js` with fast-check over submissions and outcomes (success, failure, abort, replaced analysis, validation rejection); minimum 100 iterations
    - New file `tests/controls.test.js` with example cases for each Terminal_Event path and for Replaced_Analysis
    - Review `tests/globalError.test.js` and `tests/FlashAnalyzer.test.js` for assertions about input text after a failure
    - _Requirements: 1.4–1.13_

- [x] 23. Selection and Loaded_Item (`analyzer.js`)
  - [x] 23.1 Skip playback when the selected Item is the Loaded_Item
    - Add `isSameItem(a, b)` (same `kind` and same URL, case-insensitive) and store the Loaded_Item when a load starts
    - `playItem` returns without destroying, recreating, or reloading the player for the Loaded_Item, for user selection and for automatic selection
    - A different Item still removes the old player and creates a new one. Reset the Loaded_Item when the player is destroyed or a load fails
    - _Requirements: 5.6, 5.9, 5.10, 5.11_

  - [x] 23.2 Implement the auto-select precedence
    - After results are applied, select in this order: the Item matching the Remembered_URL; the first Flash_Item when the list holds at least one Flash_Item and at least one WebGL_Item; the only Item when the list has exactly one; otherwise none and keep the placeholder `Select a Flash item to play it here`
    - Replace the current `flashItems.length === 1 && webglItems.length > 0` condition (one Flash item only) with the "one or more Flash_Items" rule
    - A Remembered_URL that matches no Item selects nothing by itself, and the rest of the precedence still applies
    - _Requirements: 4.3, 4.4, 4.8, 4.10, 11.4, 12.12_

  - [x] 23.3 Write selection tests — Properties 11 and 19
    - **Property 11: Auto-selection follows the precedence**
    - **Validates: Requirements 4.3, 4.4, 4.8, 4.10, 11.4, 12.12**
    - Extend or replace `tests/FlashAnalyzer.property11.test.js` with the full precedence property; minimum 100 iterations
    - **Property 19: Re-selecting the Loaded_Item keeps the player**
    - **Validates: Requirements 5.6, 5.9, 5.10, 5.11**
    - New file `tests/playItem.property19.test.js`: same kind and URL differing only in case keeps the same player instance; any different Item replaces it
    - Update `tests/autoSelectRuffleFirst.test.js` to cover two or more Flash_Items together with WebGL_Items, and the Remembered_URL override
    - _Requirements: 4.10, 5.6, 5.9–5.11, 11.4_

- [x] 24. Frame scanning limits (`analyzer.js`)
  - [x] 24.1 Add `srcdoc` caps and nested `srcdoc` scanning
    - Export `MAX_SRCDOC_PER_PAGE = 5` and `MAX_SRCDOC_DEPTH = 3`
    - Scan at most 5 `srcdoc` documents per document and nested `srcdoc` documents up to depth 3, counted separately from the child-Frame limit and the Frame depth
    - Skip excess `srcdoc` documents silently. Scan `srcdoc` text directly, without a fetch
    - A fetched child Frame found inside a `srcdoc` counts against the frame limits of the containing document (design judgement call)
    - _Requirements: 10.2, 10.10, 10.11, 10.16_

  - [x] 24.2 Check and fix the Frame slot rule
    - Filter ad URLs and already-scanned URLs (case-insensitive, fragment ignored) before counting, then scan the first 5 survivors per document. A page with 5 ads and 5 real Frames scans all 5 real Frames
    - Verify `findFrames` and `scanFrames` both apply this rule and the depth limit of 5 without `srcdoc` nesting
    - _Requirements: 10.3, 10.9, 10.12, 10.13_

  - [x] 24.3 Discard Frame-derived Items on abort
    - Check what `scanFrames` returns when the signal aborts mid-scan; make it stop scanning and return no Frame-derived Items, so only page-level Items remain
    - Confirm `analyze()` shows no partial results after an abort
    - _Requirements: 10.5, 10.8_

  - [x] 24.4 Write Frame limit tests — Property 20
    - **Property 20: Frame and srcdoc limits**
    - **Validates: Requirements 10.3, 10.9, 10.10, 10.11, 10.12, 10.13, 10.16**
    - New file `tests/frameDiscovery.property20.test.js` with fast-check document trees (ads, duplicates, child Frames, nested `srcdoc`); minimum 100 iterations
    - Extend `tests/iframeScan.test.js` with an abort-mid-scan case and the 5-ads-plus-5-frames case
    - _Requirements: 10.3, 10.8–10.16_

- [x] 25. AwayFL GAME ordering (`analyzer.js`)
  - [x] 25.1 Order AwayFL GAME entries first instead of filtering
    - In `detectFlashItems` and `extractSwfUrlsFromScript`, replace `awayGames.length ? awayGames : awayOthers` and `aw.games.length ? aw.games : aw.others` with games followed by others, keeping discovery order within each group
    - Keep the `fonts.swf` exclusion
    - Update tests in `tests/detectFlash.awayfl.test.js` that expect the non-GAME entries to be dropped
    - _Requirements: 9.11, 9.12_

  - [x] 25.2 Write property test for Ruffle detection and GAME ordering — Property 22
    - **Property 22: Ruffle detection by any signal, and GAME ordering**
    - **Validates: Requirements 9.6, 9.12**
    - New file `tests/detectFlash.property22.test.js`; minimum 100 iterations
    - _Requirements: 9.6, 9.12_

- [x] 26. Fullscreen behavior (`analyzer.js`, `index.html`)
  - [x] 26.1 Keep the Fullscreen_Button visible and report failures
    - `_updateFullscreenUI`: never hide the button or disable it by API support; disable it only while the Player_Panel has no Player. Remove any `hidden` handling by support in `index.html`
    - `toggleFullscreen`: drop the early return when `isFullscreenSupported()` is false. Pick the standard or `webkit` API at request time. When neither exists, or the request throws or rejects, show `Fullscreen unavailable.` through `_renderStatus`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.9_

  - [x] 26.2 Write fullscreen tests
    - Update `tests/fullscreen.test.js` test `hidden and disabled when fullscreen is not enabled`: the button is now visible and disabled only without a Player
    - Add: no API → `Fullscreen unavailable.`; rejected request → same message; API chosen at request time; label and `aria-pressed` follow both `fullscreenchange` and `webkitfullscreenchange`
    - _Requirements: 13.1, 13.4–13.9_

- [x] 27. History changes (`analyzer.js`, `index.html`)
  - [x] 27.1 Remove the hard chunk cap
    - Treat `HISTORY_CHUNK_MAX` (2 chunks of 3000 characters) as a preferred budget. When over it, shorten the title first (titles stay at most 60 characters), then write as many extra chunks (`fpa_h2`, `fpa_h3`, …) as needed. Drop entries only above the 20-entry cap
    - `load()` reads `fpa_hn` and joins `fpa_h0` through the last chunk for any count of 1 or more
    - When a save uses fewer chunks than before, expire the surplus cookies with `max-age=0`
    - Verify cookies keep `SameSite=Lax`, one-year `max-age`, and `Secure` on https
    - _Requirements: 12.2, 12.7–12.11, 12.13, 12.14_

  - [x] 27.2 Remove `cleanupLegacyStorage`
    - Delete `cleanupLegacyStorage` and `LEGACY_LAST_PAGE_COOKIE` from `analyzer.js`
    - Remove the import and the call in the module script of `index.html`
    - Remove the `cleanupLegacyStorage` import and its `describe` block from `tests/history.test.js`
    - _Requirements: 12.15 (12.6 is removed)_

  - [x] 27.3 Update and extend History tests — Property 21
    - **Property 21: History keeps every entry up to 20**
    - **Validates: Requirements 12.2, 12.7, 12.8, 12.9, 12.10, 12.11, 12.14**
    - New file `tests/history.property21.test.js` with fast-check entry lists (long URLs and titles); minimum 100 iterations
    - Rewrite `tests/history.test.js` test `over the chunk budget drops the oldest entries until it fits`: nothing is dropped; more chunks are written
    - Add: reading with 3 or more chunks, expiring surplus chunks after a smaller save, and the cookie attributes
    - Review `tests/cookieHeader.test.js`: it uses `HISTORY_CHUNK_MAX` and `HISTORY_CHUNK_SIZE` for the header size check and stays valid for the preferred budget
    - _Requirements: 12.2, 12.7–12.11, 12.13, 12.14_

- [x] 28. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 29. Unscannable Frame fallback (`analyzer.js`)
  - [x] 29.1 Add `code` and `status` to `fetchHtml` failure results
    - In `fetchHtml`, return `{ ok: false, message, code, status }` for every failure. `code` is the payload Error_Code when it is one of the six known codes, otherwise `fetch_failed` (non-JSON body, network failure, unknown code). `status` is the `http_error` payload status (missing becomes `0`), and `0` for other codes
    - Leave every `message` text unchanged. `AbortError` is still re-thrown
    - Extend `tests/fetchHtml.test.js` with one case per Error_Code, a non-JSON body, a network failure, and `http_error` with status 0, and assert the messages are unchanged. Re-run `tests/fetchHtml.property13.test.js` unchanged
    - _Requirements: 16.1, 2.5, 2.9, 2.10, 2.11_

  - [x] 29.2 Return Fallback_Items from `scanFrames` and merge them in `analyze()`
    - Export `FALLBACK_HTTP_STATUSES` (401, 403, 429, 503) and a pure `isFallbackFailure(code, status)`
    - In the frame job of `scanFrames`, record `{ url: job.url, slot: job.slot }` when `fetchFn` returns `ok: false` and `isFallbackFailure` is true. Record nothing for `blocked`, `missing_url`, other `http_error` statuses, a loaded Frame with no Items, an `AbortError` from the 20 s budget, or an outer abort. Return `fallbackItems` next to `items` and `webglItems`, and `fallbackItems: []` from `abortedScanResult()`
    - Add `buildFallbackItems` (shape `{ absoluteUrl, proxyUrl: '', kind: 'webgl', engine: 'frame', label: 'Embedded page (could not be scanned)' }`, deduplicated with the `stripHash` and lower-case key)
    - In `analyze()`, append Fallback_Items after all Flash and WebGL Items, skipping any URL that matches an existing Item or an earlier Fallback_Item. Keep the 5-frame, depth 5, and 20 s limits, and do not let a failed Frame run `discover` or take another slot. Confirm the found-count, WebGL count, and `(including <k> from embedded frames)` count include Fallback_Items, and that Fallback_Items alone give the found-count message
    - _Requirements: 16.2–16.9, 16.12–16.18, 10.3, 10.6, 10.8, 10.9, 10.12–10.15, 7.2, 7.5, 7.10, 7.11_

  - [x] 29.3 Render the `Frame` badge and label for engine `frame`
    - Add `frame: 'Frame'` to `WEBGL_BADGES` and `frame: 'Embedded page (could not be scanned)'` to `WEBGL_LABELS`, so `webglBadge('frame')` returns `Frame` and the Flash_List line reads `[Frame] <url>` with the label
    - Check that `_playWebgl` plays an Item with `engine: 'frame'` with the existing sandbox rules (http(s) only, no `allow-top-navigation`, `allow-same-origin` only for other origins) and make no change to those rules
    - _Requirements: 16.10, 16.11, 11.2, 11.3, 11.6, 11.8, 11.11_

  - [x] 29.4 Write example tests for the fallback in `tests/frameFallback.test.js`
    - Allowed failures (401, 403, 429, 503, `timeout`, `fetch_failed`, `too_large`) give one Fallback_Item each. Not allowed: `blocked`, 404, 410, 500, status 0, an ad Frame URL (fetch never called), a loaded Frame with no Items, a scan aborted mid-scan (all Frame-derived Items discarded), and a Frame cancelled by a tiny `budgetMs`
    - Item shape and URL as requested (no `finalUrl`). Dedup among Fallback_Items (case and fragment) and against Flash and WebGL Items. Ordering after all Flash and WebGL Items. Five failing Frames use five slots and no sixth is fetched
    - Happy Wheels chain: page with Frame `/happy-wheels.embed` (loads OK and holds a Frame `https://games-online.io/game/HappyWheels/`), inner fetch returns `{ ok: false, code: 'http_error', status: 403 }`, result is exactly one Fallback_Item for the inner URL, and the Status_Bar shows the found-count message with `(0 Flash, 1 WebGL)` and `(including 1 from embedded frames)`
    - Selection: a Fallback_Item with a Flash_Item selects the Flash_Item; a Fallback_Item alone is selected automatically. Rendering: Flash_List text `[Frame] <url>`, and the iframe sandbox for a Fallback_Item has no `allow-top-navigation`
    - _Requirements: 16.2–16.18, 7.2, 7.5, 7.10, 11.2, 11.11_

  - [x] 29.5 Write property test for the fallback — Property 23
    - **Property 23: Unscannable Frame fallback**
    - **Validates: Requirements 16.2, 16.3, 16.7, 16.8, 16.13, 16.14, 16.15, 16.16**
    - New file `tests/frameFallback.property23.test.js` with fast-check: generate a set of Frames (including duplicates that differ in case or fragment, and URLs equal to other Items), a failure per Frame (`http_error` with status 0 to 599, `timeout`, `fetch_failed`, `too_large`, `blocked`, `missing_url`), and an abort flag. Assert a Fallback_Item exists for a Frame if and only if the scan was not aborted and the failure is allowed, that Fallback_Items have no duplicate URL and repeat no other Item, that they come after all Flash and WebGL Items, and that no more than 5 Frames per document are fetched. Minimum 100 iterations; tag `Feature: flash-player-analyzer, Property 23: Unscannable Frame fallback`
    - _Requirements: 16.2, 16.3, 16.7, 16.8, 16.13–16.16_

- [x] 30. Final checkpoint - Ensure all tests pass
  - Run the full suite (`npm test`) and make sure all tests pass, ask the user if questions arise.

- [x] 31. Reload the Loaded_Item on automatic selection (`analyzer.js`)
  - [x] 31.1 Implement the forced reload in `analyzer.js`
    - Add a `force` option to `playItem(item, { force })`: when `force` is true, skip the `isSameItem(this._loadedItem, item)` early return and destroy the current Ruffle player or iframe before loading the Item again, for Flash and for WebGL and Fallback Items. Keep the no-op for the user selecting the Loaded_Item (click, Enter, Space)
    - Pass `force: true` only from `analyze()`'s auto-select at the end of a successful analysis (4.4, 4.8, 11.4, 12.12), through `selectItem(index, { force: true })` or a dedicated path. Keep the `onSelect` contract and Remembered_URL recording working
    - A failed, aborted, or Replaced_Analysis never reaches the auto-select and leaves the Player_Panel untouched. The `playId` guard still ignores results from older selections
    - _Requirements: 5.9, 5.10, 5.11, 4.4, 4.8, 11.4, 12.12, 16.10_
  - [x] 31.2 Update and add example tests for the reload behavior
    - Search `tests/` for Loaded_Item, `playItem.property19`, and autoSelect (for example `tests/autoSelectRuffleFirst.test.js`) and update the tests that assert the old 5.11 behavior (auto-select of the Loaded_Item is a no-op)
    - Add example tests: re-analyzing the same URL with a Flash Item replaces the Ruffle player; re-analyzing the same URL with a WebGL or Fallback_Item (for example the Happy Wheels sandboxed iframe Fallback_Item) removes the old iframe and creates a new one; a Remembered_URL resume that picks the Loaded_Item reloads it; a click or keyboard selection of the Loaded_Item keeps the same instance; a failed, aborted, or Replaced_Analysis leaves the player or iframe in place
    - _Requirements: 5.9, 5.10, 5.11, 12.12, 16.10_
  - [x] 31.3 Update the property test for Property 19
    - **Property 19: User re-selection keeps the player, auto-select reloads it**
    - **Validates: Requirements 5.6, 5.9, 5.10, 5.11**
    - Update `tests/playItem.property19.test.js`: user selection of an Item with the same kind and a URL equal case-insensitively keeps the same instance; a different Item replaces it; after a successful analysis whose auto-selected Item equals the Loaded_Item (Flash, WebGL, or Fallback), exactly one new instance exists and the old one is removed. Minimum 100 iterations; tag `Feature: flash-player-analyzer, Property 19: User re-selection keeps the player, auto-select reloads it`
    - _Requirements: 5.6, 5.9, 5.10, 5.11_
- [x] 32. Final checkpoint - Ensure all tests pass
  - Run the full suite (`npm test`) and make sure all tests pass, ask the user if questions arise.
## Notes

- All tests in this plan are required. No task is marked optional with `*`; if one is later marked optional, the `*` goes after the checkbox of a sub-task only
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation at each layer
- Property tests validate universal correctness properties (fast-check, min 100 iterations each). Tasks 18 to 27 use the property numbers of design.md (11 and 13 to 22), and task 29 uses Property 23, and task 31 amends Property 19
- Unit tests validate specific examples, boundaries, and error conditions
- The CHIP-8 emulator files (`cpu.js`, `memory.js`, `renderer.js`, `input.js`, `main.js`) were deleted. Task 7.1's "do not modify existing emulator HTML" no longer applies.
- Tasks 1 to 17 were done when the suite last passed (37 suites, 314 tests). Tasks 18 to 28 are not started, and tasks 29 and 30 (Requirement 16) are added after them. Tests that assert the old behavior (HTTP 200 `fetch_failed`, Content-Length-based 413, the 2-chunk cap and entry dropping, hiding the Status_Bar after success, hiding the fullscreen button by API support, dropping non-GAME AwayFL entries, `cleanupLegacyStorage`) will fail until the matching task updates them
- Design Properties 8 and 9 (proxy mirrors upstream error status) have no dedicated test file in this plan because the behavior is already implemented and no planned change touches it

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
    { "id": 8, "tasks": ["9.3"] },
    { "id": 9, "tasks": ["18.1", "18.3", "19.1"] },
    { "id": 10, "tasks": ["18.2", "18.7", "19.2", "20.1"] },
    { "id": 11, "tasks": ["18.4", "18.5", "18.6", "20.2", "20.3"] },
    { "id": 12, "tasks": ["20.4"] },
    { "id": 13, "tasks": ["20.5", "21.1"] },
    { "id": 14, "tasks": ["21.2", "22.1"] },
    { "id": 15, "tasks": ["22.2"] },
    { "id": 16, "tasks": ["22.3", "23.1"] },
    { "id": 17, "tasks": ["23.2"] },
    { "id": 18, "tasks": ["23.3", "24.1"] },
    { "id": 19, "tasks": ["24.2"] },
    { "id": 20, "tasks": ["24.3"] },
    { "id": 21, "tasks": ["24.4", "25.1"] },
    { "id": 22, "tasks": ["25.2", "26.1"] },
    { "id": 23, "tasks": ["26.2", "27.1"] },
    { "id": 24, "tasks": ["27.2"] },
    { "id": 25, "tasks": ["27.3"] },
    { "id": 26, "tasks": ["28"] },
    { "id": 27, "tasks": ["29.1"] },
    { "id": 28, "tasks": ["29.2"] },
    { "id": 29, "tasks": ["29.3"] },
    { "id": 30, "tasks": ["29.4", "29.5"] },
    { "id": 31, "tasks": ["30"] },
    { "id": 32, "tasks": ["31.1"] },
    { "id": 33, "tasks": ["31.2", "31.3"] },
    { "id": 34, "tasks": ["32"] }
  ]
}
```
