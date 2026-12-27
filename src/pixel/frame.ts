// The pixel framebuffer. The whole game world is drawn into a small canvas at
// a virtual resolution (about 330 rows), then scaled up to the screen by a
// whole number with smoothing off. Every coordinate is an integer, every edge
// is a hard pixel, and nothing is anti-aliased. Gradients are replaced by
// ordered-dither patterns; fades are quantized to quarter steps.

import { glyphCanvas, ADVANCE, GLYPH_H, textWidth } from './font';
import type { Sprite } from './sprite';

/** world units per framebuffer pixel. Sprites are authored at this density. */
export const WORLD_PER_PX = 2;

// 4x4 Bayer matrix: level n/16 lights the cells whose threshold is below n
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export interface TextOpts {
  align?: 'left' | 'center' | 'right';
  scale?: number;
  /** 1px hard outline in this color (8-neighbour) */
  outline?: string;
  /** 1px drop shadow down-right in this color */
  shadow?: string;
  /** draw mirrored (seen from the far side of the glass) */
  mirror?: boolean;
}

export class PixelFrame {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  /** framebuffer size in pixels, and the whole-number screen scale */
  w = 0; h = 0; scale = 2;
  /** world-to-frame offset, in frame pixels */
  ox = 0; oy = 0;
  /** seconds, plus quantized animation clocks for the pixel feel */
  t = 0;
  /** 10 fps frame counter: subtle loops step on this */
  tick = 0;
  /** 12 fps frame counter: particles and effects step on this */
  tick12 = 0;
  private patterns = new Map<string, CanvasPattern>();

  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
  }

  /** size the framebuffer for a CSS viewport; true when it changed */
  resize(cssW: number, cssH: number): boolean {
    const scale = Math.max(2, Math.round(cssH / 330));
    const w = Math.ceil(cssW / scale), h = Math.ceil(cssH / scale);
    if (w === this.w && h === this.h && scale === this.scale) return false;
    this.w = w; this.h = h; this.scale = scale;
    this.canvas.width = w; this.canvas.height = h;
    this.ctx.imageSmoothingEnabled = false;
    return true;
  }

  setTime(t: number): void {
    this.t = t;
    this.tick = Math.floor(t * 10);
    this.tick12 = Math.floor(t * 12);
  }

  /** center the frame on a world point, snapped to whole pixels */
  setCamera(camX: number, camY: number): void {
    this.ox = Math.floor(this.w / 2) - Math.floor(camX / WORLD_PER_PX);
    this.oy = Math.floor(this.h / 2) - Math.floor(camY / WORLD_PER_PX);
  }

  /** world x/y to frame pixel */
  X(wx: number): number { return Math.floor(wx / WORLD_PER_PX) + this.ox; }
  Y(wy: number): number { return Math.floor(wy / WORLD_PER_PX) + this.oy; }
  /** world x of the frame's left/right edges */
  get worldL(): number { return (0 - this.ox) * WORLD_PER_PX; }
  get worldR(): number { return (this.w - this.ox) * WORLD_PER_PX; }

  // ---- primitives -------------------------------------------------------

  rect(x: number, y: number, w: number, h: number, c: string): void {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = c;
    this.ctx.fillRect(x | 0, y | 0, w | 0, h | 0);
  }

  px(x: number, y: number, c: string): void {
    this.ctx.fillStyle = c;
    this.ctx.fillRect(x | 0, y | 0, 1, 1);
  }

  hline(x: number, y: number, len: number, c: string): void { this.rect(x, y, len, 1, c); }
  vline(x: number, y: number, len: number, c: string): void { this.rect(x, y, 1, len, c); }

  /** Bresenham line; dash > 0 draws on/off runs of that length, marching by phase */
  line(x0: number, y0: number, x1: number, y1: number, c: string, dash = 0, phase = 0): void {
    x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, i = 0;
    this.ctx.fillStyle = c;
    for (let guard = 0; guard < 4096; guard++) {
      if (!dash || Math.floor((i + phase) / dash) % 2 === 0) this.ctx.fillRect(x0, y0, 1, 1);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      i++;
    }
  }

  /** midpoint circle outline */
  circle(cx: number, cy: number, r: number, c: string, dash = 0, phase = 0): void {
    cx |= 0; cy |= 0; r = Math.max(0, Math.round(r));
    this.ctx.fillStyle = c;
    let x = r, y = 0, err = 1 - r, i = 0;
    const plot = (px: number, py: number) => {
      if (!dash || Math.floor((i + phase) / dash) % 2 === 0) this.ctx.fillRect(px, py, 1, 1);
    };
    while (x >= y) {
      plot(cx + x, cy + y); plot(cx - x, cy + y); plot(cx + x, cy - y); plot(cx - x, cy - y);
      plot(cx + y, cy + x); plot(cx - y, cy + x); plot(cx + y, cy - x); plot(cx - y, cy - x);
      y++; i++;
      if (err < 0) err += 2 * y + 1; else { x--; err += 2 * (y - x) + 1; }
    }
  }

  /** filled disc from horizontal spans */
  disc(cx: number, cy: number, r: number, c: string): void {
    cx |= 0; cy |= 0; r = Math.max(0, Math.round(r));
    this.ctx.fillStyle = c;
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy + r * 0.8));
      this.ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
    }
  }

  /**
   * Ordered dither in place of a gradient or a translucent fill: `level` of 16
   * pixels are painted. The pattern anchors to (ax, ay) so world-space dither
   * holds still while the camera moves.
   */
  dither(x: number, y: number, w: number, h: number, c: string, level: number, ax = 0, ay = 0): void {
    const lv = Math.max(0, Math.min(16, Math.round(level)));
    if (lv <= 0 || w <= 0 || h <= 0) return;
    if (lv >= 16) { this.rect(x, y, w, h, c); return; }
    const key = c + '/' + lv;
    let pat = this.patterns.get(key);
    if (!pat) {
      const tile = document.createElement('canvas');
      tile.width = 4; tile.height = 4;
      const t = tile.getContext('2d')!;
      t.fillStyle = c;
      for (let i = 0; i < 16; i++) if (BAYER4[i] < lv) t.fillRect(i % 4, i >> 2, 1, 1);
      pat = this.ctx.createPattern(tile, 'repeat')!;
      this.patterns.set(key, pat);
    }
    pat.setTransform(new DOMMatrix([1, 0, 0, 1, ((ax % 4) + 4) % 4, ((ay % 4) + 4) % 4]));
    this.ctx.fillStyle = pat;
    this.ctx.fillRect(x | 0, y | 0, w | 0, h | 0);
  }

  /** set a quantized alpha (quarter steps); returns the previous value */
  alpha(a: number): number {
    const prev = this.ctx.globalAlpha;
    this.ctx.globalAlpha = Math.max(0, Math.min(1, Math.round(a * 4) / 4));
    return prev;
  }

  // ---- sprites ----------------------------------------------------------

  /** draw a sprite with its anchor at (x, y) */
  sprite(s: Sprite, x: number, y: number, flip = false): void {
    const img = flip ? s.flipped : s.canvas;
    const ax = flip ? s.w - 1 - s.ax : s.ax;
    this.ctx.drawImage(img, (x | 0) - ax, (y | 0) - s.ay);
  }

  /**
   * Rim light: paint the sprite's edge pixels on one side in `color`. The
   * pixels are the body's outermost ones on that side (just inside the ink
   * outline), so the rim reads as light catching the silhouette.
   */
  rim(s: Sprite, x: number, y: number, flip: boolean, side: 'left' | 'right', color: string): void {
    const useLeft = flip ? side === 'right' : side === 'left';
    const pts = useLeft ? s.rimL : s.rimR;
    const ax = flip ? s.w - 1 - s.ax : s.ax;
    const bx = (x | 0) - ax, by = (y | 0) - s.ay;
    this.ctx.fillStyle = color;
    for (let i = 0; i < pts.length; i += 2) {
      const sx = flip ? s.w - 1 - pts[i] : pts[i];
      this.ctx.fillRect(bx + sx, by + pts[i + 1], 1, 1);
    }
  }

  // ---- text -------------------------------------------------------------

  private glyphs(s: string, x: number, y: number, color: string, scale: number, mirror: boolean): void {
    const chars = [...s];
    const n = chars.length;
    for (let i = 0; i < n; i++) {
      const ch = chars[i];
      if (ch === ' ') continue;
      const g = glyphCanvas(ch, color);
      const gx = x + (mirror ? (n - 1 - i) : i) * ADVANCE * scale;
      if (mirror) {
        this.ctx.save();
        this.ctx.translate(gx + g.width * scale, y);
        this.ctx.scale(-1, 1);
        this.ctx.drawImage(g, 0, 0, g.width * scale, g.height * scale);
        this.ctx.restore();
      } else {
        this.ctx.drawImage(g, gx, y, g.width * scale, g.height * scale);
      }
    }
  }

  /** draw pixel text with its top-left (or anchor per align) at x, cap-top at y */
  text(s: string, x: number, y: number, color: string, opts: TextOpts = {}): void {
    const scale = opts.scale ?? 1;
    const w = textWidth(s, scale);
    let tx = x | 0;
    if (opts.align === 'center') tx -= Math.floor(w / 2);
    else if (opts.align === 'right') tx -= w;
    const ty = y | 0;
    const mirror = !!opts.mirror;
    if (opts.outline) {
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        this.glyphs(s, tx + dx * scale, ty + dy * scale, opts.outline, scale, mirror);
      }
    }
    if (opts.shadow) this.glyphs(s, tx + scale, ty + scale, opts.shadow, scale, mirror);
    this.glyphs(s, tx, ty, color, scale, mirror);
  }

  textWidth(s: string, scale = 1): number { return textWidth(s, scale); }
  get lineH(): number { return GLYPH_H + 2; }

  /** copy the finished frame to a screen canvas at a whole-number scale */
  present(target: CanvasRenderingContext2D, deviceScale: number): void {
    target.imageSmoothingEnabled = false;
    target.setTransform(1, 0, 0, 1, 0, 0);
    const s = this.scale * deviceScale;
    target.drawImage(this.canvas, 0, 0, this.w * s, this.h * s);
  }
}
