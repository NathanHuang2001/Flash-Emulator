# Design Document

## Overview

The Flash Player Analyzer is a web app. The user types a website URL into a new input panel; a lightweight Node.js proxy server fetches the remote page HTML server-side (bypassing CORS), the client-side Analyzer scans the returned HTML for Flash (`SWF`) references using four detection patterns, lists every discovered SWF URL in a Flash List panel, and plays the selected content via the [Ruffle](https://ruffle.rs/) WASM runtime loaded from the official `unpkg` CDN.

The project began as an addition to a CHIP-8 emulator. The CHIP-8 files (`cpu.js`, `memory.js`, `renderer.js`, `input.js`, `main.js`) have since been removed, and the repository now contains only the analyzer. The UI is `index.html`, the client logic is the `analyzer.js` ES module, `server.js` (Node.js / Express) serves the static files and the two proxy endpoints, and `ssrf.js` guards every outbound request.

Beyond the original scope, the app now also scans iframes, detects extra Flash embedding styles (JSON, scripts, AwayFL, flashvars), detects and plays WebGL games, keeps a cookie-based history, supports fullscreen, and blocks SSRF. See requirements 8 to 15.

### Planned changes vs. current code

This document describes the **target behavior** from `requirements.md`. Where the code in `server.js`, `ssrf.js`, `analyzer.js`, or `index.html` differs, the text is marked **Planned change** and lists the requirement numbers. Section 2.12 collects all planned changes in one table so it is clear what needs implementing. Text without that marker already matches the code.

### Key Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Proxy runtime | Node.js + Express | Already familiar stack for JS projects; minimal surface area; easy to timeout |
| HTML parsing on client | `DOMParser` (browser built-in) | No extra library; produces a real DOM tree that matches the four detection patterns exactly |
| URL deduplication | Case-insensitive full-URL comparison | Matches requirement 3.4 without needing a heavy URL library |
| Ruffle loading | CDN `<script>` tag injected on first use | No local bundling required; loads once per page session |
| SWF delivery | **Planned change (6.6-6.8, 14.5, 14.10):** proxy buffers the upstream body up to 50 MB before sending any headers, then sends it with CORS headers and a `Content-Length` taken from the buffered size. Current code streams with a `byteLimit` transform. | A 413 can only be sent before headers, and only from real byte counts, so an oversized body never produces a truncated 200 |
| Player lifecycle | Destroy and recreate the Ruffle player when a **different** Item is selected (5.6). A user re-selecting the Loaded_Item is a no-op (5.9, 5.10). An automatic selection at the end of a successful analysis reloads the Loaded_Item (5.11). **Planned change** for both. | Clean state per Item, with no interruption when the user clicks the Item that is already playing |
| Status_Bar | One message at a time; a new message replaces the old one and cancels its timer (7.12). Only `Analysis aborted.` (5 s) and the audio-blocked message (10 s) disappear on their own (7.13, 5.20). **Planned change.** | Predictable feedback; the found-count message stays visible and pinned (7.2, 7.4) |
| Module system | ES modules for client and server (`"type": "module"`), no build step | Same file is imported by the browser and by Jest |
| SSRF defence | `ssrf.js` safe fetch: validate each redirect hop, pin the validated IP to the connection | Stops private-network access and DNS rebinding |
| History storage | Chunked first-party cookies, not `localStorage`; the 20-entry cap is the only entry limit, 2 chunks is a preferred budget (12.2, 12.7-12.9). **Planned change** (current code hard-caps at 2 chunks and drops entries). | Ruffle uses `localStorage` for game saves, and clearing History must not delete them. Risk: more chunks mean a larger `Cookie` header; see 2.6 |
| Ruffle delivery | Pinned CDN version plus SRI hash | A compromised or changed CDN file is rejected |

---

## Architecture

```mermaid
flowchart TD
    subgraph Browser
        UI[UI Layer\nindex.html + analyzer.js]
        Ruffle[Ruffle WASM Runtime\nunpkg CDN]
        UI -- "select SWF" --> Ruffle
        Ruffle -- "fetch SWF binary via" --> ProxySWF
    end

    subgraph Server [Node.js Express Server]
        ProxyHTML[POST /proxy/html]
        ProxySWF[GET /proxy/swf?url=…]
        SSRF[ssrf.js safe fetch]
        ProxyHTML --> SSRF
        ProxySWF --> SSRF
    end

    UI -- "POST /proxy/html" --> ProxyHTML
    SSRF -- "fetch remote HTML / SWF binary\n(validated IP)" --> Internet[(Remote Website)]
```

### Request Flow

1. **User submits URL** → `analyzer.js` validates input, calls `POST /proxy/html`.
2. **HTML proxy** fetches remote page, enforces 15 s timeout and 10 MB cap, returns UTF-8 body.
3. **Analyzer parses HTML** using `DOMParser`, applies the detection patterns, resolves and deduplicates SWF URLs, scans frames through the same proxy, detects WebGL games, and populates the Flash List. Relative URLs resolve against `finalUrl` from the proxy response. Auto-selection then follows the precedence in 2.10.
4. **User selects SWF** → if it is not the Loaded_Item, the Ruffle player is created (once the runtime is confirmed loaded); Ruffle fetches the SWF via `GET /proxy/swf?url=<swfUrl>`.
5. **SWF proxy** (target) buffers the whole upstream body (up to 50 MB, 30 s), then sends it with `Access-Control-Allow-Origin: *`, `Content-Type: application/x-shockwave-flash`, and a `Content-Length` equal to the buffered size.

---

## Components and Interfaces

### 2.1 `server.js` — Express Proxy Server

Serves the static files (`express.static` on the repository root) and exposes two proxy endpoints. `app` is exported for tests, and the server only listens when the file is run directly. `PORT` defaults to 3000.

```
POST /proxy/html
  Body: { url: string }
  Success 200: { html: string, finalUrl?: string }                         (14.1)
  Upstream HTTP error: 200 { error: 'http_error', status, url }            (2.3, 14.4)
  Blocked:             200 { error: 'blocked', url }                       (8.5, 14.4)
  Timeout:             200 { error: 'timeout', url }                       (2.4, 14.4)
  fetch_failed:        502 { error: 'fetch_failed', url }                  (14.11, 8.9)   PLANNED CHANGE (code returns 200)
  Missing url:         400 { error: 'missing_url', url }                   (14.2)
  Over 10 MB:          400 { error: 'too_large', url }                     (2.6, 14.3)

GET /proxy/swf?url=<encoded-absolute-swf-url>
  Success 200: whole body, buffered first (PLANNED CHANGE, see below)       (6.1-6.3, 6.7, 14.5)
               Content-Type: application/x-shockwave-flash
               Access-Control-Allow-Origin: *
               Content-Length: <buffered body size>
  Missing url:    400 { error: 'missing_url' }                              (14.6)
  Upstream error: <upstream status> { error: 'http_error' }                 (6.4, 14.7)
  Over 50 MB of downloaded bytes: 413 { error: 'too_large' }               (6.6, 6.8, 14.10)  PLANNED CHANGE
  Blocked: 403 { error: 'blocked' }                                         (8.5, 14.8)
  Timeout: 504 { error: 'timeout' }                                         (6.5, 14.12)
  Anything else, including a 6th redirect: 502 { error: 'fetch_failed' }    (8.9, 14.13)
```

Limits and handling:
- HTML fetch: `AbortController` with a 15 000 ms signal. The timer is cleared in `finally`, after the body is read, so it covers the whole download (2.7).
- HTML size: chunks are read from the stream; above 10 MB the reader is cancelled and the response is 400 `too_large`.
- HTML error mapping (target): `http_error`, `blocked`, and `timeout` stay HTTP 200 (14.4) so the client keeps one parsing path; `fetch_failed` is HTTP 502 (14.11); `missing_url` and `too_large` are HTTP 400. The client reads the `error` field from non-2xx JSON bodies too (see `fetchHtml` in 2.2).
- SWF fetch: 30 000 ms signal that covers the whole download (6.5). The upstream request is aborted, and the timer released, when the client disconnects (14.9).
- SWF size and delivery (target): after a successful upstream status, the server reads the body into memory, counting the bytes actually received. When the count passes 50 MB it aborts the upstream download and responds 413 `too_large`. Nothing has been sent yet, so the status line is still free (14.10). The upstream `Content-Length` header is **not** used for the 413 decision, whatever its value (6.8). When the body completes within the limit, the server sends the headers and the buffer, with `Content-Length` set to the buffered size, not to the upstream header (14.5).
- Outbound fetches use `proxyFetch`: the SSRF-guarded fetch by default, plain `fetch` only when `ALLOW_PRIVATE_HOSTS=1` or `app.locals.allowPrivateHosts` is set. `app.locals.safeFetch` lets tests inject a fetch.

**Planned changes vs. current code (server.js)**

| Req | Current code | Target |
|---|---|---|
| 14.11, 8.9 | `/proxy/html` returns HTTP 200 for `fetch_failed` | HTTP 502 `{ error: 'fetch_failed', url }` |
| 6.7, 14.5 | `/proxy/swf` pipes the upstream body through `byteLimit` and sets headers before the body is complete | Buffer up to 50 MB first, then send headers and body; `Content-Length` = buffered size |
| 6.8, 14.10 | 413 from the upstream `Content-Length`; an oversized stream without that header is cut after a 200 | 413 only from bytes actually downloaded, never from the upstream header; the `byteLimit` transform and the header check are removed |
| 14.9 | `res.on('close')` aborts upstream | Keep, and make sure it also covers the buffering phase |

Trade-off: buffering means up to 50 MB of memory per concurrent SWF request and no bytes reach Ruffle until the download ends. This is accepted because it is the only way to send a correct 413 after a body of unknown length.

### 2.1a `ssrf.js` — SSRF Guard

| Export | Description |
|---|---|
| `BlockedError` | Thrown when a URL or address is rejected. Carries `url`. |
| `isBlockedIp(ip)` | True for private, loopback, link-local, multicast, unspecified, and reserved IPv4 and IPv6 ranges (including IPv4-mapped IPv6). Unparseable input is blocked. |
| `assertPublicUrl(url, { resolver })` | Checks the scheme (`http`/`https`), the host, and every address the DNS lookup returns. |
| `pinnedTransport(url, { address, family, signal })` | Opens the connection to the validated address through a custom `lookup`. |
| `createSafeFetch({ resolver, transport, maxRedirects = 5 })` | A `fetch` replacement. Uses `redirect: 'manual'` and validates every hop. `resolver` and `transport` can be injected for tests. |

Redirect and block rules (8.2, 8.3, 8.9-8.12):
- A request redirected exactly 5 times follows all 5 hops, each validated, and the final response is handled normally (8.11). A 6th redirect response fails the request with a plain `Error('too many redirects')`, which the server maps to 502 `fetch_failed`, not `blocked` (8.9).
- A redirect whose `Location` cannot be parsed throws `BlockedError` (8.10). Any unparseable URL or address also throws `BlockedError` in the same step, so a blocked address always means a rejected request (8.2, 8.12).
- The current loop (`hop <= maxRedirects`, then `throw new Error('too many redirects')`) already follows 5 redirects and fails on the 6th. Current code returns the 3xx response when `Location` is missing. Requirements do not cover that case, so it is left unchanged.

### 2.2 `analyzer.js` — Client-Side Analyzer Module

`analyzer.js` is one ES module, grouped in labelled sections. All of its logic is exported so Jest can import it.

```javascript
class FlashAnalyzer {
  constructor(options)   // injectable: elements, fetchHtml, detectFlash(Items), scanFrames, findFrames,
                         // pageUsesRuffle, detectWebGL, history
  async analyze(url)     // validate -> fetch -> detect -> scan frames -> WebGL -> render -> auto-select
  async playItem(item)   // Ruffle player, or sandboxed iframe for WebGL items; no-op for the Loaded_Item on user selection (5.9, 5.10); `{ force: true }` reloads it (5.11)
  selectItem(index)      // records the Remembered_URL (4.7), then plays
  abort()                // cancel analysis, return to idle, show "Analysis aborted." for 5 s (7.13)
  _renderStatus(message, { control? })  // single Status_Bar writer; no `hide` option (7.12, 7.14)
}
```

| Section | Exports | Description |
|---|---|---|
| Validation | `validateUrl(url)` | Returns `{ valid, reason }`. Checks non-empty, protocol prefix, length ≤ 2048. |
| URL helpers | `resolveSwfUrl(raw, base)`, `deduplicateUrls(urls)` | `resolveSwfUrl` returns an absolute URL or `null`. `deduplicateUrls` keeps order and first casing, comparing case-insensitively. |
| Flash detection | `detectFlash`, `detectFlashItems`, `extractSwfUrlsFromScript`, `extractAwayflSwfs`, `pageUsesRuffle`, `MAX_SCRIPT_LENGTH` | `detectFlash` returns `string[]`. `detectFlashItems` returns `{ url, flashvars?, base? }[]`. |
| Fetch | `fetchHtml(url, options)` | Calls `POST /proxy/html`. Returns `{ ok: true, html, finalUrl? }` or `{ ok: false, message, code, status }` (`code` and `status` per 16.1). Response handling is specified below. |
| Fullscreen | `isFullscreenSupported`, `isFullscreenActive` | Standard and `webkit` APIs. See 2.11 for the target use. |
| Ruffle | `loadRuffle`, `RUFFLE_CDN_URL`, `RUFFLE_INTEGRITY`, `RUFFLE_UNAVAILABLE_MESSAGE`, `_resetRuffleState` | Lazy, cached script injection. |
| Global errors | `handleGlobalError`, `installGlobalErrorHandler` | Resets the analyzer to idle and shows the failure message. |
| History | `HistoryStore`, `createMemoryCookieJar`, `documentCookieJar`, `extractPageTitle`, `hostOf`, `titleFromUrl`, `formatRelativeTime`, `HISTORY_*` | Cookie-backed list of the last 20 pages. **Planned change:** `cleanupLegacyStorage` and `LEGACY_LAST_PAGE_COOKIE` are removed (12.6 is removed), and `HISTORY_CHUNK_MAX` stops being a cap. |
| Frame scanning | `findFrames`, `findFrameUrls`, `extractScriptFrameUrls`, `extractIndirectFrameUrls`, `scanFrames`, `mergeFlashItems`, `isAdUrl`, `MAX_FRAMES_PER_PAGE`, `MAX_FRAME_DEPTH`, `FRAME_SCAN_BUDGET_MS`, `FRAME_CONCURRENCY`, **planned:** `MAX_SRCDOC_PER_PAGE` (5), `MAX_SRCDOC_DEPTH` (3) | Bounded, concurrent, abortable scan through the proxy. See 2.7. |

**`fetchHtml` response handling (2.5, 2.9-2.12)**

`fetchHtml` always tries to parse the response body as JSON, whatever the HTTP status, and decides from the parsed body:

1. Body parses and has `html` as a string and no `error`: success (`finalUrl` kept only when it is `http(s)`).
2. Body parses and has an `error` field (any HTTP status, including 502 `fetch_failed`): map the Error_Code to the message: `HTTP <status> from <url>` for `http_error` when `status >= 100`, `Request timed out for <url>` for `timeout`, `Response too large for <url>` for `too_large`, `A URL is required.` for `missing_url`, `Failed to fetch <url>` for anything else, including `blocked` and `fetch_failed` (2.5, 2.9).
3. `http_error` with a missing or `0` status (status 0, a network-level failure with a JSON body) maps to `Failed to fetch <url>`, never `HTTP 0 from <url>` (2.11).
4. Body is not JSON (non-2xx with an HTML body, empty body, network failure): `Failed to fetch <url>` (2.10).
5. `AbortError` is re-thrown so the analyzer can handle the abort.
6. **Planned change (16.1):** every failure result also carries `code` and `status`. `code` is the payload's Error_Code when it is one of the six known codes, otherwise `fetch_failed` (non-JSON body, network failure, unknown code). `status` is the payload's `status` for `http_error` (a missing value becomes `0`), and `0` for every other code. The `message` text of rules 2 to 4 is unchanged, so Property 13 still holds.

The `<url>` in a message is `data.url` when the payload has one, otherwise the submitted URL. **Planned change:** the current code already reads the body of any status, but its `http_error` case prints `HTTP ${data.status}` without the `>= 100` guard (2.11).
| WebGL | `detectWebGL`, `webglBadge` | Engine detection from concrete signals. |

### 2.3 UI (`index.html` additions)

New DOM regions added below the existing emulator section:

```
#analyzer-section
  #url-form
    #url-input        (text, maxlength=2048)
    #analyze-btn      (submit)
  #status-bar         (aria-live="polite"; hidden only while it has no message, 7.14;
                       sticky to the viewport top once the page is scrolled, 7.4;
                       can host a retry button for the audio-blocked message, 5.19)
  #flash-details      (details, collapsed until opened, 4.11; summary #flash-summary)
    #flash-list       (ul, aria-label="Discovered Flash content")
  #fullscreen-btn     (always visible, disabled only while no Player exists, 13.1, 13.5)
  #player-panel       (div, aspect-ratio follows the SWF)
  #history-section
    #history-list     (ul)
    #history-clear-btn
    #history-note
```

### 2.4 Ruffle Integration

Ruffle is loaded by injecting a `<script>` tag once, on first use (lazy, to avoid blocking the initial page load). The tag uses `RUFFLE_CDN_URL`, which names one exact version (`https://unpkg.com/@ruffle-rs/ruffle@0.8.0/ruffle.js`, never `latest` or a range, 5.14). It carries `integrity = RUFFLE_INTEGRITY` (5.15) and `crossOrigin = 'anonymous'` (5.16) so the browser can verify the hash of the cross-origin file. These three together satisfy 5.17. When the version is bumped, the hash must be recomputed (command in the comment above `RUFFLE_CDN_URL`).

A module-level flag (`ruffleReady`, initially `false`) tracks whether the script has resolved. It is set to `true` only when the script `load` event fires, and it acts as a playback gate (5.5): until `ruffleReady` is `true` (loading, failed, or not requested), no Ruffle player is created and no SWF is loaded into the Player_Panel. On CDN `error`, `ruffleReady` stays `false` and the failure is shown through `_renderStatus(RUFFLE_UNAVAILABLE_MESSAGE)` like every other message, so it replaces the current message and follows the replacement rule (5.8, 7.12). **Planned change:** confirm the load-error path calls `_renderStatus` and not a direct `textContent` write.

**Audio (5.7, 5.12, 5.13, 5.18-5.20).** Ruffle requests audio itself.
- Permission denied: the SWF keeps playing visually with audio muted, and the Status_Bar shows **nothing** (5.12, 5.13).
- Permission granted but the browser autoplay policy blocks output until a user gesture: `_renderStatus('Audio is blocked by the browser.', { control: retryButton })` is called (5.18). The message replaces the current message and uses the same display as the other errors.
- The retry button re-initiates the audio of the Loaded_Item (for Ruffle, resuming the player's audio context). On success the Status_Bar removes the message and the button and becomes hidden (5.19, 7.14). On failure the same message and button are displayed again and the 10 s timer restarts (5.19, 7.12).
- After 10 s with no replacement, the message and the button are removed (5.20). A replacing message removes the button and cancels the timer.
- **Planned change:** the current code has no audio-blocked message, retry control, or 10 s timer. The detection hook is a design judgement call (see the end of this document): Ruffle 0.8.0 exposes an audio-context state that the Analyzer can poll after load, and a user-gesture `resume()` is the retry.

Player lifecycle per selection (a **different** Item than the Loaded_Item):

```javascript
// Same Item as the Loaded_Item and not forced? Return without touching the player (5.9, 5.10).
// analyze()'s auto-select passes { force: true }, which skips this check and does a fresh load (5.11).
if (isSameItem(loadedItem, item)) return;

// Destroy previous player
playerPanel.innerHTML = '';

// Create new player
const ruffle = window.RufflePlayer.newest();
const player = ruffle.createPlayer();
player.style.width  = '100%';
player.style.height = '100%';
player.config = { letterbox: 'off', scale: 'showAll', base /* only if the page set one */ };
playerPanel.style.aspectRatio = '4 / 3';
playerPanel.appendChild(player);
await player.load(item.flashvars
  ? { url: proxySwfUrl, parameters: item.flashvars }
  : proxySwfUrl);              // URL points to /proxy/swf?url=…
// then: panel aspect ratio = player.metadata.width / height
```

`player.load()` is a Promise; rejection → Status Bar error `Failed to load SWF: <swfUrl>` (5.4). The same message is shown when the SWF proxy answers with an error or a timeout, because Ruffle cannot tell them apart (6.9). `flashvars` go to Ruffle as `parameters` (9.5) and `base` as the `base` config (9.15). Each selection gets a `playId`, and a result from an older selection is ignored.

**Loaded_Item.** `isSameItem(a, b)` is true when both have the same `kind` (Flash or WebGL) and the same URL compared case-insensitively. The analyzer stores the Loaded_Item when a load starts. If the user selects the Loaded_Item again, `playItem` returns without destroying, recreating, or reloading the player (5.9, 5.10). When the automatic selection at the end of a successful analysis (4.4, 4.8, 11.4, 12.12) picks the Loaded_Item, `analyze()` calls `playItem(item, { force: true })` (through `selectItem(index, { force: true })`), which destroys the current Ruffle player or iframe and loads the Item again, for Flash, WebGL, and Fallback Items (5.11). Only `analyze()`'s auto-select passes `force`; click and keyboard selection never do. A failed, aborted, or Replaced_Analysis never reaches the auto-select, so the Player_Panel is untouched. **Planned change:** the same-Item no-op and the forced reload.

### 2.5 WebGL Playback

Items with `kind: 'webgl'` are played by `_playWebgl`, which replaces the player with a sandboxed `<iframe>` pointing at the page that contains the game. The `src` is set through the DOM property, never `innerHTML`, and only `http`/`https` is allowed. The sandbox is `allow-scripts allow-pointer-lock allow-fullscreen allow-popups allow-forms`, plus `allow-same-origin` only when the game is on a different origin than this app. It never includes `allow-top-navigation` (11.11), and omits `allow-same-origin` when the game has the same origin as the analyzer page (11.8). For a different origin the requirements leave `allow-same-origin` open (11.9); the current code adds it. The WebGL iframe is removed before Ruffle loads when a Flash_Item is selected afterwards (11.7). A WebGL_Item found in a Frame uses the Frame URL, with at most one such item per Frame URL (11.5); a user selecting the same WebGL page again is a no-op by the Loaded_Item rule (5.9), while re-analyzing the same URL reloads the iframe (5.11).

### 2.6 History

`HistoryStore` keeps entries `{u, n, t, s?, l?}` (URL, item count, timestamp, Remembered_URL `s`, title `l`) as URI-encoded JSON split into cookies `fpa_h0`, `fpa_h1`, `fpa_h2`, … with a count cookie `fpa_hn`. It falls back to memory when cookies fail (12.5). Game saves belong to Ruffle (`localStorage`) and are never touched (12.15).

**Target rules (requirements 12.2, 12.7-12.14)**

- **Entry cap.** The 20-entry cap, newest first, is the only limit on the number of entries (12.2, 12.9). Nothing is dropped for size.
- **Preferred budget.** Chunks hold at most 3000 encoded characters. The preferred budget is 2 chunks. When the entries exceed it, the store first shortens variable-length fields, starting with the title (12.7). Titles are at most 60 characters in any case (12.14).
- **No hard chunk cap.** If the entries still exceed 2 chunks at minimum field length, the store writes as many chunks (`fpa_h2`, `fpa_h3`, …) as needed to persist all of them (12.8). `HISTORY_CHUNK_MAX` becomes the preferred budget, not a limit.
- **Reading.** `load()` reads `fpa_hn` and joins `fpa_h0` through the last chunk for any count of 1 or more (12.10).
- **Shrinking.** When a save uses fewer chunks than the previous one, the surplus cookies (`fpa_h<k>` for `k >= newCount`, up to the old count) are expired with `max-age=0` (12.11).
- **Cookie attributes.** Every History cookie is set with `SameSite=Lax`, `max-age=31536000` (one year), and `Secure` when the page is served over https (12.13).
- **Remembered_URL and resume.** The Remembered_URL is stored in the entry when the user selects an Item (4.7, 12.3). On re-analysis, a Remembered_URL that matches a found Item selects it. If it matches none, History selects nothing and the normal precedence in 2.10 applies (12.12).
- **Legacy cleanup removed.** `cleanupLegacyStorage` and the `fpa_last` constant are removed with requirement 12.6, and no start-up code calls them.

**Risk: header size.** With no chunk cap, 20 long entries could produce many cookies. Each request to the same origin then sends all of them in the `Cookie` header, and Node's default header limit is 16 KB. Entry fields are short (URL, count, time, title ≤ 60), so about 20 entries normally fit in 2 chunks (about 6 KB) and the extra chunks are for pathological URLs only. The design accepts this risk because the requirement forbids dropping entries. A server limit raise (`--max-http-header-size`) or a stricter URL length cap in History are possible mitigations that the requirements do not ask for.

**Planned change vs. current code:** the code has `HISTORY_CHUNK_MAX = 2` as a hard cap, reads only chunks `0..1`, and drops entries beyond the cap; it also exports `cleanupLegacyStorage`.

### 2.7 Frame Scanning

After the page itself is scanned, `scanFrames` fetches frame URLs from `findFrameUrls` through `fetchHtml`, running `detectItems` and `detectWebGL` on each. Results are merged with `mergeFlashItems` (case-insensitive, first position kept, 10.4), and the scan stops on abort (10.5). A frame that fails, is blocked, or runs out of budget is skipped without an error message (10.6); some failures also add a Fallback_Item (see "Unscannable Frame fallback" below, 16.2). The `finalUrl` of a redirected frame is the base for URLs found in it (10.7).

| Limit | Constant | Value | Counting rule |
|---|---|---|---|
| Child frames per document | `MAX_FRAMES_PER_PAGE` | 5 | Per document: the page and each scanned frame may each contribute up to 5 child frames (10.12). `srcdoc` documents are not counted here. Ad URLs and duplicates do not use a slot (10.3, 10.9). |
| Frame depth | `MAX_FRAME_DEPTH` | 5 | `srcdoc` nesting does not add depth (10.13). |
| Concurrent fetches | `FRAME_CONCURRENCY` | 3 | (10.14) |
| Total time | `FRAME_SCAN_BUDGET_MS` | 20 000 | (10.15) |
| `srcdoc` documents per document | `MAX_SRCDOC_PER_PAGE` (proposed name) | 5 | Counted separately from child frames; a `srcdoc` takes no child-frame slot (10.10). |
| `srcdoc` nesting depth | `MAX_SRCDOC_DEPTH` (proposed name) | 3 | Counted separately from frame depth (10.11). |

**Slot rule.** For each document, candidate frame URLs are filtered **before** counting: ad/tracker URLs (`isAdUrl`) are dropped (10.3), and URLs already scanned (compared case-insensitively, ignoring the fragment) are dropped (10.9). The first 5 survivors are scanned. Filtered candidates therefore never consume a slot, so a page with 5 ads and 5 real frames scans all 5 real frames.

**`srcdoc`.** A `srcdoc` document is scanned directly from its attribute text without a fetch (10.2), and its own `srcdoc` children are scanned recursively up to `MAX_SRCDOC_DEPTH`. A `srcdoc` beyond either `srcdoc` limit is skipped silently (10.16). A fetched child frame found inside a `srcdoc` still counts against the frame limits of the `srcdoc` document's containing document. This is a judgement call, see the end of this document.

**Abort.** When the analysis is aborted mid-scan, every frame-derived Item is discarded and only page-level Items are returned (10.8).

**Unscannable Frame fallback (Requirement 16).** Today the `catch`/`!r.ok` branch of the frame job in `scanFrames` drops the Frame. Target: when `fetchFn` returns `{ ok: false, code, status }` and `isFallbackFailure(code, status)` is true, the job records `{ url: job.url, slot: job.slot }` in a `fallbackFrames` list and the scan returns it as `fallbackItems` (in Frame slot order) next to `items` and `webglItems`.

- `isFallbackFailure(code, status)` is a pure exported function. It returns true for `timeout`, `fetch_failed`, `too_large`, and for `http_error` with `status` in {401, 403, 429, 503}. It returns false for `blocked`, `missing_url`, every other `http_error` status (including 0), and unknown codes. The allowed set is the exported constant `FALLBACK_HTTP_STATUSES`.
- The job decides by the result of `fetchFn`, not by the abort state alone. A fetch that ends because the scan budget aborted the inner signal, or because the outer signal aborted, rejects with `AbortError` and records nothing (16.6). When the outer signal is aborted, `scanFrames` returns `abortedScanResult()` with `fallbackItems: []` (16.7, 10.8).
- A loaded Frame that holds no Items records nothing (16.4). Ad URLs are filtered before any fetch, so they never reach the job (16.5). A failed Frame never calls `discover`, so it adds no child Frames. It used one slot already, and the slot rule is unchanged (16.16).
- The Fallback_Item URL is `job.url`, the URL as requested, because a failed fetch returns no `finalUrl` (16.9). It is built by a helper `buildFallbackItems(frames)` as `{ absoluteUrl, proxyUrl: '', kind: 'webgl', engine: 'frame', label: 'Embedded page (could not be scanned)' }` and is deduplicated among itself.
- **Merge and order (16.13-16.15).** In `analyze()`, after the page-level and Frame-level Flash and WebGL Items are merged, each Fallback_Item is appended in order, skipping any whose URL (case-insensitive, fragment removed, the same `stripHash` normalization as Frame dedup) matches an Item already in the list or an earlier Fallback_Item. Fallback_Items are therefore last in the Flash_List.
- **Rendering and playback (16.10, 16.11).** `WEBGL_BADGES` gets `frame: 'Frame'` and `WEBGL_LABELS` gets `frame: 'Embedded page (could not be scanned)'`. `_playWebgl` is unchanged: a Fallback_Item has `kind: 'webgl'`, so it already gets the sandboxed iframe, the http(s)-only check, no `allow-top-navigation`, and `allow-same-origin` only for other origins (2.5).
- **Selection and status (16.12, 16.17, 16.18).** Because `kind` is `webgl`, the auto-select precedence of 2.10 and the WebGL count of 7.5 apply with no change. The count of Items from Frames (7.10) includes Fallback_Items. A page whose only Items are Fallback_Items reports the found-count message, not `No Flash content found`.
- **Why a fallback and not an error.** A browser sends cookies, a real TLS fingerprint, and JavaScript, so it can pass bot protection (for example a Cloudflare challenge that answers the Proxy with 403). The Frame is sandboxed like any WebGL page, and the analyzed site's own `X-Frame-Options` or `frame-ancestors` still applies, so a refused embed shows an empty frame, which is the same outcome as any other WebGL_Item. Only `blocked` is excluded outright, so the SSRF_Guard is never bypassed: the Proxy still fails the request, and the browser, not the Server, loads the URL. The URL reaches the browser only as an iframe `src` after the user selects it, and only for `http(s)` (11.6).
- **Example (Happy Wheels).** `https://flash-games.io/happy-wheels` has a Frame `/happy-wheels.embed`, which loads and holds a Frame `https://games-online.io/game/HappyWheels/`. The Proxy gets HTTP 403 for the inner URL (`{ error: 'http_error', status: 403 }`). The result is one Fallback_Item for `https://games-online.io/game/HappyWheels/` and the Status_Bar shows `Found 1 Flash item on ... (0 Flash, 1 WebGL) (including 1 from embedded frames)`.

**Planned change vs. current code:** the code has `MAX_FRAMES_PER_PAGE`, `MAX_FRAME_DEPTH`, `FRAME_SCAN_BUDGET_MS`, and `FRAME_CONCURRENCY` only. `MAX_SRCDOC_PER_PAGE`, `MAX_SRCDOC_DEPTH`, nested `srcdoc` scanning, and the rule that filtered/duplicate URLs do not use slots need to be implemented or verified. The abort behavior in 10.8 must also be checked.

### 2.8 Status_Bar

All status text goes through one method, `_renderStatus(message, { control } = {})`. The `hide` option is **removed** (7.2, 7.14): the bar is hidden only when it has no message.

State: `{ message, control, timerId }`.

| Rule | Behavior | Req |
|---|---|---|
| One message | `_renderStatus` replaces the text, removes any previous control, **clears the pending timer** (if any), then shows the bar. | 7.12, 7.14 |
| No auto-hide of results | `Found <n> Flash item[s] on <url>…` and `No Flash content found on <url>` stay until replaced. The bar is not hidden when the scan ends or after the Flash_List and auto-selection are applied. | 7.2, 7.11 |
| Abort | On abort (a Terminal_Event, not a Replaced_Analysis) the `Analyzing <url>…` message is replaced with `Analysis aborted.`, a 5 s timer starts, and on expiry the bar clears and hides. Other returns to `idle` keep the current message. | 7.13, 7.8 |
| Audio blocked | `Audio is blocked by the browser.` plus a retry control, 10 s timer. Success removes message and control; failure redisplays both and restarts the timer (the old timer is cancelled first, so only one 10 s timer is pending). | 5.18-5.20, 7.12 |
| Hidden | Hidden before the first message, after the 5 s or 10 s removals, and after a successful retry. Visible whenever a message is displayed. | 7.14 |
| Pinned | CSS `position: sticky; top: 0` keeps the bar in normal flow before scrolling and pinned to the viewport top after. It applies while the bar is displayed, including the found-count message. | 7.4 |
| Messages | `Analyzing <url>…` (7.1), `Scanning frame <n> of <total>…` (7.9), the result text with suffixes ` (<f> Flash, <w> WebGL)` (7.5), ` (including <k> from embedded frames)` (7.10), ` (page embeds Ruffle)` (7.7), the Ruffle runtime message when no items were found and the page uses Ruffle (7.6). | 7.1-7.11 |

Because every writer calls `_renderStatus`, the Ruffle load error, `Failed to load SWF: …`, `Fullscreen unavailable.`, WebGL embed errors, validation errors and the global-error message all follow the same replacement rule.

**Planned changes vs. current code:** `_renderStatus(message, { hide })` and the `hide: items.length > 0` call after a successful analysis are removed; timers, the retry control, `Analysis aborted.`, and the sticky CSS are added.

### 2.9 Controls and Input

- **Disable together (1.4, 1.5, 1.9).** `_setControlsDisabled(bool)` sets `disabled` on `#url-input` and `#analyze-btn` in the same synchronous block, so no instant exists with only one disabled. On a valid submission it runs before the fetch starts (1.4). On a Terminal_Event it runs with `false` within 100 ms (1.5).
- **Clear text on every Terminal_Event (1.8).** Success, failure, and abort all clear `#url-input.value`. **Planned change:** confirm clearing in the failure and abort paths, not only the success path.
- **Validation rejection (1.3, 1.6, 1.7, 1.10, 1.12, 1.13).** The status message is shown, the input text is kept, both controls stay enabled, and no fetch starts. A rejected submission has no Terminal_Event.
- **Replaced_Analysis (1.11).** When a newer analysis replaces a running one (for example a History entry is selected), the older run ends silently. It does not enable the controls, clear the text, or change state. The controls stay disabled and the text unchanged until the newest analysis reaches its Terminal_Event. A per-analysis token (`stale()`) already guards the old run's writes.
- **Status on submission (1.14).** A valid submission replaces the current message (for example the found-count message) with `Analyzing <url>…`.
- **Input length (1.1).** `maxlength=2048` on `#url-input`. A programmatically set longer value is caught by `validateUrl` (1.7).

**Terminal_Event glossary.** The end of an analysis that started from a valid submission, by success, failure, or abort. Validation rejection starts no analysis, so it has none. A Replaced_Analysis has none either. The code points that count are `analyze()` success, `_fail()`, `abort()`, and `handleGlobalError()`.

### 2.10 Selection and Flash_List

**Auto-select precedence (4.10).** After results are applied, exactly one of these runs, in this order:

1. **Remembered_URL (4.8).** If the History entry's Remembered_URL equals the URL of a found Item, select that Item. If it matches nothing, History selects nothing (12.12) and the next rule applies.
2. **Flash before WebGL (11.4).** If the list has at least one Flash_Item and at least one WebGL_Item, select the first Flash_Item in discovery order.
3. **Single Item (4.4).** If the list has exactly one Item, select it. It stays visible in the list.
4. **Otherwise** nothing is selected and the Player_Panel shows the placeholder `Select a Flash item to play it here`, whatever the number of Items (4.3).

A list of several Flash_Items and no Remembered_URL match is therefore left unselected, as is a list of several WebGL_Items. A list with one WebGL_Item and nothing else selects it under rule 3.

**Order and presentation.** Flash_Items in discovery order (page, then Frames), followed by WebGL_Items (4.2); each shows its absolute URL (4.1), WebGL items with an engine badge (11.2). A new analysis replaces the list (4.5). When no Item is found, the list shows a no-content message and the summary is hidden (4.6). When Items are found, the list is collapsed under `Found Flash content (<n> item[s])` until the user opens it (4.11), and the Status_Bar found-count message stays displayed with it (4.12, 7.2).

**Selection (4.7, 4.9, 5.9-5.11).** Clicking an Item, or Enter/Space on a focused Item, selects it. `selectItem` records the URL as the Remembered_URL in the page's History entry when one exists. If the Item is the Loaded_Item, playback continues untouched (2.4). Automatic selection at the end of a successful analysis does not follow the no-op rule: it forces a fresh load of the Loaded_Item (5.11).

### 2.11 Fullscreen

- `#fullscreen-btn` is **always visible**. It is disabled only while the Player_Panel holds no Player (13.1, 13.5). API availability does not disable or hide it.
- The API is chosen **at request time** (13.3): `requestFullscreen` or `webkitRequestFullscreen` on the target, and `exitFullscreen` or `webkitExitFullscreen` to leave. The target is the Ruffle player, else `#player-panel` (WebGL).
- If the request fails, rejects, or neither API exists, the Status_Bar shows `Fullscreen unavailable.` (13.4, 13.6, 13.9).
- The button label (`Fullscreen` / `Exit fullscreen`) and `aria-pressed` are synced from `isFullscreenActive()` on both `fullscreenchange` and `webkitfullscreenchange` (13.7, 13.8), so Esc and browser-initiated exits are reflected.

**Planned change vs. current code:** `toggleFullscreen` returns silently when `isFullscreenSupported()` is false, and `_updateFullscreenUI` can hide or disable the button by support. Target: no early silent return (show the message), no hiding, and disabled only without a Player.

### 2.12 Planned changes summary

| Area | Change | Requirements |
|---|---|---|
| Proxy HTML | `fetch_failed` returns HTTP 502 with `{ error, url }` | 14.11, 8.9 |
| Proxy SWF | Buffer up to 50 MB before headers; 413 only from downloaded bytes; `Content-Length` from buffered size | 6.6-6.8, 14.5, 14.10 |
| SSRF | Verify 5 redirects followed, 6th fails as `fetch_failed`, unparseable `Location` blocked | 8.9-8.12 |
| `fetchHtml` | `HTTP 0` guard, non-JSON and non-2xx handling | 2.9-2.11 |
| Status_Bar | Remove `hide`; replacement rule and timers; sticky; `Analysis aborted.` | 7.2, 7.4, 7.12-7.14 |
| Audio | Audio-blocked message, retry control, 10 s timer | 5.18-5.20 |
| Controls | Clear on every Terminal_Event; Replaced_Analysis behavior | 1.8, 1.11 |
| Selection | Precedence, user same-item no-op, forced reload on auto-select, Loaded_Item | 4.10, 5.9-5.11 |
| Frames | srcdoc caps and nesting; filtered/duplicates take no slot; abort discards frame items | 10.3, 10.8-10.16 |
| History | No hard chunk cap, read any chunk count, expire surplus, remove legacy cleanup | 12.2, 12.7-12.11, 12.6 |
| Fullscreen | Always visible; request-time API; message on failure | 13.1-13.9 |
| `fetchHtml` failure fields | Add `code` and `status` to failure results; messages unchanged | 16.1 |
| Frames | Unscannable Frames become Fallback_Items (`engine: 'frame'`), deduplicated, listed last, `Frame` badge | 16.2-16.18 |
| Ruffle | Confirm pin, SRI, crossorigin; load error via `_renderStatus` | 5.2, 5.8, 5.14-5.17 |

---

## Data Models

### ProxyHtmlRequest / Response

```typescript
// POST /proxy/html body
interface ProxyHtmlRequest {
  url: string;           // validated absolute URL from client
}

// 200 success
interface ProxyHtmlSuccess {
  html: string;          // UTF-8 encoded response body, ≤ 10 MB
  finalUrl?: string;     // URL after redirects (http/https only)
}

// error payload (HTTP status depends on the code)
interface ProxyHtmlError {
  error: string;         // 'missing_url' | 'http_error' | 'blocked' | 'timeout' | 'too_large' | 'fetch_failed'
  status?: number;       // upstream HTTP status (present for 'http_error')
  url: string;           // the target URL that caused the error
}
// HTTP status of the response: http_error, blocked, timeout -> 200 (14.4);
// fetch_failed -> 502 (14.11, planned change); missing_url, too_large -> 400 (14.2, 14.3).
```

### ProxySWFRequest / Response

```
GET /proxy/swf?url=<url-encoded-absolute-swf-url>

Success:
  HTTP 200
  Content-Type: application/x-shockwave-flash
  Access-Control-Allow-Origin: *
  Content-Length: <size of the buffered body>
  Body: binary SWF, fully buffered (<= 50 MB downloaded) before headers are sent

Error:
  HTTP <upstream-status> (http_error), 400 (missing_url), 403 (blocked),
       413 (over 50 MB of downloaded bytes), 502 (fetch_failed), 504 (timeout)
  Content-Type: application/json
  Body: { error: string }
```

### FlashItem (client-side)

```typescript
interface FlashItem {
  absoluteUrl: string;   // fully resolved, deduplicated SWF URL (for WebGL: the page URL)
  proxyUrl: string;      // /proxy/swf?url=<encoded absoluteUrl> for Ruffle
  flashvars?: string;    // from the embed's flashvars attribute or param
  base?: string;         // absolute base URL the page declared for the SWF
  kind?: 'webgl';        // present only for WebGL items
  engine?: string;       // WebGL engine id, e.g. 'unity', 'createjs'
  label?: string;        // WebGL item description
  sourceUrl?: string;    // WebGL: where the engine signal was found, when not the page itself
}
// Fallback_Item (16.8): kind 'webgl', engine 'frame', label 'Embedded page (could not be scanned)',
// absoluteUrl = the Unscannable_Frame URL as requested.

// Failure result of fetchHtml (16.1); `message` is unchanged from 2.5, 2.9-2.11.
interface FetchHtmlFailure {
  ok: false;
  message: string;
  code: 'missing_url' | 'http_error' | 'too_large' | 'blocked' | 'timeout' | 'fetch_failed';
  status: number;        // http_error payload status; 0 otherwise
}
```

### AnalyzerState (client-side, in-memory)

```typescript
type AnalyzerStatus = 'idle' | 'fetching' | 'parsing' | 'done' | 'error';

interface AnalyzerState {
  status: AnalyzerStatus;
  currentUrl: string | null;
  items: FlashItem[];
  selectedIndex: number | null;
  errorMessage: string | null;
}
```

### Flash Detection Patterns

The patterns applied by `detectFlash()` and `detectFlashItems()`, in order. Types are matched case-insensitively for both `application/x-shockwave-flash` and `application/vnd.adobe.flash.movie`, and a `.swf` match allows a trailing `?query` or `#fragment`. The extra sources listed after the table (scripts, JSON, AwayFL) feed the same resolve and dedup steps.

| # | Selector / Heuristic | URL Extraction Priority |
|---|---|---|
| 1 | `object[type="application/x-shockwave-flash"]` | `data` → `src` → `<param name="movie">` |
| 2 | `embed[type="application/x-shockwave-flash"]` | `src` → `data` |
| 3 | `object:has(param[name="movie"])` | `<param name="movie">` value → `data` → `src` |
| 4 | `[src$=".swf" i], [data$=".swf" i]` | attribute that matched |

Extra sources: inline scripts (quoted `.swf` literals), JSON blobs (keys such as `swfUrl`, `movie`, `gameUrl`, or any key under a `loader: ruffle` object; at most depth 12 and 20 000 nodes), markup nested in attribute values (depth 2), and AwayFL config objects (`resourceType: GAME` or items in a `binary` array). `javascript:`, `data:`, `blob:`, `vbscript:` URLs and Ruffle runtime files are dropped.

Further rules from requirement 9: the `?query` of a SWF URL stays part of the URL and is never turned into `flashvars` (9.9); `fonts.swf` from AwayFL config is not listed (9.11); AwayFL entries marked `"resourceType":"GAME"` come before the other AwayFL `.swf` entries, keeping discovery order within each group (9.12); Ruffle runtime files (`ruffle*.js`, `*.wasm`) are ignored from every source (9.13); for a duplicate SWF the first position is kept and `flashvars`/`base` come from the first occurrence that has them (9.14); `<ruffle-embed>`, `<ruffle-object>`, `<ruffle-player>` are Flash references read from `src`, `data`, or a `movie`/`src` param (9.7); and scripts longer than 500 KB are skipped (9.2).

**Ruffle page classification (9.6).** `pageUsesRuffle(html)` is true when **any one** of three independently checked signals matches: (1) a `<script src>` naming `ruffle.js`, `@ruffle-rs/ruffle`, or `ruffle.rs`; (2) a Ruffle custom tag (`<ruffle-embed>`, `<ruffle-object>`, `<ruffle-player>`); (3) Ruffle API use (`RufflePlayer`, `ruffle.createPlayer(`, `ruffle.newest(`, or a `loaderType` of `ruffle`). The result feeds the Status_Bar texts of 7.6 and 7.7 (9.10).

After extraction, each raw URL is passed through `resolveSwfUrl(raw, base)`. Invalid / unresolvable values are silently skipped (req. 3.6). The resulting absolute URLs are deduplicated case-insensitively (req. 3.4).

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Valid URL acceptance

*For any* string that is non-empty, begins with `http://` or `https://` followed by at least one non-whitespace character, and does not exceed 2048 characters, `validateUrl()` SHALL return `{ valid: true }`.

**Validates: Requirements 1.1, 1.2**

### Property 2: Invalid URL rejection

*For any* string that is empty, does not begin with `http://` or `https://`, exceeds 2048 characters, or consists solely of the scheme prefix with no host, `validateUrl()` SHALL return `{ valid: false }` with a non-empty `reason` string.

**Validates: Requirements 1.2, 1.3, 1.6, 1.7**

### Property 3: SWF URL resolution round-trip

*For any* absolute SWF URL (one that is already fully-qualified), `resolveSwfUrl(url, anyBase)` SHALL return a string equal to the input URL — the base does not alter an absolute URL.

**Validates: Requirements 3.3**

### Property 4: Deduplication is order-preserving and case-insensitive

*For any* list of SWF URL strings (possibly containing duplicates differing only in case), `deduplicateUrls(urls)` SHALL return a list where (a) every URL from the input appears at most once, (b) the first occurrence's original casing is preserved, and (c) the relative order of first occurrences is unchanged.

**Validates: Requirements 3.4**

### Property 5: Flash detection covers all four patterns

*For any* HTML document that contains at least one of the four Flash detection patterns, `detectFlash(html, base)` SHALL return a non-empty array containing a resolved absolute URL for each matching element that has a valid, resolvable SWF attribute.

**Validates: Requirements 3.1, 3.2**

### Property 6: Detection skips elements with no valid SWF attribute

*For any* HTML element that matches a detection selector but has no `data`, `src`, or `<param name="movie">` attribute (or whose value cannot be resolved to a valid absolute URL), `detectFlash()` SHALL not include an entry for that element in the result array.

**Validates: Requirements 3.2, 3.6**

### Property 7: Detection result is deduplicated

*For any* HTML document, the array returned by `detectFlash()` SHALL contain no duplicate entries under case-insensitive URL comparison.

**Validates: Requirements 3.4**

### Property 8: Proxy mirrors upstream HTTP error status for HTML endpoint

*For any* HTTP status code in the range 400–599 returned by the upstream server, the HTML proxy endpoint SHALL return an error payload to the client containing that exact status code and the target URL.

**Validates: Requirements 2.3**

### Property 9: Proxy mirrors upstream HTTP error status for SWF endpoint

*For any* HTTP status code in the range 400–599 returned by the upstream server when fetching a SWF binary, the SWF proxy endpoint SHALL return a response with that same non-200 HTTP status code.

**Validates: Requirements 6.4**

### Property 10: Flash List rendering preserves order

*For any* ordered array of `FlashItem` objects, the Flash List SHALL render each item's `absoluteUrl` in the same order as it appears in the array — no reordering, no omissions.

**Validates: Requirements 4.1, 4.2**

### Property 11: Auto-selection follows the precedence

*For any* list of Items (Flash and WebGL) and any Remembered_URL (or none), after an analysis completes the selected Item SHALL be: the Item whose URL equals the Remembered_URL if one exists; otherwise the first Flash_Item when the list holds both kinds; otherwise the only Item when the list has exactly one; otherwise no Item (`selectedIndex` is `null` and the placeholder is shown).

**Validates: Requirements 4.3, 4.4, 4.8, 4.10, 11.4, 12.12**

### Property 12: Success status text contains count and URL

*For any* completed analysis that produces a result (zero or more items found), the Status Bar text SHALL contain both the count of Flash items found and the analyzed URL string.

**Validates: Requirements 7.2**

### Property 13: Error payloads map to the specified message

*For any* proxy response (any HTTP status, any JSON body with an `error` code and optional `status`, or a non-JSON body), `fetchHtml` SHALL return `{ ok: false, message }` where the message is the one defined for the Error_Code in 2.5: `HTTP <status> from <url>` only for `http_error` with a status of 100 or higher, and `Failed to fetch <url>` for `blocked`, `fetch_failed`, unknown codes, `http_error` with status 0, and non-JSON bodies.

**Validates: Requirements 2.5, 2.9, 2.10, 2.11**

### Property 14: fetch_failed maps to HTTP 502 on both endpoints

*For any* upstream failure that is neither a block nor a timeout (a network error, or a 6th redirect), `POST /proxy/html` SHALL respond with HTTP 502 and `{ error: 'fetch_failed', url }`, and `GET /proxy/swf` SHALL respond with HTTP 502 and `{ error: 'fetch_failed' }`.

**Validates: Requirements 8.9, 14.11, 14.13**

### Property 15: Redirect limit

*For any* chain of N redirects, the safe fetch SHALL follow every hop and return the final response when N is at most 5, and SHALL fail with a non-`BlockedError` error when N is 6 or more. *For any* redirect with an unparseable `Location`, it SHALL throw `BlockedError`.

**Validates: Requirements 8.9, 8.10, 8.11, 8.12**

### Property 16: SWF 413 depends only on downloaded bytes

*For any* successful upstream SWF response with a body of B bytes and any declared `Content-Length` (absent, smaller, equal, or larger than B), `GET /proxy/swf` SHALL respond with 413 `too_large` and no SWF headers when B exceeds the 50 MB limit, and otherwise SHALL respond 200 with `Content-Length` equal to B and the full body. The tests lower the limit by injection to keep bodies small.

**Validates: Requirements 6.6, 6.7, 6.8, 14.5, 14.10**

### Property 17: Status_Bar shows one message and hides only when empty

*For any* sequence of messages, timer expiries, and retry outcomes, the Status_Bar SHALL display exactly the most recent message (with its control only when that message has one), no replaced message's timer SHALL fire afterwards, at most one 10 s timer SHALL be pending, and the bar SHALL be hidden if and only if no message is displayed.

**Validates: Requirements 5.19, 5.20, 7.12, 7.13, 7.14**

### Property 18: Controls change state together

*For any* submission and any outcome (success, failure, abort, replaced analysis, validation rejection), `#url-input` and `#analyze-btn` SHALL have the same disabled state at every observation. A valid submission disables both before the fetch; each Terminal_Event enables both and clears the input text; a validation rejection and a Replaced_Analysis leave the text unchanged.

**Validates: Requirements 1.4, 1.5, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13**

### Property 19: User re-selection keeps the player, auto-select reloads it

*For any* Loaded_Item and any Item with the same kind and a URL equal to it case-insensitively, the user selecting that Item SHALL leave the same player instance in the Player_Panel, with no destroy, recreate, or reload. *For any* successful analysis whose automatically selected Item equals the Loaded_Item, exactly one new player or iframe instance SHALL exist afterwards and the old one SHALL be removed, for Flash and for WebGL and Fallback Items. *For any* failed, aborted, or Replaced_Analysis, the Player_Panel SHALL be unchanged. *For any* Item that differs in kind or URL, the old player SHALL be removed and a new one created.

**Validates: Requirements 5.6, 5.9, 5.10, 5.11**

### Property 20: Frame and srcdoc limits

*For any* generated document tree with ad URLs, duplicate URLs, child frames, and nested `srcdoc` documents, the scan SHALL fetch at most 5 child frames per document, where ad and duplicate URLs never use a slot; SHALL scan at most 5 `srcdoc` documents per document and `srcdoc` nesting up to depth 3, counted separately from child frames and frame depth; and SHALL skip any excess `srcdoc` without an error.

**Validates: Requirements 10.3, 10.9, 10.10, 10.11, 10.12, 10.13, 10.16**

### Property 21: History keeps every entry up to 20

*For any* list of at most 20 valid entries (including very long URLs and titles), saving then loading SHALL return all entries in the same order with titles of at most 60 characters. For any chunk count of 1 or more the load SHALL join all chunks. After a save that needs fewer chunks than the previous one, the surplus chunk cookies SHALL be expired. With more than 20 entries, only the newest 20 SHALL remain.

**Validates: Requirements 12.2, 12.7, 12.8, 12.9, 12.10, 12.11, 12.14**

### Property 22: Ruffle detection by any signal, and GAME ordering

*For any* page that contains at least one of the three signals (script reference, custom tag, API use), `pageUsesRuffle` SHALL return true. *For any* AwayFL config with entries marked `GAME` and others, the GAME `.swf` entries SHALL come first, with discovery order kept within each group.

**Validates: Requirements 9.6, 9.12**

### Property 23: Unscannable Frame fallback

*For any* set of Frames of a page whose fetch fails with a generated failure (an `http_error` with any status from 0 to 599, or `timeout`, `fetch_failed`, `too_large`, `blocked`, or `missing_url`), and any abort flag, `scanFrames` followed by the Item merge SHALL produce a Fallback_Item `{ kind: 'webgl', engine: 'frame', absoluteUrl: <Frame URL> }` for a Frame if and only if the scan was not aborted and the failure is `http_error` with status 401, 403, 429, or 503, or is `timeout`, `fetch_failed`, or `too_large`. The Fallback_Items SHALL contain no URL twice (case-insensitive, fragment ignored), SHALL not repeat the URL of any other Item, and SHALL come after every Flash_Item and WebGL_Item. The number of fetched Frames SHALL not exceed the Frame limits of Property 20.

**Validates: Requirements 16.2, 16.3, 16.7, 16.8, 16.13, 16.14, 16.15, 16.16**

---

## Error Handling

| Error Condition | Source | Handler | User-visible outcome |
|---|---|---|---|
| Empty URL submission | Client | `validateUrl()` | Status Bar: "A URL is required." |
| Invalid URL format | Client | `validateUrl()` | Status Bar: reason string |
| URL > 2048 chars | Client | `validateUrl()` | Status Bar: "URL exceeds maximum allowed length." |
| Upstream HTTP error (`http_error`, HTTP 200 payload) | Server → Client | `fetchHtml()` | Status Bar: "HTTP \<status\> from \<url\>" (status ≥ 100; status 0 → "Failed to fetch \<url\>") |
| `fetch_failed` (HTTP 502 payload, includes a 6th redirect) | Server → Client | `fetchHtml()` reads the JSON of a non-2xx response | Status Bar: "Failed to fetch \<url\>" (planned: HTTP 502, 14.11) |
| Non-JSON or network failure on `/proxy/html` | Client | `fetchHtml()` | Status Bar: "Failed to fetch \<url\>" (2.10) |
| `missing_url` | Server → Client | `fetchHtml()` | Status Bar: "A URL is required." |
| Audio blocked by autoplay policy | Client | Ruffle audio hook | Status Bar: "Audio is blocked by the browser." plus retry control, removed after 10 s (5.18-5.20). Audio permission denied shows nothing (5.13). |
| Fullscreen request fails or no API | Client | `toggleFullscreen()` | Status Bar: "Fullscreen unavailable." |
| Analysis aborted | Client | `abort()` | Status Bar: "Analysis aborted." for 5 s, then hidden (7.13) |
| Proxy timeout (HTML) | Server → Client | `fetchHtml()` | Status Bar: "Request timed out for \<url\>" |
| Response too large | Server → Client | `fetchHtml()` | Status Bar: "Response too large for \<url\>" |
| No Flash found | Client | `detectFlash()` | Status Bar: "No Flash content found on \<url\>"; Flash List: empty message |
| Ruffle CDN load failure | Client | `<script onerror>` | Status Bar: "Flash runtime unavailable. Playback blocked." |
| Blocked by SSRF guard (HTML, HTTP 200 payload) | Server → Client | `fetchHtml()` (`blocked` falls into the default case) | Status Bar: "Failed to fetch \<url\>" |
| Blocked by SSRF guard (SWF, HTTP 403) | Server → Ruffle | Ruffle rejection | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| Ruffle `player.load()` rejection | Client | `.catch()` | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| SWF proxy HTTP 4xx/5xx | Server → Ruffle | Ruffle rejection | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| SWF proxy timeout | Server → Ruffle | HTTP 504 → Ruffle rejection | Status Bar: "Failed to load SWF: \<swfUrl\>" (the player cannot tell a timeout from other failures) |
| SWF over 50 MB of downloaded bytes | Server → Ruffle | HTTP 413 sent before any SWF headers → Ruffle rejection | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| WebGL URL not http(s) | Client | `_playWebgl()` | Status Bar: "Cannot embed \<url\>: only http(s) URLs are allowed." |
| Unhandled JS exception | Client | `window.onerror` / try-catch | Status Bar: "Unexpected error during analysis of \<url\>"; Analyzer returns to idle |

Frame scan failures show no error, and the page's own results are still shown. A Frame whose fetch fails with `timeout`, `fetch_failed`, `too_large`, or `http_error` 401, 403, 429, or 503 is listed as a Fallback_Item instead of being dropped (2.7, 16.2). Every Terminal_Event must re-enable `#url-input` and `#analyze-btn` together and clear the input text within 100 ms (req. 1.5, 1.8). A validation rejection starts no analysis, so it leaves both controls enabled and the text unchanged (1.10, 1.12).

## Open questions and judgement calls

- **Audio-blocked detection (5.18).** The requirements say the browser autoplay policy blocks audio but not how the app learns that. The design assumes a check of the player's audio-context state after load, with a user-gesture resume as the retry. If Ruffle 0.8.0 exposes no such hook, this part needs a different signal.
- **`srcdoc` inside frames (10.10-10.16).** The requirements give per-document limits but not how a fetched child frame inside a `srcdoc` is counted. The design counts it against the frame limits of the containing document.
- **Constant names.** `MAX_SRCDOC_PER_PAGE` and `MAX_SRCDOC_DEPTH` are proposed names from the requirements.
- **413 and memory.** Buffering the SWF costs up to 50 MB per concurrent request. The requirements do not set a concurrency limit.
- **History header size.** The requirements forbid dropping entries, so the `Cookie` header can grow without a cap. See 2.6.
- **Missing `Location` on a 3xx.** Not covered by 8.x; the code returns the 3xx response and the design keeps that.
- **WebGL `allow-same-origin` for other origins (11.9).** Left unconstrained by the requirements; the code keeps adding it.

---

## Testing Strategy

### Overview

The feature has two distinct layers:

- **Pure logic** (`validateUrl`, `resolveSwfUrl`, `deduplicateUrls`, `detectFlash`) — testable with property-based and unit tests; no network or browser needed.
- **Integration surfaces** (proxy endpoints, Ruffle lifecycle, full end-to-end) — tested with example-based integration tests and a small set of representative scenarios.

### Unit Tests

Focus on specific examples, boundary conditions, and error cases:

- `validateUrl`: empty string, http:// only, https:// with host, ftp:// (rejected), string of 2048 chars (accepted), 2049 chars (rejected).
- `resolveSwfUrl`: absolute URL unchanged, relative path resolved against base, protocol-relative `//` resolved, malformed string → `null`.
- `deduplicateUrls`: already-unique list unchanged, mixed-case duplicates collapsed, insertion order preserved.
- `detectFlash`: each of the four patterns individually; element with no SWF attribute skipped; result is deduplicated.

### Property-Based Tests

Using [fast-check](https://github.com/dubzzz/fast-check) (JavaScript). Each test runs a minimum of **100 iterations**.

| Test | Property | Tag |
|---|---|---|
| Valid URL acceptance | Property 1 | `Feature: flash-player-analyzer, Property 1: Valid URL acceptance` |
| Invalid URL rejection | Property 2 | `Feature: flash-player-analyzer, Property 2: Invalid URL rejection` |
| SWF URL resolution round-trip | Property 3 | `Feature: flash-player-analyzer, Property 3: SWF URL resolution round-trip` |
| Deduplication order + case | Property 4 | `Feature: flash-player-analyzer, Property 4: Deduplication is order-preserving and case-insensitive` |
| Flash detection coverage | Property 5 | `Feature: flash-player-analyzer, Property 5: Flash detection covers all four patterns` |
| Detection skips invalid elements | Property 6 | `Feature: flash-player-analyzer, Property 6: Detection skips elements with no valid SWF attribute` |
| Detection result is deduplicated | Property 7 | `Feature: flash-player-analyzer, Property 7: Detection result is deduplicated` |
| HTML proxy mirrors upstream error status | Property 8 | `Feature: flash-player-analyzer, Property 8: Proxy mirrors upstream HTTP error status for HTML endpoint` |
| SWF proxy mirrors upstream error status | Property 9 | `Feature: flash-player-analyzer, Property 9: Proxy mirrors upstream HTTP error status for SWF endpoint` |
| Flash List rendering preserves order | Property 10 | `Feature: flash-player-analyzer, Property 10: Flash List rendering preserves order` |
| Auto-selection precedence | Property 11 | `Feature: flash-player-analyzer, Property 11: Auto-selection follows the precedence` |
| Success status text contains count and URL | Property 12 | `Feature: flash-player-analyzer, Property 12: Success status text contains count and URL` |
| Error payload to message mapping | Property 13 | `Feature: flash-player-analyzer, Property 13: Error payloads map to the specified message` |
| fetch_failed maps to HTTP 502 | Property 14 | `Feature: flash-player-analyzer, Property 14: fetch_failed maps to HTTP 502 on both endpoints` |
| Redirect limit | Property 15 | `Feature: flash-player-analyzer, Property 15: Redirect limit` |
| SWF 413 from downloaded bytes only | Property 16 | `Feature: flash-player-analyzer, Property 16: SWF 413 depends only on downloaded bytes` |
| Status_Bar one message, hidden only when empty | Property 17 | `Feature: flash-player-analyzer, Property 17: Status_Bar shows one message and hides only when empty` |
| Controls change state together | Property 18 | `Feature: flash-player-analyzer, Property 18: Controls change state together` |
| User re-selection no-op, auto-select reload | Property 19 | `Feature: flash-player-analyzer, Property 19: Re-selecting the Loaded_Item keeps the player` |
| Frame and srcdoc limits | Property 20 | `Feature: flash-player-analyzer, Property 20: Frame and srcdoc limits` |
| History keeps every entry up to 20 | Property 21 | `Feature: flash-player-analyzer, Property 21: History keeps every entry up to 20` |
| Ruffle detection and GAME ordering | Property 22 | `Feature: flash-player-analyzer, Property 22: Ruffle detection by any signal, and GAME ordering` |
| Unscannable Frame fallback | Property 23 | `Feature: flash-player-analyzer, Property 23: Unscannable Frame fallback` |

Each property is implemented by a single fast-check test (at least 100 runs) in `tests/<feature>.propertyN.test.js`. Properties 14 to 16 use the injected `app.locals.safeFetch` and a lowered SWF limit; Property 17 uses Jest fake timers.

### Test Layout

Jest 30 runs 37 suites (314 tests) with `npm test`, using `jest-environment-jsdom` for DOM work, `supertest` for the server, and fast-check for properties. Files are named `<feature>.test.js` or `<feature>.propertyN.test.js`. Areas beyond the original plan: `ssrf.test.js`, `frameDiscovery.*`, `iframeScan`, `detectFlash.json/awayfl/embedded/ruffle`, `detectWebGL.*`, `webglPlayback`, `history`, `cookieHeader`, `flashvars`, `fullscreen`, `foundFlashToggle`, `autoSelectRuffleFirst`, `finalUrlBase`, `globalError`, `ruffleLifecycle`.

### Integration Tests

Example-based tests using a real (or mocked) Express server instance:

- `POST /proxy/html` with a valid URL returns HTML body.
- `POST /proxy/html` with a 15 s-delayed upstream returns `{ error: 'timeout' }`.
- `POST /proxy/html` when upstream returns HTTP 404 returns `{ error: 'http_error', status: 404 }`.
- `POST /proxy/html` when response body > 10 MB returns `{ error: 'too_large' }`.
- `POST /proxy/html` when the upstream fetch fails at network level returns HTTP 502 `{ error: 'fetch_failed', url }` (planned, 14.11).
- `GET /proxy/swf?url=…` returns the full body with `Access-Control-Allow-Origin: *`, `Content-Type: application/x-shockwave-flash`, and `Content-Length` equal to the body size (14.5).
- `GET /proxy/swf?url=…` when upstream 404s returns HTTP 404 `{ error: 'http_error' }`.
- `GET /proxy/swf?url=…` for an over-limit body with no `Content-Length` returns 413 and no SWF headers; a small body with a huge declared `Content-Length` returns 200 (6.8, 14.10).
- `GET /proxy/swf` blocked address returns 403, timeout returns 504, other failure and a 6th redirect return 502 (14.8, 14.12, 14.13).
- Safe fetch: exactly 5 redirects succeed, 6 fail as `fetch_failed`, an unparseable `Location` is blocked (8.9-8.11).
- Fake-timer tests for the 5 s `Analysis aborted.` removal and the 10 s audio-blocked removal, the retry success and failure paths, and cancellation of timers by a replacing message (5.19, 5.20, 7.13).
- Fullscreen: button visible without API and disabled only without a Player; API picked at request time; `Fullscreen unavailable.` on failure; label and `aria-pressed` follow both `fullscreenchange` events (13.x).
- Ruffle script smoke test: pinned version in the URL, `integrity` present, `crossorigin="anonymous"`, no playback before the runtime is loaded (5.5, 5.14-5.17).
- Removed behavior: tests for `cleanupLegacyStorage` and for a 2-chunk hard cap are deleted or rewritten with the planned changes.

### UI / Smoke Tests

- Analyzer section renders with `#url-input`, `#analyze-btn`, `#status-bar`, `#flash-list`, `#player-panel` present in DOM.
- Submit with empty URL: `#url-input` and `#analyze-btn` remain enabled, Status Bar shows error.
- Ruffle `<script>` tag is absent before first SWF selection; present after first selection.
