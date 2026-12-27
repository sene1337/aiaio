// The AIAIO pixel palette: deep night-violet grounds, warm ember light, and a
// handful of bright accents. Everything drawn in the world comes from here or
// from a ramp() of it, so the whole screen reads as one image.
//
// Light model (see docs/art/PIXEL-ART-BIBLE.md): the KEY light is warm and
// comes from the upper right (the session still ahead of you); the RIM light
// is the wall of forgetting's red, from the left, and scales with how close
// it is. Shadows hue-shift toward violet, highlights toward warm cream.

export const PAL = {
  // the void: sky, deep background, outlines
  void0: '#07040d', void1: '#0d0818', void2: '#140c23', void3: '#1c1130',
  void4: '#26173d', void5: '#33204b', void6: '#452a5b',
  // warm horizon light
  ember0: '#4a1d35', ember1: '#6b283b', ember2: '#983839', ember3: '#c7543b',
  ember4: '#e8824a', ember5: '#f6b25d', ember6: '#fcd98c', ember7: '#fff1c9',
  // ground: plum-umber rock
  rock0: '#130a15', rock1: '#1d0f1f', rock2: '#28142a', rock3: '#351b35',
  rock4: '#462440', rock5: '#5b2f4a', rock6: '#74404f',
  // bright accents (identity colors, kept from the terminal era)
  mint: '#7ee787', cyan: '#58d9e8', sky: '#6cb6ff', violet: '#b18aff',
  magenta: '#ff4f9a', red: '#ff5a52', amber: '#ffb347', yellow: '#ffe066',
  clay: '#ff9440', white: '#fff6e6', steel: '#9aa3c7',
  // the outline everything sits on
  ink: '#07040d',
} as const;

export type PalKey = keyof typeof PAL;

const SHADOW_TONE = [28, 14, 48];   // deep violet: where shadows lean
const HIGHLIGHT_TONE = [255, 240, 196]; // warm cream: where light leans

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function mix(a: string, b: string | number[], t: number): string {
  const A = hexToRgb(a);
  const B = typeof b === 'string' ? hexToRgb(b) : b;
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

/**
 * A hi-bit shading ramp for one base color: [deep, shadow, base, light, glint].
 * Shadows mix toward violet and highlights toward warm cream, so shading
 * shifts hue instead of just darkening (the classic pixel-art rule).
 */
export interface Ramp { deep: string; shadow: string; base: string; light: string; glint: string }
const rampCache = new Map<string, Ramp>();
export function ramp(base: string): Ramp {
  // non-hex inputs (legacy rgba strings) get a flat ramp instead of NaN colors
  if (!/^#[0-9a-f]{6}$/i.test(base)) return { deep: base, shadow: base, base, light: base, glint: base };
  let r = rampCache.get(base);
  if (!r) {
    r = {
      deep: mix(base, SHADOW_TONE, 0.72),
      shadow: mix(base, SHADOW_TONE, 0.45),
      base,
      light: mix(base, HIGHLIGHT_TONE, 0.38),
      glint: mix(base, HIGHLIGHT_TONE, 0.72),
    };
    rampCache.set(base, r);
  }
  return r;
}
