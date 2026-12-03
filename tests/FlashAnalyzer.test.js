/** @jest-environment jsdom */
/**
 * Unit tests for FlashAnalyzer — Task 6.2
 * Validates: Requirements 1.3–1.6, 2.x, 3.x, 7.1–7.2
 */
import { describe, it, expect, jest } from '@jest/globals';
import { FlashAnalyzer } from '../analyzer.js';

function makeDom() {
  return {
    urlInput: document.createElement('input'),
    analyzeBtn: document.createElement('button'),
    statusBar: document.createElement('div'),
    flashList: document.createElement('ul'),
  };
}

describe('FlashAnalyzer', () => {
  it('starts idle', () => {
    expect(new FlashAnalyzer({ elements: makeDom() }).state).toEqual({
      status: 'idle', items: [], selectedIndex: null, errorMessage: null, currentUrl: null,
    });
  });

  it('rejects invalid URL without fetching and keeps controls enabled', async () => {
    const elements = makeDom();
    let called = false;
    const a = new FlashAnalyzer({ elements, fetchHtml: async () => { called = true; } });
    await a.analyze('');
    expect(called).toBe(false);
    expect(elements.statusBar.textContent).toBe('A URL is required.');
    expect(elements.urlInput.disabled).toBe(false);
    expect(a.state.status).toBe('error');
  });

  it('builds items, updates status and re-enables controls on success', async () => {
    const elements = makeDom();
    const html = '<embed type="application/x-shockwave-flash" src="a.swf">';
    const a = new FlashAnalyzer({ elements, fetchHtml: async () => ({ ok: true, html }) });
    await a.analyze('https://example.com/p');
    expect(a.state.status).toBe('done');
    expect(a.state.items).toEqual([{
      absoluteUrl: 'https://example.com/a.swf',
      proxyUrl: '/proxy/swf?url=' + encodeURIComponent('https://example.com/a.swf'),
    }]);
    expect(elements.statusBar.textContent).toContain('1');
    expect(elements.statusBar.textContent).toContain('https://example.com/p');
    expect(elements.flashList.children).toHaveLength(1);
    expect(elements.analyzeBtn.disabled).toBe(false);
  });

  it('shows no-content message for zero items', async () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({ elements, fetchHtml: async () => ({ ok: true, html: '<p>x</p>' }) });
    await a.analyze('https://example.com');
    expect(elements.statusBar.textContent).toBe('No Flash content found on https://example.com');
  });

  it('surfaces fetch errors and disables controls while fetching', async () => {
    const elements = makeDom();
    let during;
    const a = new FlashAnalyzer({
      elements,
      fetchHtml: async () => { during = elements.analyzeBtn.disabled; return { ok: false, message: 'HTTP 404 from u' }; },
    });
    await a.analyze('https://example.com');
    expect(during).toBe(true);
    expect(elements.statusBar.textContent).toBe('HTTP 404 from u');
    expect(elements.analyzeBtn.disabled).toBe(false);
  });

  it('reports unexpected errors', async () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({ elements, fetchHtml: async () => { throw new Error('boom'); } });
    await a.analyze('https://example.com');
    expect(elements.statusBar.textContent).toBe('Unexpected error during analysis of https://example.com');
    expect(elements.urlInput.disabled).toBe(false);
  });

  it('abort() cancels in-flight fetch and resets to idle', async () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({
      elements,
      fetchHtml: (u, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
      }),
    });
    const p = a.analyze('https://example.com');
    a.abort();
    await p;
    expect(a.state.status).toBe('idle');
    expect(elements.urlInput.disabled).toBe(false);
  });

  it('abort() shows "Analysis aborted." and clears/hides it after 5 s (7.8, 7.13)', async () => {
    jest.useFakeTimers();
    try {
      const elements = makeDom();
      const a = new FlashAnalyzer({
        elements,
        fetchHtml: (u, { signal }) => new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
        }),
      });
      const p = a.analyze('https://example.com');
      a.abort();
      await p;
      expect(elements.statusBar.textContent).toBe('Analysis aborted.');
      expect(elements.statusBar.hidden).toBe(false);
      jest.advanceTimersByTime(4999);
      expect(elements.statusBar.textContent).toBe('Analysis aborted.');
      jest.advanceTimersByTime(1);
      expect(elements.statusBar.textContent).toBe('');
      expect(elements.statusBar.hidden).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a replaced analysis shows no "Analysis aborted." message', async () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({
      elements,
      fetchHtml: (u, { signal }) => new Promise((resolve, reject) => {
        if (u.endsWith('/second')) return resolve({ ok: false, message: 'HTTP 404 from u' });
        signal.addEventListener('abort', () => reject(Object.assign(new Error('a'), { name: 'AbortError' })));
      }),
    });
    const seen = [];
    const obs = new MutationObserver(() => seen.push(elements.statusBar.textContent));
    obs.observe(elements.statusBar, { childList: true, characterData: true, subtree: true });
    const p1 = a.analyze('https://example.com/first');
    const p2 = a.analyze('https://example.com/second');
    await Promise.all([p1, p2]);
    await Promise.resolve();
    obs.disconnect();
    expect(seen).not.toContain('Analysis aborted.');
    expect(elements.statusBar.textContent).not.toBe('Analysis aborted.');
  });
});
