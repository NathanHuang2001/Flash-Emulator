# Requirements Document

## Introduction

The Flash Player Analyzer is a browser-based feature that allows users to input a website URL,
analyze the page for Flash content (SWF files and Flash embeds), and play that Flash content
directly within the emulator's web interface. The feature uses a proxy-based fetch mechanism
to retrieve remote page HTML, scans for Flash references, resolves SWF asset URLs, and
drives a Flash runtime (Ruffle) to render and play the discovered content in-page.

## Glossary

- **Analyzer**: The subsystem that accepts a URL input, fetches the target page, and extracts Flash references from the HTML/DOM.
- **Flash_Content**: Any SWF file or Flash embed discovered on the analyzed page.
- **SWF**: ShockWave Flash binary format; the executable content file played by a Flash runtime.
- **Ruffle**: The open-source, WASM-based Flash Player emulator used to render and play SWF files in-browser.
- **Proxy**: A server-side relay endpoint that fetches remote URLs on behalf of the browser to avoid CORS restrictions.
- **URL_Input**: The text field where the user enters the target website address.
- **Flash_List**: The UI panel listing all discovered Flash_Content items on the analyzed page.
- **Player_Panel**: The in-page area where Ruffle renders and plays a selected SWF.
- **Status_Bar**: The UI element that displays the current Analyzer state and error messages to the user.

---

## Requirements

### Requirement 1: URL Input and Submission

**User Story:** As a user, I want to type a website URL into a text field and submit it for analysis, so that the system can begin searching for Flash content on that page.

#### Acceptance Criteria

1. THE URL_Input SHALL accept text input of up to 2048 characters.
2. WHEN the user submits a URL, THE Analyzer SHALL validate that the input is a non-empty string beginning with `http://` or `https://` followed by at least one non-whitespace character.
3. IF the submitted URL fails validation, THEN THE Status_Bar SHALL display an error message indicating the reason for rejection and THE Analyzer SHALL not initiate a fetch.
4. WHEN a valid URL is submitted, THE Analyzer SHALL disable the URL_Input and submission button before initiating the fetch.
5. WHEN analysis completes or fails, THE Analyzer SHALL re-enable the URL_Input and submission button within 100ms of the terminal event.
6. IF the URL_Input contains no characters when the user attempts submission, THEN THE Status_Bar SHALL display an error message indicating that a URL is required and THE Analyzer SHALL not initiate a fetch.
7. WHEN the user submits a URL exceeding 2048 characters, THE Analyzer SHALL reject the input, THE Status_Bar SHALL display an error message indicating the URL exceeds the maximum allowed length, and THE Analyzer SHALL not initiate a fetch.

---

### Requirement 2: Remote Page Fetching via Proxy

**User Story:** As a user, I want the system to retrieve the HTML of the target website on my behalf, so that cross-origin restrictions do not prevent analysis.

#### Acceptance Criteria

1. WHEN a valid URL is submitted, THE Proxy SHALL fetch the HTML content of the target URL server-side and return the response body to the Analyzer within 15 seconds.
2. THE Proxy SHALL forward the response body as UTF-8 encoded text to the Analyzer, with a maximum response body size of 10 MB.
3. IF the Proxy receives an HTTP error response (status 400–599) from the target URL, THEN THE Proxy SHALL return an error payload to the Analyzer containing the HTTP status code and the target URL that produced the error.
4. IF the Proxy does not receive a complete response from the target URL within 15 seconds of the request being initiated, THEN THE Proxy SHALL return a timeout error payload to the Analyzer indicating that the request timed out.
5. IF the Proxy returns an error payload, THEN THE Status_Bar SHALL display the HTTP status code or timeout indication from the error payload and THE Analyzer SHALL stop processing without producing output.
6. IF the response body size exceeds 10 MB, THEN THE Proxy SHALL return an error payload to the Analyzer indicating the response was too large.

---

### Requirement 3: Flash Content Detection

**User Story:** As a user, I want the system to scan the fetched HTML for all instances of Flash content, so that I can see every SWF file embedded on the page.

#### Acceptance Criteria

1. WHEN the Proxy returns HTML, THE Analyzer SHALL parse the HTML and identify all Flash references using the following detection patterns:
   - `<object>` elements with `type="application/x-shockwave-flash"`
   - `<embed>` elements with `type="application/x-shockwave-flash"`
   - `<object>` elements containing a `<param name="movie">` child element
   - Any element with a `src` or `data` attribute whose value ends with `.swf` (case-insensitive)
2. FOR EACH detected Flash reference, THE Analyzer SHALL extract the SWF URL by checking attributes in the following priority order: `data` attribute first, then `src` attribute, then `<param name="movie">` value; IF none of these attributes are present on a detected element, THEN THE Analyzer SHALL silently skip that element without adding an entry to the Flash_List.
3. THE Analyzer SHALL resolve each extracted SWF URL to an absolute URL using the submitted base URL as the base for relative and protocol-relative URLs.
4. THE Analyzer SHALL deduplicate SWF URLs using case-insensitive comparison of the full absolute URL so that URLs differing only in case appear only once in the Flash_List.
5. WHEN no Flash references are found in the HTML, THE Status_Bar SHALL display a message indicating that no Flash content was detected on the page.
6. IF a SWF URL cannot be resolved to a valid absolute URL due to a malformed or unresolvable value, THEN THE Analyzer SHALL skip that entry and continue processing remaining Flash references without reporting an error to the user.

---

### Requirement 4: Flash Content Listing

**User Story:** As a user, I want to see a list of all discovered Flash content items, so that I can choose which one to play.

#### Acceptance Criteria

1. WHEN at least one SWF URL is found, THE Flash_List SHALL display each discovered item showing its resolved absolute SWF URL.
2. THE Flash_List SHALL display items in the order they were discovered in the source HTML.
3. WHEN the Flash_List contains more than one item, THE Analyzer SHALL not auto-select any item and THE Flash_List SHALL display a prompt indicating that the user must select an item to proceed.
4. WHEN the Flash_List contains exactly one item, THE Analyzer SHALL automatically select and load that item into the Player_Panel while keeping that item visible in the Flash_List.
5. WHEN a new URL is submitted for analysis, THE Flash_List SHALL clear all previously listed items immediately, before any new results are displayed.
6. IF no SWF URL is found after analysis completes, THEN THE Flash_List SHALL display a message indicating that no Flash content was found and remain empty.

---

### Requirement 5: SWF Playback via Ruffle

**User Story:** As a user, I want to click a discovered Flash item and have it play immediately in the page, so that I can interact with the Flash content without a separate Flash plugin.

#### Acceptance Criteria

1. WHEN the user selects an item from the Flash_List, THE Player_Panel SHALL load and render the selected SWF using the Ruffle runtime.
2. THE Ruffle runtime SHALL be loaded from the official Ruffle CDN (`https://unpkg.com/@ruffle-rs/ruffle`) so that no local bundling is required.
3. WHEN Ruffle finishes loading the SWF, THE Player_Panel SHALL display the rendered Flash content at a minimum resolution of 550×400 pixels.
4. IF Ruffle fails to load or render the SWF, THEN THE Status_Bar SHALL display an error message that identifies the SWF URL that failed to load.
5. IF the Ruffle CDN script fails to load, THEN THE Status_Bar SHALL display an error message indicating the runtime is unavailable and playback SHALL be blocked until the runtime loads successfully.
6. WHEN a different item is selected from the Flash_List, THE Player_Panel SHALL destroy and remove the current Ruffle player instance, then create a new Ruffle player instance for the newly selected SWF.
7. WHERE the SWF file requires audio, THE Ruffle runtime SHALL request browser audio permission and play audio output when permission is granted.

---

### Requirement 6: SWF Proxy Delivery

**User Story:** As a user, I want the SWF binary to be accessible to the Ruffle runtime even when the source server enforces CORS, so that playback is not blocked by browser security policy.

#### Acceptance Criteria

1. WHEN a SWF URL is selected for playback, THE Proxy SHALL fetch the SWF binary from the resolved absolute URL and stream it to the browser.
2. THE Proxy SHALL set `Access-Control-Allow-Origin: *` on the SWF response so that Ruffle can load the asset cross-origin.
3. THE Proxy SHALL preserve the `Content-Type` header of the SWF response as `application/x-shockwave-flash`.
4. IF the Proxy cannot retrieve the SWF binary due to an HTTP 4xx or 5xx error, THEN THE Proxy SHALL return a non-200 HTTP status to the browser and THE Status_Bar SHALL display an error message identifying the failed SWF URL.
5. IF the Proxy does not receive a complete SWF binary response within 30 seconds, THEN THE Proxy SHALL return a timeout error response and THE Status_Bar SHALL display an error message identifying the timed-out SWF URL.

---

### Requirement 7: Analysis Status Feedback

**User Story:** As a user, I want to see the current state of analysis at all times, so that I know whether the system is working, idle, or has encountered an error.

#### Acceptance Criteria

1. WHILE an analysis is in progress, THE Status_Bar SHALL display a visible text status message and the URL being analyzed.
2. WHEN analysis completes successfully, THE Status_Bar SHALL display the count of Flash items found and the analyzed URL.
3. IF any unhandled error occurs during analysis or playback, THEN THE Status_Bar SHALL display a message that describes the failed operation and the URL involved, and THE Analyzer SHALL return to idle state indicated by no URL displayed in the Status_Bar.
4. THE Status_Bar SHALL be visible at all times regardless of Player_Panel content or Flash_List scroll position.

