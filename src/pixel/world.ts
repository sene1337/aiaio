// The world layer: J-space, the model's latent space. A banded deep sky,
// token-stars, dithered concept nebulae, constellations of concepts joined by
// attention edges, the residual stream rising as the key light's source, a
// floor of neuron rows at the horizon, the model's thought stream,
// pixel-art terrain painted from the collision mask, and the wall of
// forgetting. No gradients: every transition is a hard band or an ordered
// dither. Everything static is baked once into cached canvases; per frame the
// layer is a handful of blits plus a few dozen animated pixels.

import type { Run } from '../run';
import type { Terrain } from '../terrain';
import { PAL, ramp, mix, hexToRgb } from './palette';
import { PixelFrame, WORLD_PER_PX } from './frame';
import { textWidth } from './font';
import { drawMicro } from './microfont';
import { JObjects } from './jspace-objects';

export interface Thought { wx: number; y01: number; word: string; raw?: string; emo: boolean; group?: number }

// cheap deterministic hash → [0,1)
function h2(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bay = (x: number, y: number) => BAYER4[(y & 3) * 4 + (x & 3)];
const mod = (v: number, m: number) => ((v % m) + m) % m;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

const CORRUPT = ['▓', '▒', '░', '0', '1', '?', 'x', '█'];

/** packed rgb for ImageData painting */
function rgbN(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (r << 16) | (g << 8) | b;
}
function put(d: Uint8ClampedArray, p: number, c: number, a = 255): void {
  d[p] = c >> 16; d[p + 1] = (c >> 8) & 255; d[p + 2] = c & 255; d[p + 3] = a;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, w); cv.height = Math.max(1, h);
  return cv;
}

/** context pressure → a whole-number heat step (the sky reddens in steps, never smoothly) */
function heatStep(agitation: number): number {
  return agitation < 0.6 ? 0 : agitation < 0.8 ? 1 : agitation < 0.95 ? 2 : 3;
}

// ---- J-space layers ----------------------------------------------------------
//
// The background is the model's latent space, not a place: far nebulae of
// concept space, constellations of concepts joined by attention edges with
// signals running along them, the residual stream rising as the key light's
// source, and a floor of neuron rows that fire harder under context pressure.

/** periodic value noise (period in lattice cells), so tiles wrap without a seam */
function pnoise(x: number, y: number, period: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = h2(mod(ix, period), iy), b = h2(mod(ix + 1, period), iy);
  const c = h2(mod(ix, period), iy + 1), d = h2(mod(ix + 1, period), iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

interface Tile { cv: HTMLCanvasElement; w: number; h: number }

/** far cloud masses of concept space, built from ordered dither only */
function buildNebula(h: number, heat: number): Tile {
  const TW = 432, TH = Math.max(8, h), CELL = 36; // 12 cells: the noise wraps exactly
  const cv = canvas(TW, TH);
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(TW, TH);
  const d = img.data;
  const warm = (c: string) => (heat ? mix(c, PAL.ember1, heat * 0.12) : c);
  const c1 = rgbN(warm(mix(PAL.void3, PAL.void4, 0.5)));
  const c2 = rgbN(warm(mix(PAL.void4, PAL.violet, 0.08)));
  const c3 = rgbN(warm(mix(PAL.void5, PAL.sky, 0.1)));
  for (let y = 0; y < TH; y++) {
    const band = 1 - Math.min(1, Math.abs(y / TH - 0.42) * 1.9);
    for (let x = 0; x < TW; x++) {
      const n = (0.62 * pnoise(x / CELL, y / CELL, 12) + 0.38 * pnoise(x / (CELL / 2), y / (CELL / 2) + 9, 24)) * (0.55 + 0.45 * band);
      const b = bay(x, y);
      let c = -1;
      if (n > 0.7 && b < 8) c = b < 1 ? c3 : c2;
      else if (n > 0.62 && b < 5) c = c2;
      else if (n > 0.54 && b < 3) c = c1;
      if (c >= 0) put(d, (y * TW + x) * 4, c);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { cv, w: TW, h: TH };
}

// ---- terrain art state -----------------------------------------------------

interface TerrainArt {
  cv: HTMLCanvasElement;
  /** original surface row per framebuffer column (before any carving) */
  orig: Int16Array;
  /** strata wave offset per column */
  wave: Int8Array;
  /** strata layer index per (y + wave) row */
  layerOf: Uint16Array;
  layerTone: Uint8Array;
  layerVein: Uint8Array;
}

// strata palettes by depth zone (light → dark tone per zone)
const ZONES = [
  [PAL.rock5, PAL.rock4, PAL.rock3],
  [PAL.rock4, PAL.rock3, PAL.rock2],
  [PAL.rock3, PAL.rock2, PAL.rock1],
  [PAL.rock2, PAL.rock1, PAL.rock0],
].map((z) => z.map(rgbN));
const VEINS = [mix(PAL.rock4, PAL.violet, 0.16), mix(PAL.rock3, PAL.violet, 0.16), mix(PAL.rock2, PAL.violet, 0.14), mix(PAL.rock1, PAL.violet, 0.12)].map(rgbN);
const ZONE_AT = [16, 46, 96];

// data fossils: tiny buried shapes (a chip, a bit, a bracket pair, a disk,
// vertebrae of stacked words), subtle tone shifts rather than text
const FOSSILS = [
  ['.#.#.', '#####', '#####', '.#.#.'],
  ['.#.', '#.#', '#.#', '.#.'],
  ['##.##', '#...#', '##.##'],
  ['####.', '#.#.#', '#####', '#...#', '#####'],
  ['###', '...', '###', '...', '###'],
  ['#..', '##.', '###'],
];

type StarField = { key: string; cv: HTMLCanvasElement; tw: Array<{ x: number; y: number; c: string; phase: number }> };

export class WorldArt {
  private skyCache: { key: string; cv: HTMLCanvasElement; hzRow: number } | null = null;
  private starCache: StarField | null = null;
  private nebulae = new Map<string, Tile>();
  private jobjects = new JObjects();
  private terrainArt = new WeakMap<Terrain, TerrainArt>();
  private lapFrames = new Map<string, HTMLCanvasElement>();

  /** the far horizon row: a slow vertical parallax of the camera */
  private horizon(f: PixelFrame): number {
    return Math.floor(f.h * 0.7) + clamp(Math.round(f.oy * 0.08), -12, 12);
  }

  // ---- sky --------------------------------------------------------------

  /** banded sky: void at the top warming to ember at the horizon; context pressure reddens it in steps */
  drawSky(f: PixelFrame, _run: Run, agitation: number): void {
    const step = heatStep(agitation);
    const key = `${f.w}x${f.h}|${step}`;
    if (!this.skyCache || this.skyCache.key !== key) this.skyCache = { key, ...this.buildSky(f.w, f.h, step) };
    const sc = this.skyCache;
    f.ctx.drawImage(sc.cv, 0, this.horizon(f) - sc.hzRow);
  }

  private buildSky(W: number, h: number, step: number): { cv: HTMLCanvasElement; hzRow: number } {
    const M = 24;
    const H = h + M * 2;
    const hzRow = Math.floor(h * 0.7) + M;
    const cv = canvas(W, H);
    const ctx = cv.getContext('2d')!;
    const base = [PAL.void0, PAL.void1, PAL.void2, PAL.void3, PAL.void4, PAL.void5, PAL.void6, PAL.ember0, PAL.ember1];
    // heat: each step pulls every band toward maroon, the low bands toward red
    const cols = base.map((c, i) => {
      if (!step) return c;
      const low = i / (base.length - 1);
      return mix(c, low > 0.6 ? PAL.ember2 : PAL.ember0, Math.min(0.75, step * (0.06 + 0.1 * low)));
    }).map(rgbN);
    // band edges as fractions of the horizon row: the warmth hugs the horizon
    const stops = [0.3, 0.47, 0.6, 0.7, 0.78, 0.85, 0.91, 0.96, 1.0];
    const edges = stops.map((s) => Math.floor((hzRow - M) * s) + M);
    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      let b = 0;
      while (b < edges.length - 1 && y >= edges[b]) b++;
      // dither seam straddling each band edge: 4 rows at 3, 6, 10, 13 / 16
      let nextB = -1, lvl = 0;
      for (let e = 0; e < edges.length - 1; e++) {
        const j = y - (edges[e] - 2);
        if (j >= 0 && j < 4) { nextB = e + 1; lvl = [3, 6, 10, 13][j]; break; }
      }
      for (let x = 0; x < W; x++) {
        let c = cols[Math.min(b, cols.length - 1)];
        if (nextB >= 0) c = bay(x, y) < lvl ? cols[nextB] : cols[nextB - 1];
        put(d, (y * W + x) * 4, c);
      }
    }
    ctx.putImageData(img, 0, 0);
    return { cv, hzRow };
  }

  private stars(f: PixelFrame): StarField {
    const key = String(f.h);
    if (this.starCache && this.starCache.key === key) return this.starCache;
    const TW = 480, TH = Math.floor(f.h * 0.62);
    const cv = canvas(TW, TH);
    const ctx = cv.getContext('2d')!;
    const tw: StarField['tw'] = [];
    const St = ramp(PAL.steel);
    for (let k = 0; k < 70; k++) {
      const x = Math.floor(h2(k, 311) * TW), y = 2 + Math.floor(Math.pow(h2(311, k), 1.3) * (TH - 4));
      const v = h2(k, 99);
      if (v < 0.07) {
        tw.push({ x, y, c: v < 0.025 ? PAL.ember6 : v < 0.045 ? PAL.cyan : PAL.steel, phase: Math.floor(h2(k, 5) * 60) });
        continue;
      }
      // fainter the lower they sit: the horizon glow washes them out
      const low = y > TH * 0.6;
      const c = v < 0.2 ? (low ? PAL.void6 : St.shadow) : v < 0.3 ? ramp(PAL.violet).deep : v < 0.36 ? ramp(PAL.ember6).deep : low ? PAL.void5 : PAL.void6;
      ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1);
      if (v > 0.985) { ctx.fillStyle = St.deep; ctx.fillRect(x - 1, y, 3, 1); ctx.fillRect(x, y - 1, 1, 3); ctx.fillStyle = St.base; ctx.fillRect(x, y, 1, 1); }
    }
    this.starCache = { key, cv, tw };
    return this.starCache;
  }

  // ---- backdrop: J-space ------------------------------------------------------

  drawBackdrop(f: PixelFrame, _run: Run, agitation: number): void {
    const camPX = -f.ox; // frame-space camera offset
    const step = heatStep(agitation);
    const hz = this.horizon(f);

    // token-stars: a seamless tile at parallax 0.06, with a few twinklers
    const st = this.stars(f);
    const soff = mod(Math.floor(camPX * 0.06), st.cv.width);
    for (let x = -soff; x < f.w; x += st.cv.width) {
      f.ctx.drawImage(st.cv, x, 0);
      for (const s of st.tw) {
        const sx = x + s.x;
        if (sx < -3 || sx > f.w + 3) continue;
        const r = ramp(s.c);
        const fr = (f.tick + s.phase) % 60;
        if (fr >= 5) { f.px(sx, s.y, fr < 30 ? r.shadow : r.deep); continue; }
        // stepped cross: dot, small plus, long plus, small plus, dot
        const arm = fr === 2 ? 2 : fr === 1 || fr === 3 ? 1 : 0;
        f.px(sx, s.y, arm ? r.glint : r.base);
        for (let a = 1; a <= arm; a++) {
          const c = a === 1 ? r.base : r.shadow;
          f.px(sx - a, s.y, c); f.px(sx + a, s.y, c); f.px(sx, s.y - a, c); f.px(sx, s.y + a, c);
        }
      }
    }

    // the latent nebula: far concept clouds (parallax 0.04)
    const nb = this.tile(this.nebulae, `${hz}|${step}`, () => buildNebula(hz, step));
    const noff = mod(Math.floor(camPX * 0.04), nb.w);
    for (let x = -noff; x < f.w; x += nb.w) f.ctx.drawImage(nb.cv, x, 0);

    // the residual stream: a column of warm light rising from the horizon on
    // the right, the key light's source, with a fainter cold one far left
    this.stream(f, Math.floor(f.w * 0.76) - Math.floor(camPX * 0.03), hz, step, true);
    this.stream(f, Math.floor(f.w * 0.2) - Math.floor(camPX * 0.05), hz, step, false);

    // attention streams: a few 2-pixel streaks drifting right at 12 fps, far and dim
    const n = 5 + Math.floor(agitation * 6);
    for (let i = 0; i < n; i++) {
      const sp = 2 + h2(i, 1) * 4;
      const span = f.w + 20;
      const xx = mod(Math.floor(h2(i, 2) * f.w + f.tick12 * sp - camPX * 0.1), span) - 10;
      const y = 6 + Math.floor(h2(i, 3) * (hz - 60));
      const r = ramp(agitation > 0.9 ? PAL.clay : i % 3 ? PAL.sky : PAL.violet);
      f.px(xx, y, r.shadow);
      f.px(xx - 1, y, r.deep);
      f.px(xx - 2, y, r.deep);
    }

    // the neuron floor: rows of a middle layer receding toward the horizon,
    // spacing and parallax growing toward the viewer; context pressure makes
    // more of them fire
    const floorTop = hz + 2;
    f.rect(0, floorTop, f.w, f.h - floorTop, step ? mix(PAL.void1, PAL.ember0, step * 0.12) : PAL.void1);
    f.dither(0, floorTop, f.w, 2, PAL.ember0, 8);
    f.dither(0, floorTop + 2, f.w, 2, PAL.ember0, 3);
    const fire = 0.012 + Math.min(1, agitation) * 0.05;
    const E = ramp(PAL.ember4);
    for (let k = 0, y = floorTop + 4; y < f.h; k++, y += 3 + k * 2) {
      const sp = 5 + k * 3;
      const shift = Math.floor(camPX * (0.1 + k * 0.07));
      const off = mod(shift, sp);
      const dot = k < 2 ? PAL.void5 : PAL.void6;
      const wide = k >= 3 ? 2 : 1;
      for (let x = -off; x < f.w; x += sp) {
        const id = Math.floor((x + shift) / sp);
        const hot = h2(id, k * 31 + (f.tick >> 2)) < fire;
        f.rect(x, y, wide, 1, hot ? (k < 2 ? E.base : E.light) : dot);
        if (hot && k >= 2) f.px(x, y - 1, E.shadow);
      }
    }
  }

  private tile<T extends Tile>(cache: Map<string, T>, key: string, build: () => T): T {
    let t = cache.get(key);
    if (!t) { t = build(); cache.set(key, t); if (cache.size > 12) cache.delete(cache.keys().next().value as string); }
    return t;
  }

  /** one residual stream: stepped bands (no gradient), brightest at the horizon, packets rising at 12 fps */
  private stream(f: PixelFrame, x: number, hz: number, step: number, warm: boolean): void {
    if (x < -24 || x > f.w + 24) return;
    const tone = (c: string) => (step && warm ? mix(c, PAL.red, step * 0.08) : c);
    const bands = warm
      ? [[PAL.ember1, PAL.void5, 2], [PAL.ember3, PAL.ember0, 5], [PAL.ember5, PAL.ember1, 9]] as const
      : [[PAL.void5, PAL.void4, 1], [ramp(PAL.violet).deep, PAL.void5, 2], [ramp(PAL.violet).shadow, ramp(PAL.violet).deep, 4]] as const;
    const cuts = [0, Math.floor(hz * 0.38), Math.floor(hz * 0.68), hz];
    for (let b = 0; b < 3; b++) {
      const [core, flank, glow] = bands[b];
      const y0 = cuts[b], hgt = cuts[b + 1] - cuts[b];
      if (glow > 0) {
        // two stepped glow bands each side: denser near the core
        const g1 = Math.ceil(glow / 2);
        f.dither(x - 1 - g1, y0, g1, hgt, tone(flank), 6, 0, 0);
        f.dither(x + 3, y0, g1, hgt, tone(flank), 6, 0, 0);
        f.dither(x - 1 - glow, y0, glow - g1, hgt, tone(flank), 2, 0, 0);
        f.dither(x + 3 + g1, y0, glow - g1, hgt, tone(flank), 2, 0, 0);
      }
      f.rect(x - 1, y0, 1, hgt, tone(flank));
      f.rect(x + 2, y0, 1, hgt, tone(flank));
      f.rect(x, y0, 2, hgt, tone(core));
    }
    // packets of the current token riding up the stream
    const n = warm ? 6 : 3;
    for (let k = 0; k < n; k++) {
      const period = hz + 20;
      const y = hz - ((f.tick12 * (2 + (k % 3)) + Math.floor(h2(k, warm ? 51 : 52) * period)) % period);
      if (y < 0 || y > hz) continue;
      const c = warm ? (y > hz * 0.6 ? PAL.ember7 : PAL.ember5) : ramp(PAL.violet).light;
      f.rect(x, y, 2, 3, tone(c));
      f.px(x + (k & 1), y - 1, tone(warm ? PAL.ember6 : ramp(PAL.violet).base));
    }
    if (warm) {
      // where the stream meets the neuron floor, it pools
      f.dither(x - 16, hz, 33, 2, tone(PAL.ember2), 8, 0, 0);
      f.dither(x - 26, hz + 2, 53, 2, tone(PAL.ember1), 5, 0, 0);
      f.rect(x - 3, hz, 7, 1, tone(PAL.ember5));
    }
  }

  // ---- the thought stream: words made into J-space objects ----------------

  drawThoughts(f: PixelFrame, run: Run, thoughts: Thought[], agitation: number): void {
    this.jobjects.draw(f, run, thoughts, agitation, this.horizon(f));
  }

  // ---- terrain ----------------------------------------------------------

  private makeArt(t: Terrain): TerrainArt {
    const W = Math.ceil(t.width / WORLD_PER_PX), H = Math.ceil(t.height / WORLD_PER_PX);
    const cv = canvas(W, H);
    const orig = new Int16Array(W);
    for (let x = 0; x < W; x++) {
      let y = 0;
      while (y < H && !t.maskAt(x * 2, y * 2)) y++;
      orig[x] = y;
    }
    const wave = new Int8Array(W);
    for (let x = 0; x < W; x++) wave[x] = Math.round(3 * Math.sin(x * 0.037) + 4 * Math.sin(x * 0.0121 + 1.3) + 1.5 * Math.sin(x * 0.083 + 0.5));
    const layerOf = new Uint16Array(H + 32);
    const tones: number[] = [], veins: number[] = [];
    let y = 0, k = 0, prevTone = 0;
    while (y < layerOf.length) {
      const thick = 3 + Math.floor(h2(k, 41) * 9);
      const tone = (prevTone + 1 + Math.floor(h2(k, 43) * 2)) % 3;
      tones.push(tone); veins.push(thick <= 4 && h2(k, 47) < 0.3 ? 1 : 0);
      prevTone = tone;
      for (let j = 0; j < thick && y < layerOf.length; j++) layerOf[y++] = k;
      k++;
    }
    return { cv, orig, wave, layerOf, layerTone: Uint8Array.from(tones), layerVein: Uint8Array.from(veins) };
  }

  private paintTerrain(t: Terrain, art: TerrainArt, x0: number, y0: number, x1: number, y1: number): void {
    const cv = art.cv;
    const W = cv.width, H = cv.height;
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
    if (x1 <= x0 || y1 <= y0) return;
    // a local copy of the mask with a 3px margin: direct array reads, no calls
    const MG = 3;
    const bw = x1 - x0 + MG * 2, bh = y1 - y0 + MG * 2;
    const sol = new Uint8Array(bw * bh);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) sol[j * bw + i] = t.maskAt((x0 - MG + i) * 2, (y0 - MG + j) * 2);
    const S = (x: number, y: number) => sol[(y - y0 + MG) * bw + (x - x0 + MG)] === 1;
    const orig = art.orig;
    const origAt = (x: number) => orig[x < 0 ? 0 : x >= W ? W - 1 : x];
    // air that used to be ground: a carve made it
    const carvedAir = (x: number, y: number) => !S(x, y) && y >= origAt(x);

    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(x1 - x0, y1 - y0);
    const d = img.data;
    const w = x1 - x0;
    const E5 = rgbN(PAL.ember5), E4 = rgbN(PAL.ember4), E3 = rgbN(PAL.ember3), E2 = rgbN(PAL.ember2), E1 = rgbN(PAL.ember1);
    const R6 = rgbN(PAL.rock6), R5 = rgbN(PAL.rock5), R2 = rgbN(PAL.rock2), R1 = rgbN(PAL.rock1), R0 = rgbN(PAL.rock0);
    const Mg = ramp(PAL.magenta), Cy = ramp(PAL.cyan);
    const SC1 = rgbN(Mg.shadow), SC0 = rgbN(Mg.deep), SCG = rgbN(Mg.base), SCC = rgbN(Cy.shadow);
    for (let x = x0; x < x1; x++) {
      // rows of solid ground above y0 in this column (capped: only the top 8 matter)
      let airUp = 0;
      if (S(x, y0)) { while (airUp < 8 && t.maskAt(x * 2, (y0 - airUp - 1) * 2)) airUp++; }
      const o = orig[x];
      const slope = origAt(x + 1) - origAt(x - 1);
      const wv = art.wave[x];
      for (let y = y0; y < y1; y++) {
        const p = ((y - y0) * w + (x - x0)) * 4;
        if (!S(x, y)) { d[p + 3] = 0; airUp = 0; continue; }
        if (y > y0 && !S(x, y - 1)) airUp = 0;
        else if (y > y0) airUp = Math.min(8, airUp + 1);
        const b = bay(x, y);
        // carve scars: freed memory leaves a crisp corrupted seam ----------
        if (carvedAir(x, y - 1) || carvedAir(x - 1, y) || carvedAir(x + 1, y) || carvedAir(x, y + 1)) {
          const g = h2(x >> 1, y >> 1);
          put(d, p, g < 0.1 ? SCG : g < 0.14 ? SCC : SC1);
          continue;
        }
        if (b < 8 && (carvedAir(x, y - 2) || carvedAir(x - 2, y) || carvedAir(x + 2, y) || carvedAir(x - 1, y - 1) || carvedAir(x + 1, y - 1))) {
          put(d, p, SC0);
          continue;
        }
        const nd = y - o;
        // strata: wavy world-anchored layers, darker the deeper they sit
        const yy = clamp(y + wv, 0, art.layerOf.length - 1);
        const layer = art.layerOf[yy];
        const first = yy > 0 && art.layerOf[yy - 1] !== layer;
        const tone = first && b < 8 ? art.layerTone[Math.max(0, layer - 1)] : art.layerTone[layer];
        const zj = nd + ((b - 8) >> 1);
        const zone = zj < ZONE_AT[0] ? 0 : zj < ZONE_AT[1] ? 1 : zj < ZONE_AT[2] ? 2 : 3;
        let c = art.layerVein[layer] && !first ? VEINS[zone] : ZONES[zone][tone];
        // the lit top edge and topsoil ------------------------------------
        const aR = !S(x + 1, y), aL = !S(x - 1, y);
        if (airUp === 0) {
          if (aR) c = E5;
          else if (aL) c = E2;
          else c = slope >= 2 ? E5 : slope <= -3 ? E3 : E4;
        } else if (airUp === 1) c = aL || slope <= -3 ? E1 : E2;
        else if (airUp === 2) c = b < 4 ? E1 : R6;
        else if (airUp === 3) c = b < 10 ? R6 : R5;
        else if (airUp <= 5) c = R5;
        else if (airUp === 6 && b < 8) c = R5;
        // cliff faces: lit on the right (key light), shaded on the left
        if (airUp > 1) {
          if (aR) c = airUp < 5 ? E2 : R6;
          else if (!S(x + 2, y)) c = R5;
          else if (aL) c = R0;
          else if (!S(x - 2, y)) c = b < 8 ? R1 : R2;
        }
        if (!S(x, y + 1)) c = R1; // overhang undersides
        put(d, p, c);
      }
    }
    ctx.putImageData(img, x0, y0);
  }

  /** fossils, crystals, and phosphor tufts: grid-placed so a region can be redone */
  private decorate(t: Terrain, art: TerrainArt, x0: number, y0: number, x1: number, y1: number): void {
    const cv = art.cv;
    const ctx = cv.getContext('2d')!;
    const W = cv.width, H = cv.height;
    const solid = (x: number, y: number) => t.maskAt(x * 2, y * 2) === 1;
    const CW = 30, CH = 22;
    const Cy = ramp(PAL.cyan);
    for (let gy = Math.floor(y0 / CH); gy <= Math.floor(y1 / CH); gy++) {
      for (let gx = Math.floor(x0 / CW); gx <= Math.floor(x1 / CW); gx++) {
        const roll = h2(gx * 31 + 7, gy * 17 + 3);
        if (roll > 0.3) continue;
        const px = gx * CW + 3 + Math.floor(h2(gx, gy + 911) * (CW - 10));
        const py = gy * CH + 3 + Math.floor(h2(gx + 911, gy) * (CH - 9));
        if (px < 2 || px >= W - 8 || py >= H - 6) continue;
        const nd = py - art.orig[px];
        if (roll < 0.035) {
          // a data crystal: rare, cyan, deep
          if (nd < 40 || !solid(px, py - 3) || !solid(px, py + 3) || !solid(px - 3, py) || !solid(px + 3, py)) continue;
          ctx.fillStyle = Cy.deep; ctx.fillRect(px - 1, py, 3, 2); ctx.fillRect(px + 2, py + 1, 1, 1);
          ctx.fillStyle = Cy.shadow; ctx.fillRect(px, py - 2, 1, 3); ctx.fillRect(px + 2, py - 1, 1, 2);
          ctx.fillStyle = Cy.base; ctx.fillRect(px, py - 1, 1, 1);
          ctx.fillStyle = Cy.light; ctx.fillRect(px, py - 2, 1, 1);
          continue;
        }
        if (nd < 16) continue;
        const shape = FOSSILS[Math.floor(h2(gx, gy + 5) * FOSSILS.length)];
        const fw = shape[0].length, fh = shape.length;
        let ok = true;
        for (let j = -2; j < fh + 2 && ok; j += 2) for (let i = -2; i < fw + 2 && ok; i += 2) if (!solid(px + i, py + j)) ok = false;
        if (!ok) continue;
        const zone = nd < ZONE_AT[1] ? 1 : nd < ZONE_AT[2] ? 2 : 3;
        const lit = [PAL.rock6, PAL.rock5, PAL.rock4, PAL.rock3][zone];
        const dark = [PAL.rock3, PAL.rock2, PAL.rock1, PAL.rock0][zone];
        // shadow first (down-left), then the body: an embossed, buried look
        ctx.fillStyle = dark;
        for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) if (shape[j][i] === '#') ctx.fillRect(px + i - 1, py + j + 1, 1, 1);
        ctx.fillStyle = lit;
        for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) if (shape[j][i] === '#') ctx.fillRect(px + i, py + j, 1, 1);
      }
    }
    // phosphor tufts on untouched, gentle ground: sparse bright accents
    const Mn = ramp(PAL.mint);
    for (let x = Math.max(1, x0); x < Math.min(W - 1, x1); x++) {
      const v = h2(x, 13);
      if (v > 0.055) continue;
      const sy = art.orig[x];
      if (sy >= H - 2 || !solid(x, sy) || solid(x, sy - 1)) continue;
      if (Math.abs(art.orig[x + 1] - art.orig[x - 1]) > 2) continue;
      const r = v < 0.02 ? Cy : Mn;
      const tall = 1 + Math.floor(h2(x, 14) * 3);
      ctx.fillStyle = r.shadow; ctx.fillRect(x, sy - tall, 1, tall);
      ctx.fillStyle = tall > 1 ? r.light : r.base; ctx.fillRect(x, sy - tall, 1, 1);
      // a short sprout beside the tall ones
      if (tall === 3 && solid(x + 1, sy) && !solid(x + 1, sy - 1)) { ctx.fillStyle = r.shadow; ctx.fillRect(x + 1, sy - 1, 1, 1); }
    }
  }

  private artFor(t: Terrain): TerrainArt {
    let art = this.terrainArt.get(t);
    if (!art) {
      art = this.makeArt(t);
      this.paintTerrain(t, art, 0, 0, art.cv.width, art.cv.height);
      this.decorate(t, art, 0, 0, art.cv.width, art.cv.height);
      t.dirty.length = 0;
      this.terrainArt.set(t, art);
    }
    return art;
  }

  drawTerrain(f: PixelFrame, run: Run): void {
    const t = run.terrain;
    const art = this.artFor(t);
    // repaint carved regions; the scars come from the paint itself
    while (t.dirty.length) {
      const r = t.dirty.pop()!;
      const x0 = Math.floor(r.x0 / 2) - 3, y0 = Math.floor(r.y0 / 2) - 3;
      const x1 = Math.ceil(r.x1 / 2) + 3, y1 = Math.ceil(r.y1 / 2) + 3;
      this.paintTerrain(t, art, x0, y0, x1, y1);
      this.decorate(t, art, x0, y0, x1, y1);
    }
    f.ctx.drawImage(art.cv, f.ox, f.oy);
  }

  // ---- the wall of forgetting -----------------------------------------------

  // The wall is one pre-rendered strip whose edge profile repeats every
  // WALL_P rows: irregular thorn-teeth with sharp tips biting into the world.
  // Sliding the strip down a pixel per tick makes the teeth grind; anchoring
  // the slide to the camera keeps them fixed in the world when you jump.
  private static readonly WALL_W = 56;
  private static readonly WALL_E = 40;
  private static readonly WALL_P = 64;
  private wallProf: Int8Array | null = null;
  private wallTips: Uint8Array | null = null;

  private profile(): Int8Array {
    if (this.wallProf) return this.wallProf;
    const P = WorldArt.WALL_P;
    const prof = new Int8Array(P), tips = new Uint8Array(P);
    let y = 0, k = 0;
    while (y < P) {
      let L = 5 + Math.floor(h2(k, 201) * 7);
      if (P - y < L + 4) L = P - y; // the last tooth closes the period exactly
      const A = 2 + Math.floor(h2(k, 203) * 5);
      const tipAt = Math.floor(L * (0.35 + h2(k, 207) * 0.3));
      for (let i = 0; i < L && y < P; i++, y++) {
        // concave flanks → sharp tips: a thorn, not a wave
        const u = i <= tipAt ? i / Math.max(1, tipAt) : (L - 1 - i) / Math.max(1, L - 1 - tipAt);
        prof[y] = Math.round(A * Math.pow(u, 1.8)) - 3;
        if (i === tipAt && A >= 4) tips[y] = 1;
      }
      k++;
    }
    this.wallProf = prof; this.wallTips = tips;
    return prof;
  }

  private buildWallStrip(h: number): HTMLCanvasElement {
    const W = WorldArt.WALL_W, P = WorldArt.WALL_P, E = WorldArt.WALL_E;
    const H = h + P;
    const prof = this.profile(), tips = this.wallTips!;
    const R = ramp(PAL.red), Mg = ramp(PAL.magenta);
    const V0 = rgbN(PAL.void0), V1 = rgbN(PAL.void1), RD = rgbN(R.deep), RS = rgbN(R.shadow), RB = rgbN(R.base), RL = rgbN(R.light);
    const MS = rgbN(Mg.shadow), MD = rgbN(Mg.deep), TIP = rgbN(PAL.ember6);
    const cv = canvas(W, H);
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const ex = E + prof[y % P];
      const tip = tips[y % P] === 1;
      for (let x = 0; x < W; x++) {
        const dx = x - ex;
        const p = (y * W + x) * 4;
        const b = bay(x, y);
        if (dx < -12) put(d, p, h2(x, y % P) < 0.02 ? V1 : V0);
        else if (dx < -7) put(d, p, b < 3 ? RD : V0);
        else if (dx < -3) put(d, p, b < 8 ? RD : V0);
        else if (dx === -3) put(d, p, MD);
        else if (dx === -2) put(d, p, MS);
        else if (dx === -1) put(d, p, RB);
        else if (dx === 0) put(d, p, tip ? TIP : RL);
        else if (tip && dx === 1) put(d, p, RL);
        else if (tip && dx === 2) put(d, p, RS);
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  /** the strip's top row on screen: world-anchored, sliding down one pixel per tick */
  private wallPhase(f: PixelFrame): number {
    return mod(f.oy + f.tick, WorldArt.WALL_P) - WorldArt.WALL_P;
  }

  private voidPattern: CanvasPattern | null = null;

  /** the consumed zone's floor: freed memory cells, barely lighter than the void */
  private voidFill(f: PixelFrame): CanvasPattern {
    if (!this.voidPattern) {
      const T = 24;
      const cv = canvas(T, T);
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = PAL.void0; ctx.fillRect(0, 0, T, T);
      for (let cy = 0; cy < T; cy += 6) for (let cx = 0; cx < T; cx += 6) {
        const v = h2(cx + 3, cy + 5);
        if (v < 0.22) { ctx.fillStyle = PAL.void1; ctx.fillRect(cx, cy, 5, 5); }
        else if (v < 0.3) { ctx.fillStyle = PAL.void1; ctx.fillRect(cx, cy + 4, 5, 1); }
      }
      this.voidPattern = f.ctx.createPattern(cv, 'repeat')!;
    }
    return this.voidPattern;
  }

  private wallStrip: { h: number; cv: HTMLCanvasElement } | null = null;

  drawWall(f: PixelFrame, run: Run): void {
    const wx = f.X(run.wallX);
    if (wx < -8) return;
    if (!this.wallStrip || this.wallStrip.h !== f.h) this.wallStrip = { h: f.h, cv: this.buildWallStrip(f.h) };
    const R = ramp(PAL.red), Mg = ramp(PAL.magenta);
    const tick = f.tick;
    const E = WorldArt.WALL_E, P = WorldArt.WALL_P;
    const prof = this.profile();
    const sx = wx - E;
    const yo = this.wallPhase(f);
    const edgeAt = (y: number) => sx + E + prof[mod(y - yo, P)];
    if (sx > 0) {
      // the consumed zone, world-anchored so it slides with the ground
      const pat = this.voidFill(f);
      pat.setTransform(new DOMMatrix([1, 0, 0, 1, mod(f.ox, 24), mod(f.oy, 24)]));
      f.ctx.fillStyle = pat;
      f.ctx.fillRect(0, 0, sx, f.h);
      // the forgotten ground: its old contour, dotted and glitching
      const t = run.terrain;
      for (let x = 0; x < sx + E - 14 && x < f.w; x++) {
        if ((x + (tick >> 1)) % 3 === 0) continue;
        const gy = f.Y(t.surfaceAt((x - f.ox) * WORLD_PER_PX));
        if (gy < 0 || gy >= f.h) continue;
        const g = h2(x >> 3, tick >> 2);
        if (g < 0.12) f.px(x, gy - 1 - Math.floor(g * 25), R.deep);
        else f.px(x, gy, PAL.void3);
      }
    }
    f.ctx.drawImage(this.wallStrip.cv, sx, yo);

    // static inside the zone: sparse pixels that reshuffle at 10 fps
    for (let i = 0; i < 48; i++) {
      const y = Math.floor(h2(i, tick) * f.h);
      const x = edgeAt(y) - 14 - Math.floor(Math.pow(h2(tick, i), 2) * 140);
      if (x < 0) continue;
      const v = h2(i, tick + 1);
      f.px(x, y, v < 0.5 ? R.deep : v < 0.8 ? PAL.void3 : '#5a4e5e');
      if (v > 0.93) f.px(x + 1, y, R.deep);
    }
    // debris: chunks of the world torn off the edge, pulled in and dimming
    for (let i = 0; i < 12; i++) {
      const L = 36;
      const cyc = Math.floor((tick + i * 11) / L);
      const age = (tick + i * 11) % L;
      const y0 = Math.floor(h2(i, cyc) * f.h);
      const y = y0 - (age >> 2);
      const x = edgeAt(y0) - 4 - age * 2 - (age >> 3) * 2;
      if (x < -3) continue;
      const big = h2(i, cyc + 3) < 0.4;
      if (age < 8) {
        f.rect(x, y, big ? 3 : 2, 2, PAL.rock4);
        f.px(x + (big ? 2 : 1), y, R.base);
        f.px(x, y + 1, PAL.rock2);
      } else if (age < 18) {
        f.rect(x, y, big ? 3 : 2, 2, PAL.rock2);
        f.px(x + (big ? 2 : 1), y, R.shadow);
      } else if (age < 28) {
        f.rect(x, y, big ? 2 : 1, big ? 2 : 1, R.deep);
      }
    }
    // corrupted glyphs sinking into the void
    for (let i = 0; i < 6; i++) {
      const L = 48;
      const age = (tick + i * 8) % L;
      const cyc = Math.floor((tick + i * 8) / L);
      const y = Math.floor(h2(i + 50, cyc) * (f.h - 10)) + (age >> 3);
      const x = edgeAt(y) - 20 - age;
      if (x < 0 || age > 40) continue;
      drawMicro(f, CORRUPT[(i + cyc) % CORRUPT.length], x, y, age < 20 ? Mg.shadow : R.deep);
    }
    // the label rides inside the edge on a marching rail, one letter per row
    const label = 'COMPACTION FRONT';
    const lx = wx - 18;
    const ly = Math.max(8, Math.floor(f.h * 0.14));
    const lh = label.length * 9;
    if (lx > -8) {
      f.line(lx - 4, ly - 4, lx - 4, ly + lh, R.deep, 2, -tick);
      for (let i = 0; i < label.length; i++) {
        const hot = (i + (tick >> 1)) % (label.length + 6) === 0;
        f.text(label[i], lx + 2, ly + i * 9, hot ? R.glint : R.light, { align: 'center' });
      }
    }
  }

  /** the forgetting never leaves: the wall's teeth lap at the screen edge while it is offscreen */
  drawEdgeLap(f: PixelFrame, run: Run): void {
    const wx = f.X(run.wallX);
    if (wx >= 0 || run.over) return;
    const gap = run.avatar.x - run.wallX;
    const urgency = Math.max(0.1, Math.min(1, 1 - gap / 900));
    const hot = urgency > 0.6 ? 1 : 0;
    // the lap breathes in whole pixels at 10 fps
    const breath = [0, 1, 1, 2, 2, 1, 1, 0][(f.tick >> 1) & 7];
    const level = clamp(1 + Math.round(urgency * 4) + (breath >> (urgency > 0.4 ? 0 : 1)), 1, 7);
    const key = `${f.h}|${level}|${hot}`;
    let cv = this.lapFrames.get(key);
    if (!cv) {
      const R = ramp(PAL.red), Mg = ramp(PAL.magenta);
      const P = WorldArt.WALL_P;
      const prof = this.profile(), tips = this.wallTips!;
      const H = f.h + P;
      cv = canvas(10, H);
      const ctx = cv.getContext('2d')!;
      for (let y = 0; y < H; y++) {
        const r = Math.max(1, Math.round(level * (0.25 + (0.75 * (prof[y % P] + 3)) / 6)));
        ctx.fillStyle = PAL.void0; ctx.fillRect(0, y, Math.max(0, r - 2), 1);
        if (r >= 2) { ctx.fillStyle = Mg.deep; ctx.fillRect(r - 2, y, 1, 1); }
        ctx.fillStyle = hot ? R.base : R.shadow; ctx.fillRect(r - 1, y, 1, 1);
        if (hot && tips[y % P]) { ctx.fillStyle = R.light; ctx.fillRect(r - 1, y, 1, 1); }
      }
      this.lapFrames.set(key, cv);
    }
    f.ctx.drawImage(cv, 0, this.wallPhase(f));
  }
}
