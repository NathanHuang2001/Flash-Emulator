/**
 * memory.js — Memory management
 *
 * A flat byte array representing the system's addressable memory.
 * Adjust MEMORY_SIZE to match your target system's requirements.
 */

const MEMORY_SIZE = 4096;

export class Memory {
  constructor() {
    this.buffer = new Uint8Array(MEMORY_SIZE);
  }

  /**
   * Read a byte from the given address.
   * @param {number} address
   * @returns {number} byte value (0–255)
   */
  read(address) {
    if (address < 0 || address >= MEMORY_SIZE) {
      console.warn(`Memory read out of bounds: 0x${address.toString(16)}`);
      return 0;
    }
    return this.buffer[address];
  }

  /**
   * Write a byte to the given address.
   * @param {number} address
   * @param {number} value — will be masked to 8 bits
   */
  write(address, value) {
    if (address < 0 || address >= MEMORY_SIZE) {
      console.warn(`Memory write out of bounds: 0x${address.toString(16)}`);
      return;
    }
    this.buffer[address] = value & 0xFF;
  }

  /** Load a block of bytes starting at the given address. */
  loadBlock(address, data) {
    for (let i = 0; i < data.length; i++) {
      this.write(address + i, data[i]);
    }
  }

  /** Zero out all memory. */
  reset() {
    this.buffer.fill(0);
  }

  /** Return a snapshot of a memory region (for debugging). */
  dump(start, length) {
    return this.buffer.slice(start, start + length);
  }
}
