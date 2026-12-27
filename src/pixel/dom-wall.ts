// The wall of forgetting, painted for the DOM: the title-screen veil and the
// full-screen wall wipe share this painter, in the same visual language as
// the in-game wall (src/pixel/world.ts drawWall): a solid void mass, a
// dithered half-light band, a grinding magenta/red edge with hot glints,
// static that reshuffles at 10 fps, corrupted glyph debris, and tendrils
// reaching ahead. No gradients: hard bands, Bayer dither, whole pixels.

import { PAL, ramp } from './palette';
import { glyphCanvas } from './font';
import { dither, hash2 } from './dom-kit';

const R = ramp(PAL.red);
const Mg = ramp(PAL.magenta);
const BONE = '#5a4e5e';
// only glyphs the pixel font draws by hand (no thresholded fallbacks)
const RUNES = ['▓', '▒', '░', '×', '☓', '#', '?', '0', '1', '¿', '/', '\\', '%'];

export interface WallOpts {
  /** 10 fps animation clock */
  tick: number;
  /** base edge column (canvas px) before the per-row grind */
  edge: number;
  /** large-scale swell of the front, in px (the wipe bulges; the veil barely) */
  swell?: number;
  /** rune field density inside the mass, 0..1 */
  runes?: number;
  /** vertical phase so the pattern does not restart when a canvas resizes */
  seed?: number;
}

/** the per-row edge position: jagged grind plus a slow swell */
export function wallEdge(o: WallOpts, y: number): number {
  const t = o.tick;
  const grind = (hash2((y >> 1) + (o.seed ?? 0), t >> 1) - 0.5) * 6 + Math.sin(y * 0.18 + t * 0.5) * 2;
  const swell = o.swell ? Math.sin(y * 0.031 + t * 0.21) * o.swell + Math.sin(y * 0.087 - t * 0.13) * o.swell * 0.45 : 0;
  return Math.round(o.edge + grind + swell);
}

/** paint the wall into a transparent canvas of w x h */
export function paintWall(ctx: CanvasRenderingContext2D, w: number, h: number, o: WallOpts): void {
  const t = o.tick;
  ctx.clearRect(0, 0, w, h);
  const edges = new Int16Array(h);
  for (let y = 0; y < h; y++) edges[y] = wallEdge(o, y);

  // the mass: solid void right up to the edge, with the wall's heat banked
  // inside it in hard dithered steps (a quarter, a half, then hot) instead
  // of a glow. Rows are drawn as runs, not pixels.
  for (let y = 0; y < h; y++) {
    const ex = edges[y];
    if (ex <= 0) continue;
    ctx.fillStyle = PAL.void0; ctx.fillRect(0, y, Math.min(w, ex), 1);
    const heat = 1 + ((hash2(y >> 2, (t >> 2) + 5) * 3) | 0); // the band breathes per 4-row block
    dither(ctx, ex - 22 - heat * 2, y, 10, 1, Mg.deep, 3);
    dither(ctx, ex - 12 - heat, y, 7 + heat, 1, R.deep, 8);
    dither(ctx, ex - 5, y, 5, 1, R.shadow, 6);
    dither(ctx, ex - 2, y, 2, 1, R.base, 8);
  }

  // shredded memory: torn scanline runs inside the mass, reshuffling slowly
  for (let y = 0; y < h; y++) {
    const ex = edges[y] - 12;
    if (ex <= 4) continue;
    const k = hash2(y + 7, t >> 2);
    if (k < 0.1) {
      const len = 4 + Math.floor(hash2(y, (t >> 2) + 3) * 22);
      const x = Math.floor(hash2(y + 1, t >> 2) * Math.max(1, ex - len));
      ctx.fillStyle = k < 0.03 ? Mg.deep : R.deep;
      ctx.fillRect(x, y, Math.min(len, ex - x), 1);
    }
  }

  // the rune field: glyph slots on a loose grid, each cycling at 2.5 fps
  const density = o.runes ?? 0.35;
  if (density > 0) {
    for (let gy = 1; gy < h - 8; gy += 11) {
      const row = Math.floor(gy / 11);
      const ex = Math.min(...[edges[gy], edges[Math.min(h - 1, gy + 7)]]) - 16;
      for (let gx = 2 + (row % 2) * 4; gx < ex; gx += 9) {
        const col = Math.floor(gx / 9);
        if (hash2(col * 31 + row, 1 + (o.seed ?? 0)) > density) continue;
        const ch = RUNES[Math.floor(hash2(col + row * 17, (t >> 2) + col) * RUNES.length)];
        const hot = hash2(col * 7 + row, t >> 1) < 0.08;
        ctx.drawImage(glyphCanvas(ch, hot ? R.shadow : R.deep), gx, gy);
      }
    }
  }

  // the grinding edge: magenta core, red outer, a hot glint pixel
  for (let y = 0; y < h; y++) {
    const ex = edges[y];
    if (ex < -2 || ex > w + 2) continue;
    ctx.fillStyle = Mg.shadow; ctx.fillRect(ex - 1, y, 1, 1);
    ctx.fillStyle = Mg.base; ctx.fillRect(ex, y, 1, 1);
    ctx.fillStyle = (y + t) % 5 === 0 ? Mg.glint : R.base; ctx.fillRect(ex + 1, y, 1, 1);
    if ((y + t) % 3 === 0) { ctx.fillStyle = R.shadow; ctx.fillRect(ex + 2, y, 1, 1); }
    if (edges[y] - (y > 0 ? edges[y - 1] : edges[y]) >= 2) {
      // a step outward: the tooth's top catches the key light
      ctx.fillStyle = R.light; ctx.fillRect(ex + 1, y, 1, 1);
    }
  }

  // static inside the zone: red and bone pixels that reshuffle at 10 fps
  const n = Math.max(20, Math.floor(h * 0.35));
  for (let i = 0; i < n; i++) {
    const y = Math.floor(hash2(i, t) * h);
    const x = edges[y] - 2 - Math.floor(hash2(t, i) * 60);
    if (x < 0 || x >= w) continue;
    ctx.fillStyle = hash2(i, t + 1) < 0.7 ? R.shadow : BONE;
    ctx.fillRect(x, y, 1, 1);
  }

  // corrupted glyph debris drifting just behind the edge
  const debris = Math.max(4, Math.floor(h / 36));
  for (let i = 0; i < debris; i++) {
    const y = Math.floor(((i + 0.5) / debris) * h + Math.sin(t * 0.2 + i) * 6);
    if (y < 0 || y >= h - 8) continue;
    const x = edges[y] - 9 - Math.floor(hash2(i, t >> 2) * 22);
    if (x < 0) continue;
    ctx.drawImage(glyphCanvas(RUNES[(i + (t >> 1)) % RUNES.length], i % 2 ? R.base : Mg.shadow), x, y);
  }

  // tendrils reaching ahead of the wall
  const tendrils = Math.max(3, Math.floor(h / 55));
  for (let i = 0; i < tendrils; i++) {
    const y = Math.floor(((i + 0.5) / tendrils) * h + Math.sin(t * 0.13 + i * 1.7) * 10);
    if (y < 1 || y >= h - 2) continue;
    const reach = 4 + Math.floor(hash2(i, t >> 2) * 14);
    for (let d = 0; d < reach; d += 2) {
      ctx.fillStyle = d < reach / 2 ? R.base : R.shadow;
      ctx.fillRect(edges[y] + 2 + d, y + Math.round(Math.sin((d + t) * 0.6) * 1.5), 1, 1);
    }
  }
}
