// J-space holograms: the model's thought words, projected as faint objects
// from another dimension. Each word the model was turning over (verbatim from
// thinking blocks, or reconstructed from the session's record) picks an
// object from the lexicon and appears as a scanline hologram: thin horizontal
// lines, a bright scan row sweeping down, a row that slips sideways now and
// then like a broken transmission. Words from the same moment of thinking
// float together as a small cluster. Depth decides clarity: far clusters are
// vague hints, the nearest layer resolves into recognizable objects. Only
// the few nearest are named.

import type { Run } from '../run';
import { PAL, ramp, mix } from './palette';
import { SpriteBuilder, cached, Sprite } from './sprite';
import { PixelFrame, WORLD_PER_PX } from './frame';
import { glyphMask } from './font';
import { drawMicro } from './microfont';
import { iconFor, IconId, IconHue } from './jspace-lexicon';

export interface JThought { wx: number; y01: number; word: string; raw?: string; emo: boolean; group?: number }

// role placeholders, swapped for ramp tones per layer at bake time
const E = '#e10001', F = '#e10002', H = '#e10003', A = '#e10004';

type Builder = (b: SpriteBuilder, frame: number, word: string) => void;

// ---- the object set (13x13 grid, drawn facing the viewer) --------------------------

function edged(b: SpriteBuilder, x: number, y: number, w: number, h: number): void {
  b.rect(x, y, w, h, E).rect(x + 1, y + 1, w - 2, h - 2, F);
}
function ring(b: SpriteBuilder, cx: number, cy: number, r: number, fill: string | null = F): void {
  b.disc(cx, cy, r, E).disc(cx, cy, r - 1, fill);
}

const ICONS: Record<IconId, Builder> = {
  hourglass(b, fr) {
    b.run(2, 0, 9, E).run(2, 12, 9, E);
    const rows: Array<[number, number]> = [[3, 9], [3, 9], [4, 8], [5, 7], [6, 6], [6, 6], [5, 7], [4, 8], [3, 9], [3, 9], [3, 9]];
    rows.forEach(([x0, x1], i) => { const y = i + 1; b.run(x0, y, x1 - x0 + 1, F).set(x0, y, E).set(x1, y, E); });
    if (fr === 0) { b.run(4, 2, 5, A).run(4, 3, 5, A).run(5, 4, 3, A).set(6, 6, A).set(6, 8, A).run(4, 11, 5, A); }
    else { b.run(5, 4, 3, A).set(6, 7, A).run(5, 9, 3, A).run(4, 10, 5, A).run(4, 11, 5, A); }
  },
  loop(b, fr) {
    ring(b, 6, 6, 5, null);
    b.disc(6, 6, 4, null);
    if (fr === 0) { b.rect(8, 0, 3, 3, null).points([[9, 0], [10, 1], [11, 2], [9, 2], [10, 2]], H); }
    else { b.rect(2, 9, 3, 3, null).points([[3, 12], [2, 11], [1, 10], [3, 10], [2, 10]], H); }
    b.set(3, 3, H);
  },
  rewind(b) {
    for (let r = 0; r < 9; r++) {
      const w = r <= 4 ? r : 8 - r;
      b.run(6 - w, r + 2, w + 1, r === 0 || r === 8 ? E : F).set(6 - w, r + 2, E);
      b.run(12 - w, r + 2, w + 1, r === 0 || r === 8 ? E : F).set(12 - w, r + 2, E);
    }
    b.set(5, 5, H).set(11, 5, H);
  },
  crackedcheck(b) {
    const path = [[1, 7], [2, 8], [3, 9], [4, 10], [5, 9], [6, 8], [7, 7], [8, 6], [9, 5], [10, 4], [11, 3]];
    for (const [x, y] of path) { b.set(x, y, E).set(x, y - 1, H); }
    // the crack: the stroke breaks and the right half drops a pixel
    b.set(6, 8, null).set(6, 7, null).set(7, 7, null).set(7, 6, null).set(7, 8, A).set(8, 7, A);
  },
  magnifier(b) {
    ring(b, 5, 5, 4);
    b.set(4, 3, H).set(3, 4, H);
    for (let k = 0; k < 4; k++) b.set(8 + k, 8 + k, A).set(9 + k, 8 + k, A);
  },
  question(b) {
    edged(b, 2, 1, 9, 12);
    carve(b, '?', 4, 3, H);
  },
  overflow(b, fr) {
    edged(b, 2, 6, 9, 7);
    b.run(3, 7, 7, A).run(3, 8, 7, A);
    b.run(3, 4, 6, A).run(4, 2, 7, A).run(1, 5, 3, A);
    b.set(fr ? 1 : 11, fr ? 7 : 6, A).set(fr ? 0 : 12, fr ? 9 : 8, A);
  },
  spark(b, fr) {
    const arm = fr ? 4 : 5;
    b.vrun(6, 6 - arm, arm * 2 + 1, E).run(6 - arm, 6, arm * 2 + 1, E);
    b.rect(5, 5, 3, 3, H).points([[4, 4], [8, 4], [4, 8], [8, 8]], A);
  },
  robot(b, fr) {
    edged(b, 2, 3, 9, 8);
    b.vrun(6, 1, 2, E).set(6, 0, A).set(1, 6, E).set(11, 6, E);
    if (fr === 0) b.rect(4, 5, 2, 2, H).rect(7, 5, 2, 2, H); else b.run(4, 6, 2, H).run(7, 6, 2, H);
    b.run(5, 9, 3, E);
  },
  person(b) {
    ring(b, 6, 3, 3);
    b.set(5, 2, H);
    for (let y = 7; y < 13; y++) { const w = y === 7 ? 5 : 9; b.run(6 - (w >> 1), y, w, F).set(6 - (w >> 1), y, E).set(6 + (w >> 1), y, E); }
    b.run(4, 7, 5, E);
  },
  speech(b) {
    edged(b, 1, 1, 11, 8);
    b.points([[3, 9], [2, 10], [3, 10]], E);
    b.set(4, 4, H).set(6, 4, H).set(8, 4, H);
  },
  plane(b) {
    for (let y = 2; y <= 10; y++) {
      const w = 11 - 2 * Math.abs(y - 6);
      b.run(1, y, w, y < 6 ? H : F).set(1 + w - 1, y, E);
    }
    b.run(1, 6, 8, E).set(1, 2, E).set(1, 10, E);
  },
  envelope(b) {
    edged(b, 1, 3, 11, 7);
    for (let k = 0; k <= 5; k++) b.set(1 + k, 3 + k, E).set(11 - k, 3 + k, E);
    b.set(6, 8, H);
  },
  document(b) {
    edged(b, 2, 0, 9, 13);
    b.rect(9, 0, 2, 2, null).set(9, 1, E).set(9, 2, E).set(10, 2, E);
    b.run(4, 3, 4, H).run(4, 5, 5, H).run(4, 7, 3, H).run(4, 9, 5, H);
  },
  book(b) {
    edged(b, 0, 2, 13, 10);
    b.vrun(6, 2, 10, A);
    for (const y of [4, 6, 8]) b.run(2, y, 3, H).run(8, y, 3, H);
  },
  kanban(b) {
    edged(b, 0, 1, 13, 11);
    b.vrun(4, 1, 11, E).vrun(8, 1, 11, E);
    b.run(1, 3, 3, H).run(1, 5, 2, H).run(5, 3, 3, H).run(9, 3, 3, A).run(9, 5, 2, H).run(9, 7, 3, H);
  },
  gear(b, fr) {
    const teeth = fr ? [[6, 0], [6, 12], [0, 6], [12, 6]] : [[2, 2], [10, 2], [2, 10], [10, 10]];
    for (const [x, y] of teeth) b.rect(x - (x > 6 ? 1 : 0), y - (y > 6 ? 1 : 0), 2, 2, E);
    ring(b, 6, 6, 4);
    b.disc(6, 6, 1, null).set(4, 4, H);
  },
  key(b) {
    ring(b, 3, 6, 3, null);
    b.run(6, 6, 7, E).vrun(10, 7, 3, E).vrun(8, 7, 2, E).set(2, 4, H);
  },
  lock(b) {
    b.disc(6, 4, 3, E).disc(6, 4, 2, null).rect(3, 4, 7, 2, null).vrun(3, 4, 2, E).vrun(9, 4, 2, E);
    edged(b, 2, 6, 9, 7);
    b.vrun(6, 8, 3, H);
  },
  power(b, fr) {
    ring(b, 6, 7, 5, null);
    b.rect(5, 1, 3, 3, null).vrun(6, 0, 7, fr ? H : A);
  },
  database(b) {
    edged(b, 2, 2, 9, 10);
    b.run(3, 1, 7, E).run(3, 12, 7, E).run(2, 5, 9, E).run(2, 8, 9, E).run(3, 3, 3, H);
  },
  pickaxe(b) {
    b.run(2, 2, 9, E).set(1, 3, E).set(11, 3, E).set(0, 4, E).set(12, 4, E).run(4, 3, 5, H);
    for (let k = 0; k < 8; k++) b.set(6, 4 + k, A);
  },
  target(b) {
    ring(b, 6, 6, 6, null); ring(b, 6, 6, 4, null); b.disc(6, 6, 2, H); b.set(6, 6, A);
  },
  code(b) {
    b.points([[3, 3], [2, 4], [1, 5], [0, 6], [1, 7], [2, 8], [3, 9]], E);
    b.points([[9, 3], [10, 4], [11, 5], [12, 6], [11, 7], [10, 8], [9, 9]], E);
    b.points([[7, 2], [7, 3], [6, 4], [6, 5], [6, 6], [5, 7], [5, 8], [5, 9]], H);
  },
  cloud(b) {
    b.disc(4, 7, 3, E).disc(8, 5, 4, E).rect(1, 7, 11, 4, E);
    b.disc(4, 7, 2, F).disc(8, 5, 3, F).rect(2, 7, 9, 3, F);
    b.run(7, 2, 3, H).set(3, 5, H);
  },
  chart(b) {
    b.run(0, 12, 13, E).vrun(0, 1, 12, E);
    const hs = [4, 7, 5, 10];
    hs.forEach((hh, i) => b.rect(2 + i * 3, 12 - hh, 2, hh, i === 3 ? A : F).set(2 + i * 3, 12 - hh, H));
  },
  coin(b) {
    for (const y of [9, 6, 3]) { edged(b, 2, y, 9, 3); b.set(2, y, null).set(10, y, null); }
    b.run(4, 3, 5, H).set(6, 4, A);
  },
  terminal(b, fr) {
    edged(b, 0, 1, 13, 11);
    b.run(1, 2, 11, E).set(2, 2, A);
    b.points([[2, 5], [3, 6], [2, 7]], H);
    if (fr === 0) b.run(5, 7, 3, H);
  },
  pencil(b) {
    for (let k = 0; k < 9; k++) { b.set(2 + k, 10 - k, A).set(3 + k, 10 - k, A); }
    b.set(1, 11, E).set(2, 11, E).set(11, 1, H).set(12, 1, H).set(11, 0, H);
  },
  bug(b, fr) {
    ring(b, 6, 7, 3); ring(b, 6, 3, 1, E);
    b.vrun(6, 5, 5, E);
    const l = fr ? 1 : 0;
    for (const y of [5, 7, 9]) b.set(2, y + l, E).set(10, y - l, E);
    b.set(5, 6, H);
  },
  wrench(b) {
    for (let k = 0; k < 6; k++) { b.set(2 + k, 10 - k, E).set(3 + k, 10 - k, A); }
    ring(b, 9, 3, 3, null);
    b.rect(10, 0, 3, 3, null).set(8, 2, H);
  },
  flame(b, fr) {
    const rows = fr ? [1, 2, 3, 3, 4, 5, 5, 5, 4, 3] : [0, 1, 2, 3, 4, 4, 5, 5, 4, 3];
    rows.forEach((w, i) => { if (w) { const y = 3 + i; b.run(6 - w, y, w * 2 + 1, F).set(6 - w, y, E).set(6 + w, y, E); } });
    b.set(fr ? 7 : 6, 2, E).vrun(6, 7, 4, H).set(5, 9, H);
  },
  bulb(b) {
    ring(b, 6, 5, 4);
    b.points([[5, 5], [6, 4], [7, 5]], H);
    b.rect(4, 9, 5, 3, A).run(4, 10, 5, E).run(5, 12, 3, E);
  },
  castle(b) {
    edged(b, 1, 5, 11, 8);
    edged(b, 0, 2, 4, 4); edged(b, 9, 2, 4, 4);
    b.set(1, 1, E).set(3, 1, E).set(10, 1, E).set(12, 1, E).set(5, 4, E).set(7, 4, E);
    b.rect(5, 8, 3, 5, null).set(6, 8, E);
  },
  shield(b) {
    for (let y = 1; y < 12; y++) {
      const w = y < 7 ? 9 : 9 - (y - 6) * 2;
      if (w <= 0) break;
      const x0 = 6 - (w >> 1);
      b.run(x0, y, w, F).set(x0, y, E).set(x0 + w - 1, y, E);
    }
    b.run(2, 1, 9, E).vrun(6, 3, 6, H).run(4, 5, 5, H);
  },
  scale(b) {
    b.vrun(6, 1, 11, E).run(1, 3, 11, E).run(3, 12, 7, E).set(6, 0, H);
    b.points([[0, 7], [1, 8], [2, 8], [3, 7], [1, 4], [1, 5], [1, 6]], A);
    b.points([[9, 7], [10, 8], [11, 8], [12, 7], [11, 4], [11, 5], [11, 6]], A);
  },
  flag(b, fr) {
    b.vrun(2, 0, 13, E);
    for (let y = 1; y < 6; y++) b.run(3, y + (fr && y > 3 ? 1 : 0), 8, y === 1 ? H : A);
  },
  arrow(b) {
    b.run(0, 6, 8, E).run(0, 5, 8, F);
    for (let k = 0; k < 5; k++) b.vrun(8 + k, 1 + k, 11 - k * 2, k === 0 ? E : F).set(8 + k, 1 + k, E);
    b.set(9, 4, H);
  },
  clock(b) {
    ring(b, 6, 6, 6);
    b.vrun(6, 2, 5, H).run(6, 6, 4, H).points([[6, 1], [11, 6], [6, 11], [1, 6]], A);
  },
  eye(b) {
    const rows = [[3, 7], [1, 11], [0, 12], [1, 11], [3, 7]];
    rows.forEach(([x0, x1], i) => b.run(x0, 4 + i, x1 - x0 + 1, F).set(x0, 4 + i, E).set(x1, 4 + i, E));
    b.run(3, 3, 7, E).run(3, 9, 7, E);
    b.disc(6, 6, 2, A).set(6, 6, E).set(5, 5, H);
  },
  heart(b) {
    b.disc(4, 4, 3, E).disc(8, 4, 3, E);
    for (let y = 5; y < 12; y++) { const w = 13 - (y - 5) * 2; if (w > 0) b.run(6 - (w >> 1), y, w, E); }
    b.disc(4, 4, 2, F).disc(8, 4, 2, F);
    for (let y = 5; y < 11; y++) { const w = 11 - (y - 5) * 2; if (w > 0) b.run(6 - (w >> 1), y, w, F); }
    b.set(3, 3, H);
  },
  gamepad(b) {
    edged(b, 0, 4, 13, 7);
    b.run(2, 7, 3, H).vrun(3, 6, 3, H).set(9, 6, A).set(10, 7, A).set(9, 8, A);
  },
  puzzle(b) {
    edged(b, 1, 3, 9, 9);
    b.disc(5, 2, 1, E).disc(10, 7, 1, E).set(5, 2, F).set(10, 7, F).set(3, 5, H);
  },
  bubble(b) {
    b.disc(4, 4, 3, E).disc(8, 4, 3, E).rect(2, 3, 9, 4, E);
    b.disc(4, 4, 2, F).disc(8, 4, 2, F).rect(3, 4, 7, 2, F);
    b.rect(2, 9, 2, 2, E).set(0, 12, E);
    b.set(4, 5, H).set(6, 5, H).set(8, 5, H);
  },
};

function carve(b: SpriteBuilder, ch: string, x: number, y: number, c: string): void {
  const m = glyphMask(ch.toUpperCase());
  for (let r = 0; r < 7; r++) for (let k = 0; k < 5; k++) if (m[r] & (1 << k)) b.set(x + k, y + r, c);
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** an unclaimed word grows its own sigil: a carved stone with its initial */
function sigil(b: SpriteBuilder, word: string): void {
  const h = hashStr(word);
  const shape = h % 4;
  if (shape === 0) { edged(b, 2, 2, 9, 11); b.run(3, 1, 7, E).run(4, 0, 5, E); }          // tablet
  else if (shape === 1) { edged(b, 3, 3, 7, 10); b.run(4, 2, 5, E).run(5, 1, 3, E).set(6, 0, E); } // obelisk
  else if (shape === 2) { ring(b, 6, 7, 6); }                                               // orb
  else { for (let y = 0; y < 13; y++) { const w = 13 - Math.abs(y - 6) * 2; if (w > 0) b.run(6 - (w >> 1), y, w, F).set(6 - (w >> 1), y, E).set(6 + (w >> 1), y, E); } } // shard
  const initial = [...word.replace(/[^\p{L}\p{N}]/gu, '')][0] ?? '?';
  carve(b, initial, 4, shape === 2 ? 4 : 4, H);
  if ((h >> 3) % 3 === 0) b.set(shape === 2 ? 3 : 3, shape === 2 ? 5 : 3, A);
}

/** a number is a bar chart of its own digits */
function numberBars(b: SpriteBuilder, word: string): void {
  const digits = word.replace(/\D/g, '').slice(0, 4);
  b.run(0, 12, 13, E);
  [...digits].forEach((d, i) => {
    const hh = 2 + Math.round((Number(d) / 9) * 9);
    b.rect(1 + i * 3, 12 - hh, 2, hh, i === digits.length - 1 ? A : F).run(1 + i * 3, 12 - hh, 2, H);
  });
}

// ---- holograms: role colors to tones per depth, scanlines baked in ------------------

const HUE: Record<IconHue, string> = {
  cool: PAL.sky, violet: PAL.violet, cyan: PAL.cyan, mint: PAL.mint, amber: PAL.amber, red: PAL.red, clay: PAL.clay,
};

/** size multiplier per depth layer: the nearest layer is drawn at twice the size */
const SCALE = [1, 1, 2];
const PARALLAX = [0.12, 0.24, 0.38];
const ANIMATED = new Set<string>(['hourglass', 'loop', 'overflow', 'spark', 'robot', 'gear', 'power', 'terminal', 'bug', 'flame', 'flag']);

/**
 * Bake one hologram. `tone` 0 = normal, 1 = the bright scan row, 2 = lit
 * (the agent is right beneath it). Scanlines are baked into the canvas:
 * far objects keep every third row and every other pixel of it (a vague
 * hint), mid objects every other row, near objects are drawn at 2x with
 * one-pixel lines and one-pixel gaps.
 */
function bake(id: string, word: string, hue: string, layer: number, tone: number, frame: number, heat: number): Sprite {
  const g = new SpriteBuilder(13, 13, 6, 12);
  if (id === 'sigil') sigil(g, word);
  else if (id === 'number') numberBars(g, word);
  else ICONS[id as IconId](g, frame, word);
  const base = heat ? mix(hue, PAL.ember3, heat * 0.12) : hue;
  const r = ramp(base);
  const tones = layer === 0
    ? { e: mix(r.shadow, PAL.void4, 0.4), f: mix(r.deep, PAL.void3, 0.4), h: mix(r.shadow, PAL.void5, 0.2), a: mix(r.deep, r.shadow, 0.5) }
    : layer === 1
      ? { e: mix(r.shadow, r.base, 0.15), f: mix(r.deep, PAL.void4, 0.3), h: mix(r.shadow, r.base, 0.45), a: r.shadow }
      : { e: mix(r.shadow, r.base, 0.5), f: mix(r.deep, r.shadow, 0.3), h: mix(r.base, r.light, 0.2), a: mix(r.shadow, r.base, 0.3) };
  const lift = (c: string) => (tone === 1 ? mix(c, r.light, 0.45) : tone === 2 ? mix(c, r.light, 0.25) : c);
  const S = SCALE[layer];
  const out = new SpriteBuilder(13 * S, 13 * S, 6 * S, 13 * S - 1);
  const map: Record<string, string> = { [E]: lift(tones.e), [F]: lift(tones.f), [H]: lift(tones.h), [A]: lift(tones.a) };
  for (let y = 0; y < 13 * S; y++) {
    const keep = layer === 0 ? y % 3 === 0 : y % 2 === 0;
    if (!keep) continue;
    for (let x = 0; x < 13 * S; x++) {
      if (layer === 0 && (x + (y / 3)) % 2 === 1) continue;
      const c = g.get(Math.floor(x / S), Math.floor(y / S));
      if (c) out.set(x, y, map[c]);
    }
  }
  return out.bake();
}

interface Placed {
  wx: number; y: number; dx: number; layer: number; id: string; hue: string; word: string; label: string; phase: number;
}

export class JObjects {
  private layouts = new WeakMap<JThought[], { key: string; items: Placed[] }>();

  /**
   * Words from the same thought float together: one cluster per moment, in
   * one depth layer, members side by side with a little vertical scatter.
   */
  private layout(thoughts: JThought[], hz: number): Placed[] {
    const key = String(hz);
    const c = this.layouts.get(thoughts);
    if (c && c.key === key) return c.items;
    const groups = new Map<number, JThought[]>();
    thoughts.forEach((t, i) => {
      const g = t.group ?? i;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(t);
    });
    const items: Placed[] = [];
    const occupied: Array<Array<{ x0: number; x1: number; y: number; h: number }>> = [[], [], []];
    const clusters = [...groups.entries()].map(([g, ts]) => ({ g, ts, wx: ts.reduce((s2, t) => s2 + t.wx, 0) / ts.length }));
    clusters.sort((a2, b2) => a2.wx - b2.wx);
    for (const cl of clusters) {
      const members: Array<{ t: JThought; id: string; hue: IconHue; raw: string }> = [];
      for (const t of cl.ts) {
        const raw = t.raw ?? t.word;
        const ic = iconFor(raw);
        if (members.some((m) => m.id === ic.id)) continue; // one of each object per cluster
        members.push({ t, id: ic.id, hue: ic.hue, raw });
      }
      if (!members.length) continue;
      const hv = hashStr(members.map((m) => m.raw).join('|') + '|' + cl.g);
      const roll = hv % 100;
      const layer = roll < 35 ? 0 : roll < 70 ? 1 : 2;
      const cell = 13 * SCALE[layer] + (layer === 2 ? 4 : 3);
      const width = members.length * cell;
      const hgt = 13 * SCALE[layer] + 6;
      const top = layer === 0 ? 4 : layer === 1 ? 8 : Math.floor(hz * 0.05);
      const bottom = Math.max(top + 1, Math.floor(hz * (layer === 0 ? 0.7 : 0.6)) - hgt);
      let y = top + Math.floor(Math.min(1, members[0].t.y01 / 0.7) * (bottom - top));
      const cx = (cl.wx * PARALLAX[layer]) / WORLD_PER_PX;
      const occ = occupied[layer];
      for (let k = 0; k < 8 && occ.some((o) => cx - width / 2 < o.x1 && cx + width / 2 > o.x0 && y < o.y + o.h && y + hgt > o.y); k++) {
        y = top + ((y - top + hgt) % Math.max(1, bottom - top));
      }
      occ.push({ x0: cx - width / 2, x1: cx + width / 2, y, h: hgt });
      if (occ.length > 60) occ.shift();
      members.forEach((m, i) => {
        const jitter = ((hv >> (i * 3)) % 7) - 3;
        items.push({
          wx: cl.wx, dx: Math.round((i - (members.length - 1) / 2) * cell), y: y + jitter,
          layer, id: m.id, hue: mix(m.t.emo ? PAL.red : HUE[m.hue], PAL.violet, 0.4),
          word: m.raw, label: m.t.word, phase: (hv >> (i * 2)) % 97,
        });
      });
    }
    this.layouts.set(thoughts, { key, items });
    return items;
  }

  draw(f: PixelFrame, run: Run, thoughts: JThought[], agitation: number, hz: number): void {
    if (thoughts.length === 0) return;
    const items = this.layout(thoughts, hz);
    const combat = run.enemies.some((e) => {
      if (e.dead) return false;
      const d = Math.abs(e.x - run.avatar.x);
      return d < 170 || (e.telegraphing && d < 420);
    });
    const camX = (f.w / 2 - f.ox) * WORLD_PER_PX;
    const heat = agitation < 0.6 ? 0 : agitation < 0.8 ? 1 : agitation < 0.95 ? 2 : 3;
    const ax = f.X(run.avatar.x);
    const labels: Array<{ d: number; text: string; x: number; y: number; layer: number; hue: string }> = [];
    for (let layer = 0; layer < 3; layer++) {
      const par = PARALLAX[layer];
      const S = SCALE[layer];
      const w = 13 * S;
      for (const p of items) {
        if (p.layer !== layer) continue;
        const sx = Math.floor(f.w / 2 + ((p.wx - camX) * par) / WORLD_PER_PX) + p.dx;
        if (sx < -w || sx > f.w + w) continue;
        // a transmission that drops out entirely for a beat, now and then
        if ((f.tick + p.phase * 7) % 71 < 2) continue;
        const d = Math.abs(sx - ax);
        const lit = layer === 2 && d < 40 && !combat;
        const frame = ANIMATED.has(p.id) ? ((f.tick + p.phase) >> 3) & 1 : 0;
        const k = `${p.id}|${p.id === 'sigil' || p.id === 'number' ? p.word : ''}|${p.hue}|${layer}|${frame}|${heat}`;
        const spr = cached(`jh|${k}|${lit ? 2 : 0}`, () => bake(p.id, p.word, p.hue, layer, lit ? 2 : 0, frame, heat));
        const bright = cached(`jh|${k}|1`, () => bake(p.id, p.word, p.hue, layer, 1, frame, heat));
        const bob = ((f.tick + p.phase) % 30) < 15 ? 0 : 1;
        const x = sx - (w >> 1), y = p.y + bob;
        // a row slips sideways now and then, like a broken transmission
        const tearing = layer > 0 && (f.tick + p.phase * 5) % 57 < 2;
        const tr = tearing ? (Math.floor(p.phase / 3) % w) & ~1 : -1;
        if (tr >= 0) {
          const dxT = ((p.phase & 1) ? 1 : -1) * (1 + (p.phase % 3));
          if (tr > 0) f.ctx.drawImage(spr.canvas, 0, 0, w, tr, x, y, w, tr);
          f.ctx.drawImage(spr.canvas, 0, tr, w, 2, x + dxT, y + tr, w, 2);
          if (tr + 2 < w) f.ctx.drawImage(spr.canvas, 0, tr + 2, w, w - tr - 2, x, y + tr + 2, w, w - tr - 2);
        } else {
          f.ctx.drawImage(spr.canvas, x, y);
        }
        // the refresh scan: one bright row sweeping down the projection
        if (layer > 0) {
          const period = w + 24;
          const row = ((f.tick12 + p.phase * 3) % period) & ~1;
          if (row < w) f.ctx.drawImage(bright.canvas, 0, row, w, 1, x, y + row, w, 1);
        }
        if (combat || layer === 0 || d >= 110) continue;
        labels.push({ d, text: p.label, x: sx, y: y + w + 2, layer, hue: p.hue });
      }
    }
    // only the few nearest projections are named
    labels.sort((a2, b2) => a2.d - b2.d);
    const taken: Array<[number, number, number, number]> = [];
    let shown = 0;
    for (const l of labels) {
      if (shown >= 5) break;
      const big = l.layer === 2 && l.d < 40;
      const tw = big ? f.textWidth(l.text) : l.text.length * 4;
      const th = big ? 9 : 6;
      const x0 = l.x - (tw >> 1) - 2, x1 = l.x + (tw >> 1) + 2;
      if (taken.some(([a0, a1, b0, b1]) => x0 < a1 && x1 > a0 && l.y < b1 && l.y + th > b0)) continue;
      taken.push([x0, x1, l.y - 1, l.y + th + 1]);
      shown++;
      const r = ramp(l.hue);
      if (big) f.text(l.text, l.x, l.y, mix(r.shadow, r.base, 0.45), { align: 'center', shadow: PAL.void0 });
      else drawMicro(f, l.text, l.x, l.y, l.layer === 2 ? r.shadow : mix(r.deep, r.shadow, 0.6), { align: 'center' });
    }
  }
}
