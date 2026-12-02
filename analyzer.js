/**
 * analyzer.js — Flash Player Analyzer helpers
 *
 * Client-side pure-logic module. This file grows across tasks; each section
 * is labelled with the task that introduced it.
 */

// ---------------------------------------------------------------------------
// Task 4.1 — validateUrl(url)
// ---------------------------------------------------------------------------

/**
 * Validate that a URL is safe to submit for analysis.
 *
 * Rules (Requirements 1.1, 1.2, 1.3, 1.6, 1.7):
 *   - Must be a non-empty string
 *   - Must begin with http:// or https:// followed by ≥1 non-whitespace char
 *   - Total length must not exceed 2048 characters
 *
 * @param {unknown} url
 * @returns {{ valid: true } | { valid: false, reason: string }}
 */
export function validateUrl(url) {
  // Req 1.6 — empty / null / undefined input
  if (url == null || url === '') {
    return { valid: false, reason: 'A URL is required.' };
  }

  // Req 1.7 — exceeds maximum length (check before protocol so the message is
  // still accurate when a too-long string also has the wrong protocol)
  if (url.length > 2048) {
    return { valid: false, reason: 'URL exceeds maximum allowed length.' };
  }

  // Req 1.2 — must start with http:// or https:// and have ≥1 non-whitespace char
  // after the scheme separator.
  const VALID_URL = /^https?:\/\/\S+$/;
  if (!VALID_URL.test(url)) {
    return { valid: false, reason: 'URL must begin with http:// or https://.' };
  }

  return { valid: true };
}

// ---------------------------------------------------------------------------
// Task 4.4 — resolveSwfUrl(raw, base)
// ---------------------------------------------------------------------------

/**
 * Resolve a raw SWF URL to an absolute URL string.
 *
 * Wraps `new URL(raw, base)` so that:
 *   - Absolute URLs (with scheme + host) are returned unchanged (base is ignored).
 *   - Relative and protocol-relative URLs are resolved against `base`.
 *   - Any malformed or unresolvable value returns `null` (req. 3.6).
 *
 * Requirements: 3.3, 3.6
 *
 * @param {string} raw  - The raw URL value extracted from an HTML attribute.
 * @param {string} base - The base URL of the page being analyzed.
 * @returns {string | null} Absolute URL string, or null on any error.
 */
export function resolveSwfUrl(raw, base) {
  try {
    return new URL(raw, base).href;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Task 4.6 — deduplicateUrls(urls)
// ---------------------------------------------------------------------------

/**
 * Deduplicate an array of URLs, preserving insertion order and original casing.
 * Comparison is case-insensitive; the first occurrence's original casing is kept.
 *
 * Requirements: 3.4
 *
 * @param {string[]} urls - Array of URL strings to deduplicate
 * @returns {string[]} Deduplicated array with original casing preserved
 */
export function deduplicateUrls(urls) {
  const seen = new Set();
  const result = [];

  for (const url of urls) {
    const key = url.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(url);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Task 4.8 — detectFlash(html, baseUrl)
// ---------------------------------------------------------------------------

/** `.swf` at end of URL or followed by a query string / fragment. */
const SWF_URL_RE = /\.swf(?:[?#]|$)/i;

const FLASH_TYPES = ['application/x-shockwave-flash', 'application/vnd.adobe.flash.movie'];
const FLASH_OBJECT_SELECTOR = FLASH_TYPES.map((t) => `object[type="${t}" i]`).join(', ');
const FLASH_EMBED_SELECTOR = FLASH_TYPES.map((t) => `embed[type="${t}" i]`).join(', ');
const RUFFLE_TAGS_SELECTOR = 'ruffle-embed, ruffle-object, ruffle-player';
const UNSAFE_SCHEME_RE = /^\s*(?:javascript|data|blob|vbscript):/i;

/** Max script/attribute text length scanned for Ruffle API usage. */
export const MAX_SCRIPT_LENGTH = 500 * 1024;

/** True for Ruffle runtime files (ruffle*.js, *.wasm), which are never SWFs. */
function isRuffleRuntimeUrl(url) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return /\.wasm$/.test(path) || /(?:^|\/)[^/]*ruffle[^/]*\.js$/.test(path);
  } catch {
    return false;
  }
}

const QUOTED_LITERAL =
  String.raw`(?:"((?:[^"\\\r\n]|\\[/u])*)"|'((?:[^'\\\r\n]|\\[/u])*)'|` + '`([^`\\\\]*)`' +
  // backslash-escaped quotes (JSON nested in a JSON string): \"...\" and \'...\'
  String.raw`|\\"((?:[^"\\\r\n]|\\(?!["']))*)\\"|\\'((?:[^'\\\r\n]|\\(?!["']))*)\\')`;

/** Decode \/, \u002F, \u0026 and &amp; in an extracted URL. */
function decodeUrlEscapes(v) {
  return v
    .replace(/\\u002f/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
}

function literalValue(m) {
  const v = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
  if (v == null || v.includes('${')) return null;
  const t = decodeUrlEscapes(v).trim().replace(/\\+$/, '');
  return t && SWF_URL_RE.test(t) && !UNSAFE_SCHEME_RE.test(t) ? t : null;
}

const SWF_KEYS = new Set(['swflocation', 'swfurl', 'swf_url', 'swfpath', 'swf', 'movie', 'flashurl', 'gameswf', 'gameurl']);
const MAX_JSON_DEPTH = 12;
const MAX_JSON_NODES = 20000;

/** Walk parsed JSON and collect SWF URL strings (bounded depth and node count). */
function collectSwfFromJson(root, out) {
  let nodes = 0;
  const visit = (val, depth) => {
    if (++nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) return;
    if (typeof val === 'string') {
      const t = val.trim();
      if ((t[0] === '{' || t[0] === '[') && /\.swf/i.test(t) && t.length <= MAX_SCRIPT_LENGTH) {
        try { visit(JSON.parse(t), depth + 1); } catch { /* not JSON */ }
      }
      return;
    }
    if (val === null || typeof val !== 'object') return;
    if (Array.isArray(val)) {
      for (const v of val) visit(v, depth + 1);
      return;
    }
    const isRuffle = [val.loaderType, val.loader].some((l) => typeof l === 'string' && l.toLowerCase() === 'ruffle');
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'string') {
        const t = decodeUrlEscapes(v).trim();
        if (t && SWF_URL_RE.test(t) && !UNSAFE_SCHEME_RE.test(t) && (isRuffle || SWF_KEYS.has(k.toLowerCase()))) {
          out.push(t);
          continue;
        }
      }
      visit(v, depth + 1);
    }
  };
  visit(root, 0);
}

/**
 * @param {string} text
 * @param {{ type?: string, id?: string }} [opts] script element hints
 */
function looksLikeJson(text, opts) {
  const type = (opts && opts.type) || '';
  const id = (opts && opts.id) || '';
  if (/json/i.test(type) || /^__(?:NEXT|NUXT)_DATA__$/.test(id)) return true;
  const c = text.trimStart()[0];
  return c === '{' || c === '[';
}

/**
 * Find AwayFL-style config entries: `{ "path": "x.swf", ... }` objects (no
 * nested braces) that have `"resourceType":"GAME"` or sit in a `binary` array.
 * `fonts.swf` is never returned. Never throws.
 *
 * @param {unknown} text
 * @returns {{ games: string[], others: string[] }}
 */
export function extractAwayflSwfs(text) {
  const games = [];
  const others = [];
  try {
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SCRIPT_LENGTH || !/\.swf/i.test(text)) {
      return { games, others };
    }
    const pathRe = /["']?\bpath["']?\s*:\s*(?:"([^"\\\s]+?\.swf(?:[?#][^"\\\s]*)?)"|'([^'\\\s]+?\.swf(?:[?#][^'\\\s]*)?)')/i;
    const nameRe = /["']?\bname["']?\s*:\s*(?:"([^"]*)"|'([^']*)')/i;
    for (const m of text.matchAll(/\{[^{}]*\.swf[^{}]*\}/gi)) {
      const group = m[0];
      const pm = pathRe.exec(group);
      if (!pm) continue;
      const raw = pm[1] ?? pm[2];
      const isGame = /["']?resourceType["']?\s*:\s*["']GAME["']/i.test(group);
      if (!isGame) {
        const before = text.slice(Math.max(0, m.index - 20000), m.index);
        const open = before.search(/["']?binary["']?\s*:\s*\[(?![\s\S]*["']?binary["']?\s*:\s*\[)/i);
        if (open < 0 || before.indexOf(']', open) !== -1) continue;
      }
      const nm = nameRe.exec(group);
      const name = nm ? (nm[1] ?? nm[2] ?? '') : '';
      const base = raw.split(/[?#]/)[0].split('/').pop().toLowerCase();
      if (base === 'fonts.swf' || name.trim().toLowerCase() === 'fonts.swf') continue;
      (isGame ? games : others).push(raw);
    }
  } catch { /* ignore */ }
  return { games, others };
}

/**
 * Regex-based extraction of SWF URL literals from script text that uses the
 * Ruffle API: .load("x.swf"), .load({ url: "x.swf" }), url: "x.swf". If the
 * text mentions ruffle, any quoted .swf literal is returned. Never throws;
 * text longer than MAX_SCRIPT_LENGTH is ignored.
 *
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractSwfUrlsFromScript(text, opts) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SCRIPT_LENGTH) return [];
  const out = [];
  if (!opts || opts.awayfl !== false) {
    const aw = extractAwayflSwfs(text);
    out.push(...(aw.games.length ? aw.games : aw.others));
  }
  try {
    if (/\.swf/i.test(text) && looksLikeJson(text, opts)) {
      try { collectSwfFromJson(JSON.parse(text), out); } catch { /* fall back to regex */ }
    }
  } catch { /* ignore */ }
  try {
    const run = (re) => {
      for (const m of text.matchAll(re)) {
        const v = literalValue(m);
        if (v) out.push(v);
      }
    };
    run(new RegExp(String.raw`\.load\s*\(\s*` + QUOTED_LITERAL, 'g'));
    run(new RegExp(String.raw`(?:\\?["'])?\burl(?:\\?["'])?\s*:\s*` + QUOTED_LITERAL, 'gi'));
    if (/ruffle/i.test(text)) run(new RegExp(QUOTED_LITERAL, 'g'));
  } catch {
    /* defensive: ignore odd input */
  }
  return out;
}

/**
 * True if the page includes a Ruffle script, custom tag or API usage.
 * @param {unknown} html
 * @returns {boolean}
 */
export function pageUsesRuffle(html) {
  if (typeof html !== 'string' || !html) return false;
  return (
    /<ruffle-(?:embed|object|player)\b/i.test(html) ||
    /<script\b[^>]*\bsrc\s*=\s*["']?[^"'>\s]*(?:ruffle\.js|@ruffle-rs\/ruffle|ruffle\.rs)/i.test(html) ||
    /\bRufflePlayer\b/.test(html) ||
    /\bruffle\s*\.\s*(?:createPlayer|newest)\s*\(/i.test(html) ||
    /loaderType\\?["']?\s*:\s*\\?["']ruffle/i.test(html)
  );
}

/** Max nesting depth for markup embedded inside attribute values. */
const MAX_EMBED_DEPTH = 2;

/**
 * Extract the SWF URL from an element using the priority order for a given
 * pattern type:
 *   - 'object-flash'  : data → src → <param name="movie">
 *   - 'embed-flash'   : src → data
 *   - 'object-param'  : <param name="movie"> → data → src
 *   - 'swf-attr'      : whichever of data/src ends with .swf (data first)
 *
 * @param {Element} el
 * @param {'object-flash'|'embed-flash'|'object-param'|'swf-attr'} pattern
 * @returns {string|null}
 */
function extractSwfUrl(el, pattern) {
  const getParam = (element) => {
    const param = element.querySelector('param[name="movie"]');
    return param ? param.getAttribute('value') : null;
  };

  switch (pattern) {
    case 'object-flash':
      // Priority: data → src → <param name="movie">
      return el.getAttribute('data') || el.getAttribute('src') || getParam(el);

    case 'embed-flash':
      // Priority: src → data
      return el.getAttribute('src') || el.getAttribute('data');

    case 'object-param':
      // Priority: <param name="movie"> → data → src
      return getParam(el) || el.getAttribute('data') || el.getAttribute('src');

    case 'swf-attr': {
      // The element matched because data or src ends with .swf (case-insensitive)
      // Priority: data first, then src
      const dataAttr = el.getAttribute('data');
      if (dataAttr && SWF_URL_RE.test(dataAttr)) return dataAttr;
      const srcAttr = el.getAttribute('src');
      if (srcAttr && SWF_URL_RE.test(srcAttr)) return srcAttr;
      return null;
    }
  }

  return null;
}

/**
 * Parse an HTML string and detect all Flash content (SWF embeds/objects).
 *
 * Applies four detection patterns in order:
 *   1. `object[type="application/x-shockwave-flash"]`
 *   2. `embed[type="application/x-shockwave-flash"]`
 *   3. `object` elements containing `<param name="movie">` (`:has()` fallback)
 *   4. Elements with `src` or `data` attribute ending in `.swf` (case-insensitive)
 *
 * Each matched element yields at most one SWF URL. Elements already processed
 * by an earlier pattern are skipped in later patterns. Extracted URLs are
 * resolved against `baseUrl`, invalid URLs are skipped, and the result is
 * deduplicated (case-insensitive).
 *
 * Requirements: 3.1, 3.2, 3.3, 3.4, 3.6
 *
 * @param {string} html    - Raw HTML string to parse.
 * @param {string} baseUrl - The base URL of the page (for resolving relative SWF URLs).
 * @returns {string[]} Deduplicated array of absolute SWF URLs.
 */
export function detectFlash(html, baseUrl) {
  return detectFlashItems(html, baseUrl).map((i) => i.url);
}

/** Pull flashvars / base from an element's attributes and <param> children. */
function extractFlashMeta(el) {
  let flashvars = el.getAttribute('flashvars');
  let base = el.getAttribute('base');
  for (const p of el.querySelectorAll('param')) {
    const name = (p.getAttribute('name') || '').trim().toLowerCase();
    const value = p.getAttribute('value');
    if (name === 'flashvars' && !flashvars && value) flashvars = value;
    if (name === 'base' && !base && value) base = value;
  }
  const meta = {};
  if (flashvars && flashvars.trim()) meta.flashvars = flashvars.trim();
  if (base && base.trim()) meta.base = base.trim();
  return meta;
}

/**
 * Like detectFlash but also returns per-SWF parameters.
 * URLs are resolved/deduplicated exactly as in detectFlash (same order). When
 * the same SWF appears more than once, the first occurrence keeps its
 * position and gets flashvars/base from the first occurrence that has them.
 * A `?query` in the SWF URL is not flashvars and stays in the URL.
 *
 * @param {string} html
 * @param {string} baseUrl
 * @returns {{ url: string, flashvars?: string, base?: string }[]}
 */
export function detectFlashItems(html, baseUrl) {
  const out = [];
  const index = new Map();
  for (const entry of collectRawSwfUrls(html, 0)) {
    const url = resolveSwfUrl(entry.raw, baseUrl);
    if (url === null || isRuffleRuntimeUrl(url)) continue;
    let base;
    if (entry.base) {
      const b = resolveSwfUrl(entry.base, baseUrl);
      if (b && /^https?:/i.test(b)) base = b;
    }
    const key = url.toLowerCase();
    const existing = index.get(key);
    if (!existing) {
      const item = { url };
      if (entry.flashvars) item.flashvars = entry.flashvars;
      if (base) item.base = base;
      index.set(key, item);
      out.push(item);
    } else if (!existing.flashvars && entry.flashvars) {
      existing.flashvars = entry.flashvars;
      if (base) existing.base = base;
    } else if (!existing.base && base && !entry.flashvars && !existing.flashvars) {
      existing.base = base;
    }
  }
  return out;
}

/**
 * Collect raw (unresolved) SWF URLs from an HTML string. Top-level matches
 * come first; markup embedded in attribute values is scanned afterwards.
 *
 * @param {string} html
 * @param {number} depth
 * @returns {string[]}
 */
function collectRawSwfUrls(html, depth) {
  // Parse the HTML string.
  // DOMParser is available in browsers; in Jest+jsdom the global is provided
  // by the @jest-environment jsdom annotation on the test file.
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const visited = new Set(); // tracks already-processed elements
  const rawUrls = [];

  /**
   * Helper: process a collection of elements for a given pattern type.
   * Skips elements that were already visited by a prior pattern.
   */
  const process = (elements, pattern) => {
    for (const el of elements) {
      if (visited.has(el)) continue;
      visited.add(el);

      const raw = extractSwfUrl(el, pattern);
      if (raw == null || raw === '') continue;

      rawUrls.push({ raw, ...extractFlashMeta(el) });
    }
  };

  // --- Pattern 1: <object type="application/x-shockwave-flash"> ---
  process(
    doc.querySelectorAll(FLASH_OBJECT_SELECTOR),
    'object-flash'
  );

  // --- Pattern 2: <embed type="application/x-shockwave-flash"> ---
  process(
    doc.querySelectorAll(FLASH_EMBED_SELECTOR),
    'embed-flash'
  );

  // --- Pattern 3: <object> containing <param name="movie"> ---
  // CSS :has() is supported in modern browsers and jsdom ≥21, but may not be
  // available in all environments. Fall back to a manual DOM walk if needed.
  // Iterate manually rather than relying on :has() (jsdom compatibility).
  const objectsWithParam = Array.from(doc.querySelectorAll('object')).filter(
    (el) => el.querySelector('param[name="movie"]') !== null
  );
  process(objectsWithParam, 'object-param');

  // --- Pattern 4: any element with src or data ending in .swf ---
  // Allows a query string or fragment after ".swf".
  process(
    Array.from(doc.querySelectorAll('[src*=".swf" i], [data*=".swf" i]')).filter(
      (el) => !el.matches(RUFFLE_TAGS_SELECTOR) &&
        (SWF_URL_RE.test(el.getAttribute('data') || '') || SWF_URL_RE.test(el.getAttribute('src') || ''))
    ),
    'swf-attr'
  );

  // --- Ruffle custom elements: <ruffle-embed>/<ruffle-object>/<ruffle-player> ---
  for (const el of doc.querySelectorAll(RUFFLE_TAGS_SELECTOR)) {
    if (visited.has(el)) continue;
    visited.add(el);
    let raw = el.getAttribute('src') || el.getAttribute('data');
    if (!raw) {
      const p = el.querySelector('param[name="movie" i], param[name="src" i]');
      raw = p ? p.getAttribute('value') : null;
    }
    if (raw && raw.trim() && !UNSAFE_SCHEME_RE.test(raw)) rawUrls.push({ raw: raw.trim(), ...extractFlashMeta(el) });
  }

  // --- Ruffle API usage in inline scripts and attribute values ---
  const awayGames = [];
  const awayOthers = [];
  for (const el of doc.querySelectorAll('*')) {
    if (el.localName === 'script' && !el.hasAttribute('src')) {
      const aw = extractAwayflSwfs(el.textContent);
      awayGames.push(...aw.games);
      awayOthers.push(...aw.others);
      rawUrls.push(...extractSwfUrlsFromScript(el.textContent, { type: el.getAttribute('type'), id: el.id, awayfl: false }).map((raw) => ({ raw })));
    }
    for (const attr of Array.from(el.attributes)) {
      const v = attr.value;
      if (v && v.length <= MAX_SCRIPT_LENGTH && /\.swf/i.test(v) && !v.includes('<')) {
        rawUrls.push(...extractSwfUrlsFromScript(v).map((raw) => ({ raw })));
      }
    }
  }

  // AwayFL config entries: GAME entries win; other .swf entries only if no GAME entry on the page.
  rawUrls.push(...(awayGames.length ? awayGames : awayOthers).map((raw) => ({ raw })));

  // --- Embedded markup: attribute values containing HTML with Flash ---
  if (depth < MAX_EMBED_DEPTH) {
    for (const el of doc.querySelectorAll('*')) {
      for (const attr of Array.from(el.attributes)) {
        const v = attr.value;
        if (!v || !v.includes('<')) continue;
        if (!/\.swf|x-shockwave-flash|vnd\.adobe\.flash\.movie|ruffle-/i.test(v)) continue;
        rawUrls.push(...collectRawSwfUrls(v, depth + 1));
      }
    }
  }

  return rawUrls;
}

// ---------------------------------------------------------------------------
// Task 6.1 — fetchHtml(url)
// ---------------------------------------------------------------------------

/**
 * Fetch the HTML of a remote page via the local proxy (POST /proxy/html).
 *
 * The proxy reports most failures as HTTP 200 with a JSON `{ error, ... }`
 * body, and `too_large` / missing_url as HTTP 400 with JSON, so the JSON body
 * is always inspected rather than relying on `response.ok`.
 *
 * Requirements: 2.1–2.6
 *
 * @param {string} url
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: true, html: string, finalUrl?: string } | { ok: false, message: string }>}
 */
export async function fetchHtml(url, options = {}) {
  let data;
  try {
    const response = await fetch('/proxy/html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: options.signal,
    });
    data = await response.json();
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    return { ok: false, message: `Failed to fetch ${url}` };
  }

  if (data && typeof data.html === 'string' && !data.error) {
    const out = { ok: true, html: data.html };
    if (typeof data.finalUrl === 'string' && /^https?:\/\//i.test(data.finalUrl)) out.finalUrl = data.finalUrl;
    return out;
  }

  const target = (data && data.url) || url;
  switch (data && data.error) {
    case 'http_error':
      return { ok: false, message: `HTTP ${data.status} from ${target}` };
    case 'timeout':
      return { ok: false, message: `Request timed out for ${target}` };
    case 'too_large':
      return { ok: false, message: `Response too large for ${target}` };
    case 'missing_url':
      return { ok: false, message: 'A URL is required.' };
    default:
      return { ok: false, message: `Failed to fetch ${target}` };
  }
}

// ---------------------------------------------------------------------------
// Task 6.2 — FlashAnalyzer class
// ---------------------------------------------------------------------------

/**
 * Orchestrates validate → fetch → parse → render for a URL.
 *
 * DOM elements (#url-input, #analyze-btn, #status-bar, #flash-list) are looked
 * up lazily by id and may be overridden via `options.elements`; any missing
 * element is ignored so the class also works headless. `options.fetchHtml`
 * and `options.detectFlash` can be injected for testing.
 *
 * Requirements: 1.2–1.7, 2.1–2.6, 3.1–3.6, 4.1–4.6, 7.1–7.4
 */
/** True when the Fullscreen API may be used (not explicitly disabled). */
export function isFullscreenSupported() {
  if (typeof document === 'undefined') return false;
  const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled;
  return enabled !== false;
}

/** The current fullscreen element (standard or webkit-prefixed), or null. */
export function isFullscreenActive() {
  if (typeof document === 'undefined') return false;
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

export class FlashAnalyzer {
  /**
   * @param {{
   *   elements?: { urlInput?: any, analyzeBtn?: any, statusBar?: any, flashList?: any },
   *   fetchHtml?: typeof fetchHtml,
   *   detectFlash?: typeof detectFlash,
   * }} [options]
   */
  constructor(options = {}) {
    this._elements = options.elements || {};
    this._fetchHtml = options.fetchHtml || fetchHtml;
    this._detectFlash = options.detectFlash || detectFlash;
    // Items with flashvars/base. When only a (URL-only) detectFlash stub is injected, wrap it.
    this._detectItems = options.detectFlashItems ||
      (options.detectFlash ? (h, b) => options.detectFlash(h, b).map((url) => ({ url })) : detectFlashItems);
    this._scanFrames = options.scanFrames || scanFrames;
    this._findFrames = options.findFrames || findFrames;
    this._pageUsesRuffle = options.pageUsesRuffle || pageUsesRuffle;
    this._detectWebGL = options.detectWebGL || detectWebGL;
    this._webglActive = false;
    this._controller = null;
    this._runId = 0;
    this._playId = 0;
    this._player = null;
    this.history = options.history || new HistoryStore({ cookies: createMemoryCookieJar() }); // in-memory unless injected
    this.state = FlashAnalyzer._initialState();
    // Task 9.2 — default selection hook plays the SWF via Ruffle.
    this.onSelect = (item) => this.playItem(item);
  }

  /**
   * Task 9.2 — load Ruffle, replace any existing player in #player-panel and
   * play the item's proxied SWF. Failures are reported in the Status Bar.
   * Requirements: 5.1, 5.3, 5.4, 5.6
   * @param {{ absoluteUrl: string, proxyUrl: string }} item
   * @returns {Promise<void>}
   */
  async playItem(item) {
    const playId = ++this._playId;
    if (item && item.kind === 'webgl') {
      this._playWebgl(item);
      return;
    }
    // Leaving a WebGL game: drop its iframe and "Open in new tab" link right away.
    if (this._webglActive) this._clearWebgl();
    const swfUrl = item.absoluteUrl;
    try {
      await loadRuffle(); // on failure loadRuffle already set the status bar
    } catch {
      return;
    }
    if (playId !== this._playId) return; // superseded by a newer selection

    const panel = this._el('playerPanel', 'player-panel');
    if (!panel) return;

    try {
      // Destroy the previous player before creating a new one.
      if (this._player && typeof this._player.remove === 'function') this._player.remove();
      this._player = null;
      panel.innerHTML = '';
      this._updateFullscreenUI();

      const player = window.RufflePlayer.newest().createPlayer();
      // Fill the panel; the panel's aspect-ratio (4/3 until the SWF's stage
      // size is known) sets its height. No letterbox bars drawn by Ruffle.
      player.style.width = '100%';
      player.style.height = '100%';
      const config = { letterbox: 'off', scale: 'showAll' };
      // NOTE: Ruffle's `base` must be an absolute URL. The SWF itself is served
      // from /proxy/swf, so relative asset loads made by the movie would resolve
      // against our server unless the page declared a `base`; we pass it through
      // only when the page provided one (already resolved to absolute).
      if (item.base) config.base = item.base;
      player.config = config;
      panel.style.aspectRatio = '4 / 3';
      panel.appendChild(player);
      this._player = player;
      // Ruffle's load options accept `parameters` as a string or object. Only use
      // the object form when flashvars exist; otherwise keep the plain URL call.
      if (item.flashvars) await player.load({ url: item.proxyUrl, parameters: item.flashvars });
      else await player.load(item.proxyUrl);
      if (playId === this._playId) {
        const w = Number(player.metadata && player.metadata.width);
        const h = Number(player.metadata && player.metadata.height);
        if (w > 0 && h > 0) panel.style.aspectRatio = `${w} / ${h}`;
        this._updateFullscreenUI();
      }
    } catch {
      if (playId === this._playId) {
        this._renderStatus(`Failed to load SWF: ${swfUrl}`);
        this._player = null;
        this._updateFullscreenUI();
      }
    }
  }

  /** Remove the current player/iframe and empty the panel. */
  _clearPlayer() {
    const panel = this._el('playerPanel', 'player-panel');
    if (this._player && typeof this._player.remove === 'function') this._player.remove();
    this._player = null;
    if (panel) panel.innerHTML = '';
    return panel;
  }

  /** Remove a WebGL iframe, hide the open-link, and reset WebGL state. */
  _clearWebgl() {
    this._clearPlayer();
    this._webglActive = false;
    this._setOpenLink(null);
    this._updateFullscreenUI();
  }

  /** Create/show (url given) or hide the "Open in new tab" link above the panel. */
  _setOpenLink(url) {
    let link = typeof document !== 'undefined' ? document.getElementById('webgl-open-link') : null;
    if (!link) {
      if (!url) return;
      const panel = this._el('playerPanel', 'player-panel');
      if (!panel || !panel.parentNode) return;
      link = document.createElement('a');
      link.id = 'webgl-open-link';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open in new tab';
      link.hidden = true;
      panel.parentNode.insertBefore(link, panel);
    }
    if (url) {
      link.href = url;
      link.hidden = false;
    } else {
      link.hidden = true;
    }
  }

  /**
   * Play a WebGL game page in a sandboxed iframe. The src is validated
   * (http/https only) and set through the DOM property, never via innerHTML.
   * The sandbox never includes allow-top-navigation. allow-scripts together
   * with allow-same-origin is acceptable here only because the framed site is
   * a different origin than ours; if it is our own origin, allow-same-origin
   * is omitted so the frame cannot reach our page.
   */
  _playWebgl(item) {
    const panel = this._clearPlayer();
    this._webglActive = true;
    let u = null;
    try { u = new URL(item.absoluteUrl); } catch { /* invalid */ }
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) {
      this._setOpenLink(null);
      this._renderStatus(`Cannot embed ${item.absoluteUrl}: only http(s) URLs are allowed.`);
      this._updateFullscreenUI();
      return;
    }
    if (!panel) return;
    const sameOrigin = typeof location !== 'undefined' && u.origin === location.origin;
    const sandbox = ['allow-scripts', ...(sameOrigin ? [] : ['allow-same-origin']),
      'allow-pointer-lock', 'allow-fullscreen', 'allow-popups', 'allow-forms'].join(' ');
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', sandbox);
    frame.setAttribute('allow', 'fullscreen; autoplay; gamepad; clipboard-write');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('loading', 'eager');
    frame.setAttribute('width', '100%');
    frame.setAttribute('height', '100%');
    frame.setAttribute('title', item.label || 'WebGL game');
    frame.style.border = '0';
    frame.style.display = 'block';
    frame.style.width = '100%';
    frame.style.height = '100%';
    frame.src = u.href;
    panel.style.aspectRatio = '16 / 9';
    panel.appendChild(frame);
    this._player = frame; // fullscreen target + destroyed by the normal lifecycle
    this._setOpenLink(u.href);
    this._renderStatus(
      `Playing ${u.href} in an embedded frame. If it stays blank the site blocks embedding; use Open in new tab.`
    );
    this._updateFullscreenUI();
  }

  /** Re-load a history page: fill the URL box and analyze it again. */
  loadFromHistory(url) {
    const input = this._el('urlInput', 'url-input');
    if (input) input.value = url;
    return this.analyze(url);
  }

  deleteHistory(url) {
    this.history.remove(url);
    this._renderHistory();
  }

  clearHistory() {
    this.history.clear();
    this._renderHistory();
  }

  _renderHistory() {
    const list = this._el('historyList', 'history-list');
    if (!list) return;
    const entries = this.history.list();
    list.textContent = '';
    if (entries.length === 0) {
      const li = document.createElement('li');
      li.className = 'history-empty';
      li.textContent = 'No history yet. Analyzed pages with Flash content appear here.';
      list.appendChild(li);
    }
    const now = Date.now();
    for (const e of entries) {
      const li = document.createElement('li');
      li.className = 'history-item';
      li.dataset.url = e.url;
      li.tabIndex = 0;
      const mk = (tag, cls, text) => {
        const el = document.createElement(tag);
        el.className = cls;
        el.textContent = text;
        return el;
      };
      li.appendChild(mk('span', 'history-url', e.url));
      if (e.lastSwf) li.appendChild(mk('span', 'history-badge', 'Continue'));
      li.appendChild(mk('span', 'history-count', `${e.itemCount} SWF${e.itemCount === 1 ? '' : 's'}`));
      const date = mk('span', 'history-date', formatRelativeTime(e.timestamp, now));
      date.title = new Date(e.timestamp).toISOString();
      li.appendChild(date);
      const del = mk('button', 'history-delete', '\u2715');
      del.type = 'button';
      del.setAttribute('aria-label', `Remove ${e.url} from history`);
      li.appendChild(del);
      list.appendChild(li);
    }
    const clearBtn = this._el('historyClearBtn', 'history-clear-btn');
    if (clearBtn) clearBtn.disabled = entries.length === 0;
  }

  /** Element that goes fullscreen: the Ruffle player, else #player-panel. */
  _fullscreenTarget() {
    return this._player || this._el('playerPanel', 'player-panel');
  }

  /** Enable/disable/hide the fullscreen button and sync its label. */
  _updateFullscreenUI() {
    const btn = this._el('fullscreenBtn', 'fullscreen-btn');
    if (!btn) return;
    const supported = isFullscreenSupported();
    btn.hidden = !supported;
    btn.disabled = !supported || !this._player;
    const active = isFullscreenActive();
    const label = active ? 'Exit fullscreen' : 'Fullscreen';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(active));
    const text = btn.querySelector('.fs-label');
    if (text) text.textContent = label;
  }

  /**
   * Enter fullscreen on the player, or exit if already fullscreen.
   * @returns {Promise<void>}
   */
  async toggleFullscreen() {
    if (typeof document === 'undefined' || !isFullscreenSupported()) return;
    try {
      if (isFullscreenActive()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) await exit.call(document);
      } else {
        const target = this._fullscreenTarget();
        if (!target || (!this._player && !target.firstChild)) return;
        const req = target.requestFullscreen || target.webkitRequestFullscreen;
        if (req) await req.call(target);
      }
    } catch {
      this._renderStatus('Fullscreen unavailable.');
    }
  }

  static _initialState() {
    return {
      status: 'idle',
      items: [],
      selectedIndex: null,
      errorMessage: null,
      currentUrl: null,
    };
  }

  _el(key, id) {
    if (this._elements[key]) return this._elements[key];
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  _setControlsDisabled(disabled) {
    const input = this._el('urlInput', 'url-input');
    const btn = this._el('analyzeBtn', 'analyze-btn');
    if (input) input.disabled = disabled;
    if (btn) btn.disabled = disabled;
  }

  _renderStatus(message) {
    const bar = this._el('statusBar', 'status-bar');
    if (bar) bar.textContent = message;
  }

  _renderResults(items, url) {
    const list = this._el('flashList', 'flash-list');
    if (!list) return;
    list.textContent = '';
    if (items.length === 0) {
      const li = document.createElement('li');
      li.textContent = `No Flash content found on ${url}`;
      list.appendChild(li);
      return;
    }
    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.textContent = item.kind === 'webgl'
        ? `[${webglBadge(item.engine)}] ${item.absoluteUrl}`
        : item.absoluteUrl;
      li.dataset.index = String(index);
      li.tabIndex = 0; // keyboard-focusable (Enter/Space selects)
      list.appendChild(li);
    });
  }

  /**
   * Select a Flash item by index: updates state.selectedIndex, toggles the
   * `.selected` class on list items, and invokes the `onSelect` hook
   * (Ruffle playback is wired through this hook in tasks 9.x).
   * Out-of-range / non-integer indexes are ignored.
   * @param {number} index
   */
  selectItem(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.state.items.length) return;
    this.state.selectedIndex = index;
    if (this.state.currentUrl &&
        this.history.setLastSwf(this.state.currentUrl, this.state.items[index].absoluteUrl)) {
      this._renderHistory();
    }
    const list = this._el('flashList', 'flash-list');
    if (list) {
      list.querySelectorAll('li[data-index]').forEach((li) => {
        li.classList.toggle('selected', Number(li.dataset.index) === index);
      });
    }
    if (typeof this.onSelect === 'function') {
      this.onSelect(this.state.items[index], index);
    }
  }

  /**
   * Attach form-submit and list click/keyboard listeners.
   * Safe to call once per page; missing elements are skipped.
   */
  bindUI() {
    const fsBtn = this._el('fullscreenBtn', 'fullscreen-btn');
    if (fsBtn) {
      fsBtn.addEventListener('click', () => this.toggleFullscreen());
      const sync = () => this._updateFullscreenUI();
      document.addEventListener('fullscreenchange', sync);
      document.addEventListener('webkitfullscreenchange', sync);
      this._updateFullscreenUI();
    }
    this._renderHistory();
    const histList = this._el('historyList', 'history-list');
    if (histList) {
      histList.addEventListener('click', (event) => {
        const t = event.target;
        const li = t.closest && t.closest('li.history-item');
        if (!li) return;
        if (t.closest('.history-delete')) this.deleteHistory(li.dataset.url);
        else this.loadFromHistory(li.dataset.url);
      });
      histList.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.target.closest && event.target.closest('button')) return; // native button handling
        const li = event.target.closest && event.target.closest('li.history-item');
        if (!li) return;
        event.preventDefault();
        this.loadFromHistory(li.dataset.url);
      });
    }
    const clearBtn = this._el('historyClearBtn', 'history-clear-btn');
    if (clearBtn) clearBtn.addEventListener('click', () => this.clearHistory());
    const form = this._el('urlForm', 'url-form');
    const input = this._el('urlInput', 'url-input');
    const list = this._el('flashList', 'flash-list');

    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        this.analyze(input ? input.value.trim() : '');
      });
    }

    if (list) {
      const indexOf = (target) => {
        const li = target.closest && target.closest('li[data-index]');
        return li ? Number(li.dataset.index) : null;
      };
      list.addEventListener('click', (event) => {
        const i = indexOf(event.target);
        if (i !== null) this.selectItem(i);
      });
      list.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const i = indexOf(event.target);
        if (i !== null) {
          event.preventDefault();
          this.selectItem(i);
        }
      });
    }
  }

  _fail(message) {
    this.state = {
      ...FlashAnalyzer._initialState(),
      status: 'error',
      errorMessage: message,
    };
    this._renderStatus(message);
    this._setControlsDisabled(false);
  }

  /**
   * Validate, fetch, parse, and populate the Flash List.
   * @param {string} url
   * @returns {Promise<void>}
   */
  async analyze(url) {
    const check = validateUrl(url);
    if (!check.valid) {
      // Req 1.3/1.6/1.7 — controls stay enabled, no request made
      this._fail(check.reason);
      return;
    }

    // Cancel any previous run
    if (this._controller) this._controller.abort();
    const controller = new AbortController();
    this._controller = controller;
    const runId = ++this._runId;
    const stale = () => runId !== this._runId || controller.signal.aborted;

    this.state = {
      ...FlashAnalyzer._initialState(),
      status: 'fetching',
      currentUrl: url,
    };
    this._setControlsDisabled(true);
    this._renderStatus(`Analyzing ${url}…`);

    try {
      const result = await this._fetchHtml(url, { signal: controller.signal });
      if (stale()) return;
      if (!result.ok) {
        this._fail(result.message);
        return;
      }

      this.state.status = 'parsing';
      // Resolve relative URLs against the post-redirect URL, like a browser.
      const base = result.finalUrl || url;
      const pageItems = this._detectItems(result.html, base);
      let frameItems = [];
      let frameWebgl = [];
      let framesUseRuffle = false;
      const pageWebgl = safeCall(() => this._detectWebGL(result.html, base), []);
      const frames = safeCall(() => this._findFrames(result.html, base), { urls: [], srcdocs: [] });
      if ((frames.urls && frames.urls.length) || (frames.srcdocs && frames.srcdocs.length)) {
        const scan = await this._scanFrames({
          html: result.html,
          pageUrl: base,
          originalUrl: url,
          fetchHtml: this._fetchHtml,
          detectItems: this._detectItems,
          findFrames: this._findFrames,
          pageUsesRuffle: this._pageUsesRuffle,
          detectWebGL: this._detectWebGL,
          signal: controller.signal,
          onProgress: (n, total) => {
            if (!stale()) this._renderStatus(`Scanning frame ${n} of ${total}…`);
          },
        });
        if (stale()) return;
        frameItems = scan.items;
        framesUseRuffle = scan.usesRuffle;
        frameWebgl = Array.isArray(scan.webglItems) ? scan.webglItems : [];
      }
      const flashItems = mergeFlashItems(pageItems, frameItems).map((i) => {
        const item = {
          absoluteUrl: i.url,
          proxyUrl: `/proxy/swf?url=${encodeURIComponent(i.url)}`,
        };
        if (i.flashvars) item.flashvars = i.flashvars;
        if (i.base) item.base = i.base;
        if (i.sourceUrl) item.sourceUrl = i.sourceUrl;
        return item;
      });
      const fromFrames = flashItems.filter((i) => i.sourceUrl && i.sourceUrl !== url && i.sourceUrl !== base).length;
      const webglItems = buildWebglItems([...pageWebgl, ...frameWebgl], base);
      const items = [...flashItems, ...webglItems];

      this.state = {
        status: 'done',
        currentUrl: url,
        items,
        selectedIndex: null,
        errorMessage: null,
      };
      this._renderResults(items, url);
      let resume = null;
      if (items.length > 0) {
        const prev = this.history.get(url);
        resume = prev && prev.lastSwf ? items.findIndex((i) => i.absoluteUrl === prev.lastSwf) : -1;
        this.history.add({ url, itemCount: items.length });
        this._renderHistory();
      }
      let usesRuffle = false;
      try {
        usesRuffle = framesUseRuffle || !!this._pageUsesRuffle(result.html);
      } catch {
        usesRuffle = false;
      }
      this._renderStatus(
        items.length === 0
          ? `No Flash content found on ${url}` +
              (usesRuffle
                ? ' (page embeds Ruffle, but the SWF URL is set at runtime and could not be read)'
                : '')
          : (webglItems.length === 0
              ? `Found ${items.length} Flash item${items.length === 1 ? '' : 's'} on ${url}`
              : `Found ${items.length} item${items.length === 1 ? '' : 's'} on ${url} ` +
                `(${flashItems.length} Flash, ${webglItems.length} WebGL)`) +
              (fromFrames > 0 ? ` (including ${fromFrames} from embedded frames)` : '') +
              (usesRuffle ? ' (page embeds Ruffle)' : '')
      );
      this._setControlsDisabled(false);
      // Req 4.4 — auto-select when exactly one item was found
      if (items.length === 1) this.selectItem(0);
      else if (resume >= 0) this.selectItem(resume); // resume the saved game
      else if (flashItems.length === 1 && webglItems.length > 0) this.selectItem(0); // Ruffle first
    } catch (err) {
      if (stale() || (err && err.name === 'AbortError')) return;
      this._fail(`Unexpected error during analysis of ${url}`);
    } finally {
      if (this._controller === controller) this._controller = null;
    }
  }

  /** Cancel any in-progress analysis and return to idle. */
  abort() {
    if (this._controller) {
      this._controller.abort();
      this._controller = null;
    }
    this._runId++;
    this.state = FlashAnalyzer._initialState();
    this._setControlsDisabled(false);
  }
}

// ---------------------------------------------------------------------------
// Task 9.1 — loadRuffle(): lazy Ruffle CDN script injection
// ---------------------------------------------------------------------------

export const RUFFLE_CDN_URL = 'https://unpkg.com/@ruffle-rs/ruffle';
export const RUFFLE_UNAVAILABLE_MESSAGE = 'Flash runtime unavailable. Playback blocked.';

let ruffleReady = false;
let ruffleLoadPromise = null;

/**
 * Lazily inject the Ruffle runtime from the official CDN. The script tag is
 * added only on first call; concurrent and later calls share one promise.
 * On failure the Status Bar shows an error, the failed tag is removed and the
 * cache is cleared so a later call can retry (playback stays blocked until
 * the runtime loads successfully).
 *
 * Requirements: 5.2, 5.5
 *
 * @returns {Promise<void>}
 */
export function loadRuffle() {
  if (ruffleReady) return Promise.resolve();
  if (ruffleLoadPromise) return ruffleLoadPromise;

  ruffleLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = RUFFLE_CDN_URL;
    script.async = true;
    script.addEventListener('load', () => {
      ruffleReady = true;
      resolve();
    });
    script.addEventListener('error', () => {
      const bar = document.getElementById('status-bar');
      if (bar) bar.textContent = RUFFLE_UNAVAILABLE_MESSAGE;
      script.remove();
      ruffleLoadPromise = null;
      reject(new Error(RUFFLE_UNAVAILABLE_MESSAGE));
    });
    document.head.appendChild(script);
  });

  return ruffleLoadPromise;
}

/** Reset Ruffle loader state (intended for tests). */
export function _resetRuffleState() {
  ruffleReady = false;
  ruffleLoadPromise = null;
}

// ---------------------------------------------------------------------------
// Task 10.1 — window.onerror global error handling
// ---------------------------------------------------------------------------

/**
 * Handle an unhandled JS exception that occurs while an analysis is running
 * (status 'fetching' or 'parsing'): show "Unexpected error during analysis of
 * <url>" in the Status Bar, reset AnalyzerState to idle, cancel any in-flight
 * request, and re-enable #url-input / #analyze-btn synchronously (well within
 * the 100 ms budget). Errors outside an analysis are ignored.
 *
 * Requirements: 1.5, 7.3
 *
 * @param {FlashAnalyzer} analyzer
 * @returns {boolean} true if an in-progress analysis was handled
 */
export function handleGlobalError(analyzer) {
  const { status, currentUrl } = analyzer.state;
  if (status !== 'fetching' && status !== 'parsing') return false;
  analyzer.abort(); // cancels fetch, resets state to idle, re-enables controls
  analyzer._renderStatus(`Unexpected error during analysis of ${currentUrl}`);
  return true;
}

/**
 * Install `window.onerror` (and an `unhandledrejection` listener) so unhandled
 * exceptions during analysis reset the analyzer. Any previously installed
 * `onerror` handler is chained. Call once after constructing the analyzer.
 *
 * @param {FlashAnalyzer} analyzer
 * @param {Window} [win=window]
 */
export function installGlobalErrorHandler(analyzer, win = globalThis.window) {
  if (!win) return;
  const previous = win.onerror;
  win.onerror = function (...args) {
    handleGlobalError(analyzer);
    return typeof previous === 'function' ? previous.apply(this, args) : false;
  };
  if (typeof win.addEventListener === 'function') {
    win.addEventListener('unhandledrejection', () => handleGlobalError(analyzer));
  }
}

// ---------------------------------------------------------------------------
// History feature — HistoryStore backed by chunked first-party cookies
// ---------------------------------------------------------------------------
//
// Entries are stored as a compact JSON array of {u, n, t, s?} (url, item
// count, timestamp in seconds, last selected SWF), URI-encoded, split into
// cookies fpa_h0, fpa_h1, ... plus a chunk-count cookie fpa_hn.
// Game saves are NOT handled here: Ruffle keeps them in localStorage.

export const HISTORY_MAX = 20;
export const HISTORY_COOKIE_PREFIX = 'fpa_h';
export const HISTORY_COUNT_COOKIE = 'fpa_hn';
export const HISTORY_CHUNK_MAX = 2; // 2 x 3000 = ~6 KB max, well under Node's 16 KB header limit
export const HISTORY_CHUNK_SIZE = 3000; // max encoded bytes of a chunk value
export const LEGACY_LAST_PAGE_COOKIE = 'fpa_last';
const COOKIE_MAX_AGE = 31536000;
const CHUNK_NAME_RE = /^fpa_h(\d+)$/;

/** In-memory cookie jar with the same get()/set(str) shape as the document adapter. */
export function createMemoryCookieJar() {
  const m = new Map();
  return {
    get() {
      return [...m].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    set(str) {
      const parts = String(str).split(';').map((p) => p.trim());
      const eq = parts[0].indexOf('=');
      if (eq < 0) return;
      const name = parts[0].slice(0, eq);
      const value = parts[0].slice(eq + 1);
      const maxAge = parts.find((p) => /^max-age=/i.test(p));
      if (maxAge && Number(maxAge.split('=')[1]) <= 0) m.delete(name);
      else m.set(name, value);
    },
  };
}

/** Wrap `document` (or any object with a `cookie` property) as a jar. */
export function documentCookieJar(doc = globalThis.document) {
  if (!doc) return createMemoryCookieJar();
  return { get: () => doc.cookie, set: (s) => { doc.cookie = s; } };
}

function toJar(c) {
  if (!c) return documentCookieJar();
  if (typeof c.get === 'function' && typeof c.set === 'function') return c;
  if ('cookie' in c) return documentCookieJar(c);
  return createMemoryCookieJar();
}

function parseCookies(str) {
  const out = {};
  for (const part of String(str || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

/**
 * Silently remove data from older versions: the `fpa_last` cookie and the
 * `fpa.history.v1` / `fpa.saves.v1` localStorage keys. Ruffle's own keys are
 * never touched.
 */
export function cleanupLegacyStorage({ cookies, storage } = {}) {
  try {
    toJar(cookies).set(`${LEGACY_LAST_PAGE_COOKIE}=; path=/; max-age=0; SameSite=Lax`);
  } catch { /* ignore */ }
  try {
    const s = storage === undefined ? globalThis.localStorage : storage;
    if (s) {
      s.removeItem('fpa.history.v1');
      s.removeItem('fpa.saves.v1');
      const stale = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (typeof k === 'string' && k.startsWith('fpa.net.v1:')) stale.push(k);
      }
      for (const k of stale) s.removeItem(k);
    }
  } catch { /* storage blocked */ }
}

/** Short relative date: "just now", "5 min ago", "3 h ago", "2 d ago", else YYYY-MM-DD. */
export function formatRelativeTime(ts, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Persistent list of analyzed pages (newest first, max 20, deduped by URL)
 * kept in cookies. Reads never throw; unreadable cookies mean an empty list.
 * If cookies are blocked the store keeps working from memory.
 */
export class HistoryStore {
  /**
   * @param {{
   *   cookies?: {get():string,set(s:string):void}|{cookie:string},
   *   clock?: () => number, max?: number, maxChunks?: number, chunkSize?: number,
   *   protocol?: string,
   * }} [o]
   */
  constructor({ cookies, clock, max = HISTORY_MAX, maxChunks = HISTORY_CHUNK_MAX,
                chunkSize = HISTORY_CHUNK_SIZE, protocol } = {}) {
    this.jar = toJar(cookies);
    this.clock = clock || (() => Date.now());
    this.max = max;
    this.maxChunks = maxChunks;
    this.chunkSize = chunkSize;
    this.protocol = protocol;
    this._mem = [];
    this._failed = false;
  }

  _attrs() {
    const proto = this.protocol ?? globalThis.location?.protocol;
    return `path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax${proto === 'https:' ? '; Secure' : ''}`;
  }

  _expire(name) {
    this.jar.set(`${name}=; path=/; max-age=0; SameSite=Lax`);
  }

  /** Parse cookies into compact entries; [] on anything missing or corrupt. */
  _readCookies() {
    try {
      const all = parseCookies(this.jar.get());
      const n = Number(all[HISTORY_COUNT_COOKIE]);
      if (!Number.isInteger(n) || n < 1 || n > this.maxChunks) return null;
      let enc = '';
      for (let i = 0; i < n; i++) {
        const part = all[`${HISTORY_COOKIE_PREFIX}${i}`];
        if (part == null) return [];
        enc += part;
      }
      const arr = JSON.parse(decodeURIComponent(enc));
      if (!Array.isArray(arr)) return [];
      return arr.filter((e) => e && typeof e.u === 'string' && e.u && Number.isFinite(e.n) && Number.isFinite(e.t))
        .map((e) => (typeof e.s === 'string' && e.s ? { u: e.u, n: e.n, t: e.t, s: e.s } : { u: e.u, n: e.n, t: e.t }));
    } catch {
      return [];
    }
  }

  _entries() {
    try {
      const fromCookies = this._readCookies();
      if (fromCookies === null) return this._failed ? this._mem : [];
      return fromCookies;
    } catch {
      return this._failed ? this._mem : [];
    }
  }

  _write(entries) {
    let list = entries.slice(0, this.max);
    this._mem = list;
    try {
      let chunks;
      for (;;) {
        const enc = list.length ? encodeURIComponent(JSON.stringify(list)) : '';
        chunks = [];
        for (let i = 0; i < enc.length; i += this.chunkSize) chunks.push(enc.slice(i, i + this.chunkSize));
        if (chunks.length <= this.maxChunks || list.length === 0) break;
        list = list.slice(0, -1); // over budget: drop the oldest entry
      }
      this._mem = list;
      const stale = Object.keys(parseCookies(this.jar.get()))
        .filter((k) => { const m = CHUNK_NAME_RE.exec(k); return m && Number(m[1]) >= chunks.length; });
      if (chunks.length === 0) {
        this._expire(HISTORY_COUNT_COOKIE);
      } else {
        const attrs = this._attrs();
        chunks.forEach((c, i) => this.jar.set(`${HISTORY_COOKIE_PREFIX}${i}=${c}; ${attrs}`));
        this.jar.set(`${HISTORY_COUNT_COOKIE}=${chunks.length}; ${attrs}`);
      }
      stale.forEach((k) => this._expire(k));
      this._mem = list;
      const back = parseCookies(this.jar.get())[HISTORY_COUNT_COOKIE];
      this._failed = chunks.length > 0 && Number(back) !== chunks.length; // cookies blocked
    } catch {
      this._failed = true;
    }
  }

  /** @returns {Array<{url:string,itemCount:number,timestamp:number,lastSwf?:string}>} newest first */
  list() {
    return this._entries().map((e) => {
      const out = { url: e.u, itemCount: e.n, timestamp: e.t * 1000 };
      if (e.s) out.lastSwf = e.s;
      return out;
    });
  }

  get(url) {
    return this.list().find((e) => e.url === url) || null;
  }

  /** Add or refresh an entry (moved to top). Keeps a previously saved lastSwf unless a new one is given. */
  add({ url, itemCount, lastSwf }) {
    const entries = this._entries();
    const prev = entries.find((e) => e.u === url);
    const entry = { u: url, n: itemCount, t: Math.floor(this.clock() / 1000) };
    const swf = lastSwf || (prev && prev.s);
    if (swf) entry.s = swf;
    this._write([entry, ...entries.filter((e) => e.u !== url)]);
    return this.get(url) || { url, itemCount, timestamp: entry.t * 1000, ...(swf ? { lastSwf: swf } : {}) };
  }

  setLastSwf(url, swfUrl) {
    const entries = this._entries();
    const e = entries.find((x) => x.u === url);
    if (!e || e.s === swfUrl) return false;
    e.s = swfUrl;
    this._write(entries);
    return true;
  }

  /** Delete one entry (cookie data only; game saves are untouched). */
  remove(url) {
    this._write(this._entries().filter((e) => e.u !== url));
  }

  /** Expire every history cookie. */
  clear() {
    this._mem = [];
    try {
      const names = Object.keys(parseCookies(this.jar.get())).filter((k) => CHUNK_NAME_RE.test(k));
      names.forEach((k) => this._expire(k));
      this._expire(HISTORY_COUNT_COOKIE);
      this._failed = false;
    } catch {
      this._failed = true;
    }
  }
}


// ---------------------------------------------------------------------------
// Iframe scanning
// ---------------------------------------------------------------------------

export const MAX_FRAMES_PER_PAGE = 5;
export const MAX_FRAME_DEPTH = 5;
export const FRAME_SCAN_BUDGET_MS = 20_000;
export const FRAME_CONCURRENCY = 3;

const AD_HOST_RE = new RegExp(
  '(?:^|\\.)(?:' +
    [
      'doubleclick\\.net', 'googlesyndication\\.com', 'googletagmanager\\.com',
      'google-analytics\\.com', 'googleadservices\\.com', 'googletagservices\\.com',
      'adservice\\.google\\.[a-z.]+', 'adnxs\\.com', 'amazon-adsystem\\.com',
      'taboola\\.com', 'outbrain\\.com', 'scorecardresearch\\.com', 'criteo\\.(?:com|net)',
      'adsrvr\\.org', 'pubmatic\\.com', 'rubiconproject\\.com', 'openx\\.net',
      'quantserve\\.com', 'moatads\\.com', 'connect\\.facebook\\.net',
    ].join('|') +
    ')$|^adservice\\.|^ads?\\d*\\.',
  'i'
);

/** True for obvious ad / tracker frame URLs. */
export function isAdUrl(url) {
  try {
    const u = new URL(url);
    if (AD_HOST_RE.test(u.hostname)) return true;
    return /(?:^|\.)facebook\.com$/i.test(u.hostname) && /^\/tr(?:\/|$)/.test(u.pathname);
  } catch {
    return true;
  }
}

const stripHash = (u) => u.split('#')[0];

/**
 * Find frame sources in HTML: `<iframe src>`, `<frame src>`, markup inside
 * attribute values (e.g. async_content), and `srcdoc` documents.
 * Never throws (returns empty result when no DOMParser is available).
 *
 * @param {string} html
 * @param {string} baseUrl
 * @returns {{ urls: string[], srcdocs: string[] }}
 */
export function findFrames(html, baseUrl) {
  const urls = [];
  const srcdocs = [];
  const seen = new Set();
  const pageKey = stripHash(baseUrl || '');
  const walk = (markup, depth) => {
    if (typeof markup !== 'string' || !markup || typeof DOMParser === 'undefined') return;
    let doc;
    try {
      doc = new DOMParser().parseFromString(markup, 'text/html');
    } catch {
      return;
    }
    for (const el of doc.querySelectorAll('iframe, frame')) {
      const raw = (el.getAttribute('src') || '').trim();
      if (raw && !/^\s*(?:about|data|javascript|blob|vbscript):/i.test(raw)) {
        const abs = resolveSwfUrl(raw, baseUrl);
        if (abs && /^https?:/i.test(abs) && stripHash(abs) !== pageKey && !isAdUrl(abs)) {
          const key = abs.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            urls.push(abs);
          }
        }
      }
      const srcdoc = el.getAttribute('srcdoc');
      if (srcdoc && srcdoc.trim()) srcdocs.push(srcdoc);
    }
    // Frames created by scripts (setAttribute / .src = / iframe markup in strings).
    const frameIds = new Set();
    for (const el of doc.querySelectorAll('iframe[id], frame[id]')) frameIds.add(el.getAttribute('id'));
    for (const sc of doc.querySelectorAll('script:not([src])')) {
      const scriptText = sc.textContent;
      const rawUrls = [
        ...extractScriptFrameUrls(scriptText),
        ...extractIndirectFrameUrls(scriptText, frameIds),
      ];
      for (const raw of rawUrls) {
        const abs = resolveSwfUrl(raw, baseUrl);
        if (abs && /^https?:/i.test(abs) && stripHash(abs) !== pageKey && !isAdUrl(abs)) {
          const key = abs.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            urls.push(abs);
          }
        }
      }
    }
    if (depth < MAX_EMBED_DEPTH) {
      for (const el of doc.querySelectorAll('*')) {
        for (const attr of Array.from(el.attributes)) {
          if (attr.name === 'srcdoc') continue;
          const v = attr.value;
          if (v && v.length <= MAX_SCRIPT_LENGTH && v.includes('<') && /<i?frame\b/i.test(v)) walk(v, depth + 1);
        }
      }
    }
  };
  walk(html, 0);
  return { urls, srcdocs };
}

const NON_FRAME_EXT_RE = /\.(?:js|mjs|css|json|png|jpe?g|gif|webp|svg|ico|mp3|ogg|mp4|webm|woff2?|ttf|swf|wasm)(?:[?#]|$)/i;
const SCRIPT_STRING = String.raw`(?:"([^"\\\r\n]*)"|'([^'\\\r\n]*)')`;

/**
 * Raw frame URLs that a script assigns: `x.setAttribute('src', '...')` (when the
 * script mentions iframe), `iframe.src = '...'` / `.src = '...'` on a variable
 * created with createElement('iframe'), and quoted `<iframe ... src="...">`
 * strings (including ones that are commented out). Only literal strings;
 * bounded by MAX_SCRIPT_LENGTH; never throws.
 *
 * @param {unknown} text
 * @returns {string[]}
 */
export function extractScriptFrameUrls(text) {
  if (typeof text !== 'string' || !text || text.length > MAX_SCRIPT_LENGTH || !/iframe|frame/i.test(text)) return [];
  const out = [];
  const add = (v) => {
    if (typeof v !== 'string') return;
    const t = decodeUrlEscapes(v).trim();
    if (!t || t.includes('${') || t.length > 2048 || UNSAFE_SCHEME_RE.test(t) || /^\s*about:/i.test(t)) return;
    if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^https?:/i.test(t)) return;
    if (NON_FRAME_EXT_RE.test(t)) return;
    out.push(t);
  };
  try {
    if (/iframe/i.test(text)) {
      for (const m of text.matchAll(new RegExp(String.raw`\.setAttribute\s*\(\s*['"]src['"]\s*,\s*` + SCRIPT_STRING + String.raw`\s*\)`, 'gi'))) {
        add(m[1] ?? m[2]);
      }
    }
    const names = new Set(['iframe']);
    for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*=\s*document\s*\.\s*createElement\s*\(\s*['"]iframe['"]\s*\)/gi)) {
      names.add(m[1]);
    }
    for (const m of text.matchAll(new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\s*\.\s*src\s*=\s*` + SCRIPT_STRING, 'g'))) {
      if (names.has(m[1])) add(m[2] ?? m[3]);
    }
    for (const m of text.matchAll(/<i?frame\b[^>]*?\bsrc\s*=\s*\\?["']([^"'\\\s>]+)/gi)) add(m[1]);
  } catch { /* defensive */ }
  return out;
}

const URL_LITERAL_RE = /^(?:https?:)?\/\/[^\s/]+|^https?:\/\/|\.(?:html?|php)(?:[?#]|$)|\//i;

function isFrameLikeLiteral(v) {
  const t = typeof v === 'string' ? decodeUrlEscapes(v).trim() : '';
  if (!t || t.length > 2048 || t.includes('${') || /\s/.test(t)) return false;
  if (UNSAFE_SCHEME_RE.test(t) || /^\s*about:/i.test(t)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^https?:/i.test(t)) return false;
  if (NON_FRAME_EXT_RE.test(t)) return false;
  return URL_LITERAL_RE.test(t);
}

/**
 * Frame URLs assigned through a variable: `x.src = ident`, `x.src = ident + ...`,
 * `x.src = '<literal>' + ...` and `x.setAttribute('src', ident)`, where `ident`
 * was assigned a quoted URL literal in the same script and the target is a
 * known iframe (created with createElement('iframe'), fetched by the id of an
 * iframe in `iframeIds`, or named like a frame). Protocol-relative literals
 * become https. Never throws; bounded by MAX_SCRIPT_LENGTH.
 *
 * @param {unknown} text
 * @param {Iterable<string>} [iframeIds] ids of iframes in the same document
 * @returns {string[]}
 */
export function extractIndirectFrameUrls(text, iframeIds) {
  if (typeof text !== 'string' || !text || text.length > MAX_SCRIPT_LENGTH || !/\.src\b|setAttribute/.test(text)) return [];
  const out = [];
  try {
    const ids = new Set(iframeIds || []);
    const idRef = (s) => {
      for (const id of ids) if (id && s.includes(id)) return true;
      return false;
    };
    const byId = Array.from(text.matchAll(/getElementById\s*\(\s*['"]([^'"]+)['"]\s*\)/g)).some((m) => ids.has(m[1]));
    const mentions = /<iframe|createElement\s*\(\s*['"]iframe|\.contentWindow/i.test(text) || byId;
    if (!mentions) return [];

    const bound = new Set();
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*=(?!=)\s*(?:document\s*\.\s*)?(?:createElement\s*\(\s*['"]iframe['"]|getElementById\s*\(\s*['"]([^'"]+)['"]\s*\))/gi)) {
      if (m[2] === undefined || ids.has(m[2])) bound.add(m[1]);
    }
    const assigns = [];
    for (const m of text.matchAll(new RegExp(String.raw`([A-Za-z_$][\w$]*)\s*=(?!=)\s*` + SCRIPT_STRING, 'g'))) {
      const lit = m[2] ?? m[3];
      if (isFrameLikeLiteral(lit)) assigns.push({ name: m[1], index: m.index, lit });
    }
    const lookup = (name, at) => {
      const same = assigns.filter((a) => a.name === name);
      const before = same.filter((a) => a.index < at);
      const pick = before.length ? before[before.length - 1] : same[0];
      return pick && pick.lit;
    };
    const add = (lit) => {
      let t = decodeUrlEscapes(lit).trim();
      if (t.startsWith('//')) t = 'https:' + t;
      out.push(t);
    };

    const srcRe = new RegExp(
      String.raw`([A-Za-z_$][\w$]*(?:\s*\([^()]*\))?)\s*\.\s*src\s*=(?!=)\s*(?:(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)(?![\w$(.])|` + SCRIPT_STRING + ')',
      'g'
    );
    for (const m of text.matchAll(srcRe)) {
      const target = m[1];
      const call = /^getElementById\s*\(/.test(target);
      const ok = call ? idRef(target) : (bound.has(target) || ids.has(target) || /frame/i.test(target));
      if (!ok) continue;
      if (m[2]) {
        const lit = lookup(m[2], m.index);
        if (lit) add(lit);
      } else {
        const lit = m[3] ?? m[4];
        if (isFrameLikeLiteral(lit)) add(lit);
      }
    }
    for (const m of text.matchAll(/\.setAttribute\s*\(\s*['"]src['"]\s*,\s*(?:this\s*\.\s*)?([A-Za-z_$][\w$]*)\s*[,)+]/g)) {
      const lit = lookup(m[1], m.index);
      if (lit) add(lit);
    }
  } catch { /* defensive */ }
  return out;
}

/** @returns {string[]} absolute http(s) frame URLs (see findFrames). */
export function findFrameUrls(html, baseUrl) {
  return findFrames(html, baseUrl).urls;
}

/**
 * Scan the frames of a page for Flash items.
 *
 * Limits: maxFrames per page, maxDepth levels, a total time budget and
 * limited fetch concurrency. Failed/blocked frames are skipped silently;
 * aborting `signal` rejects with an AbortError.
 *
 * @param {object} p
 * @param {string} p.html     main page HTML
 * @param {string} p.pageUrl  base URL of the page (final URL after redirects)
 * @param {string} [p.originalUrl] URL as requested, also treated as the page itself
 * @param {Function} p.fetchHtml   (url, {signal}) => {ok, html}
 * @param {Function} p.detectItems (html, baseUrl) => {url, flashvars?, base?}[]
 * @param {Function} [p.findFrames]
 * @param {Function} [p.pageUsesRuffle]
 * @param {AbortSignal} [p.signal]
 * @param {(n:number, total:number)=>void} [p.onProgress]
 * @returns {Promise<{ items: object[], usesRuffle: boolean, framesScanned: number }>}
 */
export async function scanFrames(p) {
  const {
    html, pageUrl, originalUrl, fetchHtml: fetchFn, detectItems, signal, onProgress,
    maxFrames = MAX_FRAMES_PER_PAGE, maxDepth = MAX_FRAME_DEPTH,
    budgetMs = FRAME_SCAN_BUDGET_MS, concurrency = FRAME_CONCURRENCY,
  } = p;
  const find = p.findFrames || findFrames;
  const ruffle = p.pageUsesRuffle || pageUsesRuffle;
  const detectGl = p.detectWebGL || detectWebGL;
  const glResults = []; // per frame slot: WebGL items (frame URL = playable page)
  const throwIfAborted = () => {
    if (signal && signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  };

  const results = []; // per frame, in discovery order: item arrays
  const queue = [];
  const visited = new Set([stripHash(pageUrl).toLowerCase()]);
  if (typeof originalUrl === 'string') visited.add(stripHash(originalUrl).toLowerCase());
  let usesRuffle = false;
  let started = 0;
  let framesScanned = 0;

  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const detect = (markup, base, sourceUrl) =>
    safe(() => detectItems(markup, base), []).map((i) => ({ ...i, sourceUrl }));

  const discover = (markup, base, depth) => {
    const found = safe(() => find(markup, base), { urls: [], srcdocs: [] });
    // srcdoc documents are scanned directly, no fetch.
    for (const doc of found.srcdocs || []) {
      results.push(detect(doc, base, base));
      glResults.push([]);
      if (safe(() => ruffle(doc), false)) usesRuffle = true;
    }
    let n = 0;
    for (const u of found.urls || []) {
      if (n >= maxFrames) break;
      const key = stripHash(u).toLowerCase();
      if (visited.has(key)) continue;
      visited.add(key);
      n++;
      const slot = results.length;
      results.push([]);
      glResults.push([]);
      queue.push({ url: u, depth, slot });
    }
  };

  discover(html, pageUrl, 1);
  const total = () => queue.length + started;

  const inner = new AbortController();
  const timer = setTimeout(() => inner.abort(), budgetMs);
  const onOuterAbort = () => inner.abort();
  if (signal) signal.addEventListener('abort', onOuterAbort, { once: true });

  let active = 0;
  try {
    await new Promise((resolve, reject) => {
      let failed = false;
      const pump = () => {
        if (failed) return;
        while (active < concurrency && queue.length > 0 && !inner.signal.aborted) {
          const job = queue.shift();
          started++;
          active++;
          if (onProgress) safe(() => onProgress(started, total()), undefined);
          (async () => {
            try {
              const r = await fetchFn(job.url, { signal: inner.signal });
              throwIfAborted();
              if (!r || !r.ok || typeof r.html !== 'string') return;
              framesScanned++;
              const fbase = (typeof r.finalUrl === 'string' && r.finalUrl) || job.url;
              visited.add(stripHash(fbase).toLowerCase());
              results[job.slot] = detect(r.html, fbase, fbase);
              glResults[job.slot] = safe(() => detectGl(r.html, fbase), [])
                .map((g) => ({ ...g, pageUrl: fbase, sourceUrl: fbase }));
              if (safe(() => ruffle(r.html), false)) usesRuffle = true;
              if (job.depth < maxDepth && !inner.signal.aborted) discover(r.html, fbase, job.depth + 1);
            } catch (err) {
              if (signal && signal.aborted) throw err;
              // Failed, blocked or time-capped frame: skip silently.
            }
          })().then(
            () => { active--; pump(); },
            (err) => { failed = true; reject(err); }
          );
        }
        if (active === 0 && (queue.length === 0 || inner.signal.aborted)) resolve();
      };
      pump();
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
  throwIfAborted();

  return { items: results.flat(), webglItems: glResults.flat(), usesRuffle, framesScanned };
}

/**
 * Merge item lists (earlier lists win positions), deduplicating by URL
 * (case-insensitive). If a duplicate carries flashvars and the kept item has
 * none, the kept item takes its flashvars/base.
 */
export function mergeFlashItems(...lists) {
  const out = [];
  const index = new Map();
  for (const list of lists) {
    for (const it of list) {
      const key = it.url.toLowerCase();
      const kept = index.get(key);
      if (!kept) {
        const copy = { ...it };
        index.set(key, copy);
        out.push(copy);
      } else if (!kept.flashvars && it.flashvars) {
        kept.flashvars = it.flashvars;
        if (it.base) kept.base = it.base;
      }
    }
  }
  return out;
}

function safeCall(fn, fallback) {
  try {
    return fn() || fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// WebGL game detection
// ---------------------------------------------------------------------------

const WEBGL_BADGES = {
  unity: 'Unity', 'unity-modern': 'Unity', playcanvas: 'PlayCanvas', godot: 'Godot',
  construct: 'Construct', phaser: 'Phaser', three: 'Three.js', html5: 'WebGL', awayfl: 'AwayFL', createjs: 'CreateJS',
};
const WEBGL_LABELS = {
  unity: 'Unity WebGL game', 'unity-modern': 'Unity WebGL game', playcanvas: 'PlayCanvas WebGL game',
  godot: 'Godot web game', construct: 'Construct game', phaser: 'Phaser WebGL game',
  three: 'Three.js WebGL game', html5: 'WebGL game', awayfl: 'AwayFL (Flash-in-JS) game',
  createjs: 'CreateJS (Animate HTML5) game',
};

/** Short badge text for an engine id (unknown ids fall back to "WebGL"). */
export function webglBadge(engine) {
  return WEBGL_BADGES[engine] || 'WebGL';
}

/** Turn detectWebGL results into analyzer list items, deduped by page URL. */
function buildWebglItems(found, pageUrl) {
  const out = [];
  const seen = new Set();
  for (const g of found || []) {
    if (!g || typeof g !== 'object') continue;
    const absoluteUrl = g.pageUrl || pageUrl;
    if (typeof absoluteUrl !== 'string') continue;
    const key = absoluteUrl.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const item = {
      kind: 'webgl',
      engine: g.engine,
      absoluteUrl,
      label: WEBGL_LABELS[g.engine] || 'WebGL game',
    };
    if (g.sourceUrl && g.sourceUrl !== pageUrl) item.sourceUrl = g.sourceUrl;
    out.push(item);
  }
  return out;
}

/**
 * Detect WebGL games in HTML using concrete engine signals (loader scripts,
 * build files, engine bootstrap calls). A bare <canvas> is not a signal; the
 * generic 'html5' result needs a canvas AND a script creating a webgl context
 * and is only reported when no specific engine matched.
 *
 * `pageUrl` is always the analyzed page (the page that contains the game).
 * Only the first MAX_SCRIPT_LENGTH characters are inspected. Never throws.
 *
 * @param {string} html
 * @param {string} baseUrl
 * @returns {{ engine: string, pageUrl?: string, buildUrl?: string, loaderUrl?: string }[]}
 */
export function detectWebGL(html, baseUrl) {
  if (typeof html !== 'string' || !html) return [];
  try {
    const text = html.length > MAX_SCRIPT_LENGTH ? html.slice(0, MAX_SCRIPT_LENGTH) : html;
    // AwayFL (Flash runtime in JS): title, Loader.init + Loader.runGame, awayjs/awayfl script or URL path, runtime config key.
    let awayPath = false;
    try { awayPath = typeof baseUrl === 'string' && /awayjs|awayfl/i.test(new URL(baseUrl).pathname); } catch { /* ignore */ }
    const isAwayfl = awayPath ||
      /<title[^>]*>\s*AwayFL/i.test(text) ||
      (/\bLoader\s*\.\s*runGame\s*\(/.test(text) && /\bLoader\s*\.\s*init\s*\(/.test(text)) ||
      /<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*(?:awayjs|awayfl)/i.test(text) ||
      /["']?runtime["']?\s*:\s*["']js\/[^"'\s]+\.js["']/i.test(text);

    // Cheap pre-filter: nothing that looks like a game runtime -> no further work.
    if (!isAwayfl && !/createjs|AdobeAn|lib\.properties|unity|playcanvas|\bpc\.|godot|\.pck|c[23]runtime|phaser|three|webgl|\.unityweb/i.test(text)) return [];

    const resolve = (raw) => {
      if (typeof raw !== 'string') return undefined;
      const t = decodeUrlEscapes(raw).trim();
      if (!t || t.includes('${') || UNSAFE_SCHEME_RE.test(t)) return undefined;
      const abs = resolveSwfUrl(t, baseUrl);
      return abs && /^https?:/i.test(abs) ? abs : undefined;
    };
    /** First quoted string (or src=) value matching `re` (which must capture the URL in group 1). */
    const first = (re) => {
      const m = re.exec(text);
      return m ? resolve(m[1]) : undefined;
    };
    const scriptSrc = (nameRe) =>
      first(new RegExp(String.raw`<script\b[^>]*?\bsrc\s*=\s*["']?([^"'\s>]*(?:` + nameRe + String.raw`)[^"'\s>]*)`, 'i')) ||
      first(new RegExp(String.raw`["']([^"'\s<>]*(?:` + nameRe + String.raw`)[^"'\s<>]*)["']`, 'i'));
    const quoted = (extRe) => first(new RegExp(String.raw`["']([^"'\s<>]+(?:` + extRe + String.raw`)(?:\?[^"'\s<>]*)?)["']`, 'i'));

    const pageUrl = baseUrl;
    const found = [];
    const push = (engine, extra) => {
      const item = { engine, pageUrl };
      for (const [k, v] of Object.entries(extra || {})) if (v) item[k] = v;
      found.push(item);
    };

    // Unity classic (UnityLoader.js + UnityLoader.instantiate("id", "Build/x.json")).
    const classicInst = /UnityLoader\s*\.\s*instantiate\s*\(\s*[^,()]+,\s*(?:"([^"\s]+\.json[^"\s]*)"|'([^'\s]+\.json[^'\s]*)')/i.exec(text);
    const classicLoader = /UnityLoader\.js/i.test(text) ? scriptSrc(String.raw`UnityLoader\.js`) : undefined;
    const isClassic = !!classicInst || /UnityLoader\.js/i.test(text);
    if (isClassic) {
      push('unity', {
        loaderUrl: classicLoader,
        buildUrl: classicInst ? resolve(classicInst[1] ?? classicInst[2]) : undefined,
      });
    } else {
      // Unity modern (createUnityInstance + .loader.js/.framework.js/.wasm/.data) and .unityweb builds.
      const hasLoaderJs = /\.loader\.js/i.test(text);
      const hasFramework = /\.framework\.js|\.wasm\b/i.test(text);
      if (/\bcreateUnityInstance\s*\(/.test(text) || (hasLoaderJs && hasFramework) || /\.unityweb\b/i.test(text)) {
        push(/\bcreateUnityInstance\s*\(/.test(text) || hasLoaderJs ? 'unity-modern' : 'unity', {
          loaderUrl: quoted(String.raw`\.loader\.js`),
          buildUrl: quoted(String.raw`\.framework\.js(?:\.(?:gz|br|unityweb))?|\.wasm(?:\.(?:gz|br|unityweb))?|\.data(?:\.(?:gz|br|unityweb))?|\.unityweb`),
        });
      }
    }

    // PlayCanvas
    if (/<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*playcanvas/i.test(text) || /\bnew\s+pc\.Application\s*\(/.test(text) ||
        /\bpc\.Application\s*\(/.test(text)) {
      push('playcanvas', { loaderUrl: scriptSrc('playcanvas') });
    }

    // Godot
    const godotCall = /\bnew\s+Godot\s*\(|[=:(,]\s*Godot\s*\(/.test(text);
    const pck = quoted(String.raw`\.pck`);
    const godotJs = /godot(?:\.[\w-]+)?\.js|\.engine\.js/i.test(text) ? scriptSrc(String.raw`godot[\w.-]*\.js`) : undefined;
    if (godotCall || pck || godotJs) push('godot', { loaderUrl: godotJs, buildUrl: pck });

    // Construct 2 / 3
    if (/c[23]runtime\.js/i.test(text)) push('construct', { loaderUrl: scriptSrc(String.raw`c[23]runtime\.js`) });

    // Phaser / three.js (only via a script file or constructor, not mere words)
    if (/<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*phaser(?:\.min)?\.js/i.test(text) || /\bnew\s+Phaser\.Game\s*\(/.test(text)) {
      push('phaser', { loaderUrl: scriptSrc(String.raw`phaser(?:\.min)?\.js`) });
    }
    if (/<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*three(?:\.module)?(?:\.min)?\.js/i.test(text) || /\bTHREE\s*\.\s*WebGLRenderer\s*\(/.test(text)) {
      push('three', { loaderUrl: scriptSrc(String.raw`three(?:\.module)?(?:\.min)?\.js`) });
    }

    // CreateJS / Adobe Animate canvas export (needs a canvas).
    if (/<canvas\b/i.test(text) && (
      /<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*(?:createjs[\w.-]*\.js|cdn\.createjs\.com)/i.test(text) ||
      /\bcreatejs\s*\.\s*Ticker\b|\bnew\s+createjs\s*\.\s*Stage\s*\(|\bAdobeAn\s*\.|\blib\s*\.\s*properties\b/.test(text))) {
      push('createjs', { loaderUrl: scriptSrc(String.raw`createjs[\w.-]*\.js`) });
    }

    if (isAwayfl) push('awayfl', { loaderUrl: scriptSrc(String.raw`awayjs|awayfl|loader\.js`) });

    // Generic: canvas + explicit webgl context creation.
    if (found.length === 0 && /<canvas\b/i.test(text) &&
        /getContext\s*\(\s*["'`](?:webgl2?|experimental-webgl)["'`]/i.test(text)) {
      push('html5', {});
    }
    return found;
  } catch {
    return [];
  }
}
