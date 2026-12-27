// Pooled cosmetic particles (sparks, dust, twinkles, embers, debris). The
// pool is fixed-size and allocation-free; the simulation steps at 12 Hz so
// particles move in visible stop-motion steps, the way hand-animated pixel
// effects do, while the game itself still runs at 60 fps.

import type { PixelFrame } from './frame';
import { ramp } from './palette';

export const enum PK { Dust = 1, Spark, Twinkle, Ember, Chunk }

const STEP = 1 / 12;

export class PxParticles {
  private readonly cap: number;
  private x: Float32Array; private y: Float32Array;
  private vx: Float32Array; private vy: Float32Array;
  private life: Float32Array; private max: Float32Array;
  private kind: Uint8Array;
  private col: string[];
  private next = 0;
  private acc = 0;

  constructor(cap = 384) {
    this.cap = cap;
    this.x = new Float32Array(cap); this.y = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap);
    this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    this.col = new Array(cap).fill('#fff');
  }

  /** world-space spawn; oldest slot is recycled when the pool is full */
  spawn(kind: PK, x: number, y: number, vx: number, vy: number, life: number, color: string): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.life[i] = life; this.max[i] = life; this.col[i] = color;
  }

  /** radial burst helper (cosmetic, so Math.random is allowed here) */
  burst(kind: PK, x: number, y: number, n: number, speed: number, life: number, color: string, up = 0): void {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.6);
      this.spawn(kind, x, y, Math.cos(a) * s, Math.sin(a) * s - up, life * (0.6 + Math.random() * 0.5), color);
    }
  }

  clear(): void { this.kind.fill(0); }

  update(dt: number): void {
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      for (let i = 0; i < this.cap; i++) {
        const k = this.kind[i];
        if (!k) continue;
        this.life[i] -= STEP;
        if (this.life[i] <= 0) { this.kind[i] = 0; continue; }
        if (k === PK.Twinkle) continue;
        const g = k === PK.Chunk ? 520 : k === PK.Spark ? 260 : k === PK.Dust ? 40 : -30;
        this.vy[i] += g * STEP;
        if (k === PK.Dust || k === PK.Ember) { this.vx[i] *= 0.8; this.vy[i] *= 0.85; }
        this.x[i] += this.vx[i] * STEP;
        this.y[i] += this.vy[i] * STEP;
      }
    }
  }

  draw(f: PixelFrame): void {
    for (let i = 0; i < this.cap; i++) {
      const k = this.kind[i];
      if (!k) continue;
      const x = f.X(this.x[i]), y = f.Y(this.y[i]);
      if (x < -4 || y < -4 || x > f.w + 4 || y > f.h + 4) continue;
      const u = this.life[i] / this.max[i]; // 1 → 0
      const c = this.col[i];
      const r = ramp(c);
      switch (k) {
        case PK.Dust:
          f.rect(x, y, u > 0.5 ? 2 : 1, 1, u > 0.5 ? r.light : r.base);
          break;
        case PK.Spark: {
          f.px(x, y, u > 0.4 ? r.glint : r.base);
          // one-pixel trail back along its velocity
          const tx = x - Math.sign(this.vx[i]), ty = y - Math.sign(this.vy[i]);
          if (u > 0.3) f.px(tx, ty, r.shadow);
          break;
        }
        case PK.Twinkle: {
          // a four-frame star: dot, plus, big plus, dot
          const fr = Math.min(3, Math.floor((1 - u) * 4));
          const arm = fr === 1 ? 1 : fr === 2 ? 2 : 0;
          f.px(x, y, r.glint);
          for (let a = 1; a <= arm; a++) {
            const col = a === 1 ? r.light : r.base;
            f.px(x - a, y, col); f.px(x + a, y, col); f.px(x, y - a, col); f.px(x, y + a, col);
          }
          break;
        }
        case PK.Ember:
          f.px(x, y, (f.tick + i) % 3 === 0 ? r.glint : r.base);
          break;
        case PK.Chunk:
          f.rect(x, y, 2, 2, u > 0.5 ? r.base : r.shadow);
          f.px(x + 1, y, r.light);
          break;
      }
    }
  }
}
