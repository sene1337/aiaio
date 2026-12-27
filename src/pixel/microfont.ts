// A 3x5 micro font for quiet, far-away text: the thought stream's distant
// words, tiny labels, debris glyphs. Caps only (lowercase maps to caps),
// accents are stripped, and anything else becomes a small block so it still
// reads as "a character" without pretending to be one. Words are rasterized
// once per color into cached canvases, so drawing a word is one blit.
//
// Use the 5x7 font (font.ts) wherever text must be read at a glance; the
// micro font is for ambient layers and for places where space is tight.

import type { PixelFrame } from './frame';

export const MICRO_W = 3;
export const MICRO_H = 5;
/** horizontal advance per character, including the 1px gap */
export const MICRO_ADV = 4;
export const MICRO_LINE_H = 7;

const RAW: Record<string, string> = {
  A: '.#.|#.#|###|#.#|#.#', B: '##.|#.#|##.|#.#|##.', C: '.##|#..|#..|#..|.##',
  D: '##.|#.#|#.#|#.#|##.', E: '###|#..|##.|#..|###', F: '###|#..|##.|#..|#..',
  G: '.##|#..|#.#|#.#|.##', H: '#.#|#.#|###|#.#|#.#', I: '###|.#.|.#.|.#.|###',
  J: '..#|..#|..#|#.#|.#.', K: '#.#|#.#|##.|#.#|#.#', L: '#..|#..|#..|#..|###',
  M: '#.#|###|###|#.#|#.#', N: '##.|#.#|#.#|#.#|#.#', O: '.#.|#.#|#.#|#.#|.#.',
  P: '##.|#.#|##.|#..|#..', Q: '.#.|#.#|#.#|##.|.##', R: '##.|#.#|##.|#.#|#.#',
  S: '.##|#..|.#.|..#|##.', T: '###|.#.|.#.|.#.|.#.', U: '#.#|#.#|#.#|#.#|###',
  V: '#.#|#.#|#.#|#.#|.#.', W: '#.#|#.#|###|###|#.#', X: '#.#|#.#|.#.|#.#|#.#',
  Y: '#.#|#.#|.#.|.#.|.#.', Z: '###|..#|.#.|#..|###',
  '0': '###|#.#|#.#|#.#|###', '1': '.#.|##.|.#.|.#.|###', '2': '##.|..#|.#.|#..|###',
  '3': '##.|..#|.#.|..#|##.', '4': '#.#|#.#|###|..#|..#', '5': '###|#..|##.|..#|##.',
  '6': '.##|#..|###|#.#|###', '7': '###|..#|.#.|.#.|.#.', '8': '###|#.#|###|#.#|###',
  '9': '###|#.#|###|..#|##.',
  '.': '...|...|...|...|.#.', ',': '...|...|...|.#.|#..', ':': '...|.#.|...|.#.|...',
  ';': '...|.#.|...|.#.|#..', '!': '.#.|.#.|.#.|...|.#.', '?': '##.|..#|.#.|...|.#.',
  "'": '.#.|.#.|...|...|...', '"': '#.#|#.#|...|...|...', '`': '#..|.#.|...|...|...',
  '-': '...|...|###|...|...', '_': '...|...|...|...|###', '/': '..#|..#|.#.|#..|#..',
  '\\': '#..|#..|.#.|..#|..#', '(': '..#|.#.|.#.|.#.|..#', ')': '#..|.#.|.#.|.#.|#..',
  '[': '.##|.#.|.#.|.#.|.##', ']': '##.|.#.|.#.|.#.|##.', '{': '.##|.#.|#..|.#.|.##',
  '}': '##.|.#.|..#|.#.|##.', '<': '..#|.#.|#..|.#.|..#', '>': '#..|.#.|..#|.#.|#..',
  '+': '...|.#.|###|.#.|...', '=': '...|###|...|###|...', '*': '...|#.#|.#.|#.#|...',
  '#': '#.#|###|#.#|###|#.#', '$': '.##|##.|.#.|.##|##.', '%': '#..|..#|.#.|#..|..#',
  '&': '.#.|#.#|.#.|#.#|.##', '@': '###|#.#|###|#..|.##', '^': '.#.|#.#|...|...|...',
  '~': '...|##.|.##|...|...', '|': '.#.|.#.|.#.|.#.|.#.', '…': '...|...|...|...|#.#',
  '→': '...|..#|###|..#|...', '←': '...|#..|###|#..|...', '·': '...|...|.#.|...|...',
  '▓': '#.#|.#.|#.#|.#.|#.#', '▒': '#..|..#|#..|..#|#..', '░': '#..|...|..#|...|#..',
  '█': '###|###|###|###|###', '■': '...|###|###|###|...',
};
/** any character we have no glyph for: a small block that still reads as a letter */
const UNKNOWN = '...|###|#.#|###|...';

const masks = new Map<string, Uint8Array>();

function normalize(ch: string): string {
  if (RAW[ch]) return ch;
  const up = ch.toUpperCase();
  if (RAW[up]) return up;
  // strip accents: é → E
  const bare = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  if (RAW[bare]) return bare;
  return '';
}

/** 5 rows, bit c set = pixel at column c (0..2) */
export function microMask(ch: string): Uint8Array {
  let m = masks.get(ch);
  if (!m) {
    const key = normalize(ch);
    const rows = (key ? RAW[key] : UNKNOWN).split('|');
    m = new Uint8Array(MICRO_H);
    for (let r = 0; r < MICRO_H; r++) for (let c = 0; c < MICRO_W; c++) if (rows[r][c] === '#') m[r] |= 1 << c;
    masks.set(ch, m);
  }
  return m;
}

/** true when every character has a real micro glyph (no stand-in blocks) */
export function microCovers(s: string): boolean {
  for (const ch of s) if (ch !== ' ' && !normalize(ch)) return false;
  return true;
}

export function microWidth(s: string): number {
  const n = [...s].length;
  return n ? n * MICRO_ADV - 1 : 0;
}

// words are rasterized per color and kept; the cache is bounded so a long
// session's worth of words cannot grow it forever
const wordCache = new Map<string, HTMLCanvasElement>();
const WORD_CACHE_MAX = 1500;

/** the whole string as one small canvas in one color */
export function microCanvas(s: string, color: string): HTMLCanvasElement {
  const key = color + '|' + s;
  let cv = wordCache.get(key);
  if (!cv) {
    const chars = [...s];
    cv = document.createElement('canvas');
    cv.width = Math.max(1, microWidth(s)); cv.height = MICRO_H;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = color;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === ' ') continue;
      const m = microMask(chars[i]);
      for (let r = 0; r < MICRO_H; r++) {
        // runs per row: fewer fillRects, same pixels
        let c = 0;
        while (c < MICRO_W) {
          if (!(m[r] & (1 << c))) { c++; continue; }
          let e = c + 1;
          while (e < MICRO_W && (m[r] & (1 << e))) e++;
          ctx.fillRect(i * MICRO_ADV + c, r, e - c, 1);
          c = e;
        }
      }
    }
    if (wordCache.size >= WORD_CACHE_MAX) wordCache.delete(wordCache.keys().next().value!);
    wordCache.set(key, cv);
  }
  return cv;
}

export interface MicroOpts {
  align?: 'left' | 'center' | 'right';
  /** 1px hard outline (4-neighbour) in this color */
  outline?: string;
  /** 1px drop shadow down-right in this color */
  shadow?: string;
}

/** draw micro text with its top-left (or anchor per align) at x, cap-top at y */
export function drawMicro(f: PixelFrame, s: string, x: number, y: number, color: string, opts: MicroOpts = {}): void {
  if (!s) return;
  const w = microWidth(s);
  let tx = x | 0;
  if (opts.align === 'center') tx -= Math.floor(w / 2);
  else if (opts.align === 'right') tx -= w;
  const ty = y | 0;
  if (opts.outline) {
    const o = microCanvas(s, opts.outline);
    f.ctx.drawImage(o, tx - 1, ty); f.ctx.drawImage(o, tx + 1, ty);
    f.ctx.drawImage(o, tx, ty - 1); f.ctx.drawImage(o, tx, ty + 1);
  }
  if (opts.shadow) f.ctx.drawImage(microCanvas(s, opts.shadow), tx + 1, ty + 1);
  f.ctx.drawImage(microCanvas(s, color), tx, ty);
}
