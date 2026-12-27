// Effects in pixels: payload glyphs in flight with glyph trails (and small
// per-weapon pixel heads where a glyph alone can't carry it), crisp impact
// bursts, lasers as layered Bresenham beams, shockwave rings stepping
// outward, kill-word popups, the token cost drifting toward the wall, and
// full-screen hits done with dither bands and row tearing instead of
// gradients or blur. Everything steps on the 10/12 fps clocks.

import type { Run } from '../run';
import type { Projectile } from '../physics';
import { Rng } from '../rng';
import { PAL, ramp, Ramp } from './palette';
import { SpriteBuilder, cached, Sprite } from './sprite';
import type { PixelFrame } from './frame';

export interface Ring { x: number; y: number; maxR: number; ttl: number; maxTtl: number; color: string; faint?: boolean }
export interface TokenBurst { x: number; y: number; tokens: number; ttl: number; maxTtl: number; nuke: boolean }

/** stable cosmetic hash in [0, 1) */
function hh(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** the sim still speaks a few pre-pixel hexes; fold them onto the palette */
const LEGACY: Record<string, string> = {
  '#e3b341': PAL.amber, '#dedad2': PAL.white, '#a8a29a': PAL.steel, '#f47067': PAL.red,
  '#d3f9d8': PAL.mint, '#ffe2a8': PAL.amber,
};
const pal = (c: string): string => LEGACY[c.toLowerCase()] ?? c;

// ---- small pixel heads for glyphs the font can't carry ----------------------

/** hourglass shell: 4 tumbling frames (upright, side, flipped, side) */
function hourglass(frame: number, hot: boolean, mine: boolean): Sprite {
  return cached(`fx-hg2|${frame}|${hot ? 1 : 0}|${mine ? 1 : 0}`, () => {
    const G = ramp(hot ? PAL.red : mine ? PAL.mint : PAL.amber);
    const sand = ramp(hot ? PAL.yellow : PAL.amber);
    const cap = ramp(PAL.steel);
    // c = cap, g = glass, s = sand, . = empty (drawn upright, sand falling)
    const rows = frame === 2 ? [
      'ccccc',
      '.g.g.',
      '.g.g.',
      '..s..',
      '.gsg.',
      '.sss.',
      'ccccc',
    ] : [
      'ccccc',
      '.sss.',
      '.gsg.',
      '..s..',
      '.g.g.',
      '.gsg.',
      'ccccc',
    ];
    const side = frame % 2 === 1;
    const b = new SpriteBuilder(9, 9, 4, 4);
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      const ch = rows[r][c];
      if (ch === '.') continue;
      const x = side ? r + 1 : c + 2, y = side ? 6 - c : r + 1;
      b.set(x, y, ch === 'c' ? cap.light : ch === 'g' ? G.base : sand.light);
    }
    // a glint on the glass, the key light's side
    b.set(side ? 6 : 5, side ? 3 : 2, PAL.white);
    b.outline(PAL.ink);
    return b.bake();
  });
}

/** the context nuke: a chunky finned bomb with a trefoil and a warning lamp */
function nukeHead(lamp: boolean): Sprite {
  return cached(`fx-nuke|${lamp ? 1 : 0}`, () => {
    const Y = ramp(PAL.yellow);
    const b = new SpriteBuilder(15, 11, 8, 5);
    // body (nose to the right)
    b.rect(3, 2, 9, 7, Y.base).run(4, 1, 7, Y.base).run(4, 9, 7, Y.base);
    b.rect(12, 3, 1, 5, Y.base).rect(13, 4, 1, 3, Y.base);
    // tail fins
    b.rect(0, 1, 3, 2, ramp(PAL.steel).base).rect(0, 8, 3, 2, ramp(PAL.steel).base).rect(1, 4, 2, 3, ramp(PAL.steel).shadow);
    // trefoil
    const K = PAL.ink;
    b.set(7, 5, K).points([[6, 3], [7, 3], [8, 3]], K).points([[5, 6], [5, 7], [6, 7]], K).points([[9, 6], [9, 7], [8, 7]], K);
    // lamp on the nose
    b.set(12, 4, lamp ? PAL.red : ramp(PAL.red).shadow);
    b.shade([K, PAL.red, ramp(PAL.red).shadow]);
    b.outline(PAL.ink);
    return b.bake();
  });
}

/** cluster bomblet: a tiny round charge with a sparking fuse */
function bomblet(frame: number, mine: boolean): Sprite {
  return cached(`fx-bl|${frame}|${mine ? 1 : 0}`, () => {
    const C = ramp(mine ? PAL.mint : PAL.amber);
    const b = new SpriteBuilder(7, 7, 3, 4);
    b.rect(2, 3, 3, 3, C.base).run(1, 4, 5, C.base);
    b.set(4, 3, C.glint);
    b.set(4, 2, ramp(PAL.steel).base);
    b.set(frame % 2 ? 5 : 4, 1, PAL.yellow);
    b.shade([C.glint, PAL.yellow]);
    b.outline(PAL.ink);
    return b.bake();
  });
}

/** restart thrash: a circular arrow that wobbles back and forth as it spins */
const RESTART = [
  '.###..#',
  '#...###',
  '#...###',
  '#......',
  '#.....#',
  '.#...#.',
  '..###..',
];
function restartHead(rot: number, back: boolean, mine: boolean): Sprite {
  return cached(`fx-rs|${rot}|${back ? 1 : 0}|${mine ? 1 : 0}`, () => {
    const C = ramp(mine ? PAL.mint : PAL.amber);
    const b = new SpriteBuilder(9, 9, 4, 4);
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      if (RESTART[r][c] !== '#') continue;
      let x = back ? 6 - c : c, y = r;
      for (let k = 0; k < rot; k++) { const t = x; x = 6 - y; y = t; }
      b.set(x + 1, y + 1, r < 3 && c > 3 ? C.glint : C.light);
    }
    b.outline(PAL.ink);
    return b.bake();
  });
}

/** unknown error: a braille-style spinner, one dot missing and walking */
const BRAILLE = [[0, 0], [1, 0], [1, 1], [1, 2], [1, 3], [0, 3], [0, 2], [0, 1]];
function spinner(f: PixelFrame, x: number, y: number, frame: number, C: Ramp): void {
  f.rect(x - 2, y - 4, 5, 9, PAL.ink);
  BRAILLE.forEach(([bx, by], i) => {
    if (i === frame % 8) return;
    f.px(x - 1 + bx * 2, y - 3 + by * 2, i === (frame + 1) % 8 ? C.glint : C.light);
  });
}

/** trail glyphs: font glyphs where they exist, tiny pixel marks where they don't */
function trailMark(f: PixelFrame, ch: string, x: number, y: number, col: string): void {
  switch (ch) {
    case ' ': return;
    case '·': f.px(x, y, col); f.px(x + 1, y, col); return;
    case '›': f.px(x - 1, y - 1, col); f.px(x, y, col); f.px(x - 1, y + 1, col); return;
    case '○': f.px(x, y - 1, col); f.px(x - 1, y, col); f.px(x + 1, y, col); f.px(x, y + 1, col); return;
    case '＃': ch = '#'; break;
  }
  f.text(ch, x, y - 3, col, { align: 'center' });
}

// ---- projectiles --------------------------------------------------------------

interface Impact { x: number; y: number; born: number; big: boolean; mine: boolean }
let impacts: Impact[] = [];
let lastRun: Run | null = null;
let lastLive: Projectile[] = [];

export function drawProjectiles(f: PixelFrame, run: Run): void {
  // anything that vanished since last frame hit something: give it a burst
  if (run !== lastRun) { lastRun = run; lastLive = []; impacts = []; }
  const now = new Set(run.projectiles);
  for (const p of lastLive) {
    if (now.has(p)) continue;
    const sx = f.X(p.x);
    if (sx > -20 && sx < f.w + 20) impacts.push({ x: p.x, y: p.y, born: f.t, big: p.weaponId === 'context_nuke', mine: p.owner === 0 });
  }
  lastLive = run.projectiles.slice();

  for (const p of run.projectiles) {
    const mine = p.owner === 0;
    const C = ramp(mine ? PAL.mint : PAL.amber);
    const hx = f.X(p.x), hy = f.Y(p.y);
    if (hx < -30 || hx > f.w + 30) continue;
    if (!p.flight) {
      for (let i = 1; i < p.trail.length; i++) {
        const a = p.trail[i - 1], b = p.trail[i];
        f.line(f.X(a.x), f.Y(a.y), f.X(b.x), f.Y(b.y), i > p.trail.length - 4 ? C.shadow : C.deep);
      }
      f.rect(hx - 1, hy - 1, 3, 3, PAL.ink);
      f.px(hx, hy, p.landed ? PAL.red : C.glint);
      continue;
    }
    const fl = p.flight;
    const w = p.weaponId;
    const nuke = w === 'context_nuke';
    // trail: the payload's own glyphs stepping down the ramp as they age
    const span = nuke ? 12 : 8;
    for (let i = Math.max(0, p.trail.length - span); i < p.trail.length - 1; i += 2) {
      const t = p.trail[i];
      const back = p.trail.length - 1 - i;
      const col = back < 3 ? C.base : back < 6 ? C.shadow : C.deep;
      const ch = fl.trail[Math.min(Math.floor(back / (nuke ? 3 : 2)), fl.trail.length - 1)];
      if (w === 'timeout_mortar') {
        // the shell's smoke: puffs that swell and cool as they fall behind
        const px = f.X(t.x), py = f.Y(t.y);
        const S = ramp(PAL.steel);
        if (back < 4) trailMark(f, '○', px, py, S.base);
        else { f.px(px, py, S.shadow); if (back < 7) { f.px(px - 1, py - 1, S.deep); f.px(px + 1, py + 1, S.deep); } }
        continue;
      }
      trailMark(f, ch, f.X(t.x), f.Y(t.y), nuke ? (back < 4 ? ramp(PAL.yellow).base : back < 8 ? ramp(PAL.amber).shadow : ramp(PAL.red).deep) : col);
    }
    // the head
    const head = fl.head[f.tick % fl.head.length];
    const face = p.vx < 0;
    if (w === 'timeout_mortar' || head === '⏳' || head === '⌛') {
      if (p.landed) {
        // armed: upright, glass gone red, a pulse ring ticking the fuse
        const on = f.tick % 4 < 2;
        f.sprite(hourglass(0, on, mine), hx, hy - 4);
        f.circle(hx, hy - 4, on ? 6 : 7, on ? ramp(PAL.red).base : ramp(PAL.red).shadow, 2, f.tick12);
      } else {
        f.sprite(hourglass(Math.floor(f.tick12 / 2) % 4, false, mine), hx, hy - 4);
      }
    } else if (nuke) {
      f.sprite(nukeHead(f.tick % 4 < 2), hx, hy - 4, face);
    } else if (w === 'bomblet' || head === '¤') {
      f.sprite(bomblet(f.tick12 % 2, mine), hx, hy - 3);
    } else if (w === 'restart_thrash' && !p.landed) {
      f.sprite(restartHead(f.tick12 % 4, head === '↺', mine), hx, hy - 4);
    } else if (w === 'unknown_error') {
      spinner(f, hx, hy - 3, f.tick12, C);
    } else if (p.landed) {
      f.text(head, hx, hy - 7, f.tick % 2 ? PAL.red : PAL.amber, { align: 'center', outline: PAL.ink });
    } else {
      if (w === 'hallucination_missile') {
        // exhaust: a flickering flame opposite the direction of travel
        const len = Math.hypot(p.vx, p.vy) || 1;
        const bx = -p.vx / len, by = -p.vy / len;
        const fl2 = f.tick12 % 2;
        const Y = ramp(PAL.yellow), A = ramp(PAL.amber);
        for (let k = 0; k < 4 + fl2; k++) {
          const d = 4 + k;
          f.px(hx + Math.round(bx * d), hy - 4 + Math.round(by * d), k < 1 ? Y.glint : k < 3 ? A.base : ramp(PAL.red).shadow);
        }
      }
      const mirror = head === '↺';
      f.text(mirror ? '↻' : head, hx, hy - 7, C.glint, { align: 'center', outline: PAL.ink, mirror });
    }
  }

  // impact bursts: four frames at 12 fps, a hot core, then spokes, then embers
  impacts = impacts.filter((im) => f.t - im.born < 0.34);
  for (const im of impacts) {
    const fr = Math.floor((f.t - im.born) * 12);
    const x = f.X(im.x), y = f.Y(im.y) - 3;
    const s = im.big ? 2 : 1;
    const Y = ramp(PAL.yellow), C = ramp(im.mine ? PAL.mint : PAL.amber);
    if (fr === 0) {
      f.disc(x, y, 2 * s, Y.glint);
      f.px(x, y, PAL.white);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        f.px(x + dx * 3 * s, y + dy * 3 * s, Y.light);
        f.px(x + dx * 4 * s, y + dy * 4 * s, Y.base);
      }
    } else if (fr === 1) {
      f.circle(x, y, 3 * s, Y.light);
      f.px(x, y, Y.glint);
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
        f.px(x + Math.round(dx * 2.5 * s), y + Math.round(dy * 2.5 * s), C.light);
      }
    } else if (fr === 2) {
      f.circle(x, y, 5 * s, C.base, 1, f.tick12);
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) f.px(x + dx * 4 * s, y + dy * 4 * s, C.shadow);
    } else {
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0]]) f.px(x + dx * 3 * s, y + dy * 3 * s + 1, C.deep);
    }
  }
}

// ---- lasers -----------------------------------------------------------------

export function drawLasers(f: PixelFrame, run: Run): void {
  for (const l of run.lasers) {
    const C = ramp(l.hostile ? PAL.red : PAL.mint);
    const x0 = f.X(l.x1), y0 = f.Y(l.y1), x1 = f.X(l.x2), y1 = f.Y(l.y2);
    if (l.ttl > 0.28) {
      // full power: halo, body, and a white-hot core that shimmers at 12 fps
      f.line(x0, y0 - 2, x1, y1 - 2, C.shadow, 1, f.tick12);
      f.line(x0, y0 + 2, x1, y1 + 2, C.shadow, 1, f.tick12 + 1);
      f.line(x0, y0 - 1, x1, y1 - 1, C.base);
      f.line(x0, y0 + 1, x1, y1 + 1, C.base);
      f.line(x0, y0, x1, y1, f.tick12 % 2 ? PAL.white : C.glint);
      // muzzle bloom and the struck point
      f.disc(x0, y0, 2, C.glint);
      f.px(x0, y0, PAL.white);
      f.disc(x1, y1, 2, C.light);
      for (const [dx, dy] of [[0, -4], [0, 4], [3, -3], [-3, 3], [3, 3], [-3, -3]]) f.px(x1 + dx, y1 + dy, C.glint);
    } else if (l.ttl > 0.14) {
      // cooling: the beam narrows to a lit core
      f.line(x0, y0 - 1, x1, y1 - 1, C.shadow, 2, f.tick12);
      f.line(x0, y0 + 1, x1, y1 + 1, C.shadow, 2, f.tick12 + 2);
      f.line(x0, y0, x1, y1, C.light);
      f.px(x1, y1 - 2, C.base); f.px(x1, y1 + 2, C.base);
    } else {
      // dissolving: a marching broken line in the shadow tone
      f.line(x0, y0, x1, y1, C.shadow, 3, f.tick12 * 2);
    }
  }
}

/** simulation glyph shards, drawn at a 12 fps snapshot of their position */
const snap = new WeakMap<object, { tick: number; x: number; y: number }>();
export function drawSimParticles(f: PixelFrame, run: Run): void {
  for (const pt of run.particles) {
    let s = snap.get(pt);
    if (!s || s.tick !== f.tick12) { s = { tick: f.tick12, x: pt.x, y: pt.y }; snap.set(pt, s); }
    const u = Math.max(0, pt.life / pt.maxLife);
    const C = ramp(pal(pt.color));
    f.text(pt.char, f.X(s.x), f.Y(s.y) - 4, u > 0.6 ? C.light : u > 0.3 ? C.base : C.shadow, { align: 'center' });
  }
}

// ---- rings --------------------------------------------------------------------

export function drawRings(f: PixelFrame, rings: Ring[], dt: number): void {
  for (const r of rings) {
    r.ttl -= dt;
    const age = Math.max(0, 1 - r.ttl / r.maxTtl);
    // radius steps outward at 12 fps (ease-out); the ring thins and breaks as it ages
    const steps = Math.max(3, Math.round(r.maxTtl * 12));
    const stepAge = Math.floor(age * steps) / steps;
    const rad = Math.round((r.maxR / 2) * (1 - Math.pow(1 - stepAge, 2)));
    const C = ramp(pal(r.color));
    const x = f.X(r.x), y = f.Y(r.y);
    if (r.faint) { f.circle(x, y, rad, C.shadow, 2, f.tick12); continue; }
    if (age < 0.3) {
      f.circle(x, y, rad, C.glint);
      f.circle(x, y, Math.max(0, rad - 1), C.light);
      // spokes flung ahead of the front
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) f.px(x + dx * (rad + 2), y + dy * (rad + 2), C.light);
    } else if (age < 0.65) {
      f.circle(x, y, rad, C.base);
      f.circle(x, y, Math.max(0, rad - 1), C.shadow, 2, f.tick12);
    } else {
      f.circle(x, y, rad, C.shadow, 2, f.tick12);
    }
  }
}

// ---- token cost ---------------------------------------------------------------

export function drawTokenBursts(f: PixelFrame, bursts: TokenBurst[], dt: number): void {
  for (const b of bursts) {
    b.ttl -= dt;
    const age = Math.max(0, Math.floor((1 - b.ttl / b.maxTtl) * 12) / 12);
    if (age > 0.8 && f.tick12 % 2 === 0) continue; // blink out
    const C = ramp(b.nuke ? PAL.red : PAL.sky);
    // the cost lifts off your back and drifts toward the wall, clear of the avatar
    const ox = f.X(b.x), oy = f.Y(b.y);
    const x = ox - 14 - Math.round(age * 30), y = oy - 30 - Math.round(age * 8) - (b.nuke ? 8 : 0);
    const col = age < 0.1 ? PAL.white : age < 0.6 ? C.light : C.base;
    f.text(`-${b.tokens}tk`, x, y, col, { align: 'right', outline: PAL.ink, scale: b.nuke ? 2 : 1 });
    // spent bits trailing behind it
    for (let i = 0; i < 5; i++) {
      const bx = ox - 12 - Math.round(age * (14 + i * 11)), by = oy - 16 - i * 3 + (i % 2);
      if (hh(i, Math.floor(age * 12)) < 0.2) continue;
      if (i % 2) { f.vline(bx, by, 3, C.shadow); } else { f.rect(bx - 1, by, 3, 3, C.shadow); f.px(bx, by + 1, PAL.ink); }
    }
  }
}

// ---- kill-word popups -----------------------------------------------------------

export function drawPopups(f: PixelFrame, run: Run): void {
  for (const p of run.popups) {
    const age = Math.max(0, 1 - p.ttl / p.maxTtl);
    // the last quarter second blinks out instead of fading
    if (p.ttl < 0.25 && f.tick12 % 2 === 0) continue;
    // stepped ease-out rise: it jumps, then hangs
    const stepAge = Math.floor(age * 10) / 10;
    const rise = Math.round((p.big ? 12 : 10) * (1 - (1 - stepAge) * (1 - stepAge)));
    const col = pal(p.color);
    const flash = (p.maxTtl - p.ttl) < 0.09; // first frames flash white
    const x = f.X(p.x), y = f.Y(p.y) - (p.big ? 12 : 6) - rise; // big ones sit clear of the kill word
    // the font has no circled plus: draw the reticle in pixels instead
    const reticle = p.text.startsWith('⊕');
    const text = reticle ? p.text.slice(1).trimStart() : p.text;
    const sc = p.big ? 2 : 1;
    const fg = flash ? PAL.white : p.big ? ramp(col).light : col;
    if (reticle) {
      const half = Math.floor(f.textWidth(text, sc) / 2);
      const rx = x - half - 6 * sc, ry = y + 3 * sc;
      f.circle(rx, ry, 3 * sc + 1, PAL.ink); f.circle(rx, ry, 3 * sc - 1, PAL.ink);
      f.circle(rx, ry, 3 * sc, fg);
      f.rect(rx - 1, ry - 4 * sc - 1, 3, 8 * sc + 3, PAL.ink); f.rect(rx - 4 * sc - 1, ry - 1, 8 * sc + 3, 3, PAL.ink);
      f.vline(rx, ry - 4 * sc, 8 * sc + 1, fg); f.hline(rx - 4 * sc, ry, 8 * sc + 1, fg);
      f.px(rx, ry, PAL.ink);
    }
    if (p.big) f.text(text, x + 1, y + 1, ramp(col).deep, { align: 'center', scale: 2 });
    f.text(text, x, y, fg, { align: 'center', outline: PAL.ink, scale: sc });
  }
}

// ---- screen-space hits ------------------------------------------------------------

/** screen tearing: displace whole framebuffer rows sideways, re-rolled at 12 fps */
let tearTick = -1;
let tears: Array<{ y: number; h: number; off: number }> = [];
export function drawGlitch(f: PixelFrame, ttl: number, rng: Rng): void {
  if (ttl <= 0) return;
  if (f.tick12 !== tearTick) {
    tearTick = f.tick12;
    const bands = 3 + Math.floor(ttl * 4);
    tears = [];
    for (let i = 0; i < bands; i++) {
      tears.push({ y: rng.int(0, Math.max(1, f.h - 8)), h: rng.int(1, 7), off: rng.range(-1, 1) });
    }
  }
  for (const t of tears) {
    const off = Math.round(t.off * 14 * Math.min(1, ttl + 0.2));
    if (off !== 0) f.ctx.drawImage(f.canvas, 0, t.y, f.w, t.h, off, t.y, f.w, t.h);
  }
  // corrupted blocks and a scan-row in the forgetting's colours
  const R = ramp(PAL.red), Mg = ramp(PAL.magenta);
  const n = 2 + Math.floor(ttl * 4);
  for (let i = 0; i < n; i++) {
    const bx = Math.floor(hh(i, f.tick12) * f.w), by = Math.floor(hh(i + 50, f.tick12) * f.h);
    const bw = 4 + Math.floor(hh(i + 9, f.tick12) * 18);
    f.dither(bx, by, bw, 2, i % 2 ? R.base : Mg.shadow, 8);
  }
  if (f.tick12 % 3 === 0) f.dither(0, Math.floor(hh(7, f.tick12) * f.h), f.w, 1, R.light, 6);
}

/** full-screen hits: a dithered white pop, and a red dither frame that swells on the struck side */
export function drawFlashes(f: PixelFrame, white: number, hit: number, dir: number): void {
  if (white > 0) f.dither(0, 0, f.w, f.h, PAL.white, white > 0.05 ? 6 : 3);
  if (hit <= 0) return;
  const R = ramp(PAL.red);
  const q = Math.ceil(Math.min(1, hit / 0.3) * 4) / 4; // quarter steps of strength
  const bands: Array<[string, number]> = [[R.base, 10], [R.shadow, 6], [R.deep, 3]];
  const w = f.w, h = f.h;
  const thick = (struck: boolean) => Math.max(1, Math.round(q * (struck ? 8 : 3)));
  for (let side = 0; side < 4; side++) {
    // 0 left, 1 right, 2 top, 3 bottom
    const struck = (side === 1 && dir > 0) || (side === 0 && dir < 0);
    const t = thick(struck);
    bands.forEach(([col, lvl], k) => {
      const c = struck && k === 0 ? R.light : col;
      const o = k * t;
      const l = Math.round(lvl * (0.5 + q / 2));
      if (side === 0) f.dither(o, 0, t, h, c, l);
      else if (side === 1) f.dither(w - o - t, 0, t, h, c, l);
      else if (side === 2) f.dither(0, o, w, t, c, l);
      else f.dither(0, h - o - t, w, t, c, l);
    });
  }
}

// ---- offscreen threat chevrons ----------------------------------------------------

function chevron(left: boolean, lit: boolean): Sprite {
  return cached(`fx-chev|${left ? 1 : 0}|${lit ? 1 : 0}`, () => {
    const Y = ramp(PAL.yellow);
    const b = new SpriteBuilder(15, 13, left ? 1 : 13, 6);
    // a tag pointing at the screen edge, with a ! punched through it
    const body = lit ? Y.base : Y.shadow;
    for (let r = 0; r < 11; r++) {
      for (let c = Math.abs(r - 5); c < 13; c++) b.set(1 + (left ? c : 12 - c), r + 1, body);
    }
    const bx = left ? 8 : 6;
    b.vrun(bx, 3, 4, PAL.ink).set(bx, 8, PAL.ink);
    b.shade([PAL.ink]);
    b.outline(PAL.ink);
    return b.bake();
  });
}

/** offscreen threats still warn you from the screen edge at their height */
export function drawChevrons(f: PixelFrame, run: Run): void {
  for (const e of run.enemies) {
    if (e.dead || !e.telegraphing) continue;
    const sx = f.X(e.x);
    if (sx >= -6 && sx <= f.w + 6) continue;
    const left = sx < 0;
    const sy = Math.max(30, Math.min(f.h - 40, f.Y(e.y)));
    const nudge = f.tick % 4 < 2 ? 0 : 1;
    const lit = f.tick % 4 < 2;
    const ax = left ? 3 - nudge : f.w - 4 + nudge;
    f.sprite(chevron(left, lit), ax, sy);
    // a second, dimmer chevron behind it: the direction is unmistakable
    if (lit) {
      const Y = ramp(PAL.yellow);
      const cx = left ? ax + 16 : ax - 16;
      for (let k = 0; k < 4; k++) {
        f.px(left ? cx + 3 - k : cx - 3 + k, sy - 3 + k, Y.shadow);
        f.px(left ? cx + 3 - k : cx - 3 + k, sy + 3 - k, Y.shadow);
      }
    }
  }
}
