/** @jest-environment jsdom */
/**
 * Property 17: Status_Bar shows one message and hides only when empty
 * **Validates: Requirements 5.19, 5.20, 7.12, 7.13, 7.14**
 *
 * The audio-blocked retry flow (task 21.1) is simulated here with a stub control
 * and timer built on `_renderStatus`, so this test does not depend on that API.
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import fc from 'fast-check';
import { FlashAnalyzer, ANALYSIS_ABORTED_MESSAGE, ANALYSIS_ABORTED_DISPLAY_MS } from '../analyzer.js';

const AUDIO_MESSAGE = 'Audio is blocked by the browser.';
const AUDIO_MS = 10000;

const op = fc.oneof(
  fc.record({ t: fc.constant('msg'), text: fc.string({ minLength: 1, maxLength: 20 }), ctl: fc.boolean() }),
  fc.record({ t: fc.constant('clear') }),
  fc.record({ t: fc.constant('abort') }),
  fc.record({ t: fc.constant('audio') }),
  fc.record({ t: fc.constant('retry'), ok: fc.boolean() }),
  fc.record({ t: fc.constant('tick'), ms: fc.integer({ min: 0, max: 12000 }) }),
);

describe('Property 17: one message, hidden only when empty', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<div id="status-bar" hidden></div>';
  });
  afterEach(() => jest.useRealTimers());

  it('holds for arbitrary sequences of messages, expiries and retry outcomes', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), (ops) => {
        jest.clearAllTimers();
        const bar = document.getElementById('status-bar');
        bar.textContent = '';
        bar.hidden = true;
        const a = new FlashAnalyzer({ fetchHtml: async () => ({ ok: true, html: '' }), detectFlash: () => [] });

        let now = 0;
        // model: current message, whether it has a control, and its expiry time (or null)
        let m = { message: '', ctl: false, deadline: null, audio: false };

        const showAudio = () => {
          const btn = document.createElement('button');
          btn.addEventListener('click', () => {
            if (stubOutcome) {
              a._clearStatus();
              m = { message: '', ctl: false, deadline: null, audio: false };
            } else {
              showAudio();
            }
          });
          a._renderStatus(AUDIO_MESSAGE, { control: btn });
          a._status.timerId = setTimeout(() => { a._status.timerId = null; a._clearStatus(); }, AUDIO_MS);
          m = { message: AUDIO_MESSAGE, ctl: true, deadline: now + AUDIO_MS, audio: true };
        };
        let stubOutcome = true;

        for (const o of ops) {
          if (o.t === 'msg') {
            a._renderStatus(o.text, o.ctl ? { control: document.createElement('button') } : {});
            m = { message: o.text, ctl: o.ctl, deadline: null, audio: false };
          } else if (o.t === 'clear') {
            a._clearStatus();
            m = { message: '', ctl: false, deadline: null, audio: false };
          } else if (o.t === 'abort') {
            a.abort();
            m = { message: ANALYSIS_ABORTED_MESSAGE, ctl: false, deadline: now + ANALYSIS_ABORTED_DISPLAY_MS, audio: false };
          } else if (o.t === 'audio') {
            showAudio();
          } else if (o.t === 'retry') {
            if (m.audio) {
              stubOutcome = o.ok;
              bar.querySelector('button').click();
            }
          } else {
            jest.advanceTimersByTime(o.ms);
            now += o.ms;
            if (m.deadline !== null && m.deadline <= now) {
              m = { message: '', ctl: false, deadline: null, audio: false };
            }
          }

          // Invariants
          expect(bar.textContent).toBe(m.message);
          expect(bar.hidden).toBe(m.message === '');
          expect(bar.querySelectorAll('button').length).toBe(m.ctl ? 1 : 0);
          expect(jest.getTimerCount()).toBe(m.deadline !== null ? 1 : 0);
        }
      }),
      { numRuns: 100 },
    );
  });
});
