/**
 * input.js — Keyboard input handling
 *
 * Tracks which keys are currently held and queues key-press events.
 * Populate KEY_MAP with your target system's key bindings.
 *
 *   KEY_MAP format:  { '<keyboard key>': <system key code>, ... }
 */

const KEY_MAP = {
  // TODO: map keyboard keys to system key codes
  // Example:  'ArrowUp': 0, 'ArrowDown': 1, ...
};

export class Input {
  constructor() {
    /** Set of currently held system key codes. */
    this._held = new Set();

    /** Queue of key codes pressed since the last poll. */
    this._pressQueue = [];

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp   = this._onKeyUp.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup',   this._onKeyUp);
  }

  /** Returns true if the given system key code is currently held. */
  isKeyDown(key) {
    return this._held.has(key);
  }

  /**
   * Returns the next queued key code, or null if none pending.
   * Useful for "wait for key press" instructions.
   */
  getPressedKey() {
    return this._pressQueue.length > 0 ? this._pressQueue.shift() : null;
  }

  /** Detach event listeners (call when tearing down the emulator). */
  destroy() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup',   this._onKeyUp);
  }

  _onKeyDown(e) {
    const code = KEY_MAP[e.key];
    if (code === undefined) return;
    e.preventDefault();
    if (!this._held.has(code)) {
      this._held.add(code);
      this._pressQueue.push(code);
    }
  }

  _onKeyUp(e) {
    const code = KEY_MAP[e.key];
    if (code === undefined) return;
    e.preventDefault();
    this._held.delete(code);
  }
}
