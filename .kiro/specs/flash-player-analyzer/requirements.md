# Requirements Document

## Introduction

The Flash Player Analyzer is a browser-based application. The user enters a website URL, the Analyzer fetches that page through a server-side Proxy, finds Flash content (SWF files and Flash embeds) and HTML5/WebGL games on it, and plays the selected Item in the page. Flash content is played with the Ruffle emulator, loaded from a pinned CDN version with Subresource Integrity. WebGL games are shown in a sandboxed iframe.

The scope covers:

- URL input, validation, and submission state (Requirement 1).
- Page fetching through the Proxy and the resulting error messages (Requirement 2).
- Flash detection in the page HTML and in scripts, JSON data, and Ruffle markup (Requirements 3 and 9).
- Scanning of embedded Frames within bounded depth, count, and time (Requirement 10).
- The Flash_List, auto-selection, and Item selection (Requirement 4).
- Playback with Ruffle, including audio and runtime loading (Requirement 5).
- WebGL game detection and playback (Requirement 11).
- SWF delivery through the Proxy (Requirement 6) and the Proxy API contract (Requirement 14).
- Status feedback (Requirement 7).
- SSRF protection of the Proxy (Requirement 8).
- A History of the last 20 analyzed pages kept in cookies (Requirement 12).
- Fullscreen playback (Requirement 13).
- Server configuration and static hosting (Requirement 15).
- A fallback for Frames that the Proxy cannot scan (Requirement 16).

The Server is a Node.js 18+ Express 5 application. The client is vanilla JavaScript with no build step.
Because the Proxy fetches arbitrary user-supplied URLs, SSRF protection is the most important security property of the Server.

## Glossary

- **Analyzer**: The client subsystem that accepts a URL input, fetches the target page, and extracts Flash references and WebGL games from the HTML/DOM.
- **Server**: The Node.js Express process that hosts the Proxy, the SSRF_Guard, and the static client files.
- **UI**: The browser page of the application, including the URL_Input, Submit_Button, Flash_List, Player_Panel, Status_Bar, History_Panel, and Fullscreen_Button.
- **Flash_Content**: Any SWF file or Flash embed discovered on the analyzed page.
- **SWF**: ShockWave Flash binary format; the executable content file played by a Flash runtime.
- **Ruffle**: The open-source, WASM-based Flash Player emulator used to render and play SWF files in-browser.
- **Proxy**: A server-side relay endpoint that fetches remote URLs on behalf of the browser to avoid CORS restrictions.
- **URL_Input**: The text field where the user enters the target website address.
- **Submit_Button**: The button that submits the URL_Input for analysis.
- **Flash_List**: The UI panel listing all discovered Items on the analyzed page.
- **Player_Panel**: The in-page area where the selected Item is played (Ruffle for a Flash_Item, an iframe for a WebGL_Item).
- **Player**: The Ruffle player instance or the WebGL iframe that the Player_Panel currently holds.
- **Status_Bar**: The UI element that displays one message at a time (progress, result, or error text) to the user. Any new message replaces the current message (Requirement 7.12), and the Status_Bar can host an interactive control that belongs to the current message (Requirement 5.19). The Status_Bar is hidden while it has no message to display and visible while it displays a message (Requirement 7.14).
- **Fullscreen_Button**: The UI button that enters and exits fullscreen for the Player.
- **History_Panel**: The UI panel that lists the History entries.
- **SSRF_Guard**: The server-side check that stops the Proxy from fetching private, loopback, link-local, or reserved addresses. It is implemented as a safe fetch that validates the URL and every redirect hop and connects to the validated IP address.
- **Error_Code**: One of `missing_url`, `http_error`, `too_large`, `blocked`, `timeout`, or `fetch_failed`, returned by the Proxy as `{ error: <code> }`.
- **Flash_Item**: An Item that is Flash_Content (a SWF URL).
- **WebGL_Item**: A discovered HTML5/WebGL game (not a SWF) that appears in the Flash_List with an engine badge.
- **Item**: A Flash_Item or a WebGL_Item in the Flash_List.
- **History**: The list of the last 20 analyzed pages, stored in first-party cookies.
- **HistoryStore**: The client component that reads, writes, and bounds the History.
- **Remembered_URL**: The URL of the last Item the user selected for an analyzed page, stored in that page's History entry.
- **Loaded_Item**: The Item that the Player_Panel currently has loaded. A user re-selecting the Loaded_Item keeps the same player instance (Requirement 5.9, 5.10). An automatic selection of the Loaded_Item at the end of a successful analysis reloads it (Requirement 5.11). Two Items are the same Item WHEN they have the same kind (Flash or WebGL) and the same URL, compared case-insensitively.
- **Terminal_Event**: The end of an analysis that started from a valid submission, by success (results produced), failure (error reported), or abort (cancelled or reset to `idle`). A submission rejected by validation starts no analysis and has no Terminal_Event. A Replaced_Analysis has no Terminal_Event.
- **Replaced_Analysis**: A running analysis that is superseded when a newer analysis starts (for example when the user selects a History entry while another analysis runs). A Replaced_Analysis ends without a result, error, or state change of its own.
- **Frame**: An `<iframe>`, `<frame>`, or `srcdoc` document on the analyzed page that the Analyzer fetches (or, for `srcdoc`, reads directly) and scans for more content.
- **Unscannable_Frame**: A Frame whose fetch failed with a failure that Requirement 16.2 lists, so that a browser might still load the Frame although the Proxy could not.
- **Fallback_Item**: A WebGL_Item with `engine` `frame` that stands for an Unscannable_Frame. Its URL is the Frame URL, and the Flash_List shows it with the badge `Frame`.

---

## Requirements

### Requirement 1: URL Input and Submission

**User Story:** As a user, I want to type a website URL into a text field and submit it for analysis, so that the system can begin searching for Flash content on that page.

#### Acceptance Criteria

1. THE URL_Input SHALL accept text input of up to 2048 characters and SHALL not enter any character typed or pasted beyond the 2048th character.
2. WHEN the user submits a URL, THE Analyzer SHALL validate that the input is a non-empty string beginning with `http://` or `https://` followed by at least one non-whitespace character.
3. IF the submitted URL fails validation, THEN THE Status_Bar SHALL display an error message indicating the reason for rejection.
4. WHEN a valid URL is submitted, THE Analyzer SHALL disable the URL_Input and the Submit_Button in the same synchronous step, before initiating the fetch.
5. WHEN an analysis reaches a Terminal_Event, THE Analyzer SHALL re-enable the URL_Input and the Submit_Button together in the same synchronous step, within 100ms of the Terminal_Event.
6. IF the URL_Input contains no characters when the user attempts submission, THEN THE Status_Bar SHALL display an error message indicating that a URL is required.
7. IF a URL exceeding 2048 characters reaches submission by a means other than typing or pasting into the URL_Input (for example a programmatically set value, since criterion 1 prevents longer input from being entered), THEN THE Status_Bar SHALL display an error message indicating the URL exceeds the maximum allowed length.
8. WHEN an analysis reaches a Terminal_Event, THE Analyzer SHALL clear the text of the URL_Input within 100ms of the Terminal_Event.
9. WHEN a valid URL is submitted, THE Analyzer SHALL keep the URL_Input and the Submit_Button in the same enabled or disabled state at every instant, so that no instant exists at which only one of them is disabled (criteria 4 and 5).
10. WHEN a submission is rejected by validation (criteria 3, 6, or 7), THE Analyzer SHALL keep the text of the URL_Input unchanged.
11. WHEN a newer analysis replaces a running analysis (a Replaced_Analysis), THE Analyzer SHALL keep the URL_Input and the Submit_Button disabled and SHALL leave the text of the URL_Input unchanged until the newest analysis reaches its Terminal_Event. The Replaced_Analysis has no Terminal_Event, so criteria 5 and 8 apply only to the newest analysis.
12. WHEN a submission is rejected by validation (criteria 3, 6, or 7), THE Analyzer SHALL keep the URL_Input and the Submit_Button enabled.
13. WHEN a submission is rejected by validation (criteria 3, 6, or 7), THE Analyzer SHALL not initiate a fetch.
14. WHEN a valid URL is submitted, THE Status_Bar SHALL replace the message it currently displays (for example the found-count message of Requirement 7.2) with `Analyzing <url>…` (Requirement 7.1, 7.12).

---

### Requirement 2: Remote Page Fetching via Proxy

**User Story:** As a user, I want the system to retrieve the HTML of the target website on my behalf, so that cross-origin restrictions do not prevent analysis.

#### Acceptance Criteria

1. WHEN a valid URL is submitted, THE Proxy SHALL fetch the HTML content of the target URL server-side and return the response body to the Analyzer within the time limit of criterion 4.
2. THE Proxy SHALL forward the response body as UTF-8 encoded text to the Analyzer.
3. IF the Proxy receives a non-success HTTP response from the target URL, THEN THE Proxy SHALL return the error payload `{ error: 'http_error', status, url }` to the Analyzer, containing the HTTP status code and the target URL that produced the error (Requirement 14.4 defines the HTTP status of the Proxy response).
4. IF the Proxy does not receive a complete response from the target URL within 15 seconds of the request being initiated, THEN THE Proxy SHALL return the error payload `{ error: 'timeout', url }` to the Analyzer (Requirement 14.4).
5. IF the Proxy returns an error payload, THEN THE Status_Bar SHALL display a message built from the Error_Code: `HTTP <status> from <url>` for `http_error` with a real HTTP status of 100 or higher, `Request timed out for <url>` for `timeout`, `Response too large for <url>` for `too_large`, `A URL is required.` for `missing_url`, and `Failed to fetch <url>` for any other code.
6. IF the response body size exceeds 10 MB, THEN THE Proxy SHALL return the error payload `{ error: 'too_large' }` to the Analyzer (Requirement 14.3 defines the HTTP status).
7. THE Proxy SHALL apply the 15 second limit of criterion 4 to the whole download, not only to the arrival of the response headers.
8. WHEN the Proxy response contains `finalUrl` (Requirement 14.1), THE Analyzer SHALL use it as the base for resolving relative URLs.
9. WHEN the Proxy responds with a non-2xx HTTP status and a JSON body containing an `error` field, THE Analyzer SHALL read the Error_Code from that body and THE Status_Bar SHALL display the message defined in criterion 5 for that Error_Code, including `Failed to fetch <url>` for `fetch_failed` returned with HTTP 502.
10. IF the Proxy response to the HTML fetch is not valid JSON (for example a non-2xx response with a non-JSON body, or a network failure), THEN THE Analyzer SHALL stop processing and THE Status_Bar SHALL display `Failed to fetch <url>`.
11. IF the proxy fetch fails at network level (no real HTTP status received, status 0) and a JSON body with an `error` field is present, THEN THE Analyzer SHALL treat the failure as a network failure and THE Status_Bar SHALL display `Failed to fetch <url>`, not `HTTP 0 from <url>`.
12. IF the Proxy returns an error payload, THEN THE Analyzer SHALL stop processing without producing output.

---

### Requirement 3: Flash Content Detection

**User Story:** As a user, I want the system to scan the fetched HTML for all instances of Flash content, so that I can see every SWF file embedded on the page.

#### Acceptance Criteria

1. WHEN the Proxy returns HTML, THE Analyzer SHALL parse the HTML and identify all Flash references using the following detection patterns:
   - `<object>` elements with `type="application/x-shockwave-flash"`
   - `<embed>` elements with `type="application/x-shockwave-flash"`
   - `<object>` elements containing a `<param name="movie">` child element
   - Any element with a `src` or `data` attribute whose value ends with `.swf` (case-insensitive), optionally followed by a query string or fragment
2. FOR EACH detected Flash reference, THE Analyzer SHALL extract the SWF URL from the first attribute that is present, in this priority order:
   - `<object>` elements: `data`, then `src`, then the `<param name="movie">` value
   - `<embed>` elements: `src`, then `data`
   - `<object>` elements detected only through `<param name="movie">`: the `<param name="movie">` value, then `data`, then `src`
3. THE Analyzer SHALL resolve each extracted SWF URL to an absolute URL, using the `finalUrl` of the fetched page (Requirement 2.8) as the base for relative and protocol-relative URLs.
4. THE Analyzer SHALL deduplicate SWF URLs using case-insensitive comparison of the full absolute URL so that URLs differing only in case appear only once in the Flash_List.
5. WHEN no Flash references are found in the HTML, THE Status_Bar SHALL display a message indicating that no Flash content was detected on the page (text defined in Requirement 7.11).
6. IF a SWF URL cannot be resolved to a valid absolute URL due to a malformed or unresolvable value, THEN THE Analyzer SHALL skip that entry and continue processing remaining Flash references without reporting an error to the user.
7. IF none of the attributes listed in criterion 2 is present on a detected element, THEN THE Analyzer SHALL skip that element without adding an entry to the Flash_List and without reporting an error to the user.

---

### Requirement 4: Flash Content Listing

**User Story:** As a user, I want to see a list of all discovered Flash content items, so that I can choose which one to play.

#### Acceptance Criteria

1. WHEN at least one Item is found, THE Flash_List SHALL display each Item showing its resolved absolute URL.
2. THE Flash_List SHALL display Flash_Items in the order they were discovered (page first, then Frames), followed by WebGL_Items.
3. WHEN no Item is selected automatically (criteria 4 and 8 of this Requirement, or Requirement 11.4), THE Player_Panel SHALL display the placeholder `Select a Flash item to play it here` until the user explicitly selects an Item, regardless of the number of Items in the Flash_List.
4. WHEN the Flash_List contains exactly one Item, THE Analyzer SHALL automatically select and load that Item into the Player_Panel while keeping that Item visible in the Flash_List.
5. WHEN an analysis completes, THE Flash_List SHALL replace all previously listed Items with the new results.
6. IF no Item is found after analysis completes, THEN THE Flash_List SHALL display a message indicating that no Flash content was found and THE Analyzer SHALL hide the Flash_List summary.
7. WHEN the user selects an Item, THE Analyzer SHALL record that Item's URL as the Remembered_URL in the History entry of the analyzed page, if the page has a History entry.
8. WHEN an analysis completes and the Remembered_URL for the analyzed URL is the URL of one of the found Items, THE Analyzer SHALL select that Item.
9. WHEN the user clicks an Item or presses Enter or Space while the Item has keyboard focus, THE Analyzer SHALL select that Item.
10. THE Analyzer SHALL apply automatic selection in this precedence: first criterion 8 (Remembered_URL), then Requirement 11.4 (a Flash_Item before any WebGL_Item when the Flash_List holds both kinds), then criterion 4 (exactly one Item). WHEN none of these selects an Item, criterion 3 applies.
11. WHEN at least one Item is found, THE Flash_List SHALL stay collapsed under the summary `Found Flash content (<n> item[s])` until the user opens it.
12. WHEN at least one Item is found, THE UI SHALL display the Flash_List summary of criterion 11 together with the Status_Bar found-count message of Requirement 7.2, which stays displayed until another message replaces it (Requirement 7.12).

---

### Requirement 5: SWF Playback via Ruffle

**User Story:** As a user, I want to click a discovered Flash item and have it play immediately in the page, so that I can interact with the Flash content without a separate Flash plugin.

#### Acceptance Criteria

1. WHEN the user selects a Flash_Item from the Flash_List, THE Player_Panel SHALL load and render the selected SWF using the Ruffle runtime.
2. THE Ruffle runtime SHALL be loaded from the official Ruffle CDN origin (`unpkg.com`), so that no local bundling is required.
3. WHEN Ruffle finishes loading the SWF, THE Player_Panel SHALL display the rendered Flash content scaled to fit the panel, keeping the SWF's aspect ratio (4:3 until the stage size is known), without letterbox bars.
4. IF Ruffle fails to load or render the SWF, THEN THE Status_Bar SHALL display an error message that identifies the SWF URL that failed to load.
5. WHILE the Ruffle runtime has not been confirmed loaded (still loading, failed to load, or not requested), THE Player_Panel SHALL block playback of any selected SWF. Criterion 8 defines the message for a failed runtime load.
6. WHEN a different Item is selected from the Flash_List, THE Player_Panel SHALL destroy and remove the current Ruffle player instance, then create a new Ruffle player instance for the newly selected SWF.
7. WHERE the SWF file requires audio, THE Ruffle runtime SHALL request browser audio permission and play audio output when permission is granted.
8. IF the Ruffle CDN script fails to load, THEN THE Status_Bar SHALL display an error message indicating the runtime is unavailable.
9. WHEN the user selects the Loaded_Item again, THE Player_Panel SHALL continue playback without interruption.
10. WHEN the user selects the Loaded_Item again (criterion 9), THE Player_Panel SHALL keep the current Ruffle player instance and SHALL neither destroy nor recreate it.
11. WHEN the Analyzer selects an Item automatically at the end of a successful analysis (Requirement 4.4, Requirement 4.8, Requirement 11.4, or the Remembered_URL resume of Requirement 12.12) and that Item is the Loaded_Item, THE Player_Panel SHALL destroy the current Ruffle player or iframe and load the Item again (a fresh load), for Flash Items and for WebGL and Fallback Items. Criteria 9 and 10 apply only to the user selecting the Loaded_Item again. A failed, aborted, or Replaced_Analysis SHALL leave the Player_Panel untouched (no reload, no clearing).
12. IF the browser denies audio permission for an SWF that requires audio, THEN THE Player_Panel SHALL continue to render and play the SWF visually with audio muted.
13. IF the browser denies audio permission for an SWF that requires audio, THEN THE Status_Bar SHALL not display an error for the denial.
14. THE Ruffle runtime script URL SHALL name one exact pinned version (currently 0.8.0) and SHALL use no floating tag or version range such as `latest`.
15. THE Ruffle runtime script element SHALL carry an `integrity` attribute holding the Subresource Integrity hash of the pinned file, so that a tampered file is rejected.
16. THE Ruffle runtime script element SHALL carry the `crossorigin` attribute (currently `anonymous`), so that the browser can verify the integrity hash of the cross-origin file.
17. THE Analyzer SHALL satisfy criteria 2, 14, 15, and 16 together.
18. IF the browser grants audio permission for an SWF that requires audio AND the browser autoplay policy blocks audio output until a user gesture, THEN THE Status_Bar SHALL display a message indicating that audio is blocked, using the same error display as criteria 4 and 8, replacing the current message (Requirement 7.12). The audio-blocked message text is `Audio is blocked by the browser.` Criteria 12 and 13 cover denied permission only.
19. WHEN audio is blocked by the autoplay policy after permission was granted (criterion 18), THE Status_Bar SHALL display, together with the audio-blocked message, a retry control. WHEN the user activates the retry control, THE Analyzer SHALL reattempt to start the audio of the Loaded_Item (re-initiate the audio connection) and, WHEN the reattempt succeeds, THE Status_Bar SHALL remove the audio-blocked message and the retry control (the Status_Bar then has no message to display, Requirement 7.14). WHEN the user activates the retry control and the reattempt fails (audio is still blocked), THE Status_Bar SHALL display the audio-blocked message and the retry control again and the 10 second display of criterion 20 SHALL restart.
20. WHEN 10 seconds have passed since the audio-blocked message was displayed (or redisplayed after a failed retry, criterion 19) and no other message has replaced it, THE Status_Bar SHALL remove the audio-blocked message and the retry control of criterion 19 (the Status_Bar then has no message to display, Requirement 7.14). WHEN another message replaces the audio-blocked message earlier (Requirement 7.12), THE Status_Bar SHALL remove the retry control and cancel the pending 10 second removal. The 10 second timer applies only to the audio-blocked message (Requirement 7.2 and 7.13 list the timed messages).

---

### Requirement 6: SWF Proxy Delivery

**User Story:** As a user, I want the SWF binary to be accessible to the Ruffle runtime even when the source server enforces CORS, so that playback is not blocked by browser security policy.

#### Acceptance Criteria

1. WHEN a SWF URL is selected for playback, THE Proxy SHALL fetch the SWF binary from the resolved absolute URL and deliver it to the browser (criteria 6 and 7 and Requirement 14.5 define when delivery starts).
2. THE Proxy SHALL set `Access-Control-Allow-Origin: *` on the SWF response so that Ruffle can load the asset cross-origin.
3. THE Proxy SHALL set the `Content-Type` header of the SWF response to `application/x-shockwave-flash`.
4. IF the upstream SWF response has an HTTP 4xx or 5xx status, THEN THE Proxy SHALL respond as defined in Requirement 14.7.
5. IF the Proxy does not receive a complete SWF binary response within 30 seconds, THEN THE Proxy SHALL respond as defined in Requirement 14.12. The 30 second limit SHALL cover the whole download.
6. THE Proxy SHALL limit the SWF size to 50 MB of actually downloaded bytes and SHALL respond as defined in Requirement 14.10 WHEN that limit is exceeded.
7. WHEN the upstream response has a success status, THE Proxy SHALL buffer the upstream SWF body up to the 50 MB limit before sending any response headers (Requirements 14.5 and 14.10).
8. THE Proxy SHALL base the 413 decision of criterion 6 on actual downloaded bytes only, regardless of whether the upstream response declares a `Content-Length` and regardless of its value.
9. IF the Proxy responds to a SWF request as defined in criterion 4 or 5, THEN THE Status_Bar SHALL display the error message of Requirement 5.4, identifying the failed or timed-out SWF URL.

---

### Requirement 7: Analysis Status Feedback

**User Story:** As a user, I want to see the current state of analysis at all times, so that I know whether the system is working, idle, or has encountered an error.

#### Acceptance Criteria

1. WHILE an analysis is in progress, THE Status_Bar SHALL display the text `Analyzing <url>…`.
2. WHEN the Frame scan concludes (immediately after the page analysis when no Frames are scanned) and analysis completes with at least one Item, THE Status_Bar SHALL display the text `Found <n> Flash item[s] on <url>` (with the analyzed URL and the suffixes of criteria 5, 7, and 10) in place of the criterion 9 text, and SHALL keep that text displayed until another message replaces it (criterion 12), with no automatic hiding. The only messages that disappear without being replaced are the `Analysis aborted.` message (criterion 13) and the audio-blocked message (Requirement 5.20). THE Status_Bar SHALL not hide when the scan ends or when the Flash_List and the automatic selection of Requirement 4 have been applied.
3. IF an analysis fails or an unhandled exception occurs during analysis, THEN THE Status_Bar SHALL display a message that describes the failed operation and the URL involved. Criterion 8 and Requirement 1.5 apply to the resulting Terminal_Event.
4. WHILE the Status_Bar is displayed (including while it shows the found-count message of criterion 2 after a successful analysis), THE Status_Bar SHALL sit in its normal position in the page layout before the page is scrolled and SHALL remain pinned to the top of the viewport once the page has scrolled.
5. WHEN WebGL_Items are found, THE Status_Bar text SHALL show the total count with the Flash and WebGL split as `(<f> Flash, <w> WebGL)` (criterion 10 defines the frame-related text).
6. WHEN no Item is found but the page uses Ruffle, THE Status_Bar SHALL say that the SWF URL is set at runtime and could not be read, instead of the text of criterion 11.
7. WHEN Items were found on a page that uses Ruffle, THE Status_Bar text SHALL include `(page embeds Ruffle)`.
8. WHEN an unhandled exception occurs or an analysis is aborted, THE Analyzer SHALL return its state to `idle`, regardless of whether the analysis also counts as a failure under criterion 3.
9. WHILE Frames are being scanned, THE Status_Bar SHALL display the text `Scanning frame <n> of <total>…`, independent of criterion 1, until the Frame scan concludes and criterion 2, 6, or 11 applies.
10. WHEN any Items came from Frames, THE Status_Bar text SHALL append `(including <k> from embedded frames)`, whether or not WebGL_Items were found.
11. WHEN analysis completes with no Item (and criterion 6 does not apply), THE Status_Bar SHALL display `No Flash content found on <url>` and keep it displayed until another message replaces it (criterion 12).
12. WHEN the UI has a new message to show in the Status_Bar (including a validation or analysis error, `Analyzing <url>…`, `Scanning frame <n> of <total>…`, a result message, the `Analysis aborted.` message of criterion 13, and the audio-blocked message of Requirement 5.18), THE Status_Bar SHALL replace the message it currently displays with the new message and SHALL cancel any pending timed removal of the replaced message (criterion 13, Requirement 5.20). WHEN, after a failed audio retry (Requirement 5.19), THE Status_Bar displays the audio-blocked message and the retry control again, THE Status_Bar SHALL restart the 10 second display of Requirement 5.20 and SHALL cancel any previously pending 10 second timer, so that only one 10 second timer is pending at any time.
13. WHEN an analysis is aborted (a Terminal_Event, not a Replaced_Analysis), THE Status_Bar SHALL replace the `Analyzing <url>…` message with the message `Analysis aborted.`, display it for 5 seconds, and then remove it (the Status_Bar then has no message to display, criterion 14). WHEN any other return to `idle` occurs (criterion 8), THE Status_Bar SHALL keep displaying its current message, and the next message replaces it (criterion 12). The 5 second timer applies only to the `Analysis aborted.` message; every other message stays displayed until replaced, except the audio-blocked message (Requirement 5.20).
14. WHILE the Status_Bar has no message to display (before any message has been shown since the page loaded, after the `Analysis aborted.` message has been displayed for 5 seconds per criterion 13, after the audio-blocked message has been displayed for 10 seconds per Requirement 5.20, or after a successful audio retry per Requirement 5.19), THE Status_Bar SHALL be hidden. WHEN a message is displayed (criterion 12), THE Status_Bar SHALL be visible.

---

### Requirement 8: SSRF Protection

**User Story:** As the operator, I want the Proxy to refuse requests to internal addresses, so that users cannot use it to reach private services.

#### Acceptance Criteria

1. THE Proxy SHALL send every outbound request through the SSRF_Guard, except as provided in criterion 6.
2. THE SSRF_Guard SHALL reject URLs that are not `http:` or `https:`, URLs that cannot be parsed, the host names `localhost` and `*.localhost`, and hosts that resolve to private, loopback, link-local, multicast, unspecified, or otherwise reserved IPv4 or IPv6 addresses. THE SSRF_Guard SHALL treat an address that cannot be parsed as blocked.
3. THE SSRF_Guard SHALL follow redirects manually (at most 5) and validate every hop.
4. THE SSRF_Guard SHALL connect to the validated IP address, so that a second DNS lookup cannot return a different address (DNS rebinding).
5. WHEN the SSRF_Guard blocks a request, THE Proxy SHALL return `{ error: 'blocked' }`, with the HTTP status defined in Requirement 14.4 for `/proxy/html` and in Requirement 14.8 for `/proxy/swf`.
6. WHERE `ALLOW_PRIVATE_HOSTS=1` is set, THE Proxy SHALL skip the SSRF_Guard. This setting is for local development only.
7. WHEN a host name resolves to more than one address, THE SSRF_Guard SHALL block the request if any resolved address is blocked.
8. THE SSRF_Guard SHALL apply the IPv4 block rules to IPv4 addresses embedded in IPv6 addresses (IPv4-mapped, IPv4-compatible, NAT64, and 6to4) and SHALL block Teredo, unique-local, link-local, site-local, multicast, and documentation IPv6 ranges.
9. IF a request receives a 6th redirect response (6 or more redirects), THEN THE SSRF_Guard SHALL fail the request, and THE Proxy SHALL respond with HTTP 502 and `{ error: 'fetch_failed' }` on both `/proxy/html` (Requirement 14.11) and `/proxy/swf` (Requirement 14.13), not with `blocked`.
10. IF a redirect has an unparseable `Location` value, THEN THE SSRF_Guard SHALL treat the request as blocked.
11. WHEN a request is redirected exactly 5 times, THE SSRF_Guard SHALL follow all 5 redirects, validating every hop, and THE Proxy SHALL handle the final response normally.
12. WHENEVER the SSRF_Guard treats an address or URL as blocked (including a redirect-hop address, an unparseable address, and an unparseable URL), THE SSRF_Guard SHALL reject the request in that same step, so that a blocked address and a rejected request always coincide.

---

### Requirement 9: Extended Flash Detection

**User Story:** As a user, I want the Analyzer to find Flash on pages that do not use plain `<embed>` or `<object>` tags, so that more sites work.

#### Acceptance Criteria

1. THE Analyzer SHALL also match the `application/vnd.adobe.flash.movie` type, in addition to the detection patterns of Requirement 3.1 (which include `.swf` URLs followed by a query string or fragment).
2. THE Analyzer SHALL find SWF URLs in inline scripts, JSON data (including `__NEXT_DATA__`/`__NUXT_DATA__` and nested JSON strings), and AwayFL-style config entries, scanning at most 500 KB of text per script.
3. THE Analyzer SHALL ignore `javascript:`, `data:`, `blob:`, and `vbscript:` URLs found in scripts and Ruffle custom tags.
4. THE Analyzer SHALL read `flashvars` and `base` from element attributes and `<param>` children.
5. WHEN playing an Item with `flashvars`, THE Player_Panel SHALL pass them to Ruffle as `parameters`.
6. THE Analyzer SHALL classify the page as using Ruffle WHEN at least one of three independently checked signal types matches: a script reference (a `<script src>` naming `ruffle.js`, `@ruffle-rs/ruffle`, or `ruffle.rs`), a Ruffle custom tag (`<ruffle-embed>`, `<ruffle-object>`, or `<ruffle-player>`), or Ruffle API use (`RufflePlayer`, `ruffle.createPlayer(`, `ruffle.newest(`, or a `loaderType` of `ruffle`).
7. THE Analyzer SHALL treat `<ruffle-embed>`, `<ruffle-object>`, and `<ruffle-player>` elements as Flash references and read their SWF URL from `src`, `data`, or a `movie`/`src` param.
8. THE Analyzer SHALL scan markup embedded in attribute values (up to 2 levels deep) that contains Flash references.
9. THE Analyzer SHALL keep a `?query` of a SWF URL as part of the URL and SHALL not treat it as `flashvars`.
10. WHEN the Analyzer classifies a page as using Ruffle (criterion 6), THE Status_Bar SHALL report it as defined in Requirements 7.6 and 7.7.
11. THE Analyzer SHALL not list `fonts.swf` from AwayFL-style config entries.
12. THE Analyzer SHALL order AwayFL-style config entries marked `"resourceType":"GAME"` before the other `.swf` AwayFL-style config entries, keeping the discovery order within each group.
13. THE Analyzer SHALL ignore Ruffle runtime files (`ruffle*.js`, `*.wasm`) from every source.
14. WHEN the same SWF appears more than once, THE Analyzer SHALL keep the first position and take `flashvars` and `base` from the first occurrence that has them.
15. WHEN playing an Item with a `base`, THE Player_Panel SHALL pass it as Ruffle's `base`.

---

### Requirement 10: Frame Scanning

**User Story:** As a user, I want the Analyzer to look inside embedded frames, so that games hosted in an iframe are found.

#### Acceptance Criteria

1. THE Analyzer SHALL find Frame sources in `<iframe src>`, `<frame src>`, `srcdoc`, markup inside attribute values, script-created frames, and frames set through script variables.
2. THE Analyzer SHALL fetch and scan Frames through the Proxy, and SHALL scan `srcdoc` documents directly without a fetch. Criteria 10 to 16 define the scan limits.
3. THE Analyzer SHALL skip known ad and tracker Frame URLs without counting them toward the per-document limit of criterion 12, so that a filtered URL does not consume one of the 5 slots (as for duplicates in criterion 9).
4. THE Analyzer SHALL merge Items from the page and its Frames, removing duplicates case-insensitively, and SHALL keep the position of the first occurrence.
5. WHEN analysis is aborted, THE Analyzer SHALL stop scanning Frames.
6. IF a Frame cannot be fetched, is blocked, or exceeds the time budget, THEN THE Analyzer SHALL skip that Frame without reporting an error. Requirement 16 defines the failures for which the skipped Frame URL becomes a Fallback_Item.
7. WHEN a Frame URL redirects, THE Analyzer SHALL use the Frame's `finalUrl` as the base for resolving URLs found in that Frame.
8. WHEN an analysis is aborted mid-scan, THE Analyzer SHALL discard all Frame-derived Items and return only page-level Items.
9. WHEN a Frame source URL duplicates an already-scanned URL (compared case-insensitively, ignoring the URL fragment), THE Analyzer SHALL skip that URL without scanning it again and without counting it toward the per-document limit of criterion 12, so that the duplicate does not consume one of the 5 slots.
10. THE Analyzer SHALL scan at most 5 `srcdoc` documents per document (`MAX_SRCDOC_PER_PAGE`), counted separately from the child-Frame limit of criterion 12, so that a `srcdoc` document consumes none of the 5 child-Frame slots of its document.
11. THE Analyzer SHALL scan nested `srcdoc` documents inside a `srcdoc` document up to a `srcdoc` nesting depth of 3 (`MAX_SRCDOC_DEPTH`), counted separately from the Frame depth limit of criterion 13, so that scanning a `srcdoc` document does not increase the Frame depth.
12. THE Analyzer SHALL scan at most 5 child Frames per document (`MAX_FRAMES_PER_PAGE`), not counting `srcdoc` documents: the page and each scanned Frame may each contribute up to 5 child Frames, regardless of how many Frames exist elsewhere in the tree.
13. THE Analyzer SHALL limit the Frame depth to 5 (`MAX_FRAME_DEPTH`), not counting `srcdoc` nesting.
14. THE Analyzer SHALL run at most 3 Frame fetches at once (`FRAME_CONCURRENCY`).
15. THE Analyzer SHALL limit the total Frame scan time to 20 seconds (`FRAME_SCAN_BUDGET_MS`).
16. IF a `srcdoc` document exceeds the limit of criterion 10 or criterion 11, THEN THE Analyzer SHALL skip that `srcdoc` document without scanning it and without reporting an error.

---

### Requirement 11: WebGL Game Detection and Playback

**User Story:** As a user, I want to see HTML5/WebGL games found on a page, so that I can open them even though Ruffle cannot run them.

#### Acceptance Criteria

1. THE Analyzer SHALL detect WebGL games from concrete engine signals: Unity, PlayCanvas, Godot, Construct, Phaser, Three.js, CreateJS (Animate), AwayFL, and a generic WebGL fallback. A bare `<canvas>` SHALL NOT count as a signal.
2. THE Flash_List SHALL label each WebGL_Item with a badge for its engine.
3. WHEN a WebGL_Item is selected, THE Player_Panel SHALL show the page in a sandboxed iframe.
4. WHEN the Flash_List holds one or more Flash_Items together with one or more WebGL_Items, THE Analyzer SHALL select the first Flash_Item in discovery order (Ruffle first), unless Requirement 4.8 selects the Remembered_URL Item.
5. WHEN a WebGL_Item is found in a Frame, THE Analyzer SHALL use the Frame URL as the WebGL_Item URL, and THE Analyzer SHALL list at most one such Frame-found WebGL_Item per Frame URL, compared case-insensitively. This deduplication applies only to WebGL_Items found in Frames.
6. IF a WebGL_Item URL is not an `http:` or `https:` URL, THEN THE Status_Bar SHALL display `Cannot embed <url>: only http(s) URLs are allowed.` and THE Player_Panel SHALL not create an iframe.
7. WHEN a Flash_Item is selected after a WebGL_Item, THE Player_Panel SHALL remove the WebGL iframe before loading Ruffle.
8. WHEN the WebGL_Item URL has the same origin as the analyzer page, THE Player_Panel SHALL omit `allow-same-origin` from the iframe sandbox.
9. WHEN the WebGL_Item URL has a different origin than the analyzer page, THE Player_Panel SHALL treat the presence or absence of `allow-same-origin` in the iframe sandbox as unconstrained by these requirements.
10. THE Analyzer SHALL use the URL of the page that contains the game as the URL of a WebGL_Item (criterion 5 defines the URL for a game found in a Frame).
11. THE Player_Panel SHALL omit `allow-top-navigation` from the iframe sandbox.

---

### Requirement 12: History

**User Story:** As a user, I want to return to pages I analyzed earlier, so that I do not have to retype URLs.

#### Acceptance Criteria

1. WHEN an analysis finds at least one Item, THE Analyzer SHALL add the page to the History with its URL, Item count, time, and title.
2. THE History SHALL keep at most 20 entries, newest first, in first-party cookies split into chunks of at most 3000 encoded characters (`fpa_h0`, `fpa_h1`, and further chunks `fpa_h2`, `fpa_h3`, ... as needed), and THE HistoryStore SHALL record the total chunk count in the count cookie `fpa_hn`.
3. THE History SHALL store the Remembered_URL for each page (recorded as defined in Requirement 4.7). WHEN the page is analyzed again and the Remembered_URL is the URL of a found Item, THE Analyzer SHALL select that Item (Requirement 4.8).
4. THE History_Panel SHALL allow re-analyzing an entry, deleting one entry, and clearing all entries.
5. IF cookies are unavailable, THEN THE History SHALL fall back to memory for the session.
6. (removed)
7. WHEN the entries exceed the preferred budget of 2 chunks, THE HistoryStore SHALL shorten variable-length fields (such as the page title) within the entries to meet that budget.
8. IF the entries still exceed the preferred 2-chunk budget after the variable-length fields are shortened to their minimum, THEN THE HistoryStore SHALL create as many additional cookie chunks (`fpa_h2`, `fpa_h3`, ...) as needed so that all entries up to the 20-entry cap are fully persisted.
9. THE HistoryStore SHALL NOT drop entries because of size, chunk-count, or character-budget concerns, and only the 20-entry cap SHALL limit the entry count (the 2-chunk budget is a preference, not a cap).
10. WHEN the History is read, THE HistoryStore SHALL read the chunk count from `fpa_hn` and join `fpa_h0` through the last chunk, for any chunk count of 1 or more.
11. WHEN the History is saved with fewer chunks than before, THE HistoryStore SHALL expire the surplus chunk cookies.
12. IF the Remembered_URL is not the URL of any found Item, THEN THE Analyzer SHALL not select an Item because of the History, and the automatic selection rules of Requirement 4.10 SHALL still apply.
13. THE HistoryStore SHALL set `SameSite=Lax` and a one-year lifetime on the History cookies, and SHALL set `Secure` on https pages.
14. THE HistoryStore SHALL store titles of at most 60 characters.
15. WHEN the History is cleared, THE Analyzer SHALL keep game saves, which Ruffle holds in local storage.

---

### Requirement 13: Fullscreen

**User Story:** As a user, I want to play in fullscreen, so that I can see the game larger.

#### Acceptance Criteria

1. THE UI SHALL provide a Fullscreen_Button that is disabled only while no Player is present.
2. WHEN the user presses the Fullscreen_Button, THE UI SHALL put the Player in fullscreen, or exit fullscreen if it is already active.
3. WHEN the user requests fullscreen, THE UI SHALL use whichever of the standard or the `webkit`-prefixed Fullscreen API the browser provides.
4. IF the fullscreen request fails, THEN THE Status_Bar SHALL display `Fullscreen unavailable.`
5. THE UI SHALL keep the Fullscreen_Button visible at all times, regardless of Fullscreen API availability, and its enabled state SHALL be governed only by criterion 1.
6. IF the user presses the Fullscreen_Button while the browser provides neither the standard nor the `webkit`-prefixed Fullscreen API, THEN THE UI SHALL treat the request as failed (criterion 4).
7. WHEN fullscreen is entered or exited by any means (the Fullscreen_Button, the Esc key, or the browser), THE UI SHALL update the Fullscreen_Button label (`Fullscreen` / `Exit fullscreen`) and `aria-pressed` state to match the current fullscreen state.
8. THE UI SHALL listen for both the standard `fullscreenchange` event and the `webkitfullscreenchange` event to apply criterion 7.
9. WHERE the browser provides neither the standard nor the `webkit`-prefixed Fullscreen API, THE UI SHALL satisfy criteria 2 and 3 by displaying the message of criterion 4 instead of entering fullscreen.

---

### Requirement 14: Proxy API Contract

**User Story:** As a client developer, I want a stable proxy API with defined limits and error codes, so that the browser can handle every failure predictably.

#### Acceptance Criteria

1. WHEN `POST /proxy/html` receives `{ url }`, THE Proxy SHALL return `{ html, finalUrl }`, where `finalUrl` is the final `http:` or `https:` URL after redirects.
2. IF `POST /proxy/html` receives no `url`, THEN THE Proxy SHALL respond with HTTP 400 and `{ error: 'missing_url' }`.
3. WHEN the upstream response to a `POST /proxy/html` request exceeds 10 MB, THE Proxy SHALL cancel the download and respond with HTTP 400 and `{ error: 'too_large' }`.
4. THE Proxy SHALL respond to `/proxy/html` failures of type `http_error`, `blocked`, and `timeout` with HTTP 200 and `{ error: <code>, url }` (`http_error` additionally carries `status`, Requirement 2.3).
5. WHEN a `GET /proxy/swf?url=` request receives an upstream response with a success status AND the downloaded body is within 50 MB, THE Proxy SHALL send the body with the headers of Requirements 6.2 and 6.3 and a `Content-Length` equal to the body size.
6. IF `GET /proxy/swf` receives no `url`, THEN THE Proxy SHALL respond with HTTP 400 and `{ error: 'missing_url' }`.
7. WHEN the upstream response to a `GET /proxy/swf` request is an error, THE Proxy SHALL respond with the upstream status and `{ error: 'http_error' }`.
8. WHEN the SSRF_Guard blocks a `GET /proxy/swf` request, THE Proxy SHALL respond with HTTP 403 and `{ error: 'blocked' }`.
9. WHEN the browser disconnects from `/proxy/swf`, THE Proxy SHALL abort the upstream request and release the timer.
10. WHEN a `GET /proxy/swf` request receives an upstream response with a success status AND the number of SWF bytes actually downloaded exceeds 50 MB, THE Proxy SHALL abort the upstream download and respond with HTTP 413 and `{ error: 'too_large' }` before sending any SWF response headers or body. The upstream-declared `Content-Length` alone SHALL NOT cause this response (Requirement 6.8).
11. IF a `/proxy/html` request fails with `fetch_failed` (including a 6th redirect, Requirement 8.9; exactly 5 redirects are followed normally, Requirement 8.11), THEN THE Proxy SHALL respond with HTTP 502 and `{ error: 'fetch_failed', url }`.
12. WHEN a `GET /proxy/swf` request times out, THE Proxy SHALL respond with HTTP 504 and `{ error: 'timeout' }`.
13. WHEN a `GET /proxy/swf` request fails for any other reason (including a 6th redirect, Requirement 8.9), THE Proxy SHALL respond with HTTP 502 and `{ error: 'fetch_failed' }`.

---

### Requirement 15: Server Configuration and Static Hosting

**User Story:** As the operator, I want to configure the port and serve the client from the same server, so that the application runs from one process.

#### Acceptance Criteria

1. THE Server SHALL listen on the port in the `PORT` environment variable, or on port 3000 WHEN `PORT` is not set.
2. THE Server SHALL serve `index.html` and `analyzer.js` as static files from the repository root.
3. THE Server SHALL accept JSON request bodies.
4. THE client SHALL run as ES modules without a build step.

---

### Requirement 16: Unscannable Frame Fallback

**User Story:** As a user, I want an embedded page that the Proxy cannot fetch to still appear in the Flash_List, so that I can open it in my own browser, which can often load pages that block the Proxy (for example a Unity WebGL game behind bot protection that answers the Proxy with HTTP 403).

#### Acceptance Criteria

1. WHEN `fetchHtml` fails, THE Analyzer SHALL return a failure result that carries the `message` defined in Requirement 2.5, 2.9, 2.10, and 2.11 unchanged, a `code` field, and a `status` field. The `code` field SHALL hold the Error_Code of the Proxy payload when it is one of the six Error_Codes, and `fetch_failed` for a non-JSON body, a network failure, or an unknown code. The `status` field SHALL hold the numeric `status` of an `http_error` payload, and `0` in every other case.
2. WHEN the fetch of a Frame fails with an Error_Code of `timeout`, `fetch_failed`, or `too_large`, or with an Error_Code of `http_error` and a `status` of 401, 403, 429, or 503, THE Analyzer SHALL treat that Frame as an Unscannable_Frame and SHALL add one Fallback_Item for the Frame URL.
3. IF the fetch of a Frame fails with an Error_Code of `blocked`, `missing_url`, or `http_error` with a `status` other than 401, 403, 429, or 503 (including a missing or `0` status), THEN THE Analyzer SHALL skip that Frame without adding a Fallback_Item and without reporting an error, as defined in Requirement 10.6.
4. IF a Frame fetch succeeds but the Frame holds no Items, THEN THE Analyzer SHALL add no Fallback_Item for that Frame.
5. IF a Frame URL is a known ad or tracker URL (Requirement 10.3), THEN THE Analyzer SHALL add no Fallback_Item for it, because the URL is filtered before any fetch.
6. IF the Frame scan ends because the 20 second budget of Requirement 10.15 is used up, THEN THE Analyzer SHALL add no Fallback_Item for a Frame whose fetch was cancelled by the budget.
7. WHEN an analysis is aborted mid-scan, THE Analyzer SHALL discard every Fallback_Item together with all other Frame-derived Items, as defined in Requirement 10.8.
8. THE Analyzer SHALL create each Fallback_Item with `kind` `webgl`, `engine` `frame`, `absoluteUrl` equal to the URL of the Unscannable_Frame, and the `label` `Embedded page (could not be scanned)`.
9. WHEN a Frame redirected before it failed, THE Analyzer SHALL use the URL the Analyzer requested for the Frame, because a failed fetch returns no `finalUrl`.
10. THE Flash_List SHALL label each Fallback_Item with the badge `Frame`, in the same way as Requirement 11.2 for WebGL_Items.
11. WHEN a Fallback_Item is selected, THE Player_Panel SHALL play it as a WebGL_Item under Requirements 11.3, 11.6, 11.8, 11.9, and 11.11: in a sandboxed iframe, for `http:` and `https:` URLs only, without `allow-top-navigation`, and without `allow-same-origin` when the URL has the same origin as the analyzer page.
12. THE Analyzer SHALL count a Fallback_Item as a WebGL_Item for the selection rules of Requirements 4.10 and 11.4, so that WHEN the Flash_List holds a Flash_Item and a Fallback_Item, THE Analyzer SHALL select the first Flash_Item, and WHEN a Fallback_Item is the only Item, THE Analyzer SHALL select it automatically.
13. THE Analyzer SHALL list a Fallback_Item at most once per URL, comparing URLs case-insensitively and ignoring the URL fragment, as for Frame deduplication in Requirement 10.9.
14. WHEN a Fallback_Item has the same URL as another Item (a Flash_Item, a WebGL_Item, or an earlier Fallback_Item), compared case-insensitively and ignoring the URL fragment, THE Analyzer SHALL keep the other Item and SHALL not add the Fallback_Item.
15. THE Flash_List SHALL list all Fallback_Items after all Flash_Items and WebGL_Items, in the discovery order of their Frames.
16. THE Analyzer SHALL not let a Fallback_Item consume a Frame slot beyond the slot the Unscannable_Frame already used, and SHALL apply the limits of Requirement 10.12 to 10.15 (5 child Frames per document, Frame depth 5, 20 second budget) unchanged.
17. WHEN the Flash_List holds Fallback_Items, THE Status_Bar SHALL include them in the total count, in the WebGL count of Requirement 7.5, and in the `(including <k> from embedded frames)` count of Requirement 7.10.
18. WHEN the only Items found are Fallback_Items, THE Status_Bar SHALL display the found-count message of Requirement 7.2 and not the `No Flash content found` message of Requirement 7.11.
