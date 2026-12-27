// Shared helpers for the pixel canvases that live in the DOM (logo, veil,
// wall wipe, headings, the map avatar). Each canvas is drawn at native pixel
// resolution and scaled up by a whole number with `image-rendering:
// pixelated`, so one art pixel is always U (or a multiple of U) CSS pixels.

import { glyphMask, GLYPH_W, GLYPH_H, ADVANCE } from './font';
import { hexToRgb } from './palette';

/** the DOM pixel unit in CSS px: 2 on laptops, 3 on tall displays (matches --u) */
export function domUnit(): number {
  return window.innerHeight >= 1250 ? 3 : 2;
}

export function reducedMotion(): boolean {
  // same rule as the game: an explicit in-game setting wins over the OS
  try {
    const v = localStorage.getItem('aiaio-reduced-fx');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* storage blocked */ }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** a crisp canvas: native size w x h, shown at w*scale x h*scale CSS px */
export function pxCanvas(w: number, h: number, scale: number, cls = ''): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  sizeCanvas(cv, w, h, scale);
  if (cls) cv.className = cls;
  cv.setAttribute('aria-hidden', 'true');
  return cv;
}

export function sizeCanvas(cv: HTMLCanvasElement, w: number, h: number, scale: number): void {
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  cv.style.width = `${w * scale}px`;
  cv.style.height = `${h * scale}px`;
  cv.style.imageRendering = 'pixelated';
}

// 4x4 Bayer: level n/16 lights the cells whose threshold is below n
export const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const patCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>();
/** ordered-dither fill (the stand-in for any gradient or translucency) */
export function dither(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string, level: number): void {
  const lv = Math.max(0, Math.min(16, Math.round(level)));
  if (lv <= 0 || w <= 0 || h <= 0) return;
  if (lv >= 16) { ctx.fillStyle = c; ctx.fillRect(x | 0, y | 0, w | 0, h | 0); return; }
  let m = patCache.get(ctx);
  if (!m) { m = new Map(); patCache.set(ctx, m); }
  const key = c + '/' + lv;
  let pat = m.get(key);
  if (!pat) {
    const tile = document.createElement('canvas');
    tile.width = 4; tile.height = 4;
    const t = tile.getContext('2d')!;
    t.fillStyle = c;
    for (let i = 0; i < 16; i++) if (BAYER4[i] < lv) t.fillRect(i % 4, i >> 2, 1, 1);
    pat = ctx.createPattern(tile, 'repeat')!;
    m.set(key, pat);
  }
  ctx.fillStyle = pat;
  ctx.fillRect(x | 0, y | 0, w | 0, h | 0);
}

/** cheap stable hash in [0,1) for cosmetic noise that holds still per tick */
export function hash2(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---- display glyphs ---------------------------------------------------------
// The shared 5x8 font covers the game's text; display strings in the DOM also
// use a few typographic marks (the ❯ prompt caret, the ★ rank star, dashes).
// Hand-drawn here so they never fall back to a thresholded system glyph.
const EXTRA: Record<string, string> = {
  '❯': '.#...|..#..|...#.|....#|...#.|..#..|.#...|.....',
  '›': '.....|.#...|..#..|...#.|..#..|.#...|.....|.....',
  '★': '..#..|..#..|#####|.###.|.###.|.#.#.|#...#|.....',
  '—': '.....|.....|.....|#####|.....|.....|.....|.....',
  '–': '.....|.....|.....|.###.|.....|.....|.....|.....',
  '✦': '..#..|..#..|.###.|#####|.###.|..#..|..#..|.....',
  '⌁': '.....|.....|#...#|.#.#.|..#..|.....|.....|.....',
  '☏': '.###.|#...#|#.#.#|..#..|.###.|#####|.....|.....',
};
const extraMasks = new Map<string, Uint8Array>();
for (const [ch, s] of Object.entries(EXTRA)) {
  const rows = s.split('|');
  const m = new Uint8Array(GLYPH_H);
  for (let r = 0; r < GLYPH_H; r++) {
    let bits = 0;
    for (let c = 0; c < GLYPH_W; c++) if ((rows[r] ?? '')[c] === '#') bits |= 1 << c;
    m[r] = bits;
  }
  extraMasks.set(ch, m);
}

export function displayMask(ch: string): Uint8Array {
  return extraMasks.get(ch) ?? glyphMask(ch);
}

/** a 1-bit bitmap of a (multi-line) string in the 5x8 font */
export interface Bitmap { w: number; h: number; bits: Uint8Array }

export function textBitmap(lines: string[], align: 'left' | 'center' = 'left', lineGap = 3): Bitmap {
  const widths = lines.map((l) => Math.max(0, [...l].length * ADVANCE - 1));
  const w = Math.max(1, ...widths);
  const h = lines.length * GLYPH_H + (lines.length - 1) * lineGap;
  const bits = new Uint8Array(w * h);
  lines.forEach((line, li) => {
    const ox = align === 'center' ? Math.floor((w - widths[li]) / 2) : 0;
    const oy = li * (GLYPH_H + lineGap);
    [...line].forEach((ch, i) => {
      if (ch === ' ') return;
      const m = displayMask(ch);
      for (let r = 0; r < GLYPH_H; r++) {
        for (let c = 0; c < GLYPH_W; c++) if (m[r] & (1 << c)) bits[(oy + r) * w + ox + i * ADVANCE + c] = 1;
      }
    });
  });
  return { w, h, bits };
}

export function rgbaOf(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  // little-endian ImageData word: AABBGGRR
  return (255 << 24 | b << 16 | g << 8 | r) >>> 0;
}

/** parse a computed CSS color (rgb/rgba/hex) to #rrggbb */
export function cssColorToHex(c: string, fallback = '#fff6e6'): string {
  const m = c.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (m) return '#' + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('');
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  return fallback;
}
