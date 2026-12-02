/**
 * main.js — Entry point and main emulation loop
 *
 * Wires together Memory, CPU, Renderer, and Input.
 * Controls the run/pause/reset lifecycle and ROM loading.
 */

import { Memory }   from './memory.js';
import { CPU }      from './cpu.js';
import { Renderer } from './renderer.js';
import { Input }    from './input.js';

// ─── Configuration ────────────────────────────────────────────────────────────

const CYCLES_PER_FRAME = 10;  // CPU steps executed per animation frame
const TIMER_HZ         = 60;  // Timer tick rate in Hz

// ─── Bootstrap ────────────────────────────────────────────────────────────────

const canvas    = document.getElementById('screen');
const loadBtn   = document.getElementById('load-btn');
const pauseBtn  = document.getElementById('pause-btn');
const resetBtn  = document.getElementById('reset-btn');
const romInput  = document.getElementById('rom-input');
const statusEl  = document.getElementById('status');

const memory   = new Memory();
const renderer = new Renderer(canvas);
const input    = new Input();
const cpu      = new CPU(memory, renderer, input);

let running       = false;
let romLoaded     = false;
let rafHandle     = null;   // requestAnimationFrame handle
let lastTimerTick = 0;      // timestamp of last timer tick
let romData       = null;   // keep a copy for reset

// ─── Main loop ────────────────────────────────────────────────────────────────

function loop(timestamp) {
  if (!running) return;

  // Run a burst of CPU cycles
  for (let i = 0; i < CYCLES_PER_FRAME; i++) {
    cpu.step();
  }

  // Tick timers at a fixed rate
  if (timestamp - lastTimerTick >= 1000 / TIMER_HZ) {
    cpu.tickTimers();
    lastTimerTick = timestamp;
  }

  // Push the framebuffer to the canvas
  renderer.render();

  rafHandle = requestAnimationFrame(loop);
}

function start() {
  if (running) return;
  running   = true;
  rafHandle = requestAnimationFrame(loop);
  pauseBtn.textContent = 'Pause';
  setStatus('Running…');
}

function pause() {
  if (!running) return;
  running = false;
  cancelAnimationFrame(rafHandle);
  pauseBtn.textContent = 'Resume';
  setStatus('Paused.');
}

function togglePause() {
  running ? pause() : start();
}

function reset() {
  pause();
  memory.reset();
  cpu.reset();
  if (romData) {
    cpu.loadROM(romData);
    start();
    setStatus('Running…');
  }
}

// ─── ROM loading ──────────────────────────────────────────────────────────────

loadBtn.addEventListener('click', () => romInput.click());

romInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (ev) => {
    romData = new Uint8Array(ev.target.result);

    // Fresh start
    memory.reset();
    cpu.reset();
    cpu.loadROM(romData);

    romLoaded = true;
    pauseBtn.disabled = false;
    resetBtn.disabled = false;

    start();
    setStatus(`Loaded: ${file.name} (${romData.length} bytes)`);
  };
  reader.readAsArrayBuffer(file);

  // Allow re-loading the same file
  romInput.value = '';
});

// ─── Button listeners ─────────────────────────────────────────────────────────

pauseBtn.addEventListener('click', togglePause);
resetBtn.addEventListener('click', reset);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setStatus(msg) {
  statusEl.textContent = msg;
}
