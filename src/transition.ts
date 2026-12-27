// The wall wipe: the forgetting veil on the title screen and the compaction
// wall in the game are the same entity, so entering a session means passing
// THROUGH it. The wall's grinding front surges rightward over the screen, the
// screens swap underneath at full cover, then it withdraws left and settles
// where the in-game wall waits. Drawn as a pixel canvas in the wall's own
// language (src/pixel/dom-wall.ts): a solid void mass, a dithered band, a
// jagged magenta/red edge. Respects reduced-fx and reduced motion (instant
// swap).

import { audio } from './audio';
import { paintWall } from './pixel/dom-wall';
import { domUnit, pxCanvas, reducedMotion } from './pixel/dom-kit';

let running = false;

export function wallWipe(onCovered: () => void): void {
  if (running) { onCovered(); return; }
  if (reducedMotion()) { onCovered(); return; }
  running = true;

  const U = domUnit();
  const W = Math.ceil(window.innerWidth / U);
  const H = Math.ceil(window.innerHeight / U);
  const wrap = document.createElement('div');
  wrap.id = 'wall-wipe';
  const cv = pxCanvas(W, H, U, 'wipe-canvas');
  wrap.appendChild(cv);
  document.body.appendChild(wrap);
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  audio.ensure();
  audio.wallSweep();

  const COVER_MS = 520;
  const HOLD_MS = 130;
  const REVEAL_MS = 620;
  // the front travels past both screen edges: the dither band and the swell
  // must be fully off-screen at full cover and at full withdrawal
  const PAD = 34;
  const t0 = performance.now();
  let swapped = false;
  let done = false;
  // wall-clock guarantees: the swap and cleanup happen even if rAF stalls
  // (hidden tab, main-thread hiccup) — the animation is decoration, the
  // screen change is not
  window.setTimeout(() => { if (!swapped) { swapped = true; onCovered(); } }, COVER_MS + 40);
  window.setTimeout(() => {
    if (!done) { done = true; wrap.remove(); running = false; }
  }, COVER_MS + HOLD_MS + REVEAL_MS + 150);

  const paint = (frac: number, t: number): void => {
    // the edge moves at 60 fps (whole pixels); its texture steps at 10 fps
    const edge = Math.round(-PAD + frac * (W + PAD * 2));
    paintWall(ctx, W, H, { tick: Math.floor(t / 100), edge, swell: 7, runes: 0.3 });
  };

  const step = (now: number): void => {
    const t = now - t0;
    if (t < COVER_MS) {
      paint(easeInOut(t / COVER_MS), t);
    } else if (t < COVER_MS + HOLD_MS) {
      if (!swapped) { swapped = true; onCovered(); }
      paint(1, t);
    } else if (t < COVER_MS + HOLD_MS + REVEAL_MS) {
      paint(1 - easeInOut((t - COVER_MS - HOLD_MS) / REVEAL_MS), t);
    } else {
      if (!done) { done = true; wrap.remove(); running = false; }
      return;
    }
    if (!done) requestAnimationFrame(step);
  };
  paint(0, 0);
  requestAnimationFrame(step);
}

function easeInOut(x: number): number {
  const v = Math.max(0, Math.min(1, x));
  return v < 0.5 ? 2 * v * v : 1 - Math.pow(-2 * v + 2, 2) / 2;
}
