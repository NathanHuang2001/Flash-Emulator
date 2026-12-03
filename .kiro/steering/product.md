# Product

Flash Player Analyzer: a web app that takes a page URL, finds Flash (SWF) content on it, and plays it in the browser with [Ruffle](https://ruffle.rs/). A small Node/Express server fetches pages and SWF files for the browser, which avoids CORS limits.

## Core capabilities
- Detects Flash in HTML (`<embed>`, `<object>`, inline scripts, JSON blobs, AwayFL loaders), scans iframes within bounded depth and count, and skips known ad URLs.
- Detects pages that already use Ruffle or WebGL (CreateJS) content.
- Plays SWFs with Ruffle loaded from a CDN (pinned version, Subresource Integrity), with fullscreen support.
- Keeps the last 20 analyzed pages in cookies.
- Blocks SSRF in the proxy.

## Security priorities
The proxy fetches arbitrary user-supplied URLs, so SSRF protection is the most important property of the server. Never weaken it. `ALLOW_PRIVATE_HOSTS=1` is for local development only.
