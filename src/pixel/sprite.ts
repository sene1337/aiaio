// Procedural sprites: every character, enemy, and prop is built in code from
// rectangles and pixel runs on a small grid, then given a hard ink outline,
// key-light and shadow edges, and a baked canvas (plus a mirrored copy). The
// builder also records the silhouette's outermost pixels on each side, so the
// renderer can rim-light a sprite at draw time (the wall's red, from the left).

import { PAL, ramp } from './palette';

export interface Sprite {
  canvas: HTMLCanvasElement;
  flipped: HTMLCanvasElement;
  w: number; h: number;
  /** anchor (usually the feet / bottom center) in sprite pixels */
  ax: number; ay: number;
  /** body pixels facing left / right (x,y pairs), just inside the outline */
  rimL: Int16Array; rimR: Int16Array;
}

export class SpriteBuilder {
  readonly w: number; readonly h: number;
  private px: (string | null)[];
  /** body mask captured before outline() so rims sit inside the ink */
  private body: Uint8Array | null = null;

  constructor(w: number, h: number, public ax = Math.floor(w / 2), public ay = h - 1) {
    this.w = w; this.h = h;
    this.px = new Array(w * h).fill(null);
  }

  get(x: number, y: number): string | null {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.px[y * this.w + x];
  }

  set(x: number, y: number, c: string | null): this {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return this;
    this.px[y * this.w + x] = c;
    return this;
  }

  rect(x: number, y: number, w: number, h: number, c: string | null): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
    return this;
  }

  /** horizontal pixel run */
  run(x: number, y: number, len: number, c: string | null): this { return this.rect(x, y, len, 1, c); }
  /** vertical pixel run */
  vrun(x: number, y: number, len: number, c: string | null): this { return this.rect(x, y, 1, len, c); }

  /** filled disc, pixel-snapped (for round silhouettes) */
  disc(cx: number, cy: number, r: number, c: string | null): this {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy + r * 0.8));
      this.run(cx - half, cy + dy, half * 2 + 1, c);
    }
    return this;
  }

  /** stamp a list of [x, y] points */
  points(pts: number[][], c: string | null): this {
    for (const [x, y] of pts) this.set(x, y, c);
    return this;
  }

  /** mirror the left half onto the right (symmetric creatures) */
  mirrorX(): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < Math.floor(this.w / 2); x++) this.set(this.w - 1 - x, y, this.get(x, y));
    }
    return this;
  }

  /** mirror the whole grid (and the anchor) so lighting can be baked AFTER a facing flip */
  flipX(): this {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < Math.floor(this.w / 2); x++) {
        const a = this.get(x, y), b = this.get(this.w - 1 - x, y);
        this.set(x, y, b); this.set(this.w - 1 - x, y, a);
      }
    }
    this.ax = this.w - 1 - this.ax;
    return this;
  }

  replace(from: string, to: string | null): this {
    for (let i = 0; i < this.px.length; i++) if (this.px[i] === from) this.px[i] = to;
    return this;
  }

  /** recolor every opaque pixel (hurt flash, dead grey) */
  tint(fn: (c: string) => string): this {
    for (let i = 0; i < this.px.length; i++) if (this.px[i]) this.px[i] = fn(this.px[i]!);
    return this;
  }

  /**
   * Key light from the upper right: body pixels exposed to the top or right
   * shift to their ramp's light tone; pixels exposed below or left drop to
   * shadow. `skip` colors (eyes, screens, glints) are left alone.
   */
  shade(skip: string[] = []): this {
    const src = this.px.slice();
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= this.w || y >= this.h ? null : src[y * this.w + x]);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const c = at(x, y);
        if (!c || skip.includes(c)) continue;
        const r = ramp(c);
        if (!at(x, y - 1) || !at(x + 1, y)) this.set(x, y, r.light);
        else if (!at(x, y + 1) || !at(x - 1, y)) this.set(x, y, r.shadow);
      }
    }
    return this;
  }

  /** hard 1px ink outline around the silhouette (diagonals optional) */
  outline(c: string = PAL.ink, diagonal = false): this {
    const src = this.px.slice();
    this.body = new Uint8Array(src.map((v) => (v ? 1 : 0)));
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h && !!src[y * this.w + x];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (solid(x, y)) continue;
        const n = solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1) ||
          (diagonal && (solid(x - 1, y - 1) || solid(x + 1, y - 1) || solid(x - 1, y + 1) || solid(x + 1, y + 1)));
        if (n) this.set(x, y, c);
      }
    }
    return this;
  }

  bake(): Sprite {
    const mk = (flip: boolean) => {
      const cv = document.createElement('canvas');
      cv.width = this.w; cv.height = this.h;
      const ctx = cv.getContext('2d')!;
      for (let y = 0; y < this.h; y++) {
        let x = 0;
        while (x < this.w) {
          const c = this.get(flip ? this.w - 1 - x : x, y);
          if (!c) { x++; continue; }
          let e = x + 1;
          while (e < this.w && this.get(flip ? this.w - 1 - e : e, y) === c) e++;
          ctx.fillStyle = c;
          ctx.fillRect(x, y, e - x, 1);
          x = e;
        }
      }
      return cv;
    };
    const body = this.body ?? new Uint8Array(this.px.map((v) => (v ? 1 : 0)));
    const isBody = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h && body[y * this.w + x] === 1;
    const L: number[] = [], R: number[] = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (!isBody(x, y)) continue;
        if (!isBody(x - 1, y)) L.push(x, y);
        if (!isBody(x + 1, y)) R.push(x, y);
      }
    }
    return {
      canvas: mk(false), flipped: mk(true), w: this.w, h: this.h, ax: this.ax, ay: this.ay,
      rimL: Int16Array.from(L), rimR: Int16Array.from(R),
    };
  }
}

/** memoize built sprites by key: frames are built once, blitted forever */
const cache = new Map<string, Sprite>();
export function cached(key: string, build: () => Sprite): Sprite {
  let s = cache.get(key);
  if (!s) { s = build(); cache.set(key, s); }
  return s;
}
