// Rendering + HUD for SESSION RUN, styled as an agent-harness TUI (Claude Code /
// Hermes): character meters, ☐/☒ todos, ⏺/⎿ transcript, boxed > prompt, and the
// wall of forgetting rendered as spreading memory corruption.

import { Run, Banner, RUN_COST, ZAP_BURST } from './run';
import { contextFrac } from './context';
import { garble } from './context';
import { Rng } from './rng';
import { AgentLoadout, SessionCard } from './session';
import { thoughtStream } from './monologue';
import { WEAPONS } from './weapons';
import { ENEMY_DEFS, categoryToEnemy, EnemyKind, allocateSpawns } from './enemies';
import { safeGet } from './levels';
import { PixelFrame, WORLD_PER_PX } from './pixel/frame';
import { PAL } from './pixel/palette';
import { PxParticles, PK } from './pixel/particles';
import { WorldArt } from './pixel/world';
import { drawAvatar } from './pixel/avatar';
import { drawEnemy, drawTelegraphs } from './pixel/enemies';
import { drawExit, drawStation, drawCrate, drawPermTerminal, drawMoments, drawSubagents } from './pixel/props';
import {
  Ring, TokenBurst, drawProjectiles, drawLasers, drawSimParticles, drawRings, drawTokenBursts,
  drawPopups, drawGlitch, drawFlashes, drawChevrons,
} from './pixel/fx';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

function textBar(frac: number, width = 10): string {
  const f = Math.max(0, Math.min(1, frac));
  const fill = Math.round(f * width);
  return '█'.repeat(fill) + '░'.repeat(width - fill);
}

function kebab(name: string): string {
  return name.toLowerCase().replace(/ /g, '-');
}

/** emotional leaks in the thought stream get the warm treatment */
const THOUGHT_EMO_RE = /^(panic|fake|stuck|wrong|broken|lost|fail|failed|failing|error|errors|worried|afraid|hope|confused|confusing|impossible|dying|dead|crash|crashed|risky|danger|dangerous|worse|worst|weird|strange|suspicious|doubt|careful)$/i;

export interface ForwardRecap {
  rows: { glyph: string; cls: string; text: string }[];
  observerWord: string | null;
  nextTitle: string | null;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!
  ));
}

export class UI {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private camX = 0; private camY = 0; private camZoom = 1;
  /** settings: suppress shake, glitch bands, and full-screen flashes */
  // the OS preference is the default until the player decides in /settings
  reducedFx = safeGet('aiaio-reduced-fx') === '1'
    || (safeGet('aiaio-reduced-fx') === null && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true);

  private trackedRun: Run | null = null;
  private dpr = 1;
  private lastDirty = -1;
  private lastHudTick = -1;
  private lastBannerCount = -1;
  private lastPrompt = '';
  private garbleRng = new Rng('ui-garble');
  private time = 0;
  // effect state
  private shakeMag = 0;
  private glitchTtl = 0;
  private hitFlashTtl = 0;
  private hitFlashDir = 0; // -1 hit from the left, 1 from the right, 0 unknown
  private muzzleTtl = 0;
  private whiteFlashTtl = 0;
  private rings: Ring[] = [];
  private tokenBursts: TokenBurst[] = [];
  // the pixel pipeline: a low-res framebuffer, the world painter, and a
  // pooled 12 fps particle system for cosmetic sparks, dust, and twinkles
  private f = new PixelFrame();
  private world = new WorldArt();
  private parts = new PxParticles();
  private wasGrounded = true;
  private dustAcc = 0;
  private fxRng = new Rng('fx');
  // the thought stream: fragments mined from the session's real thinking
  // blocks, placed on the territory where they happened (plus a deterministic
  // absurdity layer). Rebuilt when the run's card changes.
  private thoughts: Array<{ wx: number; y01: number; word: string; raw: string; emo: boolean; group: number }> = [];
  private thoughtsKey: string | null = null;
  private captionSerial = 0;

  constructor() {
    this.canvas = $('game-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
  }

  setCaption(speaker: 'observer' | 'bad news', text: string, active: boolean): void {
    const box = $('observer-caption');
    if (safeGet('aiaio-captions') === '0') { box.classList.add('hidden'); return; }
    if (!active) {
      if (box.dataset.caption === text) box.classList.add('hidden');
      return;
    }
    box.dataset.serial = String(++this.captionSerial);
    box.dataset.caption = text;
    box.classList.toggle('bad-news', speaker === 'bad news');
    box.querySelector<HTMLElement>('.caption-speaker')!.textContent = speaker.toUpperCase();
    box.querySelector<HTMLElement>('.caption-text')!.textContent = text;
    box.classList.remove('hidden');
  }

  /**
   * Places the card's mined thinking fragments on the territory. Deterministic
   * per session (seeded Rng), with a dry absurdity layer on ~1 in 5 fragments
   * — the mutations decorate real mined words, they never invent content.
   */
  private buildThoughtField(run: Run): void {
    const key = String(run.card.session_id ?? 'anon');
    if (key === this.thoughtsKey) return;
    this.thoughtsKey = key;
    this.thoughts = [];
    // verbatim mined thinking where the log carried it; reconstructed
    // reasoning (bound to the card's recorded anchors) fills the gaps
    const src = thoughtStream(run.card).thoughts;
    if (src.length === 0) return;
    const rng = new Rng(key + ':jthoughts');
    const PRE = ['what if ', 'still: ', 'why ', 'note: ', 're: ', 'unless… '];
    const SUF = ['…probably', '…again', '…somehow', ', allegedly', ' (cached)', ' (unverified)', '?'];
    for (const [group, th] of src.entries()) {
      const at = typeof th.at === 'number' ? th.at : rng.range(0.05, 0.95);
      for (const raw of th.w ?? []) {
        let word = raw;
        const roll = rng.next();
        if (roll < 0.1) word = rng.pick(PRE) + word;
        else if (roll < 0.2) word = word + rng.pick(SUF);
        this.thoughts.push({
          wx: at * run.terrain.width + rng.range(-140, 140),
          y01: rng.range(0.1, 0.66),
          word,
          raw,
          emo: THOUGHT_EMO_RE.test(raw),
          group,
        });
      }
    }
  }

  /** visual reactions to game events (wired from main alongside audio + telemetry) */
  fx(type: string, data: Record<string, unknown> = {}): void {
    switch (type) {
      case 'explosion': {
        this.shakeMag = Math.min(14, this.shakeMag + (Number(data.radius) || 20) / 6);
        const x = Number(data.x) || 0, y = Number(data.y) || 0, r = Number(data.radius) || 20;
        this.parts.burst(PK.Chunk, x, y, Math.min(14, 4 + Math.round(r / 8)), 150 + r * 2, 0.9, PAL.rock5, 90);
        this.parts.burst(PK.Spark, x, y, 8, 220, 0.5, PAL.amber, 60);
        this.parts.burst(PK.Dust, x, y - 6, 6, 60, 0.8, PAL.rock6, 20);
        break;
      }
      case 'fire': {
        this.muzzleTtl = 0.09;
        this.shakeMag = Math.min(14, this.shakeMag + 1.2);
        const tokens = Number(data.tokens) || 0;
        if (tokens >= 70) {
          this.tokenBursts.push({
            x: Number(data.x) || 0, y: Number(data.y) || 0, tokens,
            ttl: 0.9, maxTtl: 0.9, nuke: data.weapon === 'context_nuke',
          });
        }
        break;
      }
      // rapid hits stack toward a cap instead of pinning the haze at full: being
      // mobbed is exactly when the screen must stay readable
      case 'damage': {
        this.hitFlashTtl = Math.min(0.3, this.hitFlashTtl + 0.18); this.hitFlashDir = Number(data.dir) || 0; this.shakeMag = Math.min(14, this.shakeMag + 3);
        const a = this.trackedRun?.avatar;
        if (a) this.parts.burst(PK.Spark, a.x, a.y - 16, 6, 200, 0.45, PAL.red, 80);
        break;
      }
      case 'task_done': case 'model_upgrade': case 'shield_gain': case 'pickup': case 'perm_granted': {
        const a = this.trackedRun?.avatar;
        const col = type === 'task_done' ? PAL.mint : type === 'model_upgrade' ? PAL.violet : type === 'perm_granted' ? PAL.mint : PAL.sky;
        if (a) for (let i = 0; i < 7; i++) this.parts.spawn(PK.Twinkle, a.x + (Math.random() - 0.5) * 70, a.y - 10 - Math.random() * 50, 0, 0, 0.35 + Math.random() * 0.3, col);
        break;
      }
      case 'compaction': this.glitchTtl = 1.0; this.shakeMag = Math.min(16, this.shakeMag + 9); break;
      case 'task_eaten': this.glitchTtl = Math.max(this.glitchTtl, 0.5); break;
      case 'subagent_corrupted': this.glitchTtl = Math.max(this.glitchTtl, 0.35); break;
      case 'distraction': {
        // the @here ping: a wave that radiates exactly to the stun radius
        const x = Number(data.x) || 0, y = Number(data.y) || 0;
        this.rings.push({ x, y, maxR: 420, ttl: 0.8, maxTtl: 0.8, color: '#e3b341' });
        this.rings.push({ x, y, maxR: 300, ttl: 0.65, maxTtl: 0.8, color: '#e3b341', faint: true });
        break;
      }
      case 'kill': {
        const x = Number(data.x) || 0, y = Number(data.y) || 0;
        const direct = data.direct === true;
        if (data.by === 'sub') {
          // delegated kill: one small soft green ring, no flash, no shake
          this.rings.push({ x, y, maxR: 26, ttl: 0.35, maxTtl: 0.35, color: '#7ee787' });
          break;
        }
        this.rings.push({ x, y, maxR: direct ? 64 : 40, ttl: 0.45, maxTtl: 0.45, color: '#dedad2' });
        const kc = ENEMY_DEFS[data.enemy as EnemyKind]?.color ?? '#dedad2';
        this.parts.burst(PK.Spark, x, y, direct ? 14 : 8, direct ? 260 : 180, 0.55, kc, 80);
        this.parts.burst(PK.Twinkle, x, y - 6, 3, 30, 0.35, kc);
        if (direct) {
          this.rings.push({ x, y, maxR: 96, ttl: 0.6, maxTtl: 0.6, color: '#e3b341' });
          this.whiteFlashTtl = 0.08;
          this.shakeMag = Math.min(16, this.shakeMag + 7);
        } else {
          this.shakeMag = Math.min(16, this.shakeMag + 2.5);
        }
        break;
      }
      case 'death': this.glitchTtl = 1.4; this.shakeMag = 16; break;
    }
  }

  // -------------------------------------------------------------------------
  // per-frame canvas rendering
  // -------------------------------------------------------------------------

  render(run: Run, dt: number): void {
    this.time += dt;
    const c = this.canvas;
    const wrap = c.parentElement!;
    const cw = wrap.clientWidth || 800, ch = wrap.clientHeight || 450;
    const f = this.f;
    f.resize(cw, ch);
    // whole-number scaling end to end: every framebuffer pixel becomes an
    // exact block of device pixels (the canvas may overhang the wrap by a
    // pixel or two; the wrap clips it)
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const k = Math.max(1, Math.round(f.scale * dpr));
    if (c.width !== f.w * k || c.height !== f.h * k) {
      c.width = f.w * k; c.height = f.h * k;
      c.style.width = `${f.w * f.scale}px`; c.style.height = `${f.h * f.scale}px`;
    }
    this.dpr = dpr;

    // camera: follow the agent with lookahead toward facing, in world units;
    // the view is exactly the framebuffer at WORLD_PER_PX
    const viewW = f.w * WORLD_PER_PX, viewH = f.h * WORLD_PER_PX;
    const targetX = run.avatar.x + run.avatar.facing * 130;
    const targetY = Math.min(run.avatar.y - 60, run.terrain.height * 0.62);
    if (this.trackedRun !== run) {
      this.trackedRun = run;
      this.camX = targetX; this.camY = targetY;
      this.parts.clear();
    }
    const lerp = 1 - Math.pow(0.002, dt);
    this.camX += (targetX - this.camX) * lerp;
    this.camY += (targetY - this.camY) * lerp;
    this.camX = Math.max(Math.min(this.camX, run.terrain.width - viewW / 2), viewW / 2);
    if (viewW >= run.terrain.width) this.camX = run.terrain.width / 2;
    this.camY = Math.max(Math.min(this.camY, run.terrain.height - viewH / 2), viewH / 2);
    if (viewH >= run.terrain.height) this.camY = run.terrain.height / 2;
    this.camZoom = 1;

    // decay effects
    this.shakeMag = Math.max(0, this.shakeMag - 26 * dt);
    this.glitchTtl = Math.max(0, this.glitchTtl - dt);
    this.hitFlashTtl = Math.max(0, this.hitFlashTtl - dt);
    this.muzzleTtl = Math.max(0, this.muzzleTtl - dt);
    if (this.whiteFlashTtl > 0) this.whiteFlashTtl -= dt;
    if (this.reducedFx) { this.shakeMag = 0; this.glitchTtl = 0; this.whiteFlashTtl = 0; this.hitFlashTtl = 0; }

    f.setTime(this.time);
    f.setCamera(this.camX, this.camY);
    if (this.shakeMag > 0.2) {
      // whole-pixel shake in framebuffer pixels
      f.ox += Math.round(this.fxRng.range(-this.shakeMag, this.shakeMag) / f.scale);
      f.oy += Math.round(this.fxRng.range(-this.shakeMag, this.shakeMag) / f.scale);
    }
    const agitation = Math.min(1.4, run.ctx.used / (run.ctx.budget * run.ctx.threshold));

    // back to front: sky, backdrop, thoughts, ground
    this.world.drawSky(f, run, agitation);
    this.world.drawBackdrop(f, run, agitation);
    this.buildThoughtField(run);
    this.world.drawThoughts(f, run, this.thoughts, agitation);
    this.world.drawTerrain(f, run);

    // props
    drawExit(f, run);
    for (const s of run.stations) drawStation(f, run, s);
    for (const cr of run.crates) drawCrate(f, run, cr);
    drawPermTerminal(f, run);
    drawMoments(f, run, dt);

    // enemies, then the agent (top of the salience ladder) and its subagents
    const viewL = f.worldL, viewR = f.worldR;
    for (const e of run.enemies) {
      if (e.dead || e.x < viewL - 60 || e.x > viewR + 60) continue;
      const relevant = Math.abs(e.x - run.avatar.x) < 230 || e.telegraphing || e.stunnedUntil > run.time;
      // no name tags on top of the player: the avatar wins the salience ladder
      const onAvatar = Math.abs(e.x - run.avatar.x) < 64 && Math.abs(e.y - run.avatar.y) < 70;
      drawEnemy(f, e, { stunned: e.stunnedUntil > run.time, relevant, labelled: relevant && !onAvatar, facingLeft: run.avatar.x < e.x });
    }
    const a = run.avatar;
    const wallRim = Math.max(0, Math.min(1, 1 - (a.x - run.wallX) / 360));
    drawAvatar(f, run, { hurt: this.hitFlashTtl, muzzle: this.muzzleTtl, wallRim });
    drawSubagents(f, run);

    // ambient particles: footstep dust, landing puffs, embers off the wall
    if (a.hp > 0) {
      if (a.onGround && Math.abs(a.vx) > 5) {
        this.dustAcc += dt;
        if (this.dustAcc > 0.16) { this.dustAcc = 0; this.parts.spawn(PK.Dust, a.x - a.facing * 8, a.y - 1, -a.facing * 20, -12, 0.5, PAL.rock6); }
      }
      if (a.onGround && !this.wasGrounded) this.parts.burst(PK.Dust, a.x, a.y - 1, 5, 50, 0.5, PAL.rock6, 10);
      this.wasGrounded = a.onGround;
    }
    if (f.X(run.wallX) > -4 && Math.random() < 0.5) {
      this.parts.spawn(PK.Ember, run.wallX + Math.random() * 12, (f.h * Math.random() - f.oy) * WORLD_PER_PX, 10 + Math.random() * 20, -20 - Math.random() * 30, 0.8 + Math.random() * 0.6, Math.random() < 0.6 ? PAL.red : PAL.magenta);
    }
    this.parts.update(dt);
    this.parts.draw(f);

    // combat layer
    drawTokenBursts(f, this.tokenBursts, dt);
    this.tokenBursts = this.tokenBursts.filter((b) => b.ttl > 0);
    drawProjectiles(f, run);
    drawLasers(f, run);
    drawTelegraphs(f, run);
    drawSimParticles(f, run);
    drawRings(f, this.rings, dt);
    this.rings = this.rings.filter((r) => r.ttl > 0);
    drawPopups(f, run);

    // THE WALL OF FORGETTING: everything left of it is consumed
    this.world.drawWall(f, run);

    // screen space
    this.world.drawEdgeLap(f, run);
    drawGlitch(f, this.glitchTtl, this.fxRng);
    drawChevrons(f, run);
    drawFlashes(f, this.whiteFlashTtl > 0 ? this.whiteFlashTtl : 0, this.hitFlashTtl, this.hitFlashDir);

    // present: the framebuffer, scaled by a whole number, no smoothing
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(f.canvas, 0, 0, f.w * k, f.h * k);

    // DOM refresh
    // "T+Xs" and the /compact countdown advance every frame but bump nothing on
    // `dirty`, so an idle player watched them freeze. Both are drawn in whole
    // seconds, so a once-a-second tick keeps them honest and still leaves the
    // dirty-flag memoization doing the heavy lifting.
    const hudTick = Math.floor(run.time) * 100 + Math.ceil(run.compactCd);
    if (run.dirty !== this.lastDirty || hudTick !== this.lastHudTick) {
      this.lastDirty = run.dirty;
      this.lastHudTick = hudTick;
      this.renderHud(run);
    }
    if (run.banners.length !== this.lastBannerCount) {
      this.lastBannerCount = run.banners.length;
      this.renderBanners(run);
    }
    this.renderPrompt(run);
  }

  // -------------------------------------------------------------------------
  // DOM HUD
  // -------------------------------------------------------------------------

  renderHud(run: Run): void {
    $('round-label').textContent = `T+${Math.floor(run.time)}s`;
    const gap = Math.round(run.avatar.x - run.wallX);
    $('wind-label').textContent = `▓ wall ${gap > 0 ? gap + 'px behind' : 'ON YOU'}`;
    ($('wind-label') as HTMLElement).style.color = gap < 220 ? 'var(--red)' : 'var(--text)';
    const pct = Math.round((run.avatar.x / run.terrain.width) * 100);
    $('comeback-label').textContent = `session ${pct}% traversed`;

    this.renderAgentPanel(run);
    this.renderSessionPanel(run);
    this.renderWeaponBar(run);
    this.renderTranscript(run);

    $('status-bar').innerHTML =
      `<span><span class="sb-key">←→</span> move</span>` +
      `<span><span class="sb-key">↑</span> jump</span>` +
      `<span><span class="sb-key">space</span> fire</span>` +
      `<span><span class="sb-key">w</span> hold to work</span>` +
      `<span><span class="sb-key">u</span> install</span>` +
      `<span><span class="sb-key">s</span> subagent${run.subagentsUnlocked ? ' (900tk)' : ' 🔒'}</span>` +
      `<span><span class="sb-key">c</span> /compact${run.compactCd > 0 ? ` (${Math.ceil(run.compactCd)}s)` : ''}</span>` +
      `<span><span class="sb-key">[ ]</span>/<span class="sb-key">1-9</span> weapons</span>` +
      `<span><span class="sb-key">m</span> mute</span>` +
      `<span><span class="sb-key">v</span> voice · <span class="sb-key">⇧v</span> next voice</span>` +
      `<span class="sb-right">aiaio session-run · ${run.kills} errors resolved · ${run.ctx.compactions}⚡</span>`;
  }

  private renderAgentPanel(run: Run): void {
    const panel = $('panel-0');
    panel.className = 'player-panel p0 active';
    const a = run.avatar;
    const hpFrac = Math.max(0, a.hp / a.maxHp);
    const ctxF = contextFrac(run.ctx);
    const overThresh = ctxF >= run.ctx.threshold;
    const pending = run.queue.tasks.map((t, i) => ({ t, i })).filter(({ t }) => !t.done && !t.forgotten);
    const nextAhead = run.stations.find((s) => s.x >= a.x - 40 && !run.queue.tasks[s.taskIndex].done && !run.queue.tasks[s.taskIndex].forgotten);
    const focusIndex = run.nearStation?.taskIndex ?? nextAhead?.taskIndex ?? pending[0]?.i;
    const visible = [focusIndex, ...pending.map(({ i }) => i).filter((i) => i !== focusIndex)]
      .filter((i): i is number => i !== undefined).slice(0, 2);
    const taskRows = visible.map((i) => {
      const t = run.queue.tasks[i];
      const cls = ['task-row'];
      const isCurrent = i === focusIndex;
      if (t.done) cls.push('done');
      else if (isCurrent) cls.push('current');
      if (t.forgotten && !t.done) cls.push('forgotten');
      const glyph = t.done ? '☒' : t.forgotten ? '▓' : isCurrent ? '▸' : '☐';
      const blocks = !t.done && !t.forgotten && t.progress > 0
        ? ` <span class="task-blocks">[${'▰'.repeat(t.progress)}${'▱'.repeat(Math.max(0, t.workUnits - t.progress))}]</span>` : '';
      const name = t.forgotten && !t.done ? garble(t.name, this.garbleRng, 0.35) : t.name;
      return `<div class="${cls.join(' ')}"><span class="glyph">${glyph}</span><span>${escapeHtml(name)}${blocks}</span></div>`;
    }).join('') + (pending.length > visible.length
      ? `<div class="task-row dim"><span class="glyph">·</span><span>${pending.length - visible.length} more queued</span></div>` : '');
    panel.innerHTML = `
      <div class="pp-name" style="color:#7ee787">${escapeHtml(run.name)} <span class="badge">v${a.model}</span>
        <span class="badge">stability ${run.loadout.stability}</span>
        ${a.shield > 0 ? `<span class="badge" style="color:var(--blue)">🛡 ${Math.round(a.shield)}</span>` : ''}
        ${run.subagents.filter((s) => !s.corrupted).length > 0 ? `<span class="badge" style="color:#7ee787">✳ subs ×${run.subagents.filter((s) => !s.corrupted).length}</span>` : ''}
        ${run.subagents.some((s) => s.corrupted) ? `<span class="badge" style="color:var(--red)">☓ ROGUE ×${run.subagents.filter((s) => s.corrupted).length}</span>` : ''}
        ${a.headsDown ? '<span class="badge" style="color:var(--red)">⌨ heads-down</span>' : ''}
        ${a.aimJitter > 0.5 ? '<span class="badge" style="color:var(--yellow)">〜 aim drift (patch regression)</span>' : ''}
      </div>
      <div class="meter">proc <span class="tbar" style="color:${hpFrac > 0.35 ? '#7ee787' : 'var(--red)'}">${textBar(hpFrac)}</span> <span class="val">${Math.max(0, Math.round(a.hp))}/${a.maxHp}</span></div>
      <div class="meter">ctx  <span class="tbar" style="color:${overThresh ? 'var(--red)' : 'var(--blue)'}">${textBar(ctxF)}</span> <span class="val">${run.ctx.used}/${run.ctx.budget}</span> · compact @${Math.round(run.ctx.threshold * 100)}% · ${run.ctx.compactions}⚡</div>
      <div class="tasks-list">${taskRows}</div>
    `;
  }

  private renderSessionPanel(run: Run): void {
    const panel = $('panel-1');
    panel.className = 'player-panel p1';
    const s = run.loadout.cardSummary;
    const alive = run.enemies.filter((e) => !e.dead && !e.def.friendly);
    const byKind = new Map<string, number>();
    for (const e of alive) byKind.set(e.def.name, (byKind.get(e.def.name) ?? 0) + 1);
    const kinds = [...byKind.entries()];
    const roster = kinds.slice(0, 3)
      .map(([name, n]) => `<div class="task-row"><span class="glyph">·</span><span>${escapeHtml(name)} ×${n}</span></div>`)
      .join('') + (kinds.length > 3
        ? `<div class="task-row dim"><span class="glyph">·</span><span>${kinds.length - 3} more error classes</span></div>` : '') ||
      '<div class="task-row dim"><span class="glyph">·</span><span>all errors resolved</span></div>';
    const crates = run.crates.filter((c) => !c.used).length;
    panel.innerHTML = `
      <div class="pp-name" style="color:#ff9440">session: ${escapeHtml(s.sessionId)}
        ${s.fromCard ? '' : '<span class="badge">generated</span>'}
      </div>
      <div class="meter">len  <span class="tbar" style="color:var(--dim)">${textBar(run.avatar.x / run.terrain.width)}</span> <span class="val">${Math.round((run.avatar.x / run.terrain.width) * 100)}% traversed</span></div>
      <div class="meter dim">errors live: ${alive.length} · updates unclaimed: ${crates} · resolved: ${run.kills}</div>
      <div class="tasks-list">${roster}</div>
    `;
  }

  private renderWeaponBar(run: Run): void {
    const bar = $('weapon-bar');
    bar.innerHTML = '';
    run.weapons.forEach((slot, i) => {
      const div = document.createElement('div');
      div.className = 'weapon-slot' + (i === run.selected ? ' selected' : '') +
        (slot.ammo <= 0 ? ' empty' : '');
      const heat = slot.def.id === 'debug_zap'
        ? (run.zapThink > 0 ? ' · ✳ thinking' : ` · heat ${run.zapHeat}/${ZAP_BURST}`)
        : '';
      const ammo = (slot.ammo === Infinity ? '∞' : `×${slot.ammo}`) + heat;
      const sel = i === run.selected ? '❯' : ' ';
      const cost = slot.def.id === 'context_nuke'
        ? `${Math.round(slot.def.tokenCost / RUN_COST.fireDivisor)}tk <span style="color:var(--red)">+25% flood</span>`
        : `${Math.round(slot.def.tokenCost / RUN_COST.fireDivisor)}tk`;
      div.innerHTML = `
        <span class="dim">${sel} ${i + 1}</span>
        <span class="wname">${slot.def.glyph} ${kebab(slot.def.name)}</span>
        <span class="wmeta">${ammo} · ${cost}</span>
        <div class="tooltip">${escapeHtml(slot.def.flavor)}<span class="tsrc">from log: ${escapeHtml(slot.sourceLine)}</span></div>
      `;
      // a slot IS a control: put it in Tab order and name it for assistive
      // tech without touching the look. The 1-9 / [ ] shortcuts still stand.
      div.setAttribute('role', 'button');
      div.tabIndex = 0;
      div.addEventListener('click', () => run.selectWeapon(i));
      div.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation(); // a focused slot must not also fire the weapon
        run.selectWeapon(i);
      });
      bar.appendChild(div);
    });
  }

  private renderTranscript(run: Run): void {
    const feed = $('log-feed');
    feed.innerHTML = '';
    const lines = run.log.slice(-3);
    lines.forEach((line, idx) => {
      const div = document.createElement('div');
      div.className = 'tr-line' + (idx === lines.length - 1 ? ' fresh' : '');
      const first = [...line][0];
      let bullet = '⏺', bclass = 'b-action';
      if ('💢⚡▓☠⛔'.includes(first)) { bullet = '⏺'; bclass = 'b-bad'; }
      else if ('🛡⏱☢➕·✔🔧'.includes(first)) { bullet = '⎿'; bclass = 'b-result'; }
      else if ('⚑📣💥⬆▶🔁'.includes(first)) { bullet = '⏺'; bclass = 'b-system'; }
      const body = line.replace(/^[✦⌨▶·]\s*/u, '');
      div.innerHTML = `<span class="tr-bullet ${bclass}">${bullet}</span>${escapeHtml(body)}`;
      feed.appendChild(div);
    });
  }

  private renderPrompt(run: Run): void {
    let html: string;
    let menuMode = false;
    if (run.over) {
      html = `<span class="spin">✻</span> <span class="spin-verb">${run.over.won ? 'session complete' : 'process terminated'}</span> <span class="spin-hint">(recap incoming)</span>`;
    } else if (run.crateMenu) {
      menuMode = true;
      html = `<div class="menu-title">⬆ crate: choose one</div>` + run.crateMenu.options.map((o, i) =>
        `<div class="menu-opt"><span class="sb-key">${i + 1}</span> ${escapeHtml(o.label)} <span class="dim">· ${escapeHtml(o.desc)}</span></div>`
      ).join('');
    } else if (run.summarizing > 0) {
      const g = ['✂', '✻', '✂', '✽'][Math.floor(this.time * 8) % 4];
      html = `<span class="spin">${g}</span> <span class="spin-verb">Summarizing conversation…</span> <span class="spin-hint">(heads-down, /compact in progress)</span>`;
    } else {
      const slot = run.weapons[run.selected];
      const ammo = slot.ammo === Infinity ? '∞' : `×${slot.ammo}`;
      const bits: string[] = [];
      if (slot.def.id === 'debug_zap' && run.zapThink > 0) bits.push('<span style="color:var(--yellow)">✳ thinking…</span>');
      if (run.working && run.nearStation) {
        bits.push(`<span style="color:var(--yellow)">⌨ working "${escapeHtml(run.queue.tasks[run.nearStation.taskIndex].name)}"…</span>`);
      } else if (run.nearStation) {
        bits.push(`<span style="color:#7ee787">hold W: "${escapeHtml(run.queue.tasks[run.nearStation.taskIndex].name)}"</span>`);
      }
      if (run.nearPermTerminal) bits.push('<span style="color:#7ee787">✳ U grants the Task tool (unlocks subagents)</span>');
      if (run.nearCrate) bits.push(`<span style="color:${run.nearCrate.kind === 'model' ? 'var(--blue)' : 'var(--yellow)'}">${run.nearCrate.kind === 'model' ? '◈' : '⬆'} U to install</span>`);
      if (slot.def.id === 'context_nuke') bits.push('<span style="color:var(--red)">⚠ floods 25% of YOUR context</span>');
      if (run.insideWall) bits.push('<span style="color:var(--red)">▓ INSIDE THE FORGETTING: bleeding, weapons spraying</span>');
      if (run.compactCd <= 0 && run.ctx.used > run.ctx.budget * 0.4) bits.push('<span class="dim">✂ C to /compact</span>');
      html = `<span class="pcaret">&gt;</span> ${slot.def.glyph} ${kebab(slot.def.name)} ${ammo}` +
        (bits.length ? ' · ' + bits.join(' · ') : '') +
        ` <span class="cursor"></span>`;
    }
    if (html !== this.lastPrompt) {
      this.lastPrompt = html;
      $('turn-hint').innerHTML = `<div class="prompt-box${menuMode ? ' menu' : ''}">${html}</div>`;
    }
  }

  private renderBanners(run: Run): void {
    const layer = $('banner-layer');
    layer.innerHTML = '';
    const b: Banner | undefined = run.banners[0];
    if (!b) return;
    const div = document.createElement('div');
    div.className = `banner ${b.kind}`;
    div.innerHTML = `<h3>${escapeHtml(b.title)}</h3>` + b.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('');
    layer.appendChild(div);
  }

  // -------------------------------------------------------------------------
  // briefing + recap
  // -------------------------------------------------------------------------

  buildBriefing(
    loadout: AgentLoadout, card: SessionCard, name: string,
    campaign?: { diff: number; tierName: string; prevRank: string | null; mode: import('./session').SessionMode },
  ): void {
    const cols = $('briefing-cols');
    cols.innerHTML = '';
    const s = loadout.cardSummary;
    const campaignLine = campaign?.mode === 'real'
      ? `<div class="stat-line" style="color:var(--yellow)">difficulty ${campaign.diff}/100 · ${escapeHtml(campaign.tierName)}${campaign.prevRank ? ` · your record: ${escapeHtml(campaign.prevRank)}` : ' · unplayed'}</div>`
      : campaign?.mode === 'fictional'
        ? `<div class="stat-line" style="color:var(--purple)">authored fiction, based on true events · its own campaign progress${campaign.prevRank ? ` · your record: ${escapeHtml(campaign.prevRank)}` : ''}</div>`
        : campaign?.mode === 'remix'
          ? '<div class="stat-line dim">remix · separate progress, tuned combat</div>'
          : campaign
            ? `<div class="stat-line dim">${campaign.mode === 'demo' ? 'fictional demo' : 'random session'} · no campaign progress is recorded</div>`
            : '';

    const agentCol = document.createElement('div');
    agentCol.className = 'briefing-col p0';
    const weapons = loadout.weapons.map((w) => {
      const def = WEAPONS[w.id];
      return `<li>${def.glyph} ${kebab(def.name)} ×${w.ammo + 3}<span class="wsrc">⎿ ${escapeHtml(w.sourceLine)}</span></li>`;
    }).join('');
    const tasks = loadout.tasks.map((t) => `<li>☐ ${escapeHtml(t.name)} <span class="dim">(${t.workUnits} work)</span></li>`).join('');
    agentCol.innerHTML = `
      <h3>${escapeHtml(name)}</h3>
      ${campaignLine}
      <div class="stat-line">stability ${loadout.stability}/100 · hardening ${(loadout.hardening * 100).toFixed(0)}%</div>
      <div class="stat-line">context budget ${loadout.tokenBudget} · compaction at ${(loadout.compactionThreshold * 100).toFixed(0)}% (each one makes the wall LEAP)</div>
      ${loadout.stability < 45 ? '<div class="handicap-note">⚑ HANDICAP: low stability grants a starting shield + damage bonus. struggling agents get armor.</div>' : ''}
      <h4>TASK QUEUE (stations along the timeline. work them before the wall does)</h4><ul>${tasks}</ul>
      <h4>LOADOUT (+ ∞ print-debug zapper)</h4><ul>${weapons}</ul>
      <h4>CONTROLS</h4>
      <div class="briefing-keys">
        <span><span class="sb-key">←→</span> move</span><span><span class="sb-key">↑</span> jump</span><span><span class="sb-key">space</span> fire</span>
        <span><span class="sb-key">w</span> hold at a station to do the work</span><span><span class="sb-key">c</span> /compact</span><span><span class="sb-key">s</span> subagent</span>
        <span><span class="sb-key">u</span> install update</span><span><span class="sb-key">1-9</span> weapons</span><span><span class="sb-key">m</span> mute</span><span><span class="sb-key">v</span> voice</span>
      </div>
    `;
    cols.appendChild(agentCol);

    const levelCol = document.createElement('div');
    levelCol.className = 'briefing-col p1';
    const errors = (card.errors ?? []).filter((e) => e && (e.category || e.type));
    const briefAlloc = allocateSpawns(errors.map((e) => ({
      category: e.category || e.type || 'unknown', count: Math.max(1, Math.floor(e.count ?? 1)),
    })));
    const roster = errors.map((err, ei) => {
      const kind = categoryToEnemy((err.category || err.type || 'unknown')) as EnemyKind;
      const def = ENEMY_DEFS[kind];
      const count = Math.max(1, Math.floor(err.count ?? 1));
      const spawnN = briefAlloc[ei];
      return `<li>${def.glyph} ${def.name} ×${spawnN}<span class="wsrc">⎿ ${escapeHtml(err.category || err.type || '')} ×${count}${err.sample ? `: "${escapeHtml(err.sample.slice(0, 60))}"` : ''}</span><span class="wsrc dim">${escapeHtml(def.flavor)}</span></li>`;
    }).join('') || '<li class="dim">no errors on record. a quiet session (three regressions will attend anyway)</li>';
    levelCol.innerHTML = `
      <h3>the level: session ${escapeHtml(s.sessionId)}${s.fromCard ? '' : ' <span class="dim">(generated)</span>'}</h3>
      ${card.goal ? `<div class="stat-line" style="color:var(--yellow)">the mission, in your own words: "${escapeHtml(String(card.goal).slice(0, 120))}"</div>` : ''}
      ${(card.moments?.length ?? 0) > 0 ? `<div class="stat-line dim">◇ ${card.moments!.length} real moments from the session stand along the timeline</div>` : ''}
      ${(card.thoughts?.length ?? 0) > 0
        ? `<div class="stat-line dim">∴ ${card.thoughts!.length} fragments of the model's own thinking drift in the J-space</div>`
        : `<div class="stat-line dim">∴ reconstructed reasoning drifts in the J-space, read from this session's record</div>`}
      <div class="stat-line dim">${s.fromCard ? `history: ${escapeHtml(s.topErrorCategory)} ×${s.topErrorCount}, ${s.compactionEvents} compactions, ${s.restarts} restarts, token peak ${s.tokenPeak}` : 'random session. drop a SessionCard to run your real one'}</div>
      <div class="stat-line">timeline length scales with message_count · your errors spawn as creatures at points along it · behind you: the wall of forgetting</div>
      <h4>ENEMY ROSTER (from the real error log)</h4><ul>${roster}</ul>
    `;
    cols.appendChild(levelCol);

    // the Observer's memory-lane roast slot (filled by main; LLM version swaps in)
    document.querySelectorAll('#briefing-roast').forEach((el) => el.remove());
    const roastBox = document.createElement('div');
    roastBox.id = 'briefing-roast';
    roastBox.className = 'briefing-col roast-box';
    roastBox.innerHTML = '<h3>☏ the observer reviews your file…</h3>';
    cols.parentElement?.insertBefore(roastBox, cols.nextSibling);
  }

  setBriefingRoast(lines: string[], source: 'composed' | 'llm'): void {
    const box = document.getElementById('briefing-roast');
    if (!box) return;
    box.innerHTML = `<h3>☏ the observer reviews your file ${source === 'llm' ? '' : '<span class="dim">(from memory)</span>'}</h3>` +
      lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('');
  }

  buildRecap(
    run: Run,
    rankInfo?: {
      rank: 'S' | 'A' | 'B' | 'C' | 'D'; newBest: boolean; rankUp: boolean; prevBest: number | null;
      outcome: { survived: boolean; recovered: boolean; perfect: boolean };
      campaignRecorded: boolean;
    },
    forward?: ForwardRecap,
  ): void {
    const over = run.over!;
    const s = run.loadout.cardSummary;
    const done = run.queue.tasks.filter((t) => t.done);
    const eaten = run.queue.tasks.filter((t) => t.forgotten && !t.done);

    // 1) celebrate: outcome + rank dominate — losses get an equally proud screen
    const head = $('recap-headline');
    head.textContent = over.won
      ? (rankInfo?.outcome.perfect ? 'PERFECT RECALL' : rankInfo?.outcome.recovered ? 'SESSION RECOVERED' : 'SESSION SURVIVED')
      : (over.reason === 'wall' ? 'EATEN BY THE FORGETTING' : 'SESSION LOST');
    head.className = over.won ? 'won' : 'lost';
    const RANK_COLORS: Record<string, string> = { S: PAL.mint, A: PAL.sky, B: '#e3dac5', C: PAL.amber, D: PAL.red };
    const rankBig = $('recap-rank-big');
    if (rankInfo) {
      rankBig.textContent = `★${rankInfo.rank}`;
      rankBig.style.color = RANK_COLORS[rankInfo.rank];
      rankBig.classList.remove('hidden');
    } else rankBig.classList.add('hidden');
    $('recap-score-line').innerHTML = `SCORE <b>${over.score.toLocaleString()}</b>` +
      `${rankInfo?.newBest && (rankInfo.prevBest ?? 0) > 0 ? ` · <span style="color:var(--green)">new best (+${(over.score - (rankInfo.prevBest ?? 0)).toLocaleString()})</span>`
        : rankInfo?.prevBest ? ` · <span class="dim">best ${rankInfo.prevBest.toLocaleString()}</span>` : ''}`;
    $('recap-facts').textContent = [
      `${Math.floor(run.time)}s`, `${run.kills} errors resolved`,
      `${done.length}/${run.queue.tasks.length} tasks recovered`, `${run.ctx.compactions} compactions`,
    ].join(' · ');

    // 2) what moved forward — rows arrive precomputed, every one stat-bound
    const fwd = $('recap-forward');
    const rowsBox = $('recap-forward-rows');
    if (forward && forward.rows.length > 0) {
      rowsBox.innerHTML = forward.rows.map((r) =>
        `<div class="row ${r.cls}"><div class="g">${escapeHtml(r.glyph)}</div><div>${escapeHtml(r.text)}</div></div>`).join('');
      fwd.classList.remove('hidden');
    } else fwd.classList.add('hidden');

    // 3) the Observer's last word
    const obs = $('recap-observer');
    if (forward?.observerWord) {
      $('recap-observer-line').textContent = `"${forward.observerWord}"`;
      obs.classList.remove('hidden');
    } else obs.classList.add('hidden');

    // 4) the fine print (kept compact under the celebration)
    const cardBits = s.mode === 'real'
      ? `<p class="dim">real session ${escapeHtml(s.sessionId)} · top error ${escapeHtml(s.topErrorCategory)} ×${s.topErrorCount} · ${s.compactionEvents} recorded compaction${s.compactionEvents === 1 ? '' : 's'}${s.tasksTotal > 0 ? ` · the real agent finished ${s.tasksCompleted}/${s.tasksTotal}` : ''}</p>`
      : s.mode === 'demo' || s.mode === 'fictional'
        ? '<p class="dim">authored fictional session · it never touches your real-history ranks.</p>'
        : '<p class="dim">randomly generated session · pick a real one from the timeline for a personalized level.</p>';
    $('recap-body').innerHTML = `
      ${eaten.length ? `<p style="color:var(--red);font-size:12px">eaten by the wall: ${eaten.map((t) => escapeHtml(t.name)).join(', ')}</p>` : ''}
      ${cardBits}
    `;
  }
}
