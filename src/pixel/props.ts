// World props as pixel sprites: task-station kiosks, update crates, the
// Task-tool permission terminal, the exit gate, spectral session memories,
// and subagents on their token tethers.
//
// Every prop is a cached procedural sprite (rects and runs, ink outline, the
// warm key light from shade()), animated by swapping whole frames on the
// 10 fps clock. Labels sit on hard-edged plates so real task text stays
// readable over the thought-filled sky.

import type { Run, Moment } from '../run';
import { garble } from '../context';
import { Rng } from '../rng';
import { PAL, ramp, Ramp } from './palette';
import { SpriteBuilder, cached, Sprite } from './sprite';
import type { PixelFrame } from './frame';

/** stable cosmetic hash in [0, 1) */
function hh(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// the CRT family shares one screen tone with the avatar
const SCREEN = '#06120d';
const SCAN = '#0b1d16';
const GLARE = ['#2c5a44', '#3f7a5c'];
const STEEL = ramp(PAL.steel);
const IRON = ramp(STEEL.shadow); // stands, feet, housings: violet iron
const PLATE = PAL.void0;

/** a text plate: ink fill, a 1px border in the state tone, text on top */
function plate(f: PixelFrame, text: string, cx: number, top: number, fg: string, border: string): void {
  const w = f.textWidth(text) + 6;
  const x = cx - Math.floor(w / 2);
  f.rect(x - 1, top - 1, w + 2, 13, PAL.ink);
  f.rect(x, top, w, 11, PLATE);
  f.hline(x + 1, top, w - 2, border);
  f.hline(x + 1, top + 10, w - 2, border);
  f.vline(x, top + 1, 9, border);
  f.vline(x + w - 1, top + 1, 9, border);
  f.text(text, x + 3, top + 2, fg);
}

/** a changing garble that steps a few times a second, not every frame */
function slowGarble(text: string, tick: number, amt: number): string {
  return garble(text, new Rng(`${text}|${Math.floor(tick / 3)}`), amt);
}

// ---- task station: a CRT kiosk on a stand -----------------------------------

type StationState = 'idle' | 'active' | 'done' | 'forgotten';

const ST_W = 23, ST_H = 29;

/** F = the shell, S = the screen's light */
function stationTones(state: StationState): { F: Ramp; S: Ramp } {
  if (state === 'active') return { F: ramp(PAL.mint), S: ramp(PAL.mint) };
  if (state === 'forgotten') return { F: ramp(PAL.rock6), S: ramp(PAL.red) };
  if (state === 'done') return { F: ramp(STEEL.shadow), S: ramp(PAL.mint) };
  return { F: STEEL, S: ramp(PAL.sky) };
}

function stationSprite(state: StationState, frame: number): Sprite {
  return cached(`st2|${state}|${frame}`, () => {
    const b = new SpriteBuilder(ST_W, ST_H, 11, ST_H - 1);
    const { F, S } = stationTones(state);
    // content colours are skipped by shade(); never S.base (it can equal the shell)
    const keep: string[] = [SCREEN, SCAN, ...GLARE, IRON.deep, F.light, F.shadow, F.deep, S.glint, S.light, S.shadow, S.deep, PAL.ink];

    // foot: a stepped plinth, then the neck
    b.run(7, 25, 9, IRON.base).run(5, 26, 13, IRON.base).rect(4, 27, 15, 2, IRON.base);
    b.rect(9, 20, 5, 5, IRON.shadow).vrun(12, 20, 5, IRON.base);
    // the power cable, looping out of the back to the foot
    b.vrun(15, 21, 2, IRON.deep).set(16, 23, IRON.deep).vrun(17, 24, 2, IRON.deep);

    // the monitor shell, corners knocked off
    b.rect(0, 4, ST_W, 17, F.base);
    b.set(0, 4, null).set(ST_W - 1, 4, null).set(0, 20, null).set(ST_W - 1, 20, null);
    for (let x = 14; x <= 19; x += 2) b.set(x, 5, F.shadow); // vents
    // screen recess and glass with scanlines
    b.rect(3, 7, 17, 11, F.deep);
    b.rect(4, 8, 15, 9, SCREEN);
    // the bezel's lit lower lip and the shaded brow over the glass
    b.run(3, 18, 17, F.light).run(3, 6, 17, F.shadow);
    for (let r = 9; r < 17; r += 2) b.run(4, r, 15, SCAN);
    // chin: badge and status LED
    b.run(4, 19, 5, F.shadow);
    const ledOn = state === 'active' || state === 'done' || frame % 2 === 0;
    b.set(18, 19, ledOn ? S.glint : S.deep);

    // antenna beacon, only on work still to do
    if (state === 'idle' || state === 'active') {
      b.vrun(3, 1, 3, IRON.deep);
      const on = frame % 2 === 0;
      b.rect(2, 0, 2, 2, on ? S.light : S.shadow);
      if (on) b.set(3, 0, S.glint);
    }

    // screen content, 15x9 at (4, 8)
    const X0 = 4, Y0 = 8;
    if (state === 'idle') {
      // a waiting prompt: dim header, >, blinking block cursor
      b.run(X0 + 1, Y0, 6, S.shadow);
      b.points([[X0 + 1, Y0 + 2], [X0 + 2, Y0 + 3], [X0 + 3, Y0 + 4], [X0 + 2, Y0 + 5], [X0 + 1, Y0 + 6]], S.light);
      if (frame % 2 === 0) b.rect(X0 + 6, Y0 + 5, 3, 2, S.glint);
    } else if (state === 'active') {
      // scrolling work: log lines climb one row per frame, newest brightest
      for (let r = 0; r < 9; r++) {
        const line = r + frame;
        if (line % 2 === 1) continue;
        const k = Math.floor(line / 2);
        const age = 8 - r;
        const col = age < 2 ? S.glint : age < 5 ? S.light : S.shadow;
        let x = X0 + 1;
        const words = 1 + Math.floor(hh(k, 3) * 3);
        for (let w = 0; w < words && x < X0 + 14; w++) {
          const len = 1 + Math.floor(hh(k, w + 7) * 4);
          b.run(x, Y0 + r, Math.min(len, X0 + 14 - x), col);
          x += len + 1;
        }
      }
      if (frame % 2 === 0) b.rect(X0 + 12, Y0 + 7, 2, 2, S.glint);
    } else if (state === 'done') {
      // a calm check mark on a dimmed screen
      b.points([[X0 + 3, Y0 + 4], [X0 + 4, Y0 + 5], [X0 + 5, Y0 + 6], [X0 + 6, Y0 + 5], [X0 + 7, Y0 + 4], [X0 + 8, Y0 + 3], [X0 + 9, Y0 + 2], [X0 + 10, Y0 + 1]], S.shadow);
      b.points([[X0 + 3, Y0 + 3], [X0 + 4, Y0 + 4], [X0 + 5, Y0 + 5], [X0 + 6, Y0 + 4], [X0 + 7, Y0 + 3], [X0 + 8, Y0 + 2], [X0 + 9, Y0 + 1], [X0 + 10, Y0]], S.light);
    } else {
      // forgotten: corrupted static, a rolling tear, a crack through the glass
      for (let r = 0; r < 9; r++) for (let c = 0; c < 15; c++) {
        const n = hh(c + frame * 31, r + frame * 17);
        if (n < 0.32) b.set(X0 + c, Y0 + r, n < 0.07 ? S.light : n < 0.17 ? S.shadow : S.deep);
      }
      b.run(X0, Y0 + (frame * 3) % 9, 15, S.light);
      b.points([[X0 + 9, Y0], [X0 + 9, Y0 + 1], [X0 + 8, Y0 + 2], [X0 + 8, Y0 + 3], [X0 + 7, Y0 + 4], [X0 + 8, Y0 + 5], [X0 + 7, Y0 + 6]], PAL.ink);
    }
    // corner glare
    b.set(X0 + 13, Y0, GLARE[0]).set(X0 + 14, Y0, GLARE[1]).set(X0 + 14, Y0 + 1, GLARE[0]);

    b.shade(keep);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawStation(f: PixelFrame, run: Run, s: { x: number; y: number; taskIndex: number }): void {
  const t = run.queue.tasks[s.taskIndex];
  const x = f.X(s.x), y = f.Y(run.terrain.surfaceAt(s.x));
  if (x < -90 || x > f.w + 90) return;
  const active = !!run.nearStation && run.nearStation.taskIndex === s.taskIndex;
  const pt = run.permTerminal;
  // props can stand 110 units apart: when the permission terminal is the closer
  // of the two, this station keeps quiet so the two label stacks never collide
  const yields = !active && !!pt && !pt.claimed && Math.abs(pt.x - s.x) < 150 &&
    Math.abs(pt.x - run.avatar.x) < Math.abs(s.x - run.avatar.x);
  // likewise between two close stations: the nearer one gets the plate
  const dMe = Math.abs(s.x - run.avatar.x);
  const crowded = !active && run.stations.some((o) => o !== s && Math.abs(o.x - s.x) < 200 && Math.abs(o.x - run.avatar.x) < dMe);
  const relevant = !yields && (active || (dMe < 260 && !crowded));
  const state: StationState = t.done ? 'done' : t.forgotten ? 'forgotten' : active ? 'active' : 'idle';
  const frame = state === 'active' ? Math.floor(f.tick / 2) % 8
    : state === 'forgotten' ? f.tick % 4
      : state === 'idle' ? (f.tick % 10 < 5 ? 0 : 1) : 0;
  const { S } = stationTones(state);
  // contact shadow, and a pool of screen light on the ground while it is live
  f.dither(x - 9, y + 1, 19, 1, PAL.ink, 10);
  if (state === 'active') {
    f.dither(x - 14, y - 1, 29, 1, S.shadow, 6, 0, 0);
    f.dither(x - 10, y, 21, 1, S.base, 4, 0, 0);
  }
  f.sprite(stationSprite(state, frame), x, y);
  if (!relevant) return;

  // the objective reads first: prompt, name plate, progress cells, kiosk
  const top = y - ST_H - 1;
  const label = (t.forgotten && !t.done ? slowGarble(t.name, f.tick, 0.4) : t.name).slice(0, 26);
  const fg = t.done ? STEEL.base : t.forgotten ? ramp(PAL.red).light : active ? ramp(PAL.mint).glint : PAL.white;
  const border = t.done ? STEEL.deep : t.forgotten ? ramp(PAL.red).shadow : active ? ramp(PAL.mint).base : ramp(PAL.sky).shadow;
  let cursor = top;
  if (!t.done && !t.forgotten) {
    // progress: one cell per work unit; the next one pulses while you work
    const n = t.workUnits, cw = 5, total = n * cw - 1;
    const bx = x - Math.floor(total / 2), by = top - 5;
    const M = ramp(PAL.mint);
    for (let i = 0; i < n; i++) {
      const filled = i < t.progress;
      const next = i === t.progress && active && run.working && f.tick % 4 < 2;
      const cx = bx + i * cw;
      f.rect(cx - 1, by - 1, 6, 6, PAL.ink);
      f.rect(cx, by, 4, 4, filled ? M.base : next ? M.shadow : IRON.shadow);
      if (filled) { f.hline(cx, by, 4, M.light); f.px(cx + 3, by, M.glint); f.hline(cx, by + 3, 4, M.shadow); }
      else f.hline(cx, by + 3, 4, IRON.deep);
    }
    cursor = by - 2;
  }
  plate(f, label, x, cursor - 12, fg, border);
  if (active && !t.done && !t.forgotten && f.tick % 10 < 7) {
    f.text('[hold W to work]', x, cursor - 24, ramp(PAL.mint).light, { align: 'center', outline: PAL.ink });
  }
}

// ---- crates -----------------------------------------------------------------

/** glint frames: a diagonal flash crosses the face once every 2.4 s */
const GLINT_FRAMES = 6, GLINT_PERIOD = 24;

function crateSprite(kind: 'patch' | 'model', used: boolean, glint: number): Sprite {
  return cached(`cr2|${kind}|${used ? 1 : 0}|${glint}`, () => {
    if (used) {
      // the husk: a flattened open crate, lid askew, dim and cold
      const b = new SpriteBuilder(18, 9, 9, 8);
      const H = ramp(PAL.void6);
      b.rect(1, 4, 16, 5, H.base);
      b.run(2, 5, 14, H.shadow).run(2, 7, 14, H.shadow);
      b.run(3, 6, 12, H.deep);
      b.set(4, 4, null).set(9, 4, null);
      // the pried lid, leaning on the left
      b.points([[0, 3], [1, 2], [2, 2], [3, 1], [4, 1], [5, 0]], H.light);
      b.shade([H.deep]);
      b.outline(PAL.ink);
      return b.bake();
    }
    const b = new SpriteBuilder(16, 15, 8, 14);
    const C = ramp(kind === 'model' ? PAL.sky : PAL.amber);
    const G = ramp(PAL.cyan);
    const keep: string[] = [PAL.white, PAL.void1, STEEL.glint, C.deep, G.glint, G.base, G.light, G.shadow];
    // body and lid lip
    b.rect(1, 3, 14, 12, C.base);
    b.rect(0, 1, 16, 2, C.light);
    b.run(0, 3, 16, C.shadow);
    // corner posts
    b.rect(1, 4, 2, 11, C.shadow).rect(13, 4, 2, 11, C.shadow);
    if (kind === 'patch') {
      b.vrun(6, 4, 11, C.shadow).vrun(10, 4, 11, C.shadow); // plank seams
    } else {
      for (let r = 6; r < 13; r += 2) b.run(4, r, 2, C.deep); // a server case's vent grille
    }
    // steel bands with rivets
    for (const r of [5, 12]) {
      b.run(1, r, 14, STEEL.base);
      b.set(2, r, STEEL.glint).set(13, r, STEEL.glint);
    }
    // the emblem on a dark inset
    b.rect(5, 6, 6, 6, PAL.void1);
    if (kind === 'patch') {
      // an update arrow
      b.points([[8, 6], [7, 7], [8, 7], [9, 7], [6, 8], [8, 8], [10, 8], [8, 9], [8, 10]], PAL.white);
    } else {
      // a faceted model gem
      b.points([[7, 7], [8, 7], [9, 7]], G.glint);
      b.points([[6, 8], [10, 8]], G.base).points([[7, 8], [9, 8]], G.light).set(8, 8, PAL.white);
      b.points([[7, 9], [9, 9]], G.shadow).set(8, 9, G.base).set(8, 10, G.shadow);
    }
    // the travelling glint: a two-pixel diagonal sweeping left to right
    if (glint < GLINT_FRAMES) {
      const gx = glint * 3 - 1;
      for (let k = 0; k < 14; k++) {
        const px = gx + Math.floor(k / 2), py = 14 - k;
        for (const dx of [0, 1]) {
          const c = b.get(px + dx, py);
          if (c && c !== PAL.void1 && c !== PAL.white) b.set(px + dx, py, dx ? C.glint : PAL.white);
        }
      }
      keep.push(C.glint);
    }
    b.shade(keep);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawCrate(f: PixelFrame, run: Run, cr: { x: number; y: number; used: boolean; kind: 'patch' | 'model' }): void {
  const x = f.X(cr.x), y = f.Y(run.terrain.surfaceAt(cr.x));
  if (x < -70 || x > f.w + 70) return;
  if (cr.used) { f.sprite(crateSprite(cr.kind, true, 0), x, y); return; }
  // hover: a stepped bob, the ground shadow tightening as it rises
  const lift = 2 + [0, 1, 2, 1][Math.floor(f.tick / 4) % 4];
  const tight = lift > 3 ? 1 : 0;
  f.dither(x - 7 + tight, y, 15 - tight * 2, 1, PAL.ink, 12);
  f.dither(x - 5 + tight, y + 1, 11 - tight * 2, 1, PAL.ink, 6);
  const g = (f.tick + Math.floor(hh(Math.round(cr.x), 5) * GLINT_PERIOD)) % GLINT_PERIOD;
  f.sprite(crateSprite(cr.kind, false, g < GLINT_FRAMES ? g : GLINT_FRAMES), x, y - lift);
  const C = ramp(cr.kind === 'model' ? PAL.sky : PAL.amber);
  // a sparkle that winks at the lid corners
  const sk = f.tick % 16;
  if (sk < 3) {
    const sx = x + (sk === 1 ? 9 : -9), sy = y - lift - 14 + (sk === 1 ? 3 : 0);
    f.px(sx, sy, C.glint);
    if (sk !== 2) { f.px(sx - 1, sy, C.base); f.px(sx + 1, sy, C.base); f.px(sx, sy - 1, C.base); f.px(sx, sy + 1, C.base); }
  }
  const top = y - 20;
  if (run.nearCrate === cr) {
    f.text(cr.kind === 'model' ? '[U: upgrade the model]' : '[U to install update]', x, top - 22, PAL.white, { align: 'center', outline: PAL.ink });
  }
  if (cr.kind === 'model' && f.tick % 10 < 8) f.text('new model!', x, top - 11, C.light, { align: 'center', outline: PAL.ink });
}

// ---- the Task-tool permission terminal ---------------------------------------

const PT_W = 39, PT_H = 27;
const PT_SCREEN = { x: 3, y: 5, w: 33, h: 11 };

function permSprite(near: boolean, frame: number): Sprite {
  return cached(`perm2|${near ? 1 : 0}|${frame}`, () => {
    const b = new SpriteBuilder(PT_W, PT_H, 19, PT_H - 1);
    const V = ramp(PAL.violet);
    const K = near ? ramp(PAL.mint) : V;
    const keep: string[] = [PAL.void1, PAL.void2, PAL.red, PAL.amber, PAL.mint, V.deep, V.shadow, K.glint, K.light];
    // legs, brace, feet
    b.rect(8, 19, 3, 7, IRON.base).rect(28, 19, 3, 7, IRON.base);
    b.run(11, 22, 17, IRON.shadow);
    b.run(6, 26, 7, IRON.base).run(26, 26, 7, IRON.base);
    // the housing, corners knocked off
    b.rect(0, 0, PT_W, 19, V.base);
    b.set(0, 0, null).set(PT_W - 1, 0, null).set(0, 18, null).set(PT_W - 1, 18, null);
    // title bar: three dots like every window in this world, a ✳ on the right
    b.run(1, 3, PT_W - 2, V.shadow);
    b.set(3, 1, PAL.red).set(5, 1, PAL.amber).set(7, 1, PAL.mint);
    b.points([[34, 0], [33, 1], [35, 1], [34, 2]], K.light).set(34, 1, K.glint);
    // the screen: recess, glass, scanlines
    const s = PT_SCREEN;
    b.rect(s.x - 1, s.y - 1, s.w + 2, s.h + 2, V.deep);
    b.rect(s.x, s.y, s.w, s.h, PAL.void1);
    for (let r = s.y + 1; r < s.y + s.h; r += 2) b.run(s.x, r, s.w, PAL.void2);
    // keycaps under the screen: y lit, n dark
    b.run(13, 17, 5, frame === 0 ? K.glint : K.light).run(21, 17, 5, V.shadow);
    b.shade(keep);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawPermTerminal(f: PixelFrame, run: Run): void {
  const pt = run.permTerminal;
  if (!pt || pt.claimed) return;
  const x = f.X(pt.x), y = f.Y(run.terrain.surfaceAt(pt.x));
  if (x < -80 || x > f.w + 80) return;
  const near = run.nearPermTerminal;
  const pulse = f.tick % 10 < 6 ? 0 : 1;
  f.dither(x - 14, y + 1, 29, 1, PAL.ink, 10);
  const sp = permSprite(near, pulse);
  f.sprite(sp, x, y);
  // the prompt on the glass: [y/n], the y selected in inverse video, pulsing
  const tx = x - sp.ax + PT_SCREEN.x + 2, ty = y - sp.ay + PT_SCREEN.y + 2;
  const M = ramp(PAL.mint);
  f.text('[ /n]', tx, ty, M.shadow);
  f.rect(tx + 5, ty - 1, 7, 9, pulse === 0 ? M.base : M.shadow);
  f.text('y', tx + 6, ty, PAL.ink);
  if (f.tick % 10 < 5) f.rect(tx + 31, ty, 2, 7, near ? M.glint : M.shadow);
  // the question, stacked clear of the sprite (unless a nearby station is the
  // closer objective: then the station's plate speaks and this one keeps quiet)
  const ax = run.avatar.x;
  const nearer = run.stations.some((s) => Math.abs(s.x - pt.x) < 150 && Math.abs(s.x - ax) < Math.abs(pt.x - ax) &&
    Math.abs(s.x - ax) < 260);
  if (nearer && !near) return;
  const top = y - sp.ay - 1;
  f.text('Task tool?', x, top - 10, PAL.white, { align: 'center', outline: PAL.ink });
  if (near) {
    if (f.tick % 10 < 8) f.text('[U: grant permission]', x, top - 21, M.glint, { align: 'center', outline: PAL.ink });
  } else {
    f.text('✳ subagent permission', x, top - 21, ramp(PAL.violet).light, { align: 'center', outline: PAL.ink });
  }
}

// ---- the exit gate -------------------------------------------------------------

const EX_W = 34, EX_H = 48;
const EX_CX = 16.5, EX_CY = 17;

function inArch(x: number, y: number, r: number, half: number): boolean {
  const dx = x - EX_CX;
  if (y >= EX_CY) return Math.abs(dx) <= half;
  return dx * dx + (y - EX_CY) * (y - EX_CY) <= r * r;
}

function exitSprite(frame: number): Sprite {
  return cached(`exit2|${frame}`, () => {
    const b = new SpriteBuilder(EX_W, EX_H, 17, EX_H - 1);
    const M = ramp(PAL.mint);
    const ST = ramp(IRON.light);
    const light = [M.deep, M.shadow, M.base, M.light, M.glint];
    for (let y = 0; y < EX_H; y++) {
      for (let x = 0; x < EX_W; x++) {
        if (!inArch(x, y, 17.4, 16.5)) continue;
        if (inArch(x, y, 10.4, 9.5)) {
          // the doorway: light banded by distance from the centre line,
          // dithered one pixel deep at each seam
          const dx = Math.abs(x - EX_CX);
          const d = y >= EX_CY ? dx : Math.hypot(dx, (y - EX_CY) * 0.8);
          const odd = (x + y) % 2 === 0;
          const e = d - (odd ? 0.5 : 0);
          b.set(x, y, e < 2 ? M.glint : e < 4.2 ? M.light : e < 6.5 ? M.base : e < 8.2 ? M.shadow : M.deep);
        } else {
          // stone: coursed blocks on the jambs, voussoirs around the arch
          let c = ST.base;
          if (y >= EX_CY) {
            const course = Math.floor((y - EX_CY) / 5);
            if ((y - EX_CY) % 5 === 4) c = ST.shadow;
            else if ((x + (course % 2 ? 3 : 0)) % 7 === 0) c = ST.shadow;
          } else {
            const seg = (xx: number, yy: number) => Math.floor((Math.atan2(yy - EX_CY, xx - EX_CX) + Math.PI) / (Math.PI / 7));
            if (seg(x, y) !== seg(x + 1, y) || seg(x, y) !== seg(x, y + 1)) c = ST.shadow;
          }
          b.set(x, y, c);
        }
      }
    }
    // mint light catching the inner faces of the stone (from a snapshot)
    const lit: number[][] = [];
    for (let y = 0; y < EX_H; y++) for (let x = 0; x < EX_W; x++) {
      const c = b.get(x, y);
      if (!c || light.includes(c)) continue;
      if ([b.get(x - 1, y), b.get(x + 1, y), b.get(x, y + 1)].some((n) => n === M.deep)) lit.push([x, y]);
    }
    b.points(lit, M.shadow);
    // keystone with the exit code's glow
    b.rect(14, 0, 6, 6, ST.light);
    b.rect(15, 1, 4, 4, IRON.deep);
    b.rect(16, 2, 2, 2, M.glint);
    // threshold slab, lit from within
    b.rect(0, EX_H - 2, EX_W, 2, ST.light);
    b.run(7, EX_H - 2, 20, M.light);
    // scan rows rising through the doorway: the process leaving
    for (const off of [0, 11]) {
      const ry = EX_H - 3 - ((frame + off) % 22) * 2;
      for (let x = 0; x < EX_W; x++) {
        const c = b.get(x, ry);
        if (c === M.base || c === M.shadow) b.set(x, ry, M.light);
        else if (c === M.light) b.set(x, ry, M.glint);
      }
    }
    b.shade([...light, IRON.deep, ST.light, PAL.white]);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawExit(f: PixelFrame, run: Run): void {
  const wx = run.terrain.width - 46;
  const x = f.X(wx), y = f.Y(run.terrain.surfaceAt(wx));
  if (x < -90 || x > f.w + 90) return;
  const M = ramp(PAL.mint);
  const top = y - EX_H;
  // a beacon climbing out of the gate: the destination, visible from afar
  if (top > 4) {
    f.dither(x - 4, 0, 8, top + 4, M.deep, f.tick % 20 < 10 ? 3 : 4, 0, 0);
    f.dither(x - 1, 0, 2, top + 4, M.shadow, 6, 0, 0);
  }
  // a halo hugging the arch in two dithered steps (light, not fog): the
  // arch's own silhouette grown by 3 and by 8 pixels
  const oy = y - (EX_H - 1);
  for (const [grow, lvl] of [[8, 3], [3, 6]] as const) {
    for (let ys = -grow; ys < EX_H - 1; ys++) {
      const dy = ys - EX_CY, R = 17.4 + grow;
      const half = ys >= EX_CY ? 16.5 + grow : Math.sqrt(Math.max(0, R * R - dy * dy));
      if (half < 1) continue;
      const l = Math.round(x - 0.5 - half), r = Math.round(x - 0.5 + half);
      f.dither(l, oy + ys, r - l + 1, 1, M.deep, lvl, 0, 0);
    }
  }
  // light spilling out onto the ground in dithered steps
  f.dither(x - 32, y - 1, 64, 1, M.shadow, 6, 0, 0);
  f.dither(x - 24, y, 48, 1, M.base, 6, 0, 0);
  f.dither(x - 16, y + 1, 32, 1, M.shadow, 5, 0, 0);
  f.dither(x - 10, y + 2, 20, 1, M.deep, 4, 0, 0);
  f.sprite(exitSprite(Math.floor(f.tick12 / 2) % 22), x, y);
  // motes rising through and above the doorway at 12 fps
  for (let k = 0; k < 10; k++) {
    const life = 30;
    const age = (f.tick12 + k * 7) % life;
    const gen = Math.floor((f.tick12 + k * 7) / life);
    const col = Math.floor(hh(k, gen) * 17) - 8;
    const drift = age > 16 ? (hh(gen, k) < 0.5 ? -1 : 1) * Math.floor((age - 16) / 5) : 0;
    const my = y - 3 - age * 2;
    f.px(x + col + drift, my, age < 10 ? M.glint : age < 20 ? M.light : M.base);
  }
  const bob = f.tick % 10 < 5 ? 0 : 1;
  const label = '→ process exit 0';
  const w = f.textWidth(label);
  const lx = Math.max(3, Math.min(x - Math.floor(w / 2), f.w - w - 3));
  f.text(label, lx, top - 13 - bob, M.glint, { outline: PAL.ink });
}

// ---- spectral session memories ----------------------------------------------

function momentGem(kind: string, bright: number): Sprite {
  return cached(`gem|${kind}|${bright}`, () => {
    const C = ramp(kind === 'win' ? PAL.mint : kind === 'frustration' ? PAL.red : PAL.sky);
    const b = new SpriteBuilder(9, 9, 4, 8);
    const hi = bright === 2 ? C.glint : bright === 1 ? C.light : C.shadow;
    const mid = bright === 2 ? C.light : bright === 1 ? C.base : C.deep;
    const lo = bright === 0 ? C.deep : C.shadow;
    // a faceted diamond: lit upper-right, violet underside
    b.set(4, 1, hi);
    b.run(3, 2, 1, mid).run(4, 2, 2, hi);
    b.run(2, 3, 2, mid).set(4, 3, bright === 2 ? PAL.white : hi).run(5, 3, 2, hi);
    b.run(1, 4, 3, lo).run(4, 4, 4, mid);
    b.run(2, 5, 2, lo).run(4, 5, 3, lo);
    b.run(3, 6, 1, lo).run(4, 6, 2, C.deep);
    b.set(4, 7, C.deep);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawMoments(f: PixelFrame, run: Run, dt: number): void {
  for (const m of run.moments) {
    const x = f.X(m.x);
    if (x < -360 || x > f.w + 360) continue;
    const y = f.Y(run.terrain.surfaceAt(m.x));
    const dist = Math.abs(m.x - run.avatar.x);
    const C = ramp(m.kind === 'win' ? PAL.mint : m.kind === 'frustration' ? PAL.red : PAL.sky);
    // the anchor: a memory crystal that bobs in two steps
    const bob = m.seen ? 0 : (f.tick % 10 < 5 ? 0 : 1);
    f.sprite(momentGem(m.kind, m.seen ? 0 : dist < 220 ? 2 : 1), x, y - 5 - bob);

    // lucidity is one-way, seen memories dissolve (quarter steps, not a smooth fade)
    const mm = m as Moment & { _lucid?: number; _fade?: number };
    if (!(dist < 620 || (mm._fade ?? 0) > 0)) continue;
    const reveal = Math.max(0, Math.min(1, (620 - dist) / 380));
    const target = Math.max(0, Math.min(1, (240 - dist) / 160));
    mm._lucid = Math.max(mm._lucid ?? 0, target);
    mm._fade = (m.seen || run.avatar.x > m.x + 60) ? Math.max(0, (mm._fade ?? 1) - dt * 0.5) : 1;
    const lucid = mm._lucid, fade = mm._fade ?? 1;
    if (fade <= 0 || reveal <= 0.02) continue;
    const text = [...m.text.slice(0, 64)];
    const n = Math.ceil(text.length * Math.max(reveal, lucid));
    const camX = (f.w / 2 - f.ox) * 2;
    const cx = x - Math.floor(((m.x - camX) * 0.18) / 2);
    const by = y - 62 - (f.tick % 20 < 10 ? 0 : 1);
    const x0 = cx - Math.floor((n * 6 - 1) / 2);
    // the glass clears left to right: the first cells read true, and the
    // unread tail still shows as the far side's mirror image in the deep tone
    // (each character appears exactly once, lucid or mirrored)
    const lucidN = Math.round(n * lucid);
    const prev = f.alpha(Math.max(0.25, 0.75 * reveal * fade));
    for (let p = lucidN; p < n; p++) {
      const ch = text[lucidN + (n - 1 - p)];
      if (ch === ' ' || hh(p, 77) > fade * 1.3) continue;
      f.text(ch, x0 + p * 6, by, (p + f.tick) % 11 === 0 ? C.shadow : C.deep, { mirror: true });
    }
    f.ctx.globalAlpha = prev;
    if (lucidN > 0) {
      // lucid text: crisp and ink-shadowed; once passed it dissolves glyph by glyph
      const prevL = f.alpha(fade > 0.5 ? 1 : 0.75);
      const col = lucid > 0.7 ? C.light : C.base;
      for (let p = 0; p < lucidN; p++) {
        const ch = text[p];
        if (ch === ' ' || hh(p, 31) > fade * 1.25) continue;
        f.text(ch, x0 + p * 6, by, col, { shadow: PAL.ink });
      }
      f.ctx.globalAlpha = prevL;
    }
    // the typing head, where the memory is still arriving
    if (n < text.length && fade >= 1 && f.tick % 6 < 3) f.rect(x0 + n * 6, by, 2, 7, lucidN >= n ? C.light : C.shadow);
  }
}

// ---- subagents on their tethers ---------------------------------------------

function subSprite(corrupted: boolean, frame: number): Sprite {
  return cached(`sub2|${corrupted ? 1 : 0}|${frame}`, () => {
    const C = ramp(corrupted ? PAL.red : PAL.mint);
    const b = new SpriteBuilder(14, 13, 7, 6);
    const keep: string[] = [SCREEN, SCAN, C.glint, C.light, C.shadow, PAL.amber, PAL.yellow, PAL.red, IRON.base];
    // shell and title bar
    b.rect(0, 0, 14, 10, C.base);
    b.set(0, 0, null).set(13, 0, null);
    b.run(1, 2, 12, C.shadow);
    b.set(2, 1, PAL.red).set(4, 1, PAL.amber);
    // screen
    b.rect(2, 3, 10, 5, SCREEN);
    b.run(2, 4, 10, SCAN).run(2, 6, 10, SCAN);
    if (corrupted) {
      // a glitching x face, and rows that tear sideways
      b.points([[4, 3], [6, 3], [5, 4], [4, 5], [6, 5]], C.glint);
      b.points([[8, 5], [9, 5], [10, 5]], C.light);
      if (frame % 2 === 1) {
        for (let x = 13; x > 0; x--) b.set(x, 4, b.get(x - 1, 4));
        b.set(0, 4, C.base);
      }
      if (frame === 2) b.run(2, 6, 10, C.light);
    } else {
      // the spinner: a bright dot with a two-pixel tail orbiting a tiny ring
      const ring = [[5, 3], [6, 3], [7, 4], [7, 5], [6, 6], [5, 6], [4, 5], [4, 4]];
      ring.forEach(([rx, ry], i) => {
        const d = (i - frame * 2 + 16) % 8;
        b.set(rx, ry, d === 0 ? C.glint : d === 7 ? C.light : d === 6 ? C.shadow : SCREEN);
      });
      b.run(9, 6, 2, C.light);
    }
    // hover jets under the chassis
    b.run(3, 10, 2, IRON.base).run(9, 10, 2, IRON.base);
    if (!corrupted || frame !== 3) {
      const fl = frame % 2 === 0 ? [PAL.yellow, PAL.amber] : [PAL.amber, PAL.red];
      b.run(3, 11, 2, fl[0]).run(9, 11, 2, fl[0]);
      b.set(frame % 2 ? 3 : 4, 12, fl[1]).set(frame % 2 ? 10 : 9, 12, fl[1]);
    }
    b.shade(keep);
    b.outline(PAL.ink);
    return b.bake();
  });
}

export function drawSubagents(f: PixelFrame, run: Run): void {
  const ax = f.X(run.avatar.x), ay = f.Y(run.avatar.y) - 12;
  for (const sa of run.subagents) {
    const x = f.X(sa.x), y = f.Y(sa.y);
    const C = ramp(sa.corrupted ? PAL.red : PAL.mint);
    if (sa.corrupted) {
      // severed: a broken tether stub that twitches under the sub
      const jx = (f.tick12 % 3) - 1;
      f.line(x, y + 7, x + jx + (ax > x ? 5 : -5), y + 15, C.shadow, 1, f.tick12);
    } else {
      // the token tether: a slack cable from your back, dashes marching out,
      // token packets riding it to the sub
      const bx = ax - run.avatar.facing * 9, by = ay + 2;
      const tx = x, ty = y + 7;
      const sag = 4 + Math.floor(Math.hypot(tx - bx, ty - by) / 8);
      const pts: number[][] = [];
      for (let i = 0; i <= 8; i++) {
        const u = i / 8;
        pts.push([Math.round(bx + (tx - bx) * u), Math.round(by + (ty - by) * u + sag * 4 * u * (1 - u))]);
      }
      let run0 = 0;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        f.line(x0, y0, x1, y1, C.shadow, 2, run0 - f.tick12);
        run0 += Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      }
      for (let k = 0; k < 2; k++) {
        const u = ((f.tick12 + k * 12) % 24) / 24;
        const i = Math.min(7, Math.floor(u * 8)), v = u * 8 - i;
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const px = Math.round(x0 + (x1 - x0) * v), py = Math.round(y0 + (y1 - y0) * v);
        f.px(px, py, C.glint); f.px(px + 1, py, C.light);
      }
    }
    const frame = sa.corrupted ? f.tick12 % 4 : f.tick % 4;
    const jit = sa.corrupted && f.tick12 % 5 === 0 ? 1 : 0;
    f.sprite(subSprite(sa.corrupted, frame), x + jit, y);
    const label = sa.corrupted ? slowGarble(sa.label, f.tick, 0.4) : sa.label;
    f.text(label, x, y - 17 - sa.slot * 9, C.light, { align: 'center', outline: PAL.ink });
  }
}
