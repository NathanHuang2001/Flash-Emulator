/** @jest-environment jsdom */
/**
 * Feature: flash-player-analyzer, Property 18: Controls change state together
 * **Validates: Requirements 1.4, 1.5, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13**
 *
 * "Abort" is `FlashAnalyzer.abort()` (the spec has no separate Abort control).
 * Model: the analysis started by the latest valid submission is "running" until it
 * is resolved (success / failure / thrown error) or aborted. Earlier unresolved
 * submissions are Replaced_Analyses and must change nothing when they settle.
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer } from '../analyzer.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

const validUrl = fc.webUrl({ validSchemes: ['http', 'https'] }).filter((u) => u.length <= 200);
const invalidUrl = fc.constantFrom('', 'ftp://example.com/', 'example.com', 'http://', 'https:// x');

const op = fc.oneof(
  fc.record({ t: fc.constant('submit'), url: validUrl }),
  fc.record({ t: fc.constant('reject'), url: invalidUrl }),
  fc.record({ t: fc.constant('settle'), how: fc.constantFrom('success', 'failure', 'throw'), which: fc.nat(10) }),
  fc.record({ t: fc.constant('abort') }),
);

describe('Property 18: Controls change state together', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar" hidden></div>';
  });
  afterEach(() => jest.useRealTimers());

  it('keeps both controls in one state and handles the text per outcome', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { maxLength: 15 }), async (ops) => {
        jest.clearAllTimers();
        const input = document.getElementById('url-input');
        const btn = document.getElementById('analyze-btn');
        input.disabled = false;
        btn.disabled = false;
        input.value = '';

        const pending = []; // { resolve, reject, settled }
        const seenAtFetch = [];
        const fetchHtml = (url) => new Promise((resolve, reject) => {
          // Req 1.4: both disabled before the fetch starts.
          seenAtFetch.push([input.disabled, btn.disabled]);
          pending.push({ resolve, reject, url, settled: false });
        });
        const a = new FlashAnalyzer({ fetchHtml, detectFlash: () => [] });

        const check = (expectRunning) => {
          expect(input.disabled).toBe(btn.disabled);
          expect(input.disabled).toBe(expectRunning);
        };

        let running = null; // pending entry of the newest, unsettled analysis
        for (const o of ops) {
          if (o.t === 'submit') {
            input.value = o.url;
            a.analyze(o.url);
            running = pending[pending.length - 1];
            expect(seenAtFetch[seenAtFetch.length - 1]).toEqual([true, true]);
            check(true);
            expect(input.value).toBe(o.url);
          } else if (o.t === 'reject') {
            if (running) continue; // controls are disabled in the UI while running
            input.value = o.url;
            const fetchesBefore = pending.length;
            await a.analyze(o.url);
            expect(pending.length).toBe(fetchesBefore); // Req 1.13
            expect(input.value).toBe(o.url); // Req 1.10
            check(false); // Req 1.12
          } else if (o.t === 'settle') {
            const open = pending.filter((p) => !p.settled);
            if (open.length === 0) continue;
            const p = open[o.which % open.length];
            p.settled = true;
            if (o.how === 'success') p.resolve({ ok: true, html: '', finalUrl: p.url });
            else if (o.how === 'failure') p.resolve({ ok: false, message: 'boom' });
            else p.reject(new Error('x'));
            const typed = input.value;
            await flush();
            if (p === running) {
              running = null;
              check(false); // Req 1.5, 1.9
              expect(input.value).toBe(''); // Req 1.8
            } else {
              // Replaced_Analysis (Req 1.11) or already-aborted run: no change.
              check(running !== null);
              expect(input.value).toBe(typed);
            }
          } else if (o.t === 'abort') {
            if (!running) continue; // abort is only meaningful for a running analysis
            a.abort();
            running = null;
            check(false);
            expect(input.value).toBe('');
          }
        }
        // Drain: settle everything left over.
        for (const p of pending) if (!p.settled) { p.settled = true; p.resolve({ ok: true, html: '' }); }
        await flush();
        check(false);
      }),
      { numRuns: 100 },
    );
  });
});
