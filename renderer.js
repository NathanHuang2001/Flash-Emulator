/**
 * renderer.js — Canvas rendering
 *
 * Manages a framebuffer and paints it to an HTML canvas.
 * Adjust DISPLAY_WIDTH / DISPLAY_HEIGHT for your target resolution.
 */

const DISPLAY_WIDTH  = 64;
const DISPLAY_HEIGHT = 32;

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {string} onColor  — lit pixel color
   * @param {string} offColor — unlit pixel color
   */
  constructor(canvas, onColor = '#a0c4ff', offColor = '#000000') {
    this.canvas   = canvas;
    this.ctx      = canvas.getContext('2d');
    this.onColor  = onColor;
    this.offColor = offColor;

    // 1D array: index = y * DISPLAY_WIDTH + x, value = 0 or 1
    this.framebuffer = new Uint8Array(DISPLAY_WIDTH * DISPLAY_HEIGHT);

    this._drawScale = canvas.width / DISPLAY_WIDTH;
  }

  /** Clear the framebuffer and repaint the canvas. */
  clear() {
    this.framebuffer.fill(0);
    this._paint();
  }

  /**
   * XOR-toggle the pixel at (x, y), wrapping at screen edges.
   * @returns {boolean} true if a pixel was erased (collision)
   */
  togglePixel(x, y) {
    x = x % DISPLAY_WIDTH;
    y = y % DISPLAY_HEIGHT;

    const idx = y * DISPLAY_WIDTH + x;
    this.framebuffer[idx] ^= 1;

    return this.framebuffer[idx] === 0;
  }

  /**
   * Set a pixel directly (no XOR).
   * @param {number} x
   * @param {number} y
   * @param {0|1} value
   */
  setPixel(x, y, value) {
    x = x % DISPLAY_WIDTH;
    y = y % DISPLAY_HEIGHT;
    this.framebuffer[y * DISPLAY_WIDTH + x] = value ? 1 : 0;
  }

  /**
   * Render the current framebuffer to the canvas.
   * Call once per frame from the main loop.
   */
  render() {
    this._paint();
  }

  /** Internal: repaint the entire canvas from the framebuffer. */
  _paint() {
    const scale = this._drawScale;
    const ctx   = this.ctx;

    for (let y = 0; y < DISPLAY_HEIGHT; y++) {
      for (let x = 0; x < DISPLAY_WIDTH; x++) {
        ctx.fillStyle =
          this.framebuffer[y * DISPLAY_WIDTH + x] === 1
            ? this.onColor
            : this.offColor;
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
  }
}
