/**
 * cpu.js — CPU / interpreter core
 *
 * Stub implementation. Replace with your target system's instruction set.
 */

// Address where programs are loaded into memory
const PROGRAM_START = 0x200;

export class CPU {
  constructor(memory, renderer, input) {
    this.memory   = memory;
    this.renderer = renderer;
    this.input    = input;

    this.PC = PROGRAM_START;
    this.stack = [];
  }

  /** Load a ROM (Uint8Array) into memory. */
  loadROM(data) {
    for (let i = 0; i < data.length; i++) {
      this.memory.write(PROGRAM_START + i, data[i]);
    }
  }

  /** Reset CPU state. */
  reset() {
    this.PC    = PROGRAM_START;
    this.stack = [];
    this.renderer.clear();
  }

  /**
   * Tick any system timers.
   * Called at a fixed rate (e.g. 60 Hz) from the main loop.
   */
  tickTimers() {
    // TODO: implement timer logic
  }

  /**
   * Execute one CPU cycle (fetch → decode → execute).
   * Called multiple times per animation frame.
   */
  step() {
    // TODO: implement fetch/decode/execute
  }
}
