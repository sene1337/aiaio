// The agent: a walking terminal window with a >_ face, built from rects and
// pixel runs. This sprite is the style anchor for everything else (see
// docs/art/PIXEL-ART-BIBLE.md): mint body on a violet-shadowed ramp, warm
// key light from the upper right, a hard ink outline, and a red rim that the
// wall of forgetting throws on its left side as it closes in.

import type { Run } from '../run';
import { PAL, ramp, mix } from './palette';
import { SpriteBuilder, cached, Sprite } from './sprite';
import type { PixelFrame } from './frame';

const M = ramp(PAL.mint);
const SCREEN = '#06120d';
const SCAN = '#0b1d16';
const KEY_RIM = mix(M.light, PAL.ember6, 0.55);
const BULB_BY_MODEL = [PAL.amber, PAL.sky, PAL.violet, PAL.magenta, PAL.cyan];

export type AvatarPose = 'stand' | 'stand1' | 'walk0' | 'walk1' | 'walk2' | 'walk3' | 'jump' | 'fall' | 'work0' | 'work1' | 'dead';

interface Look { pose: AvatarPose; blink: boolean; typing: number; headsDown: boolean; model: number; hurt: boolean; left?: boolean }

function build(l: Look): Sprite {
  const b = new SpriteBuilder(22, 21, 11, 20);
  const dead = l.pose === 'dead';
  // pose → leg offsets (front foot, back foot), body lift, tuck
  let lf = 0, rf = 0, lift = 0, tuck = 0, lfUp = 0, rfUp = 0;
  if (l.pose === 'walk0') { lf = -1; rf = 2; rfUp = 0; lfUp = 1; }
  else if (l.pose === 'walk1') { lift = 1; lf = 0; rf = 1; }
  else if (l.pose === 'walk2') { lf = 2; rf = -1; rfUp = 1; }
  else if (l.pose === 'walk3') { lift = 1; lf = 1; rf = 0; }
  else if (l.pose === 'stand1') { lift = 1; }
  else if (l.pose === 'jump') { tuck = 2; lf = 1; rf = 1; }
  else if (l.pose === 'fall') { tuck = 0; lf = -1; rf = 1; }
  else if (l.pose === 'work1') { lift = 1; }
  const oy = 1 - lift; // body top row offset: lifting raises the body a pixel

  // antenna: stalk off the top-right corner, a warm bulb that shows the model
  const bulb = BULB_BY_MODEL[Math.max(0, Math.min(BULB_BY_MODEL.length - 1, l.model - 1))];
  const B = ramp(bulb);
  b.set(16, oy + 4, M.shadow).set(16, oy + 3, M.shadow).set(17, oy + 2, M.shadow);
  b.rect(17, oy + 0, 2, 2, B.base).set(18, oy + 0, B.glint);

  // body: 16x12 terminal window
  const bx = 3, by = oy + 5;
  b.rect(bx, by, 16, 12, M.base);
  // title bar with traffic-light dots
  b.run(bx, by + 1, 16, l.headsDown ? ramp(PAL.red).shadow : M.base);
  b.set(bx + 2, by + 1, PAL.red).set(bx + 4, by + 1, PAL.amber).set(bx + 6, by + 1, M.light);
  b.run(bx + 1, by + 2, 14, M.shadow);
  // screen with scanlines and a corner glare
  b.rect(bx + 2, by + 3, 12, 7, SCREEN);
  for (let r = by + 4; r < by + 10; r += 2) b.run(bx + 2, r, 12, SCAN);
  b.set(bx + 12, by + 3, '#1f3d2f').set(bx + 13, by + 3, '#2c5a44').set(bx + 13, by + 4, '#1f3d2f');
  // chin bezel
  b.run(bx + 1, by + 11, 14, M.shadow);

  // the face: a prompt
  const fx = bx + 4, fy = by + 4;
  if (dead) {
    for (const cx of [fx, fx + 6]) b.points([[cx - 1, fy], [cx + 1, fy], [cx, fy + 1], [cx - 1, fy + 2], [cx + 1, fy + 2]], '#8a8494');
    b.run(fx + 2, fy + 4, 3, '#8a8494');
  } else {
    b.points([[fx, fy], [fx + 1, fy + 1], [fx + 2, fy + 2], [fx + 1, fy + 3], [fx, fy + 4]], M.glint);
    if (l.pose === 'work0' || l.pose === 'work1') {
      // typing: a block cursor hopping along the line
      b.rect(fx + 4 + (l.typing % 4) * 2, fy + 3, 2, 2, M.glint);
    } else if (l.blink) {
      b.run(fx + 4, fy + 4, 3, M.glint);
    }
  }

  // legs: stubby, two pixels wide, feet toe-forward (sprite faces right)
  const legTop = by + 12;
  const legLen = Math.max(1, 3 - tuck + lift);
  const leg = (x: number, off: number, up: number) => {
    b.rect(x + off, legTop, 2, legLen - up, M.shadow);
    b.run(x + off, legTop + legLen - up, 3, M.deep);
  };
  leg(bx + 3, lf, lfUp);
  leg(bx + 10, rf, rfUp);

  // face left by mirroring the drawing, THEN light it: the key light stays
  // upper-right whichever way the agent faces
  if (l.left) b.flipX();
  b.shade([SCREEN, SCAN, M.glint, B.glint, PAL.red, PAL.amber, '#1f3d2f', '#2c5a44', '#8a8494']);
  if (dead) b.tint((c) => (c === '#8a8494' ? c : mix(c, '#4d4658', 0.82)));
  if (l.hurt) b.tint((c) => (c === SCREEN || c === SCAN ? c : mix(c, PAL.white, 0.7)));
  b.outline(PAL.ink);
  return b.bake();
}

export function avatarSprite(l: Look): Sprite {
  const key = `av|${l.pose}|${l.blink ? 1 : 0}|${l.typing % 4}|${l.headsDown ? 1 : 0}|${l.model}|${l.hurt ? 1 : 0}|${l.left ? 1 : 0}`;
  return cached(key, () => build(l));
}

export interface AvatarFx {
  /** seconds left on the hit flash */
  hurt: number;
  /** seconds left on the muzzle flash */
  muzzle: number;
  /** 0..1 how close the wall of forgetting is (drives the red rim) */
  wallRim: number;
}

export function drawAvatar(f: PixelFrame, run: Run, fx: AvatarFx): void {
  const a = run.avatar;
  const dead = a.hp <= 0;
  const x = f.X(a.x), y = f.Y(a.y);
  const left = a.facing === -1;
  let pose: AvatarPose;
  if (dead) pose = 'dead';
  else if (run.working) pose = f.tick % 4 < 2 ? 'work0' : 'work1';
  else if (!a.onGround) pose = a.vy < 0 ? 'jump' : 'fall';
  else if (Math.abs(a.vx) > 5) pose = (['walk0', 'walk1', 'walk2', 'walk3'] as const)[Math.floor(Math.abs(a.x) / 9) % 4];
  else pose = f.tick % 24 < 12 ? 'stand' : 'stand1'; // a slow breath

  // contact shadow: a dithered pool under the feet when grounded
  if (a.onGround) {
    f.dither(x - 7, y + 1, 15, 1, PAL.ink, 10);
    f.dither(x - 5, y + 2, 11, 1, PAL.ink, 6);
  }
  // shield: a stepped pixel ring with sparks orbiting at 12 fps
  if (a.shield > 0 && !dead) {
    const S = ramp(PAL.sky);
    f.circle(x, y - 10, 15, S.base, 3, f.tick12);
    for (let k = 0; k < 3; k++) {
      const ang = (f.tick12 * 0.35) + k * 2.094;
      f.px(x + Math.round(Math.cos(ang) * 15), y - 10 + Math.round(Math.sin(ang) * 15), S.glint);
    }
  }

  const s = avatarSprite({
    pose, blink: f.tick % 10 < 5, typing: f.tick, headsDown: a.headsDown && !dead,
    model: a.model, hurt: fx.hurt > 0.18 && !dead, left,
  });
  f.sprite(s, x, y);
  // warm key-light rim on the side facing the horizon
  if (!dead) f.rim(s, x, y, false, 'right', KEY_RIM);
  // the wall's red rim on the side that faces it (always the left)
  if (fx.wallRim > 0.05 && !dead) {
    const R = ramp(PAL.red);
    const col = fx.wallRim > 0.66 ? R.light : fx.wallRim > 0.33 ? R.base : R.shadow;
    f.rim(s, x, y, false, 'left', col);
  }
  // muzzle flash: three stepped frames at the barrel side
  if (fx.muzzle > 0 && !dead) {
    const mx = x + a.facing * 13, my = y - 10;
    const Y = ramp(PAL.yellow);
    const fr = fx.muzzle > 0.06 ? 0 : fx.muzzle > 0.03 ? 1 : 2;
    f.px(mx, my, Y.glint);
    if (fr <= 1) { f.px(mx + a.facing, my, Y.light); f.px(mx, my - 1, Y.base); f.px(mx, my + 1, Y.base); }
    if (fr === 0) { f.px(mx + a.facing * 2, my, Y.base); f.px(mx + a.facing, my - 1, Y.shadow); f.px(mx + a.facing, my + 1, Y.shadow); }
  }
  // heads-down tag under the feet: the space above belongs to station labels
  if (a.headsDown && !dead && f.tick % 10 < 7) f.text('heads-down', x, y + 4, PAL.red, { align: 'center', outline: PAL.ink });
}
