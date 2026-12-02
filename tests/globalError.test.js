/** @jest-environment jsdom */
/**
 * Tests for window.onerror handling — Task 10.1
 * Validates: Requirements 1.5, 7.3
 */
import { describe, it, expect } from '@jest/globals';
import { FlashAnalyzer, installGlobalErrorHandler } from '../analyzer.js';

function makeDom() {
  return {
    urlInput: { disabled: false, value: '' },
    analyzeBtn: { disabled: false },
    statusBar: { textContent: '' },
    flashList: document.createElement('ul'),
  };
}

describe('installGlobalErrorHandler', () => {
  it('resets an in-progress analysis and re-enables controls', () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({ elements, fetchHtml: () => new Promise(() => {}) });
    const win = { onerror: null };
    installGlobalErrorHandler(a, win);

    a.analyze('https://example.com');
    expect(elements.analyzeBtn.disabled).toBe(true);

    win.onerror('boom');
    expect(elements.statusBar.textContent).toBe('Unexpected error during analysis of https://example.com');
    expect(a.state.status).toBe('idle');
    expect(elements.urlInput.disabled).toBe(false);
    expect(elements.analyzeBtn.disabled).toBe(false);
  });

  it('ignores errors when no analysis is running and chains previous handler', () => {
    const elements = makeDom();
    const a = new FlashAnalyzer({ elements });
    let prev = 0;
    const win = { onerror: () => { prev++; return true; } };
    installGlobalErrorHandler(a, win);

    expect(win.onerror('x')).toBe(true);
    expect(prev).toBe(1);
    expect(elements.statusBar.textContent).toBe('');
  });
});
