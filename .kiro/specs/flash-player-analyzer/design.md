# Design Document

## Overview

The Flash Player Analyzer adds a self-contained URL analysis and playback feature to the existing web emulator. The user types a website URL into a new input panel; a lightweight Node.js proxy server fetches the remote page HTML server-side (bypassing CORS), the client-side Analyzer scans the returned HTML for Flash (`SWF`) references using four detection patterns, lists every discovered SWF URL in a Flash List panel, and plays the selected content via the [Ruffle](https://ruffle.rs/) WASM runtime loaded from the official `unpkg` CDN.

The feature is entirely additive — it does not modify the existing CHIP-8 emulator logic. It shares the same `index.html` host page but lives in a dedicated UI section and its own JavaScript module (`analyzer.js`). A separate `server.js` (Node.js / Express) replaces the static-file approach for local development and provides the two proxy endpoints the feature needs.

### Key Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Proxy runtime | Node.js + Express | Already familiar stack for JS projects; minimal surface area; easy to timeout and stream |
| HTML parsing on client | `DOMParser` (browser built-in) | No extra library; produces a real DOM tree that matches the four detection patterns exactly |
| URL deduplication | Case-insensitive full-URL comparison | Matches requirement 3.4 without needing a heavy URL library |
| Ruffle loading | CDN `<script>` tag injected on first use | No local bundling required; loads once per page session |
| SWF delivery | Proxy endpoint pipes binary, sets CORS headers | Lets Ruffle load cross-origin SWFs that would otherwise be blocked |
| Player lifecycle | Destroy-and-recreate on every selection | Simplest way to guarantee clean state; Ruffle does not expose a reliable `reload()` |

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
        ProxyHTML[GET /proxy/html?url=…]
        ProxySWF[GET /proxy/swf?url=…]
    end

    UI -- "POST /proxy/html" --> ProxyHTML
    ProxyHTML -- "fetch remote HTML" --> Internet[(Remote Website)]
    ProxySWF -- "fetch SWF binary\nstream + CORS headers" --> Internet
```

### Request Flow

1. **User submits URL** → `analyzer.js` validates input, calls `POST /proxy/html`.
2. **HTML proxy** fetches remote page, enforces 15 s timeout and 10 MB cap, returns UTF-8 body.
3. **Analyzer parses HTML** using `DOMParser`, applies four detection patterns, resolves and deduplicates SWF URLs, populates the Flash List.
4. **User selects SWF** → Ruffle player is created; Ruffle fetches the SWF via `GET /proxy/swf?url=<swfUrl>`.
5. **SWF proxy** streams the binary back with `Access-Control-Allow-Origin: *` and the original `Content-Type`.

---

## Components and Interfaces

### 2.1 `server.js` — Express Proxy Server

Replaces any static-file serving for local development and exposes two proxy endpoints.

```
POST /proxy/html
  Body: { url: string }
  Success 200: { html: string }
  Error   4xx/5xx: { error: string, status?: number, url: string }

GET /proxy/swf?url=<encoded-absolute-swf-url>
  Success 200: binary stream (application/x-shockwave-flash)
               Access-Control-Allow-Origin: *
  Error   4xx/5xx: HTTP status mirrored from upstream, body: { error: string }
```

Timeout handling:
- HTML fetch: `AbortController` with 15 000 ms signal → returns `{ error: 'timeout', url }`.
- SWF fetch: `AbortController` with 30 000 ms signal → returns `{ error: 'timeout' }`.
- Body size guard: stream the HTML into a buffer; if accumulated bytes exceed 10 MB, abort and return `{ error: 'too_large' }`.

### 2.2 `analyzer.js` — Client-Side Analyzer Module

Exported API:

```javascript
class FlashAnalyzer {
  /** Validate, fetch, parse, and populate the Flash List. */
  async analyze(url: string): Promise<void>

  /** Cancel any in-progress analysis. */
  abort(): void
}
```

Internal helpers:

| Function | Description |
|---|---|
| `validateUrl(url)` | Returns `{ valid, reason }`. Checks non-empty, protocol prefix, length ≤ 2048. |
| `fetchHtml(url)` | Calls `POST /proxy/html`, surfaces proxy errors to Status Bar. |
| `detectFlash(html, baseUrl)` | Parses HTML with `DOMParser`, applies 4 detection patterns, resolves URLs, deduplicates. Returns `string[]`. |
| `resolveSwfUrl(raw, base)` | Wraps `new URL(raw, base)` in a try/catch; returns absolute URL string or `null`. |
| `deduplicateUrls(urls)` | Preserves insertion order; drops duplicates using case-insensitive comparison. |

### 2.3 UI (`index.html` additions)

New DOM regions added below the existing emulator section:

```
#analyzer-section
  #url-form
    #url-input        (text, maxlength=2048)
    #analyze-btn      (submit)
  #status-bar         (aria-live="polite")
  #flash-list         (ul, aria-label="Discovered Flash content")
  #player-panel       (div, min 550×400 px)
```

The existing `<canvas id="screen">` and controls remain untouched.

### 2.4 Ruffle Integration

Ruffle is loaded by injecting a `<script src="https://unpkg.com/@ruffle-rs/ruffle">` tag once, on first use (lazy, to avoid blocking the initial page load). A module-level flag (`ruffleReady`) tracks whether the script has resolved.

Player lifecycle per selection:

```javascript
// Destroy previous player
playerPanel.innerHTML = '';

// Create new player
const ruffle = window.RufflePlayer.newest();
const player = ruffle.createPlayer();
player.style.width  = '550px';
player.style.height = '400px';
playerPanel.appendChild(player);
player.load(proxySwfUrl);   // URL points to /proxy/swf?url=…
```

`player.load()` is a Promise; rejection → Status Bar error with the SWF URL.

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
}

// 4xx/5xx error
interface ProxyHtmlError {
  error: string;         // 'http_error' | 'timeout' | 'too_large' | 'fetch_failed'
  status?: number;       // upstream HTTP status (present for 'http_error')
  url: string;           // the target URL that caused the error
}
```

### ProxySWFRequest / Response

```
GET /proxy/swf?url=<url-encoded-absolute-swf-url>

Success:
  HTTP 200
  Content-Type: application/x-shockwave-flash
  Access-Control-Allow-Origin: *
  Body: binary SWF stream

Error:
  HTTP <upstream-status> or 504
  Content-Type: application/json
  Body: { error: string }
```

### FlashItem (client-side)

```typescript
interface FlashItem {
  absoluteUrl: string;   // fully resolved, deduplicated SWF URL
  proxyUrl: string;      // /proxy/swf?url=<encoded absoluteUrl> for Ruffle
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

The four patterns applied by `detectFlash()`, in order:

| # | Selector / Heuristic | URL Extraction Priority |
|---|---|---|
| 1 | `object[type="application/x-shockwave-flash"]` | `data` → `src` → `<param name="movie">` |
| 2 | `embed[type="application/x-shockwave-flash"]` | `src` → `data` |
| 3 | `object:has(param[name="movie"])` | `<param name="movie">` value → `data` → `src` |
| 4 | `[src$=".swf" i], [data$=".swf" i]` | attribute that matched |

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

### Property 11: No auto-selection for multi-item lists

*For any* `FlashItem` array with length greater than one, the Analyzer SHALL leave `selectedIndex` as `null` after populating the Flash List — no item is automatically selected.

**Validates: Requirements 4.3**

### Property 12: Success status text contains count and URL

*For any* completed analysis that produces a result (zero or more items found), the Status Bar text SHALL contain both the count of Flash items found and the analyzed URL string.

**Validates: Requirements 7.2**

---

## Error Handling

| Error Condition | Source | Handler | User-visible outcome |
|---|---|---|---|
| Empty URL submission | Client | `validateUrl()` | Status Bar: "A URL is required." |
| Invalid URL format | Client | `validateUrl()` | Status Bar: reason string |
| URL > 2048 chars | Client | `validateUrl()` | Status Bar: "URL exceeds maximum allowed length." |
| Proxy HTTP 4xx/5xx | Server → Client | `fetchHtml()` | Status Bar: "HTTP \<status\> from \<url\>" |
| Proxy timeout (HTML) | Server → Client | `fetchHtml()` | Status Bar: "Request timed out for \<url\>" |
| Response too large | Server → Client | `fetchHtml()` | Status Bar: "Response too large for \<url\>" |
| No Flash found | Client | `detectFlash()` | Status Bar: "No Flash content found on \<url\>"; Flash List: empty message |
| Ruffle CDN load failure | Client | `<script onerror>` | Status Bar: "Flash runtime unavailable. Playback blocked." |
| Ruffle `player.load()` rejection | Client | `.catch()` | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| SWF proxy HTTP 4xx/5xx | Server → Ruffle | Ruffle rejection | Status Bar: "Failed to load SWF: \<swfUrl\>" |
| SWF proxy timeout | Server → Ruffle | HTTP 504 → Ruffle rejection | Status Bar: "SWF request timed out: \<swfUrl\>" |
| Unhandled JS exception | Client | `window.onerror` / try-catch | Status Bar: "Unexpected error during analysis of \<url\>"; Analyzer returns to idle |

All errors that terminate analysis must re-enable `#url-input` and `#analyze-btn` within 100 ms (req. 1.5).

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
| No auto-selection for multi-item lists | Property 11 | `Feature: flash-player-analyzer, Property 11: No auto-selection for multi-item lists` |
| Success status text contains count and URL | Property 12 | `Feature: flash-player-analyzer, Property 12: Success status text contains count and URL` |

### Integration Tests

Example-based tests using a real (or mocked) Express server instance:

- `POST /proxy/html` with a valid URL returns HTML body.
- `POST /proxy/html` with a 15 s-delayed upstream returns `{ error: 'timeout' }`.
- `POST /proxy/html` when upstream returns HTTP 404 returns `{ error: 'http_error', status: 404 }`.
- `POST /proxy/html` when response body > 10 MB returns `{ error: 'too_large' }`.
- `GET /proxy/swf?url=…` streams binary with `Access-Control-Allow-Origin: *` and `Content-Type: application/x-shockwave-flash`.
- `GET /proxy/swf?url=…` when upstream 404s returns HTTP 404.

### UI / Smoke Tests

- Analyzer section renders with `#url-input`, `#analyze-btn`, `#status-bar`, `#flash-list`, `#player-panel` present in DOM.
- Submit with empty URL: `#url-input` and `#analyze-btn` remain enabled, Status Bar shows error.
- Ruffle `<script>` tag is absent before first SWF selection; present after first selection.
