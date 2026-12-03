/** @jest-environment jsdom */
/** Status_Bar unit tests. Validates: Requirements 7.12, 7.13, 7.14 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { FlashAnalyzer, ANALYSIS_ABORTED_MESSAGE, ANALYSIS_ABORTED_DISPLAY_MS } from '../analyzer.js';

const bar = () => document.getElementById('status-bar');

function make() {
  return new FlashAnalyzer({ fetchHtml: async () => ({ ok: true, html: '' }), detectFlash: () => [] });
}

describe('Status_Bar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<div id="status-bar" hidden></div>';
  });
  afterEach(() => jest.useRealTimers());

  it('is hidden before the first message', () => {
    make();
    expect(bar().hidden).toBe(true);
    expect(bar().textContent).toBe('');
  });

  it('replacing a message cancels the pending timer', () => {
    const a = make();
    a.abort();
    expect(jest.getTimerCount()).toBe(1);
    a._renderStatus('Something else');
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(ANALYSIS_ABORTED_DISPLAY_MS * 2);
    expect(bar().textContent).toBe('Something else');
    expect(bar().hidden).toBe(false);
  });

  it('removes "Analysis aborted." after 5 s and hides the bar', () => {
    const a = make();
    a.abort();
    expect(bar().textContent).toBe(ANALYSIS_ABORTED_MESSAGE);
    expect(bar().hidden).toBe(false);
    jest.advanceTimersByTime(ANALYSIS_ABORTED_DISPLAY_MS - 1);
    expect(bar().textContent).toBe(ANALYSIS_ABORTED_MESSAGE);
    jest.advanceTimersByTime(1);
    expect(bar().textContent).toBe('');
    expect(bar().hidden).toBe(true);
  });

  it('keeps ordinary messages indefinitely', () => {
    const a = make();
    a._renderStatus('Found Flash content (2 items)');
    jest.advanceTimersByTime(60000);
    expect(bar().textContent).toBe('Found Flash content (2 items)');
    expect(bar().hidden).toBe(false);
  });
});
