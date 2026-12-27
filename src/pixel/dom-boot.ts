// DOM pixel boot: loaded by index.html after the game's entry module. Turns
// every [data-px] display element (headings, rank letter, the continue
// button label, the veil label) into pixel text and keeps it in sync when the
// game rewrites that text. Body text is untouched on purpose.

import { installPixelText } from './dom-text';

function boot(): void {
  installPixelText(document);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
