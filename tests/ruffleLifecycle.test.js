/** @jest-environment jsdom */
/**
 * Smoke tests for the Ruffle lifecycle — Task 9.3
 * Validates: Requirements 5.2, 5.6
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { FlashAnalyzer, RUFFLE_CDN_URL, _resetRuffleState } from '../analyzer.js';

const ruffleScripts = () =>
  Array.from(document.querySelectorAll('script')).filter((s) => s.src.includes('ruffle'));
const flush = () => new Promise((r) => setTimeout(r, 0));

function makeAnalyzer() {
  const analyzer = new FlashAnalyzer({
    fetchHtml: async () => ({ ok: true, html: '' }),
    detectFlash: () => ['https://example.com/a.swf', 'https://example.com/b.swf'],
  });
  analyzer.state.items = [
    { absoluteUrl: 'https://example.com/a.swf', proxyUrl: '/proxy/swf?url=a' },
    { absoluteUrl: 'https://example.com/b.swf', proxyUrl: '/proxy/swf?url=b' },
  ];
  return analyzer;
}

/** Select an item, simulate the CDN script firing `load` (if present), settle. */
async function select(analyzer, index) {
  analyzer.selectItem(index);
  const script = ruffleScripts()[0];
  if (script) script.dispatchEvent(new Event('load'));
  await flush();
}

describe('Ruffle lifecycle', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML =
      '<div id="status-bar"></div><ul id="flash-list"></ul><div id="player-panel"></div>';
    _resetRuffleState();
    window.RufflePlayer = {
      newest: () => ({
        createPlayer: () => {
          const el = document.createElement('ruffle-player');
          el.load = jest.fn().mockResolvedValue(undefined);
          return el;
        },
      }),
    };
  });

  it('has no Ruffle script before the first SWF selection', () => {
    makeAnalyzer();
    expect(ruffleScripts()).toHaveLength(0);
  });

  it('injects the Ruffle script after the first SWF selection', async () => {
    const analyzer = makeAnalyzer();
    await select(analyzer, 0);
    const scripts = ruffleScripts();
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe(RUFFLE_CDN_URL);
  });

  it('puts exactly one player element in #player-panel after selection', async () => {
    const analyzer = makeAnalyzer();
    await select(analyzer, 0);
    const panel = document.getElementById('player-panel');
    expect(panel.children).toHaveLength(1);
    expect(panel.children[0].tagName.toLowerCase()).toBe('ruffle-player');
    expect(panel.children[0].load).toHaveBeenCalledWith('/proxy/swf?url=a');
  });

  it('clears and recreates the player when a second SWF is selected', async () => {
    const analyzer = makeAnalyzer();
    await select(analyzer, 0);
    const panel = document.getElementById('player-panel');
    const first = panel.children[0];

    await select(analyzer, 1);
    expect(panel.children).toHaveLength(1);
    expect(panel.children[0]).not.toBe(first);
    expect(panel.children[0].load).toHaveBeenCalledWith('/proxy/swf?url=b');
    // Script is injected only once
    expect(ruffleScripts()).toHaveLength(1);
  });

  it('auto-selects and plays a single result after analyze()', async () => {
    const analyzer = new FlashAnalyzer({
      fetchHtml: async () => ({ ok: true, html: '' }),
      detectFlash: () => ['https://example.com/only.swf'],
    });
    await analyzer.analyze('https://example.com/');
    ruffleScripts()[0].dispatchEvent(new Event('load'));
    await flush();
    expect(analyzer.state.selectedIndex).toBe(0);
    expect(document.getElementById('player-panel').children).toHaveLength(1);
  });
});
