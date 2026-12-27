// Pixel display text for the DOM: swaps an element's visible text for a crisp
// canvas rendered in the game's 5x8 font at a whole-number scale, and keeps
// the real text in a visually hidden span so screen readers, find-in-page and
// the accessible name of buttons are unchanged.
//
// Only for DISPLAY text (headings, the rank letter, big button labels). Long
// real-session text stays in the system monospace for legibility.
//
// Elements opt in with data attributes (see index.html):
//   data-px="2"         font pixel = 2 units (1 unit = --u CSS px)
//   data-px-wrap="10"   wrap at this many characters
//   data-px-lead="✻"    a leading glyph drawn in the accent color
// The text can be replaced at any time (textContent = ...): a MutationObserver
// re-renders, and reads the element's current CSS color for the ramp.

import { PAL, ramp } from './palette';
import { domUnit, textBitmap, rgbaOf, cssColorToHex, pxCanvas, sizeCanvas } from './dom-kit';
import { ADVANCE, GLYPH_H } from './font';

interface State { text: string; color: string; unit: number; canvas: HTMLCanvasElement; sr: HTMLSpanElement }
const states = new WeakMap<HTMLElement, State>();

function wrap(text: string, max: number): string[] {
  if (!max || text.length <= max) return [text];
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && (line + ' ' + word).length > max) { out.push(line); line = word; } else line = line ? line + ' ' + word : word;
  }
  if (line) out.push(line);
  return out;
}

/**
 * Render `el`'s text as pixel art. Face: a light top band over the base
 * color (hard bands, no gradient); a 1px deep drop under each stroke; an ink
 * outline around the whole silhouette.
 */
export function renderPixelText(el: HTMLElement, force = false): void {
  const prev = states.get(el);
  // the element's own text: our hidden span when we already rendered, else whatever was written
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const color = cssColorToHex(getComputedStyle(el).color, PAL.white);
  const unit = domUnit();
  if (!force && prev && prev.text === text && prev.color === color && prev.unit === unit
    && prev.canvas.parentNode === el && prev.sr.parentNode === el) return;

  const scale = Math.max(1, Number(el.dataset.px) || 2) * unit;
  const lead = el.dataset.pxLead ?? '';
  let lines = wrap(text, Number(el.dataset.pxWrap) || 0);
  // an explicit lead glyph (e.g. the ✻ spinner mark) is drawn in the accent
  const leadCols = lead ? 2 : 0;
  if (lead) lines = lines.map((l, i) => (i === 0 ? `${lead} ${l}` : `  ${l}`));
  const align = el.dataset.pxAlign === 'left' ? 'left' : 'center';
  const bm = textBitmap(lines.length ? lines : [''], align);

  const R = ramp(color);
  const A = ramp(el.dataset.pxLeadColor === 'mint' ? PAL.mint : PAL.clay);
  const W = bm.w + 2, H = bm.h + 3; // 1px outline all round + 1px drop
  const cv = prev?.canvas ?? pxCanvas(W, H, scale, 'px-text');
  sizeCanvas(cv, W, H, scale);
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const buf = new Uint32Array(img.data.buffer);
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < bm.w && y < bm.h && bm.bits[y * bm.w + x] === 1;
  const lineOf = (y: number) => Math.floor(y / (GLYPH_H + 3));
  const rowIn = (y: number) => y % (GLYPH_H + 3);
  const ink = rgbaOf(PAL.ink);
  const deep = rgbaOf(R.deep), light = rgbaOf(R.light), base = rgbaOf(R.base), glint = rgbaOf(R.glint);
  const aLight = rgbaOf(A.light), aBase = rgbaOf(A.base), aDeep = rgbaOf(A.deep);
  const solid = (x: number, y: number) => on(x, y) || on(x, y - 1); // glyph plus its drop
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const gx = x - 1, gy = y - 1;
      let px = 0;
      const isLead = leadCols > 0 && gx < leadCols * ADVANCE - 1 && lineOf(Math.max(0, gy)) === 0;
      if (on(gx, gy)) {
        const r = rowIn(gy);
        if (isLead) px = r < 3 ? aLight : aBase;
        else px = r === 0 ? glint : r < 3 ? light : base;
      } else if (on(gx, gy - 1)) {
        px = isLead ? aDeep : deep;
      } else {
        for (let dy = -1; dy <= 1 && !px; dy++) for (let dx = -1; dx <= 1; dx++) if (solid(gx + dx, gy + dy)) { px = ink; break; }
      }
      buf[y * W + x] = px;
    }
  }
  ctx.putImageData(img, 0, 0);

  let sr = prev?.sr;
  if (!sr) { sr = document.createElement('span'); sr.className = 'sr-only'; }
  sr.textContent = text;
  el.replaceChildren(sr, cv);
  el.classList.add('px-rendered');
  states.set(el, { text, color, unit, canvas: cv, sr });
}

let observer: MutationObserver | null = null;

/** pixel-render every [data-px] element now, and again whenever it changes */
export function installPixelText(root: ParentNode = document): void {
  const els = [...root.querySelectorAll<HTMLElement>('[data-px]')];
  if (!observer) {
    observer = new MutationObserver((records) => {
      const touched = new Set<HTMLElement>();
      for (const r of records) {
        let n: Node | null = r.target;
        while (n && !(n instanceof HTMLElement && n.dataset.px)) n = n.parentNode;
        if (n) touched.add(n as HTMLElement);
      }
      for (const el of touched) renderPixelText(el);
      observer!.takeRecords(); // our own re-render is not a new change
    });
    let lastUnit = domUnit();
    window.addEventListener('resize', () => {
      const u = domUnit();
      if (u === lastUnit) return;
      lastUnit = u;
      document.querySelectorAll<HTMLElement>('[data-px]').forEach((el) => renderPixelText(el, true));
      observer!.takeRecords();
    });
  }
  for (const el of els) {
    renderPixelText(el);
    observer.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  observer.takeRecords();
}
