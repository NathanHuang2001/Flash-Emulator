/** @jest-environment jsdom */
/**
 * Controls and input clearing per Terminal_Event path (Requirements 1.4-1.13).
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { FlashAnalyzer, handleGlobalError } from '../analyzer.js';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function deferredFetch() {
  const calls = [];
  const fetchHtml = (url) => new Promise((resolve, reject) => {
    calls.push({ url, resolve, reject });
  });
  return { calls, fetchHtml };
}

describe('controls', () => {
  let input;
  let btn;
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<input id="url-input"><button id="analyze-btn"></button><div id="status-bar" hidden></div>';
    input = document.getElementById('url-input');
    btn = document.getElementById('analyze-btn');
  });
  afterEach(() => jest.useRealTimers());

  const make = (fetchHtml) => new FlashAnalyzer({ fetchHtml, detectFlash: () => [] });
  const expectBoth = (disabled) => {
    expect(input.disabled).toBe(disabled);
    expect(btn.disabled).toBe(disabled);
  };

  it('disables both controls before the fetch starts (1.4, 1.9)', () => {
    const seen = [];
    const a = make(() => { seen.push([input.disabled, btn.disabled]); return new Promise(() => {}); });
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    expect(seen).toEqual([[true, true]]);
  });

  it('success enables both and clears the text (1.5, 1.8)', async () => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    calls[0].resolve({ ok: true, html: '', finalUrl: 'http://a.test/' });
    await flush();
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it('failure result enables both and clears the text (1.5, 1.8)', async () => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    calls[0].resolve({ ok: false, message: 'nope' });
    await flush();
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it('an unexpected exception enables both and clears the text', async () => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    calls[0].reject(new Error('x'));
    await flush();
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it('abort enables both and clears the text', () => {
    const { fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    a.abort();
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it('handleGlobalError enables both and clears the text', () => {
    const { fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://a.test/';
    a.analyze('http://a.test/');
    expect(handleGlobalError(a)).toBe(true);
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it.each(['', 'ftp://x.test/', 'http://'])('validation rejection of %j keeps text and controls, no fetch (1.10, 1.12, 1.13)', async (bad) => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = bad;
    await a.analyze(bad);
    expect(calls).toHaveLength(0);
    expect(input.value).toBe(bad);
    expectBoth(false);
  });

  it('a Replaced_Analysis leaves controls disabled and text unchanged until the newest ends (1.11)', async () => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://one.test/';
    a.analyze('http://one.test/');
    a.loadFromHistory('http://two.test/');
    expect(input.value).toBe('http://two.test/');

    calls[0].resolve({ ok: true, html: '', finalUrl: 'http://one.test/' });
    await flush();
    expectBoth(true);
    expect(input.value).toBe('http://two.test/');

    calls[1].resolve({ ok: true, html: '', finalUrl: 'http://two.test/' });
    await flush();
    expectBoth(false);
    expect(input.value).toBe('');
  });

  it('a Replaced_Analysis that fails or throws changes nothing (1.11)', async () => {
    const { calls, fetchHtml } = deferredFetch();
    const a = make(fetchHtml);
    input.value = 'http://one.test/';
    a.analyze('http://one.test/');
    a.analyze('http://two.test/');
    input.value = 'http://two.test/';
    calls[0].reject(new Error('late'));
    await flush();
    expectBoth(true);
    expect(input.value).toBe('http://two.test/');
    expect(a.state.status).toBe('fetching');
  });
});
