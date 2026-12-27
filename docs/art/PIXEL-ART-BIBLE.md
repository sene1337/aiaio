# AIAIO pixel-art bible

The owner brief, verbatim: "Enhance AIAIO art (characters, background, levels,
menus, animations, weapons, etc) with stunning detail and beauty. Palettes of
deep colors, warm tones, bright accents. Procedural builds from rects and
pixel runs snapped to integer grid. No subpixels, AA, or gradients. Quantize
subtle animations and pooled particles (sparks, dust, twinkles) to 8-12 fps
pixel feel at 60 fps. Add rim lighting, clear silhouettes, detailed minimal
backgrounds. Polished highbit crisp pixelcraft, seamless, immersive quality."

## The pipeline (src/pixel/)

- `frame.ts` — `PixelFrame`: the world renders into a small framebuffer
  (about 330 rows), scaled to the screen by a whole number with smoothing
  off. 1 framebuffer pixel = 2 world units (`WORLD_PER_PX`). `f.X(wx)`,
  `f.Y(wy)` map world to frame pixels. Primitives: `rect`, `px`, `hline`,
  `vline`, `line` (Bresenham, optional marching dash), `circle` (midpoint),
  `disc`, `dither(x,y,w,h,color,level/16)` (4x4 Bayer, world-anchorable),
  `alpha(a)` (quarter steps only), `sprite(s,x,y,flip)`,
  `rim(s,x,y,flip,side,color)`, `text(str,x,y,color,{align,scale,outline,shadow,mirror})`.
  Clocks: `f.t` seconds, `f.tick` (10 fps), `f.tick12` (12 fps).
- `palette.ts` — `PAL` (every color on screen comes from here) and
  `ramp(hex)` → `{deep, shadow, base, light, glint}`. Shadows hue-shift to
  violet, highlights to warm cream. Use ramps; never hand-darken.
- `sprite.ts` — `SpriteBuilder(w,h,ax,ay)`: `rect`, `run`, `vrun`, `set`,
  `disc`, `points`, `mirrorX`, `replace`, `tint`, `shade(skip)` (key light:
  top/right exposed pixels → ramp light, bottom/left → ramp shadow),
  `outline(PAL.ink)`, `bake()` → `Sprite` with a flipped copy and rim edge
  lists. `cached(key, build)` memoizes: build every frame variant once.
- `font.ts` — hand-built 5x7 font (8 rows, row 7 = descender), advance 6,
  plus the game's symbols; unknown chars fall back to a thresholded system
  glyph (real session text can be any language).
- `particles.ts` — `PxParticles`: fixed pool, 12 Hz stepping. Kinds: Dust,
  Spark, Twinkle, Ember, Chunk. `spawn`, `burst`.
- `avatar.ts` — THE STYLE ANCHOR. Read it before drawing anything.

## Hard rules

1. Integer coordinates only. Never draw at fractional positions, never
   rotate or scale a sprite by a non-integer. Mirror only by whole flips.
2. No gradients, blur, shadowBlur, filters, or smooth alpha ramps. Replace
   gradients with hard bands plus 2-3 rows of Bayer dither at the seam.
   Fades: `f.alpha()` quarter steps, dither levels, or blink-out.
3. No anti-aliasing: `ctx.fillText`, `arc`, `stroke` and `lineWidth` are
   banned in the world. Use `f.text`, `f.circle`/`f.disc`, `f.line`.
4. Every gameplay sprite gets a 1px `PAL.ink` outline (clear silhouette).
5. Light model: KEY light warm from the upper right (`shade()` bakes it).
   RIM light red from the left = the wall of forgetting, applied at draw
   time with `f.rim(...)`, strength by wall proximity. Relevant enemies get
   a bright rim on the side facing the player.
6. Animation: subtle loops step on `f.tick` (10 fps) or `f.tick12`. The
   simulation and camera still run at 60 fps. Build frames as separate
   cached sprites; do not interpolate.
7. Salience ladder, always: avatar > immediate threat > current objective
   and exit > wall > terrain and props > ambient (sky, thoughts, particles).
   Ambient layers live in deep and shadow tones; only gameplay gets glint.
8. Terminal-native identity stays: glyphs, prompts, CRTs, box shapes, log
   lines. It is pixel art OF a terminal world, not a fantasy reskin.
9. The background is J-space, the model's latent space, never a place (no
   cityscapes, skylines, suns, or landscapes behind the level). Owner rule:
   "remember the background is the j-space not a cityscape". Its vocabulary:
   concept nebulae, the residual stream, neuron rows, token-stars, and the
   model's thought words as HOLOGRAM CLUSTERS. Owner answers (asked, not
   guessed): clarity mixes by depth (far = vague hints, nearest layer =
   recognizable objects), the look is hologram flicker (scanlines, a
   sweeping refresh row, occasional row tear), and words from one moment of
   thinking float together as a cluster with no connecting lines. Not star
   figures ("I didn't mean ACTUAL constellations"), not solid props.
   src/pixel/jspace-lexicon.ts maps a word to an object; jspace-objects.ts
   bakes and draws the holograms. Only the nearest few are named.
10. Real session text (task names, moments, thoughts, error samples) must
   stay readable. Never garble or shrink it past legibility except where
   the game already garbles on purpose (forgotten tasks, corrupted subs).
11. Determinism: gameplay uses seeded `Rng`. Cosmetic randomness may use
    `Math.random` or the `h2` hash; prefer hashes so frames are stable.
12. Performance: whole frame under ~4 ms on a laptop. Cache sprites and
    static layers; avoid per-pixel `fillRect` over large areas (use
    `dither` patterns, cached canvases, or ImageData).

## Palette intent

- Grounds: `void0..6` (sky, deep background), `rock0..6` (terrain), deep
  and violet-leaning.
- Warmth: `ember0..7` — the horizon glow, terrain rim, window lights.
- Accents (bright, sparing): `mint` (the agent, success), `cyan`, `sky`,
  `violet`, `magenta`, `red` (danger, the wall), `amber`, `yellow`
  (warnings, telegraphs), `clay`, `white`, `steel`.
- Enemy accents: timeout amber, hallucination violet, regression magenta,
  restart sky, false-positive yellow, tool-turret clay, overflow red,
  recovery mint.

## Verify like this

`npm run build`, then serve `dist` with `npx vite preview --port <yours>`
and capture frames with a headless Chrome DevTools-protocol probe (see
the coordinator's `shoot.mjs`). Crop and enlarge regions with `sips`, and
look at them. Compare against the matching `before` frame.
