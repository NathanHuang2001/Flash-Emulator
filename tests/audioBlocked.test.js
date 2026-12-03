/** @jest-environment jsdom */
/**
 * Audio-blocked message and retry tests (stubbed AudioContext).
 * Validates: Requirements 5.12, 5.13, 5.18, 5.19, 5.20
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
  FlashAnalyzer,
  AUDIO_BLOCKED_MESSAGE,
  AUDIO_BLOCKED_TIMEOUT_MS,
  installAudioContextTracker,
  getBlockedAudioContext,
  onAudioContextActivity,
  _resetAudioTracker,
} from '../analyzer.js';

const bar = () => document.getElementById('status-bar');
const button = () => bar().querySelector('button');

/** Stub AudioContext whose initial state and resume() outcome are configurable. */
let initialState;
let resumeResult; // 'running' | 'suspended' | 'reject'
class StubAudioContext {
  constructor() {
    this.state = initialState;
    this._l = {};
  }
  addEventListener(type, cb) { (this._l[type] ||= []).push(cb); }
  async resume() {
    if (resumeResult === 'reject') throw new Error('not allowed');
    this.state = resumeResult;
  }
}

function make() {
  const a = new FlashAnalyzer({ fetchHtml: async () => ({ ok: true, html: '' }), detectFlash: () => [] });
  a._playId = 1;
  a._audioPlayId = 1; // as if the SWF finished loading
  return a;
}

/** Create the context the way Ruffle would, through the wrapped constructor. */
const createContext = () => new window.AudioContext();

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('audio-blocked message', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<div id="status-bar" hidden></div>';
    initialState = 'suspended';
    resumeResult = 'running';
    _resetAudioTracker();
    window.AudioContext = StubAudioContext;
    installAudioContextTracker(window);
  });
  afterEach(() => {
    _resetAudioTracker();
    delete window.AudioContext;
    jest.useRealTimers();
  });

  it('shows the blocked message with a retry control for a suspended context', () => {
    make();
    createContext();
    expect(bar().textContent).toContain(AUDIO_BLOCKED_MESSAGE);
    expect(bar().hidden).toBe(false);
    expect(button()).not.toBeNull();
  });

  it('retry success removes message and control and hides the bar', async () => {
    make();
    createContext();
    button().click();
    await flush();
    expect(bar().textContent).toBe('');
    expect(button()).toBeNull();
    expect(bar().hidden).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['suspended', 'reject'])('retry failure (%s) redisplays and restarts the 10 s timer', async (outcome) => {
    make();
    createContext();
    jest.advanceTimersByTime(AUDIO_BLOCKED_TIMEOUT_MS - 1000);
    resumeResult = outcome;
    button().click();
    await flush();
    expect(bar().textContent).toContain(AUDIO_BLOCKED_MESSAGE);
    expect(button()).not.toBeNull();
    expect(bar().hidden).toBe(false);
    expect(jest.getTimerCount()).toBe(1);
    // The old timer would have fired here; the restarted one must not.
    jest.advanceTimersByTime(1000);
    expect(bar().textContent).toContain(AUDIO_BLOCKED_MESSAGE);
    jest.advanceTimersByTime(AUDIO_BLOCKED_TIMEOUT_MS - 1000);
    expect(bar().textContent).toBe('');
    expect(bar().hidden).toBe(true);
  });

  it('disappears after 10 s', () => {
    make();
    createContext();
    jest.advanceTimersByTime(AUDIO_BLOCKED_TIMEOUT_MS - 1);
    expect(bar().textContent).toContain(AUDIO_BLOCKED_MESSAGE);
    jest.advanceTimersByTime(1);
    expect(bar().textContent).toBe('');
    expect(button()).toBeNull();
    expect(bar().hidden).toBe(true);
  });

  it('a replacing message cancels the timer and removes the control', () => {
    const a = make();
    createContext();
    a._renderStatus('Something else');
    expect(jest.getTimerCount()).toBe(0);
    expect(button()).toBeNull();
    jest.advanceTimersByTime(AUDIO_BLOCKED_TIMEOUT_MS * 2);
    expect(bar().textContent).toBe('Something else');
    expect(bar().hidden).toBe(false);
  });

  it('shows nothing when permission is denied (context not suspended)', () => {
    initialState = 'running';
    make();
    const ctx = createContext();
    expect(getBlockedAudioContext()).toBeNull();
    expect(ctx.state).toBe('running');
    expect(bar().textContent).toBe('');
    expect(bar().hidden).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('AudioContext tracker without AudioContext', () => {
  beforeEach(() => _resetAudioTracker());
  afterEach(() => _resetAudioTracker());

  it('is a no-op when AudioContext is missing', () => {
    const fakeWin = {};
    expect(installAudioContextTracker(fakeWin)).toBe(false);
    expect(fakeWin).toEqual({});
    expect(getBlockedAudioContext()).toBeNull();
    const cb = jest.fn();
    const off = onAudioContextActivity(cb);
    expect(cb).not.toHaveBeenCalled();
    off();
  });

  it('is a no-op when there is no window', () => {
    expect(installAudioContextTracker(null)).toBe(false);
  });
});
