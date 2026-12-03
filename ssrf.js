/**
 * ssrf.js — SSRF guard for the proxy endpoints.
 *
 * - isBlockedIp(ip): private / loopback / link-local / reserved check (v4 + v6)
 * - assertPublicUrl(url, { resolver }): scheme + host + DNS validation
 * - createSafeFetch({ resolver, transport, maxRedirects }): fetch replacement that
 *   validates every hop (redirect: manual) and pins the validated IP into the
 *   actual connection (custom `lookup`), so DNS rebinding between validation and
 *   connect is not possible.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

export class BlockedError extends Error {
  constructor(message, url) {
    super(message);
    this.name = 'BlockedError';
    this.url = url;
  }
}

const V4_BLOCKED = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24], // deprecated 6to4 relay anycast
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast + reserved + broadcast (224.0.0.0 - 255.255.255.255)
];

function v4ToInt(ip) {
  const p = ip.split('.').map(Number);
  return (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
}

// Precomputed once: [mask, masked network address] per blocked range.
const V4_RANGES = V4_BLOCKED.map(([base, bits]) => {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return [mask, (v4ToInt(base) & mask) >>> 0];
});

function isBlockedV4(ip) {
  const n = v4ToInt(ip);
  return V4_RANGES.some(([mask, net]) => ((n & mask) >>> 0) === net);
}

/** Expand an IPv6 string into 8 16-bit groups (handles :: and trailing dotted v4). */
function parseV6(ip) {
  let s = ip.split('%')[0].toLowerCase();
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const n = v4ToInt(tail[1]);
    s = s.slice(0, -tail[1].length) + ((n >>> 16).toString(16)) + ':' + ((n & 0xffff).toString(16));
  }
  const [head, rest] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = rest === undefined ? [] : rest ? rest.split(':') : [];
  const fill = rest === undefined ? 0 : 8 - h.length - t.length;
  const groups = [...h, ...Array(Math.max(fill, 0)).fill('0'), ...t].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g)) ? groups : null;
}

const v4FromGroups = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * True if the address is private, loopback, link-local, multicast, unspecified
 * or otherwise reserved. Unparseable input is treated as blocked.
 * @param {string} ip
 */
export function isBlockedIp(ip) {
  if (typeof ip !== 'string') return true;
  const v = net.isIP(ip.replace(/^\[|\]$/g, ''));
  const addr = ip.replace(/^\[|\]$/g, '');
  if (v === 4) return isBlockedV4(addr);
  if (v !== 6) return true;
  const g = parseV6(addr);
  if (!g) return true;
  const allZeroTo = (n) => g.slice(0, n).every((x) => x === 0);
  if (allZeroTo(7) && g[7] <= 1) return true; // :: and ::1
  if (allZeroTo(5) && g[5] === 0xffff) return isBlockedV4(v4FromGroups(g[6], g[7])); // ::ffff:a.b.c.d
  if (allZeroTo(6)) return isBlockedV4(v4FromGroups(g[6], g[7])); // deprecated v4-compatible ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isBlockedV4(v4FromGroups(g[6], g[7])); // NAT64
  }
  if (g[0] === 0x2002) return isBlockedV4(v4FromGroups(g[1], g[2])); // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0) return true; // 2001::/32 Teredo (embeds obfuscated IPv4)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true; // discard
  return false;
}

const defaultResolver = (hostname) => dns.promises.lookup(hostname, { all: true, verbatim: true });

/**
 * Validate a URL for outbound fetching.
 * @returns {Promise<{ url: URL, address: string, family: number }>}
 * @throws {BlockedError} for bad scheme, localhost, or any private resolved address.
 *         Other errors (e.g. ENOTFOUND) propagate unchanged.
 */
export async function assertPublicUrl(rawUrl, { resolver = defaultResolver } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedError('invalid URL', rawUrl);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedError('scheme not allowed', rawUrl);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new BlockedError('host not allowed', rawUrl);
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new BlockedError('address not allowed', rawUrl);
    return { url, address: host, family: net.isIP(host) };
  }
  const results = await resolver(host);
  const list = Array.isArray(results) ? results : [results];
  if (list.length === 0) throw new BlockedError('no addresses', rawUrl);
  if (list.some((r) => isBlockedIp(r.address))) throw new BlockedError('address not allowed', rawUrl);
  return { url, address: list[0].address, family: list[0].family || net.isIP(list[0].address) };
}

/** Default transport: node http(s) request with the validated IP pinned via `lookup`. */
export function pinnedTransport(url, { address, family, signal }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        headers: { 'user-agent': 'flash-emulator-proxy', accept: '*/*' },
        lookup: (_h, opts, cb) =>
          opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family),
      },
      (res) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          for (const item of Array.isArray(v) ? v : [v]) headers.append(k, item);
        }
        const noBody = [204, 205, 304].includes(res.statusCode) || (res.statusCode >= 100 && res.statusCode < 200);
        if (noBody) res.resume();
        resolve(
          new Response(noBody ? null : Readable.toWeb(res), { status: res.statusCode, headers })
        );
      }
    );
    const onAbort = () => req.destroy(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('error', reject);
    req.end();
  });
}

/**
 * Build a guarded fetch. Every hop (initial + up to maxRedirects redirects) is
 * validated and connected to the validated IP.
 * @returns {(url: string, init?: { signal?: AbortSignal }) => Promise<Response>}
 */
export function createSafeFetch({ resolver, transport = pinnedTransport, maxRedirects = 5 } = {}) {
  return async function safeFetch(rawUrl, init = {}) {
    let current = rawUrl;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const { url, address, family } = await assertPublicUrl(current, { resolver });
      const resp = await transport(url, { address, family, signal: init.signal });
      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location');
        try { await resp.body?.cancel(); } catch { /* ignore */ }
        if (!loc) return resp;
        try {
          current = new URL(loc, url).href;
        } catch {
          throw new BlockedError('invalid redirect', loc);
        }
        continue;
      }
      // Response.url is read-only and empty for constructed responses; expose the final hop URL.
      try { Object.defineProperty(resp, 'url', { value: url.href, configurable: true }); } catch { /* ignore */ }
      return resp;
    }
    throw new Error('too many redirects');
  };
}
