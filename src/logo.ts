// The AIAIO logo as a living pixel-art thing. The block letters below are the
// blueprint: every █ cell becomes a solid block of pixels, the letters get a
// hard ink outline, a bevel from the key light (upper right: top and right
// edges catch light, bottom and left fall to shadow), and a slab extruded
// down-left in each band's deep tones. Color runs in hard diagonal bands,
// orange → violet → blue, with Bayer-dithered seams instead of a gradient.
// At 10 fps a glint sweeps across the faces, now and then a cell drops into
// SUPERPOSITION (cycling candidate glyphs — tokens being sampled) before it
// collapses back, and rarely a few scanlines tear sideways. Drawn at native
// resolution and scaled by a whole number (image-rendering: pixelated).

import { PAL, ramp, Ramp } from './pixel/palette';
import { glyphMask } from './pixel/font';
import { BAYER4, domUnit, pxCanvas, reducedMotion, rgbaOf, sizeCanvas } from './pixel/dom-kit';

const LOGO_ROWS = [
  ' █████╗ ██╗ █████╗ ██╗ ██████╗ ',
  '██╔══██╗██║██╔══██╗██║██╔═══██╗',
  '███████║██║███████║██║██║   ██║',
  '██╔══██║██║██╔══██║██║██║   ██║',
  '██║  ██║██║██║  ██║██║╚██████╔╝',
  '╚═╝  ╚═╝╚═╝╚═╝  ╚═╝╚═╝ ╚═════╝ ',
];

/** one blueprint cell in art pixels */
const CW = 7, CH = 10;
/** margins: extrusion goes down-left, the outline needs one pixel all round */
const PADL = 4, PADT = 2, PADR = 2, PADB = 7;
const EXTRUDE: [number, number][] = [[-1, 1], [-1, 2], [-2, 3], [-2, 4]];
const BANDS = [PAL.clay, PAL.violet, PAL.sky];
const SEAM = 8; // dithered seam width between bands, in pixels
const CANDIDATES = ['▓', '▒', '░', '#', '?', '0', '1', '×', '☓', '¿'];

interface Built {
  w: number; h: number;
  base: Uint32Array;
  /** per pixel: 0 empty, 1 face, 2 slab, 3 ink */
  kind: Uint8Array;
  /** per face pixel: which band ramp it uses */
  band: Uint8Array;
  ramps: Ramp[];
  /** face cells (for superposition): [x, y, band] in pixels */
  cells: [number, number, number][];
}

function build(): Built {
  const cols = Math.max(...LOGO_ROWS.map((r) => r.length));
  // crop to the face: the last blueprint row is pure shadow strokes
  const faceRows = LOGO_ROWS.filter((r) => r.includes('█')).length;
  const lastCol = Math.max(...LOGO_ROWS.map((r) => r.lastIndexOf('█')));
  const w = PADL + (lastCol + 1) * CW + PADR;
  const h = PADT + faceRows * CH + PADB;
  void cols;
  const face = new Uint8Array(w * h);
  const cells: [number, number, number][] = [];
  for (let r = 0; r < faceRows; r++) {
    for (let c = 0; c <= lastCol; c++) {
      if (LOGO_ROWS[r][c] !== '█') continue;
      const x0 = PADL + c * CW, y0 = PADT + r * CH;
      for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) face[(y0 + y) * w + x0 + x] = 1;
      cells.push([x0, y0, 0]);
    }
  }
  const at = (m: Uint8Array, x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;

  // diagonal band field with dithered seams (no gradients)
  const ramps = BANDS.map((b) => ramp(b));
  const band = new Uint8Array(w * h);
  const span = w + h * 0.55;
  const bandAt = (x: number, y: number): number => {
    const d = ((x + (h - y) * 0.55) / span) * BANDS.length; // 0..3
    const i = Math.min(BANDS.length - 1, Math.floor(d));
    const into = (d - i) * (span / BANDS.length); // px into this band
    const toNext = (span / BANDS.length) - into;
    if (i < BANDS.length - 1 && toNext < SEAM) {
      const level = Math.round((1 - toNext / SEAM) * 16);
      return BAYER4[(y % 4) * 4 + (x % 4)] < level ? i + 1 : i;
    }
    return i;
  };
  for (const cell of cells) cell[2] = bandAt(cell[0] + 3, cell[1] + 5);

  const kind = new Uint8Array(w * h);
  const base = new Uint32Array(w * h);
  // slab: the face pushed down-left, shaded by depth
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (at(face, x, y)) continue;
      for (let k = 0; k < EXTRUDE.length; k++) {
        const [dx, dy] = EXTRUDE[k];
        if (at(face, x - dx, y - dy)) {
          const b = bandAt(x, y);
          kind[y * w + x] = 2;
          base[y * w + x] = rgbaOf(k < 2 ? ramps[b].shadow : ramps[b].deep);
          break;
        }
      }
    }
  }
  // faces: key light from the upper right
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(face, x, y)) continue;
      const b = bandAt(x, y);
      const R = ramps[b];
      // two-tone face: a sunlit upper band over the base, split by a
      // two-row checker seam (hard bands, no gradient)
      const ly = y - PADT;
      let c = ly < 16 ? R.light : ly < 18 ? ((x + y) % 2 ? R.light : R.base) : R.base;
      if (!at(face, x, y - 1)) c = R.glint;
      else if (!at(face, x + 1, y) || !at(face, x, y - 2)) c = R.light;
      else if (!at(face, x, y + 1) || !at(face, x - 1, y)) c = R.shadow;
      else if (!at(face, x + 2, y) && at(face, x, y - 3)) c = R.light;
      kind[y * w + x] = 1;
      band[y * w + x] = b;
      base[y * w + x] = rgbaOf(c);
    }
  }
  // hard ink outline around the whole silhouette (4-neighbour)
  const solid = new Uint8Array(kind.map((k) => (k ? 1 : 0)));
  const ink = rgbaOf(PAL.ink);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (solid[y * w + x]) continue;
      if (at(solid, x - 1, y) || at(solid, x + 1, y) || at(solid, x, y - 1) || at(solid, x, y + 1)) {
        kind[y * w + x] = 3;
        base[y * w + x] = ink;
      }
    }
  }
  return { w, h, base, kind, band, ramps, cells };
}

interface Superposition { cell: number; ttl: number }

export function startLogoLoop(el: HTMLElement): void {
  const B = build();
  const glintC = B.ramps.map((r) => rgbaOf(r.glint));
  const lightC = B.ramps.map((r) => rgbaOf(r.light));
  const deepC = B.ramps.map((r) => rgbaOf(r.deep));
  let unit = domUnit();
  const cv = pxCanvas(B.w, B.h, unit, 'logo-canvas');
  el.replaceChildren(cv);
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(B.w, B.h);
  const out = new Uint32Array(img.data.buffer);
  const supers: Superposition[] = [];
  let tick = 0;
  let tearUntil = -1;
  let tears: { y: number; h: number; dx: number }[] = [];

  const draw = (animate: boolean) => {
    const { w, h } = B;
    // scanline tears: rows shift sideways by whole pixels for two ticks
    if (animate && tick >= tearUntil && Math.random() < 0.012) {
      tearUntil = tick + 2;
      tears = Array.from({ length: 2 }, () => ({
        y: Math.floor(Math.random() * (h - 6)), h: 2 + Math.floor(Math.random() * 4), dx: Math.random() < 0.5 ? -2 : 2,
      }));
    }
    const tearing = animate && tick < tearUntil;
    for (let y = 0; y < h; y++) {
      const tr = tearing ? tears.find((t) => y >= t.y && y < t.y + t.h) : undefined;
      const row = y * w;
      if (!tr) { out.set(B.base.subarray(row, row + w), row); continue; }
      for (let x = 0; x < w; x++) {
        const sx = x - tr.dx;
        out[row + x] = sx >= 0 && sx < w ? B.base[row + sx] : 0;
      }
    }
    if (!animate) { ctx.putImageData(img, 0, 0); return; }

    // the glint: a diagonal bar sweeping across the faces, then a rest
    const cycle = tick % 48;
    if (cycle < 16) {
      const g = -12 + cycle * ((w + 30) / 15);
      for (let y = 0; y < h; y++) {
        for (let x = Math.max(0, Math.floor(g - y * 0.7 - 3)); x < Math.min(w, g - y * 0.7 + 3); x++) {
          const i = y * w + x;
          if (B.kind[i] !== 1) continue;
          const d = Math.abs(x + y * 0.7 - g);
          out[i] = d < 1.5 ? glintC[B.band[i]] : lightC[B.band[i]];
        }
      }
    }

    // superposition: a cell cycles candidate glyphs, then collapses back
    if (supers.length < 2 && Math.random() < 0.3) {
      const cell = Math.floor(Math.random() * B.cells.length);
      if (!supers.some((s) => s.cell === cell)) supers.push({ cell, ttl: 2 + Math.floor(Math.random() * 4) });
    }
    for (const s of supers) {
      const [x0, y0, b] = B.cells[s.cell];
      const m = glyphMask(CANDIDATES[Math.floor(Math.random() * CANDIDATES.length)]);
      for (let y = 0; y < CH; y++) {
        for (let x = 0; x < CW; x++) {
          const gx = x - 1, gy = y - 1;
          const lit = gx >= 0 && gx < 5 && gy >= 0 && gy < 8 && (m[gy] & (1 << gx));
          out[(y0 + y) * w + x0 + x] = lit ? glintC[b] : deepC[b];
        }
      }
      s.ttl--;
    }
    for (let i = supers.length - 1; i >= 0; i--) if (supers[i].ttl <= 0) supers.splice(i, 1);
    ctx.putImageData(img, 0, 0);
  };

  draw(!reducedMotion());
  // rAF-driven (not setInterval): resumes instantly when a backgrounded tab
  // becomes visible, so the logo is never caught frozen. 10 fps pixel feel.
  let last = 0;
  let wasStill = false;
  const loop = (ts: number) => {
    requestAnimationFrame(loop);
    if (ts - last < 100) return;
    last = ts;
    if (el.closest('.hidden')) return;
    const u = domUnit();
    if (u !== unit) { unit = u; sizeCanvas(cv, B.w, B.h, unit); }
    const still = reducedMotion();
    if (still && wasStill) return; // reduced motion: one clean static frame
    wasStill = still;
    tick++;
    draw(!still);
  };
  requestAnimationFrame(loop);
}
