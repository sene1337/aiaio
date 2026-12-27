// The error bestiary as hi-bit pixel creatures. Each failure class has its
// own silhouette (the shape alone says which error it is), a 4-5 tone ramp of
// its accent color shaded by the warm key light from the upper right, eyes
// with glints, a hard ink outline, and hand-timed loops stepped at 10 fps:
//
//   timeout-blob          a squat amber slime wearing an alarm clock: bells on
//                         top, a dial on its belly whose minute hand ticks round
//   hallucination-ghost   a sheet ghost with a trailing, rippling hem; it
//                         flickers out of phase and tears like a bad frame
//   regression-splitter   a faceted crystal with a glowing zig-zag crack and two
//                         eyes that disagree; it pulls apart when it splits
//   restart-crawler       a shelled bug with a restart arrow on its back,
//                         scuttling on three legs; stunned, it flips over
//   false-positive-sniper a spindly tripod with a scope, a long barrel, and a
//                         green "passed" pennant; it crouches to aim
//   tool-turret           a riveted turret with a turning cog and a barrel that
//                         drops level to fire
//   overflow-emitter      a log column whose lines scroll up and spill over
//                         the lip
//   recovery-sprite       a warm healing orb with a cream cross and leaf wings
//
// Every frame is a separate cached sprite. Telegraphs are quantized: marching
// dashes, stepped rings, a pixel "!" and a closing reticle, no smooth alpha.

import type { Enemy } from '../enemies';
import type { Run } from '../run';
import { PAL, ramp, Ramp } from './palette';
import { SpriteBuilder, cached, Sprite } from './sprite';
import type { PixelFrame } from './frame';
import { glyphMask, GLYPH_W, GLYPH_H, ADVANCE } from './font';

type Kind = Enemy['def']['kind'];
type Pose = 'idle' | 'charge' | 'stun';

// ---- shared shaping and shading ------------------------------------------

/** filled ellipse on the pixel grid (float centers allow even widths) */
function oval(b: SpriteBuilder, cx: number, cy: number, rx: number, ry: number, c: string, y0 = -99, y1 = 99): void {
  for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
    if (y < y0 || y > y1) continue;
    const dy = Math.abs(y - cy) / (ry + 0.5);
    const hw = rx * Math.sqrt(Math.max(0, 1 - dy * dy));
    for (let x = Math.ceil(cx - hw - 0.3); x <= Math.floor(cx + hw + 0.3); x++) b.set(x, y, c);
  }
}

/** a centered horizontal run of half-width hw about a float center */
function span(b: SpriteBuilder, cx: number, y: number, hw: number, c: string): void {
  for (let x = Math.ceil(cx - hw + 0.01); x <= Math.floor(cx + hw - 0.01); x++) b.set(x, y, c);
}

/** Bresenham into the builder (legs, struts) */
function seg(b: SpriteBuilder, x0: number, y0: number, x1: number, y1: number, c: string): void {
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let g = 0; g < 64; g++) {
    b.set(x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

/**
 * Volume shading: every pixel painted `from` is re-toned by where it sits on
 * an ellipse lit from the upper right, in hard bands (light, base, shadow,
 * deep). Bands, not per-pixel noise, so the clusters stay deliberate.
 */
function shadeVol(b: SpriteBuilder, from: string, C: Ramp, cx: number, cy: number, rx: number, ry: number, hi = 0.5, lo = -0.42, deep = -1.05): void {
  for (let y = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++) {
      if (b.get(x, y) !== from) continue;
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      const l = nx * 0.62 - ny * 0.78;
      b.set(x, y, l > hi ? C.light : l < deep ? C.deep : l < lo ? C.shadow : C.base);
    }
  }
}

/** top-most painted row in a column (or the canvas bottom) */
function colTop(b: SpriteBuilder, x: number): number {
  for (let y = 0; y < b.h; y++) if (b.get(x, y)) return y;
  return b.h - 1;
}

/** stamp a small pixel map: '.' is empty, other chars look up `key` */
function stamp(b: SpriteBuilder, x0: number, y0: number, rows: string[], key: Record<string, string | null>): void {
  for (let j = 0; j < rows.length; j++) {
    const r = rows[j];
    for (let i = 0; i < r.length; i++) {
      const ch = r[i];
      if (ch === '.' || !(ch in key)) continue;
      b.set(x0 + i, y0 + j, key[ch]);
    }
  }
}

/** dark eye with a glint (w x h); with `lid`, a sleepy heavy-lidded eye */
function eye(b: SpriteBuilder, x: number, y: number, w: number, h: number, lid?: string): void {
  b.rect(x, y, w, h, PAL.ink);
  if (lid) { b.run(x, y, w, lid); if (h > 1) b.set(x + w - 1, y + 1, PAL.white); }
  else b.set(x + w - 1, y, PAL.white);
}
/** a dazed X */
function xEye(b: SpriteBuilder, x: number, y: number, s: number): void {
  for (let i = 0; i < s; i++) { b.set(x + i, y + i, PAL.ink); b.set(x + s - 1 - i, y + i, PAL.ink); }
}

const DIR8 = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const STEEL = ramp(PAL.steel);
const CREAM = ramp(PAL.ember7);

interface Dims { w: number; h: number; ax: number; ay: number; ground: boolean }
/**
 * Canvas and anchor per creature. Grounded ones are anchored so the body's
 * bottom row sits 4 px below the anchor (e.y is 10 world units above the
 * surface) and the ink outline lands on the terrain's rim line.
 */
function dims(kind: Kind, m: boolean): Dims {
  const g = (w: number, h: number, ax: number): Dims => ({ w, h, ax, ay: h - 6, ground: true });
  const c = (w: number, h: number): Dims => ({ w, h, ax: Math.floor(w / 2), ay: Math.floor(h / 2), ground: false });
  switch (kind) {
    case 'timeout_blob': return m ? g(18, 15, 8) : g(24, 21, 11);
    case 'hallucination_ghost': return m ? c(15, 17) : c(19, 23);
    case 'regression_splitter': return m ? g(18, 18, 8) : g(24, 25, 11);
    case 'restart_crawler': return m ? g(19, 13, 8) : g(26, 17, 11);
    case 'false_positive_sniper': return m ? g(19, 19, 7) : g(26, 26, 10);
    case 'tool_turret': return m ? g(20, 15, 9) : g(27, 21, 12);
    case 'overflow_emitter': return m ? g(15, 21, 7) : g(19, 29, 9);
    case 'recovery_sprite': return m ? c(15, 11) : c(21, 15);
  }
}

function framesOf(kind: Kind, m: boolean): number {
  switch (kind) {
    case 'timeout_blob': return 8;
    case 'hallucination_ghost': return m ? 4 : 5;
    default: return 4;
  }
}

/** per-sprite extras recorded at build time (muzzle is relative to the anchor) */
interface Meta { top: number; muzzle?: [number, number] }
const META = new WeakMap<Sprite, Meta>();

// ---- the creatures ----------------------------------------------------------

function timeoutBlob(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  const bottom = b.h - 2;
  const cx = (b.w - 1) / 2;
  const sq = pose === 'charge' ? 2 : pose === 'stun' ? 1 : [0, 1, 0, -1][frame % 4];
  const bw = (m ? 14 : 20) + sq, bh = (m ? 10 : 14) - sq;
  const top = bottom - bh + 1;
  const cap = 0.78;
  for (let y = top; y <= bottom; y++) {
    const u = 1 - (y - top + 0.85) / (cap * bh);
    let hw = u > 0 ? (bw / 2) * Math.sqrt(1 - u * u) : bw / 2;
    if (y === bottom) hw -= 1;
    span(b, cx, y, hw, C.base);
  }
  shadeVol(b, C.base, C, cx, top + bh * 0.5, bw / 2, bh * 0.62, 0.5, -0.45, -1.0);
  // wet glint on the upper-right shoulder
  const gx = Math.round(cx + bw * 0.2);
  b.run(gx, top + 1, m ? 1 : 2, C.glint).set(gx + (m ? 1 : 2), top + 2, C.glint);

  // alarm bells on the shoulders, rattling while it winds up
  const bw2 = m ? 3 : 4, bh2 = m ? 2 : 3;
  const off = Math.round(bw / 2) - (m ? 3 : 4);
  for (const side of [-1, 1]) {
    let bcx = Math.round(cx + side * off);
    let drop = 0;
    if (pose === 'charge') bcx += (frame % 2 ? 1 : -1) * side;
    if (pose === 'stun' && side < 0) { drop = 1; bcx -= 1; }
    const st = colTop(b, bcx);
    const by = st - 1 - bh2 + drop;
    const bx = bcx - (bw2 >> 1);
    b.run(bx + 1, by, bw2 - 2, STEEL.light);
    b.rect(bx, by + 1, bw2, bh2 - 1, STEEL.base);
    b.set(bx + bw2 - 1, by + 1, STEEL.light).set(bx, by + bh2 - 1, STEEL.shadow);
    b.set(bcx, by + bh2, STEEL.deep);
  }
  // the winding knob, top center
  const kx = Math.round(cx);
  b.run(kx - (m ? 0 : 1), colTop(b, kx) - 1, m ? 1 : 2, STEEL.shadow);

  // the dial on its belly
  const dcx = Math.round(cx) + (m ? 0 : 1), dcy = bottom - (m ? 4 : 5);
  const R = m ? 2 : 3;
  b.disc(dcx, dcy, R + 1, C.deep);
  b.disc(dcx, dcy, R, CREAM.base);
  const isFace = (xx: number, yy: number) => { const c = b.get(xx, yy); return c === CREAM.base || c === CREAM.shadow; };
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const px = dcx + dx, py = dcy + dy;
    if (b.get(px, py) !== CREAM.base) continue;
    if ((dx < 0 && !isFace(px - 1, py)) || (dy > 0 && !isFace(px, py + 1))) b.set(px, py, CREAM.shadow);
  }
  if (!m) for (const [dx, dy] of [[0, -R], [R, 0], [0, R], [-R, 0]]) b.set(dcx + dx, dcy + dy, C.shadow);
  const hand = pose === 'stun' ? 4 : pose === 'charge' ? (frame * 3) % 8 : frame % 8;
  const [hx, hy] = DIR8[hand];
  for (let k = 1; k <= (m ? 1 : 2); k++) b.set(dcx + hx * k, dcy + hy * k, PAL.ink);
  if (!m) b.set(dcx - 1, dcy - 1 + (pose === 'stun' ? 2 : 0), C.deep);
  b.set(dcx, dcy, PAL.ink);

  // eyes above the dial
  const ey = top + 2;
  const ex0 = dcx - (m ? 4 : 5), ex1 = dcx + (m ? 3 : 4);
  if (pose === 'stun') { xEye(b, ex0 - (m ? 0 : 1), ey - 1, m ? 2 : 3); xEye(b, ex1, ey - 1, m ? 2 : 3); }
  else if (pose === 'charge') { eye(b, ex0, ey - 1, 2, m ? 2 : 3); eye(b, ex1, ey - 1, 2, m ? 2 : 3); }
  else if (m) { eye(b, ex0, ey, 1, 2, C.deep); eye(b, ex1 + 1, ey, 1, 2, C.deep); }
  else { eye(b, ex0, ey, 2, 2, C.deep); eye(b, ex1, ey, 2, 2, C.deep); }
}

function ghost(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  const cx = (b.w - 1) / 2;
  const r = m ? 5 : 7;
  const hy = r + 2;                       // head center row
  const bodyEnd = hy + (m ? 4 : 7);       // last solid row before the hem
  oval(b, cx, hy, r, r, C.base, 0, hy);
  for (let y = hy; y <= bodyEnd; y++) span(b, cx, y, r + 0.5 + (y > bodyEnd - (m ? 2 : 3) ? 1 : 0), C.base);
  // the trailing hem: a slanted sawtooth that ripples backward each frame
  const P = m ? 4 : 5;
  const saw = m ? [2, 1, 0, 1] : [3, 2, 1, 0, 1];
  const hw = r + 1.5;
  for (let x = Math.ceil(cx - hw + 0.01); x <= Math.floor(cx + hw - 0.01); x++) {
    const d = pose === 'stun' ? 1 : saw[(((x + frame) % P) + P) % P];
    for (let k = 1; k <= d; k++) b.set(x, bodyEnd + k, C.base);
  }
  shadeVol(b, C.base, C, cx - 1, hy + 2, r + 1, r * 1.5, 0.62, -0.5, -1.3);
  // hem underside: the tips fall into shadow
  for (let x = 0; x < b.w; x++) for (let y = b.h - 1; y > bodyEnd; y--) {
    const c = b.get(x, y);
    if (c && c !== C.deep) { b.set(x, y, x < cx ? C.deep : C.shadow); break; }
  }
  // arms
  const ay = hy + (m ? 2 : 3);
  const L = Math.ceil(cx - hw + 0.01) - 1, Rr = Math.floor(cx + hw - 0.01) + 1;
  if (pose === 'charge') {
    b.set(L, ay - 1, C.shadow).set(L - 1, ay - 2, C.shadow);
    b.set(Rr, ay - 1, C.light).set(Rr + 1, ay - 2, C.light);
  } else if (pose === 'stun') {
    b.set(L, ay + 1, C.shadow).set(Rr, ay + 1, C.base);
  } else {
    b.set(L, ay, C.shadow).set(L, ay + 1, C.deep);
    b.set(Rr, ay, C.light).set(Rr, ay + 1, C.base);
  }
  // head glint
  const gx = Math.round(cx + r * 0.3);
  b.run(gx, hy - r + 1, m ? 1 : 2, C.glint).set(gx + (m ? 1 : 2), hy - r + 2, C.glint);
  // face: hollow eyes, an "oooh" mouth
  const ex = Math.round(cx) - 2, ex2 = Math.round(cx) + (m ? 1 : 2);
  const ey = hy - 1;
  if (pose === 'stun') {
    xEye(b, ex - 1, ey, m ? 2 : 3); xEye(b, ex2, ey, m ? 2 : 3);
    b.run(Math.round(cx) - 1, ey + (m ? 3 : 4), m ? 2 : 3, PAL.ink);
  } else {
    const eh = (m ? 2 : 3) + (pose === 'charge' ? 1 : 0);
    const eyy = ey - (pose === 'charge' ? 1 : 0);
    eye(b, ex, eyy, m ? 1 : 2, eh);
    eye(b, ex2, eyy, m ? 1 : 2, eh);
    const mx = Math.round(cx), my = ey + (m ? 2 : 3) + 1;
    if (pose === 'charge') b.rect(mx - (m ? 0 : 1), my, m ? 1 : 2, m ? 2 : 3, PAL.ink);
    else if (!m) b.rect(mx, my, 1, 2, C.deep);
    else b.set(mx, my, C.deep);
  }
}

function splitter(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  const bottom = b.h - 2;
  const cx = (b.w - 1) / 2;
  const hw = m ? 4 : 6;
  const H = m ? 13 : 19;
  const top = bottom - H + 1;
  const tip = m ? 3 : 5, foot = m ? 2 : 3;
  const TMP = '#010203';
  for (let y = top; y <= bottom; y++) {
    let w = hw;
    const t = y - top;
    if (t < tip) w = 1 + ((hw - 1) * (t + 0.5)) / tip;
    const fb = bottom - y;
    if (fb < foot) w = Math.min(w, hw - (foot - fb));
    span(b, cx, y, w, TMP);
  }
  // facets: shadowed left face, lit right face, bright crown, deep foot
  for (let y = top; y <= bottom; y++) for (let x = 0; x < b.w; x++) {
    if (b.get(x, y) !== TMP) continue;
    const u = (x - cx) / hw, t = y - top, fb = bottom - y;
    let c = u < -0.5 ? C.shadow : u > 0.45 ? C.light : C.base;
    if (t < tip) c = x > cx ? (t === 0 ? C.glint : C.light) : C.base;
    if (fb < foot) c = x > cx + hw * 0.4 ? C.base : fb === 0 ? C.deep : C.shadow;
    b.set(x, y, c);
  }
  // a glint streak down the lit face
  const sx = Math.floor(cx + hw * 0.7);
  b.vrun(sx, top + tip, m ? 2 : 4, C.glint);
  // the crack: a zig-zag fissure with a glow that pulses down it
  const c0 = Math.floor(cx), c1 = Math.ceil(cx);
  const crack: [number, number][] = [];
  for (let y = top + tip - 1; y <= bottom - foot + 1; y++) crack.push([Math.floor((y - top) / 2) % 2 ? c1 : c0, y]);
  const pulse = (frame * (m ? 2 : 3)) % crack.length;
  crack.forEach(([x, y], i) => b.set(x, y, pose === 'charge' ? C.glint : Math.abs(i - pulse) <= (m ? 0 : 1) ? C.glint : PAL.ink));
  // two eyes that disagree about where to look
  const ey = top + tip + (m ? 1 : 2);
  const lx = c0 - (m ? 2 : 3), rx = c1 + 2, ew = m ? 1 : 2;
  if (pose === 'stun') {
    b.run(lx, ey + 1, 2, PAL.ink); b.run(rx, ey + 1, 2, PAL.ink);
  } else {
    b.rect(lx, ey, ew, 2, PAL.ink).set(lx, ey, PAL.white);
    b.rect(rx, ey, ew, 2, PAL.ink).set(rx + ew - 1, ey, PAL.white);
  }
  // pull the halves apart (charge) or knock them askew (stun)
  if (pose === 'charge' || pose === 'stun') {
    const src: (string | null)[] = [];
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) src.push(b.get(x, y));
    b.rect(0, 0, b.w, b.h, null);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const c = src[y * b.w + x];
      if (!c) continue;
      if (pose === 'charge') b.set(x < cx ? x - 1 : x + 1, y, c);
      else b.set(x, x > cx && y < bottom ? y + 1 : y, c);
    }
    if (pose === 'charge') {
      const sy = top + 3 + ((frame * 3) % (H - 6));
      b.set(c0, sy, C.glint).set(c1, sy + 2, C.glint);
    }
  }
  // a loose shard hovering beside it
  const bob = [0, -1, -1, 0][frame % 4];
  const shx = Math.round(cx - hw) - (m ? 4 : 5), shy = top + (m ? 4 : 6) + bob;
  if (m) stamp(b, shx, shy, ['a', 'a', 'b'], { a: C.light, b: C.shadow });
  else stamp(b, shx, shy, ['.a', 'ag', 'ab', 'b.'], { a: C.base, b: C.shadow, g: C.light });
}

const ARROW_FULL = ['....#..', '.#####.', '#...#..', '#......', '#.....#', '.#...#.', '..###..'];
const ARROW_MINI = ['..#..', '####.', '#.#..', '#...#', '.###.'];

function crawler(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  const bottom = b.h - 2;
  const HD = ramp(C.shadow);
  const legH = m ? 2 : 3;
  const sw = m ? 11 : 16;
  const sx0 = 2;
  const scx = sx0 + (sw - 1) / 2;
  const sh = m ? 6 : 9;
  const legs = m ? [sx0 + 2, sx0 + 5, sx0 + 8] : [sx0 + 3, sx0 + 7, sx0 + 11];
  const arrow = m ? ARROW_MINI : ARROW_FULL;
  const aw = arrow[0].length;
  if (pose !== 'stun') {
    const lift = pose === 'charge' ? 1 : 0;
    const belt = bottom - legH;
    oval(b, scx, belt, sw / 2, sh - 1, C.base, 0, belt - 1);
    shadeVol(b, C.base, C, scx, belt - sh * 0.35, sw / 2, sh * 0.8, 0.62, -0.4, -1.1);
    span(b, scx, belt, sw / 2 - 1, C.deep);
    // legs: tripod gait, lifted legs tuck a pixel
    legs.forEach((lx, i) => {
      const ph = (frame + (i % 2) * 2) % 4;
      const off = pose === 'charge' ? (i === 2 ? 1 : 0) : [-1, 0, 1, 0][ph];
      const up = pose !== 'charge' && ph === 1 ? 1 : 0;
      b.vrun(lx, belt + 1, legH - 1 - up, HD.base);
      b.run(lx + off, bottom - up, 2, HD.shadow);
      if (off !== 0) b.set(lx + off, bottom - 1 - up, HD.base);
    });
    // head, raised when it rears to lunge
    const hx = sx0 + sw - 2, hyc = belt - (m ? 2 : 3) - lift * 2;
    oval(b, hx + (m ? 1.5 : 2), hyc, m ? 2 : 2.5, m ? 1.5 : 2, HD.base);
    shadeVol(b, HD.base, HD, hx + 2, hyc - 1, 3, 2.5, 0.45, -0.6, -2);
    const ex = hx + (m ? 2 : 3), ey = hyc - 1;
    if (m) b.set(ex, ey, PAL.white).set(ex + 1, ey, PAL.ink);
    else b.rect(ex, ey, 2, 2, PAL.white).set(ex + 1, ey + 1, PAL.ink).set(ex + 1, ey, PAL.ink);
    // antenna, bobbing
    const at = pose === 'charge' ? 0 : [0, 1, 0, 0][frame % 4];
    const ax = hx + (m ? 1 : 2), ay = hyc - (m ? 2 : 3);
    if (m) b.set(ax, ay, HD.light).set(ax + 1, ay - 1 + at, C.glint);
    else b.set(ax, ay, HD.light).set(ax + 1, ay - 1, HD.light).run(ax + 2, ay - 2 + at, 2, C.glint);
    b.set(hx + (m ? 3 : 4), hyc + 1, HD.deep);
    // the restart arrow on its shell
    const ax0 = Math.round(scx - (aw - 1) / 2), ay0 = belt - sh + (m ? 1 : 2);
    stamp(b, ax0 - 1, ay0 + 1, arrow, { '#': C.shadow });
    stamp(b, ax0, ay0, arrow, { '#': pose === 'charge' && frame % 2 ? C.glint : PAL.white });
  } else {
    // flipped on its back, legs pedalling the air
    const belt = bottom - sh + 2;
    oval(b, scx, belt, sw / 2, sh - 2, C.base, belt + 1, bottom);
    shadeVol(b, C.base, C, scx, belt, sw / 2, sh * 0.7, 0.52, -0.4, -1.1);
    span(b, scx, belt, sw / 2 - 1, C.deep);
    legs.forEach((lx, i) => {
      const kick = (i + frame) % 2;
      b.vrun(lx, belt - legH + 1 + kick, legH - 1 - kick, HD.base);
      b.run(lx + (kick ? 0 : -1), belt - legH + kick, 2, HD.shadow);
    });
    const hx = sx0 + sw - 2;
    oval(b, hx + 1.5, belt + 2, 2, 1.5, HD.base);
    xEye(b, hx + 1, belt + 1, 2);
    stamp(b, Math.round(scx - (aw - 1) / 2), belt + 1, [...arrow].reverse(), { '#': C.light });
  }
}

function sniper(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose, meta: Meta): void {
  const bottom = b.h - 2;
  const mx = m ? 6 : 9;           // mast column (2 wide: mx, mx+1)
  const crouch = pose === 'charge' ? (m ? 1 : 2) : 0;
  const droop = pose === 'stun';
  const legTop = bottom - (m ? 4 : 6) + crouch;
  const splay = (m ? 4 : 6) + (crouch ? 1 : 0);
  // tripod legs (the far one sits back in shadow)
  seg(b, mx, legTop, mx, bottom, C.deep);
  seg(b, mx, legTop, mx - splay, bottom, C.shadow);
  seg(b, mx + 1, legTop, mx + 1 + splay, bottom, C.base);
  b.run(mx - splay - 1, bottom, 2, C.shadow).run(mx + splay + 1, bottom, 2, C.shadow);
  // hub and mast
  b.rect(mx - 1, legTop - 1, 4, 2, C.base).set(mx + 2, legTop - 1, C.light).set(mx - 1, legTop, C.shadow);
  const headBot = legTop - (m ? 3 : 4);
  b.vrun(mx, headBot + 1, legTop - headBot - 2, C.shadow).vrun(mx + 1, headBot + 1, legTop - headBot - 2, C.base);
  // head: a boxy scope housing with a big lens eye
  const hw = m ? 6 : 9, hh = m ? 4 : 5;
  const hx = mx - (m ? 2 : 3), hy = headBot - hh + 1 + (droop ? 1 : 0);
  b.rect(hx, hy, hw, hh, C.base);
  b.run(hx, hy, hw, C.light).vrun(hx, hy, hh, C.shadow).run(hx, hy + hh - 1, hw, C.shadow);
  b.set(hx, hy, null).set(hx + hw - 1, hy, null).set(hx, hy + hh - 1, C.deep);
  b.set(hx + hw - 1, hy + 1, C.light);
  // scope tube on top
  const sy = hy - 1;
  b.run(hx + 1, sy, hw - (m ? 2 : 3), C.shadow);
  if (!m) b.run(hx + 2, sy - 1, hw - 5, C.shadow);
  b.set(hx + hw - (m ? 2 : 3), sy - (m ? 0 : 1), droop ? C.deep : C.glint);
  // lens eye
  const lx = hx + hw - (m ? 3 : 4), ly = hy + 1;
  const RD = ramp(PAL.red);
  if (m) {
    b.rect(lx, ly, 2, 2, PAL.ink);
    b.set(lx + 1, ly, droop ? C.deep : pose === 'charge' ? (frame % 2 ? PAL.white : RD.light) : PAL.white);
  } else {
    b.rect(lx, ly, 3, 3, PAL.ink);
    const lc = droop ? C.deep : pose === 'charge' ? (frame % 2 ? PAL.white : RD.light) : C.glint;
    b.set(lx + 1, ly + 1, lc);
    if (!droop) b.set(lx + 2, ly, PAL.white);
    if (pose === 'charge') b.set(lx + 2, ly + 1, lc).set(lx + 1, ly, lc);
  }
  // barrel: long and level; longer when it aims, drooping when dazed
  const by = hy + hh - (m ? 2 : 3);
  const blen = (m ? 5 : 7) + (pose === 'charge' ? (m ? 1 : 2) : 0);
  const bx0 = hx + hw;
  if (droop) {
    for (let k = 0; k < blen - 1; k++) b.set(bx0 + k, by + (k >> 1), C.shadow);
    meta.muzzle = [bx0 + blen - 2 - b.ax, by + ((blen - 2) >> 1) - b.ay];
  } else {
    b.run(bx0, by, blen, C.light);
    if (!m) b.run(bx0, by + 1, blen - 1, C.shadow);
    const mz = bx0 + blen;
    if (m) b.set(mz, by, C.base);
    else b.rect(mz, by - 1, 2, 3, C.base).run(mz, by - 1, 2, C.light).set(mz, by + 1, C.shadow);
    const tipX = mz + (m ? 1 : 2);
    if (pose === 'charge') b.set(tipX, by, frame % 2 ? PAL.white : C.glint);
    meta.muzzle = [tipX - b.ax, by - b.ay];
  }
  // antenna with a green "passed" flag, check mark and all
  const P = ramp(PAL.mint);
  const ax = hx + 1, aTop = sy - (m ? 3 : 6);
  b.vrun(ax, aTop, sy - aTop, C.shadow);
  b.set(ax, aTop - 1, C.light);
  if (droop) {
    b.vrun(ax - 1, aTop + 1, m ? 2 : 4, P.shadow);
    if (!m) b.vrun(ax - 2, aTop + 2, 2, P.deep);
  } else if (m) {
    const flap = pose === 'charge' ? 0 : frame % 2;
    b.run(ax - 3, aTop, 3, P.base).run(ax - 3 + flap, aTop + 1, 3 - flap, P.shadow);
  } else {
    // 5x4 flag trailing from the pole; the free end waves a pixel
    const flap = pose === 'charge' ? 0 : frame % 2;
    const fx = ax - 5;
    b.rect(fx, aTop, 5, 4, P.base);
    b.run(fx, aTop, 5, P.light).vrun(fx, aTop, 4, P.shadow).run(fx, aTop + 3, 5, P.shadow);
    stamp(b, fx, aTop, ['.....', '...w.', '.w.w.', '..w..'], { w: PAL.white });
    if (flap) { b.set(fx, aTop, null); b.set(fx, aTop + 4, P.shadow); }
  }
}

function turret(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose, meta: Meta): void {
  const bottom = b.h - 2;
  const lean = pose === 'charge' ? 1 : 0;
  // plinth: a riveted trapezoid
  const pw = m ? 12 : 17, ph = m ? 4 : 5;
  const px0 = m ? 3 : 4;
  for (let j = 0; j < ph; j++) {
    const inset = j === 0 ? 1 : 0, last = j === ph - 1 ? 1 : 0;
    b.run(px0 - last + inset, bottom - ph + 1 + j, pw + last * 2 - inset * 2, j === 0 ? C.light : last ? C.deep : C.shadow);
  }
  const rv = bottom - ph + 2;
  for (let k = 0; k < (m ? 3 : 4); k++) {
    const rx = px0 + 2 + k * 4;
    b.set(rx, rv, C.glint).set(rx, rv + 1, C.deep);
  }
  // head: a boxy housing with a visor eye
  const hw = m ? 8 : 11, hh = m ? 5 : 7;
  const hx = px0 + (m ? 2 : 3) + lean, hy = bottom - ph - hh + 1;
  b.rect(hx, hy, hw, hh, C.base);
  b.set(hx, hy, null).set(hx + hw - 1, hy, null);
  shadeVol(b, C.base, C, hx + hw / 2, hy + hh / 2, hw / 2, hh / 2, 0.45, -0.45, -1.3);
  const vx = hx + hw - (m ? 3 : 4), vy = hy + (m ? 2 : 3);
  b.rect(vx, vy, m ? 2 : 3, m ? 1 : 2, PAL.ink);
  if (pose === 'stun') b.set(vx, vy, C.deep);
  else {
    const vc = pose === 'charge' ? (frame % 2 ? PAL.white : ramp(PAL.red).light) : C.glint;
    b.set(vx + (m ? 1 : 2), vy, vc);
    if (!m) b.set(vx + 1, vy, pose === 'charge' ? vc : C.light);
  }
  // status lamp on top
  const lampOn = pose === 'charge' ? frame % 2 === 0 : pose === 'idle' && frame < 2;
  const RD = ramp(PAL.red);
  b.run(hx + (m ? 3 : 5), hy - 1, 2, lampOn ? RD.light : RD.deep);
  // the cog on its flank, turning
  const gx = hx + 1, gy = hy + (m ? 2 : 3);
  const gr = m ? 2 : 3;
  const teeth = m ? 6 : 8;
  const turn = pose === 'idle' ? frame : 0;
  const outer = gr + 1;
  for (let dy = -outer; dy <= outer; dy++) for (let dx = -outer; dx <= outer; dx++) {
    const dd = Math.hypot(dx, dy);
    if (dd > outer + 0.45) continue;
    if (dd > gr + 0.45) {
      // tooth ring: alternate sectors are cut away; the pattern steps a quarter tooth per frame
      const a = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) * teeth * 2 + turn * 0.5;
      if (Math.floor(a) % 2) continue;
    }
    b.set(gx + dx, gy + dy, STEEL.base);
  }
  shadeVol(b, STEEL.base, STEEL, gx, gy, outer, outer, 0.5, -0.45, -1.2);
  if (m) b.set(gx, gy, PAL.ink);
  else { b.rect(gx - 1, gy - 1, 3, 3, STEEL.deep); b.set(gx, gy, PAL.ink); b.set(gx + 1, gy - 1, STEEL.glint); }
  // barrel: raised at rest, dropped level to fire, drooping when dazed
  const pvx = hx + hw - (m ? 2 : 3), pvy = hy + (m ? 0 : 1);
  b.rect(pvx, pvy - 1, m ? 2 : 3, 2, C.shadow);
  let tip: [number, number];
  if (pose === 'charge') {
    const len = m ? 5 : 8;
    b.run(pvx + 1, pvy, len, C.light).run(pvx + 1, pvy + 1, len - 1, C.shadow);
    const mz = pvx + 1 + len;
    b.vrun(mz, pvy - 1, 3, C.base);
    b.set(mz + 1, pvy, frame % 2 ? PAL.white : C.glint);
    tip = [mz + 1, pvy];
  } else if (pose === 'stun') {
    const len = m ? 4 : 6;
    for (let k = 0; k < len; k++) b.set(pvx + 2 + k, pvy + (k >> 1), C.shadow).set(pvx + 2 + k, pvy + (k >> 1) - 1, C.base);
    tip = [pvx + 1 + len, pvy + (len >> 1)];
  } else {
    const steps = m ? 3 : 4;
    for (let k = 0; k < steps; k++) {
      b.run(pvx + 1 + k * 2, pvy - 1 - k, 2, C.light).run(pvx + 1 + k * 2, pvy - k, 2, C.shadow);
    }
    const mz = pvx + 1 + steps * 2;
    b.rect(mz, pvy - steps - 1, 1, 3, C.base).set(mz, pvy - steps - 1, C.light);
    tip = [mz, pvy - steps];
  }
  meta.muzzle = [tip[0] - b.ax, tip[1] - b.ay];
}

function overflow(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  // a column of log lines: a line-number gutter down the left, ragged lines
  // still being written, and the newest ones popping off the top
  const bottom = b.h - 2;
  const Y = ramp(PAL.yellow);
  const stun = pose === 'stun', charge = pose === 'charge';
  const L = m ? 2 : 3;                       // gutter left edge
  const lens = m ? [6, 4, 7, 5] : [9, 6, 10, 7, 8, 5];
  const pitch = 3;
  const face = m ? 2 : 2;
  const grow = [0, 1, 2, 1];
  const topBar = bottom - 2 - (lens.length - 1) * pitch - 1;
  // footing
  b.run(L - 1, bottom, (m ? 9 : 12), C.deep).run(L - 1, bottom - 1, (m ? 9 : 12), C.shadow);
  for (let i = 0; i < (m ? 9 : 12); i += 3) b.set(L - 1 + i, bottom - 1, C.deep);
  // gutter
  b.rect(L, topBar, 2, bottom - 1 - topBar, C.shadow);
  b.vrun(L, topBar, bottom - 1 - topBar, C.deep);
  lens.forEach((len0, k) => {
    const y = bottom - 3 - k * pitch;
    let len = len0;
    if (!stun && k >= lens.length - 2) len += grow[(frame + k) % 4] * (charge ? 2 : 1);
    if (charge && k < lens.length - 2) len += (frame + k) % 2;
    const x0 = L + 2 + (k === face ? 0 : k % 3 === 1 ? 1 : 0);
    const top = stun ? C.shadow : C.light;
    b.run(x0, y, len, top).run(x0, y + 1, len, stun ? C.deep : C.base);
    b.set(x0 + len - 1, y, stun ? C.shadow : C.glint).set(x0 + len - 1, y + 1, stun ? C.deep : C.light);
    // line number tick in the gutter
    b.set(L + 1, y, stun ? C.deep : C.base);
    if (k !== face) {
      const tl = Math.max(1, len - 4 - (k % 2));
      b.run(x0 + 1, y + 1, tl, stun ? C.deep : C.shadow);
      if (!stun && k % 3 === 0 && len > 6) b.run(x0 + len - 3, y, 2, Y.light);
    }
  });
  // the face on the widest line
  const fy = bottom - 3 - face * pitch;
  const ex = L + (m ? 3 : 4);
  if (stun) { xEye(b, ex, fy - 1, 2); xEye(b, ex + (m ? 3 : 4), fy - 1, 2); }
  else {
    const ec = charge ? ramp(PAL.red).light : PAL.white;
    b.rect(ex, fy, 2, 2, PAL.ink).set(ex + 1, fy, ec);
    b.rect(ex + (m ? 3 : 4), fy, 2, 2, PAL.ink).set(ex + (m ? 4 : 5), fy, ec);
  }
  // loose lines popping off the top
  if (!stun) {
    const bars = m ? [[2, 3, 0], [4, 2, 3]] : [[2, 4, 0], [5, 3, 4]];
    const spanH = m ? 5 : 7;
    const rise = charge ? 2 : 1;
    for (const [bx, len, ph] of bars) {
      const dy = (frame * rise * 2 + ph) % spanH;
      const by = topBar - 2 - dy;
      if (by < 1) continue;
      b.run(L + bx + (dy > spanH / 2 ? 1 : 0), by, len, dy < 2 ? C.light : C.glint);
    }
  }
}

function recovery(b: SpriteBuilder, C: Ramp, m: boolean, frame: number, pose: Pose): void {
  const cx = b.w >> 1;
  const cy = (b.h >> 1) + (pose === 'idle' ? [0, 0, 1, 1][frame % 4] : 0);
  const r = m ? 3 : 5;
  b.disc(cx, cy, r, C.base);
  shadeVol(b, C.base, C, cx, cy, r, r, 0.5, -0.45, -1.1);
  // leaf wings flapping
  const flap = pose === 'stun' ? 2 : [0, 1, 2, 1][frame % 4];
  for (const side of [-1, 1]) {
    const wx = cx + side * (r + 1);
    const wy = cy - 1 + (flap - 1);
    if (m) b.set(wx, wy, C.glint).set(wx + side, wy - (flap === 0 ? 1 : 0), C.light);
    else {
      b.set(wx, wy + 1, C.light).set(wx + side, wy, C.glint).set(wx + side * 2, wy - (flap === 0 ? 1 : flap === 2 ? -1 : 0), C.light);
      b.set(wx + side, wy + 1, C.light);
    }
  }
  // warm cream cross and a glint
  const a = m ? 1 : 2;
  b.run(cx - a, cy, a * 2 + 1, CREAM.base).vrun(cx, cy - a, a * 2 + 1, CREAM.base);
  if (!m) b.set(cx - a, cy, CREAM.shadow).set(cx, cy + a, CREAM.shadow).set(cx + a, cy, PAL.white).set(cx, cy - a, PAL.white);
  b.set(cx + r - 2, cy - r + 1, C.glint);
  if (!m) b.set(cx + r - 1, cy - r + 2, C.glint);
}

function buildEnemy(kind: Kind, color: string, m: boolean, frame: number, pose: Pose, variant: string): Sprite {
  const C = ramp(color);
  const d = dims(kind, m);
  const b = new SpriteBuilder(d.w, d.h, d.ax, d.ay);
  const meta: Meta = { top: 0 };
  switch (kind) {
    case 'timeout_blob': timeoutBlob(b, C, m, frame, pose); break;
    case 'hallucination_ghost': ghost(b, C, m, frame, pose); break;
    case 'regression_splitter': splitter(b, C, m, frame, pose); break;
    case 'restart_crawler': crawler(b, C, m, frame, pose); break;
    case 'false_positive_sniper': sniper(b, C, m, frame, pose, meta); break;
    case 'tool_turret': turret(b, C, m, frame, pose, meta); break;
    case 'overflow_emitter': overflow(b, C, m, frame, pose); break;
    case 'recovery_sprite': recovery(b, C, m, frame, pose); break;
  }
  b.outline(PAL.ink);
  if (variant === 'phase') {
    // out of phase: the lower body dithers away, so the world shows through
    const cut = Math.floor(b.h * 0.58);
    for (let y = cut; y < b.h; y++) for (let x = 0; x < b.w; x++) if ((x + y) % 2 === 0) b.set(x, y, null);
  } else if (variant === 'tear') {
    // a torn scanline band: the hallucination's bad frame
    const y0 = Math.floor(b.h * 0.3);
    for (let y = y0; y < y0 + 3; y++) {
      const row: (string | null)[] = [];
      for (let x = 0; x < b.w; x++) row.push(b.get(x, y));
      for (let x = 0; x < b.w; x++) b.set(x, y, x >= 2 ? row[x - 2] : null);
    }
  }
  for (let y = 0; y < b.h && !meta.top; y++) for (let x = 0; x < b.w; x++) if (b.get(x, y)) { meta.top = y; break; }
  const s = b.bake();
  META.set(s, meta);
  return s;
}

function spriteFor(kind: Kind, color: string, m: boolean, frame: number, pose: Pose, variant = ''): Sprite {
  const key = `en2|${kind}|${color}|${m ? 1 : 0}|${frame}|${pose}|${variant}`;
  return cached(key, () => buildEnemy(kind, color, m, frame, pose, variant));
}

/** pixels from the anchor up to the tallest idle frame (the hp bar hangs off this, so it never bobs) */
const heads = new Map<string, number>();
function headroom(kind: Kind, color: string, m: boolean): number {
  const key = kind + color + (m ? 1 : 0);
  let h = heads.get(key);
  if (h === undefined) {
    h = 0;
    for (let i = 0; i < framesOf(kind, m); i++) {
      const s = spriteFor(kind, color, m, i, 'idle');
      h = Math.max(h, s.ay - (META.get(s)?.top ?? 0));
    }
    heads.set(key, h);
  }
  return h;
}

/** stable per-enemy animation phase, so a walking enemy does not stutter */
function phaseOf(e: Enemy): number {
  const h = Math.imul(Math.floor(e.spawnX) | 0, 2654435761) >>> 0;
  return (h >>> 13) & 7;
}

// ---- labels: baked once per string and color ------------------------------

const labels = new Map<string, HTMLCanvasElement>();
function labelCanvas(s: string, color: string): HTMLCanvasElement {
  const key = s + '\u0000' + color;
  let cv = labels.get(key);
  if (cv) return cv;
  const chars = [...s];
  const w = Math.max(1, chars.length * ADVANCE - 1) + 2, h = GLYPH_H + 2;
  cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  const on = new Uint8Array(w * h);
  chars.forEach((ch, i) => {
    if (ch === ' ') return;
    const mk = glyphMask(ch);
    for (let r = 0; r < GLYPH_H; r++) for (let x = 0; x < GLYPH_W; x++) if (mk[r] & (1 << x)) on[(r + 1) * w + 1 + i * ADVANCE + x] = 1;
  });
  ctx.fillStyle = PAL.ink;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (on[y * w + x]) continue;
    let n = false;
    for (let dy = -1; dy <= 1 && !n; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h && on[Y * w + X]) { n = true; break; }
    }
    if (n) ctx.fillRect(x, y, 1, 1);
  }
  ctx.fillStyle = color;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on[y * w + x]) ctx.fillRect(x, y, 1, 1);
  labels.set(key, cv);
  return cv;
}

// ---- drawing ----------------------------------------------------------------

/** label rects placed this frame (reset whenever the frame clock moves) */
const placed: number[][] = [];
let placedAt = -1;

export interface EnemyDrawOpts { stunned: boolean; relevant: boolean; labelled: boolean; facingLeft: boolean }

export function drawEnemy(f: PixelFrame, e: Enemy, o: EnemyDrawOpts): void {
  const x = f.X(e.x), y = f.Y(e.y);
  if (x < -40 || x > f.w + 40) return;
  const kind = e.def.kind, m = e.mini, color = e.def.color;
  const C = ramp(color);
  const d = dims(kind, m);
  const pose: Pose = o.stunned ? 'stun' : e.telegraphing ? 'charge' : 'idle';
  const ph = phaseOf(e);
  const n = pose === 'stun' ? (kind === 'restart_crawler' ? 2 : 1) : pose === 'charge' ? 4 : framesOf(kind, m);
  const frame = (f.tick + ph) % n;
  let variant = '';
  if (kind === 'hallucination_ghost' && pose !== 'stun') {
    // flickers out of phase in hard steps, and tears for a single frame now and then
    const s = Math.abs(Math.sin(e.stateTimer * 1.8));
    if (s < 0.28) variant = 'phase';
    else if ((f.tick + ph * 5) % 29 === 0) variant = 'tear';
  }
  const s = spriteFor(kind, color, m, frame, pose, variant);
  const flip = o.facingLeft;
  // contact shadow on the ground
  if (d.ground) {
    const hw = Math.floor(d.w / 2) - (m ? 2 : 3);
    f.dither(x - hw, y + 5, hw * 2 + 1, 1, PAL.ink, 10);
    f.dither(x - hw + 2, y + 6, hw * 2 - 3, 1, PAL.ink, 6);
  } else if (kind === 'recovery_sprite') {
    // a stepped halo: ambient, so deep tones only
    f.circle(x, y, m ? 6 : 9, C.deep, 2, f.tick12 >> 1);
  }
  if (pose === 'charge' && kind !== 'false_positive_sniper') {
    // charge-up: two stepped rings closing in on the creature
    const Y = ramp(PAL.yellow);
    const p = Math.min(1, e.stateTimer / (kind === 'tool_turret' ? 0.45 : 0.55));
    const cy = y - Math.floor(headroom(kind, color, m) / 2);
    const r0 = (m ? 10 : 14) - Math.floor(p * 4) * 2;
    f.circle(x, cy, r0 + 4, Y.shadow, 2, f.tick12);
    f.circle(x, cy, r0, f.tick % 2 ? Y.light : Y.base, 3, 4096 - f.tick12);
  }
  f.sprite(s, x, y, flip);
  // the relevant-enemy rim, on the side that faces the agent
  if (o.relevant && variant !== 'phase') f.rim(s, x, y, flip, flip ? 'left' : 'right', C.glint);
  if (kind === 'recovery_sprite') {
    const rr = m ? 6 : 9;
    for (let k = 0; k < 2; k++) {
      const a = f.tick12 * 0.45 + k * Math.PI;
      f.px(x + Math.round(Math.cos(a) * rr), y + Math.round(Math.sin(a) * rr * 0.6), (f.tick12 + k) % 3 ? C.light : C.glint);
    }
  }
  const top = y - headroom(kind, color, m);
  const barTop = top - 4;
  if (!e.def.friendly) {
    const frac = Math.max(0, Math.min(1, e.hp / (e.mini ? Math.ceil(e.def.hp / 2) : e.def.hp)));
    const bw = m ? 10 : 14, bx = x - Math.floor(bw / 2);
    f.rect(bx - 1, barTop, bw + 2, 3, PAL.ink);
    f.rect(bx, barTop + 1, bw, 1, C.deep);
    f.rect(bx, barTop + 1, Math.ceil(bw * frac), 1, frac < 0.34 ? C.glint : C.light);
  }
  let stackTop = e.def.friendly ? top - 2 : barTop;
  if (o.labelled) {
    // a pack of the same error shares one name tag: labels never pile up
    if (placedAt !== f.t) { placedAt = f.t; placed.length = 0; }
    const lc = labelCanvas(e.def.name + (e.mini ? '·mini' : ''), C.light);
    const lx = x - Math.floor(lc.width / 2), ly = stackTop - lc.height;
    if (!placed.some((r) => lx < r[2] && lx + lc.width > r[0] && ly < r[3] && ly + lc.height > r[1])) {
      f.ctx.drawImage(lc, lx, ly);
      placed.push([lx, ly, lx + lc.width, ly + lc.height]);
      stackTop -= lc.height;
    }
  }
  if (o.stunned) {
    // dizzy stars circling the head, plus the "reading the ping" tag
    const Y = ramp(PAL.yellow);
    const rx = Math.floor(d.w / 2) - 1;
    for (let k = 0; k < 3; k++) {
      const a = f.tick12 * 0.5 + k * 2.094;
      const sx = x + Math.round(Math.cos(a) * rx), sy = top + 1 + Math.round(Math.sin(a) * 2);
      const front = Math.sin(a) > 0;
      f.px(sx, sy, front ? Y.glint : Y.shadow);
      if (front) { f.px(sx - 1, sy, Y.base); f.px(sx + 1, sy, Y.base); f.px(sx, sy - 1, Y.base); f.px(sx, sy + 1, Y.base); }
    }
    const tag = labelCanvas('?!', Y.light);
    f.ctx.drawImage(tag, x - Math.floor(tag.width / 2), stackTop - tag.height - (f.tick % 4 < 2 ? 0 : 1));
  }
}

/** a big pixel "!" (3-wide bar and dot) with an ink outline, bouncing on the beat */
function bang(f: PixelFrame, x: number, bottomY: number, t: number): void {
  const Y = ramp(PAL.yellow);
  const lift = t % 4 < 2 ? 0 : 1;
  const x0 = x - 1, y0 = bottomY - 9 - lift;
  f.rect(x0 - 1, y0 - 1, 5, 12, PAL.ink);
  f.rect(x0, y0, 3, 6, Y.base);
  f.rect(x0 + 1, y0, 2, 5, Y.glint);
  f.px(x0 + 1, y0 + 5, Y.light);
  f.rect(x0, y0 + 6, 3, 1, PAL.ink);
  f.rect(x0, y0 + 7, 3, 3, Y.base);
  f.rect(x0 + 1, y0 + 7, 2, 2, Y.glint);
}

/** attack telegraphs: snipers show a marching aim line and a reticle; others stepped rings and a big ! */
export function drawTelegraphs(f: PixelFrame, run: Run): void {
  placed.length = 0; // the enemy pass is over: next frame's labels start fresh
  for (const e of run.enemies) {
    if (e.dead || !e.telegraphing || e.stunnedUntil > run.time) continue;
    const x = f.X(e.x), y = f.Y(e.y);
    const kind = e.def.kind, m = e.mini, color = e.def.color;
    const hr = headroom(kind, color, m);
    const top = y - hr;
    if (kind === 'false_positive_sniper') {
      const flip = run.avatar.x < e.x;
      const s = spriteFor(kind, color, m, (f.tick + phaseOf(e)) % 4, 'charge');
      const mz = META.get(s)?.muzzle ?? [0, -4];
      const R = ramp(PAL.red);
      const p = Math.min(1, e.stateTimer / 0.85);
      const sx = x + (flip ? -mz[0] : mz[0]), sy = y + mz[1];
      const tx = f.X(e.aimX), ty = f.Y(e.aimY);
      // marching dashes toward the mark over a deep-red underline
      f.line(sx, sy + 1, tx, ty + 1, R.deep, 2, 4096 - f.tick12);
      f.line(sx, sy, tx, ty, f.tick12 % 2 ? R.light : R.base, 2, 4096 - f.tick12);
      // reticle: corner brackets that close in over the charge, a blinking pip
      const g = 2 + Math.round((1 - p) * 3) * 2;
      const rc = f.tick12 % 4 < 2 ? R.glint : R.light;
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cxp = tx + dx * g, cyp = ty + dy * g;
        f.px(cxp, cyp, rc); f.px(cxp - dx, cyp, rc); f.px(cxp, cyp - dy, rc);
      }
      if (f.tick12 % 2 === 0) f.px(tx, ty, R.glint);
    }
    // (charge-up rings are drawn under the creature in drawEnemy, so the hp bar stays crisp)
    bang(f, x, top - 16, f.tick); // above the hp bar and the label
  }
}
