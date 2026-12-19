// Background scenes. Each reacts to notes, drum hits, chords, the journey and the
// output's low / mid / high frequency bands. Scenes draw into an offscreen buffer,
// which is composited to the screen with a kick "breath" and crossfades between scenes.
import { makeRng } from './rng.js';

const TAU = Math.PI * 2;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const pcAngle = (midi) => (midi ? ((midi % 12) / 12) * TAU - Math.PI / 2 : rand(0, TAU));
const height01 = (midi) => clamp01((midi - 30) / 64); // low notes 0, high notes 1

export const SCENES = {
  auto: 'Auto (changes)',
  radar: 'Radar',
  aurora: 'Aurora',
  drift: 'Drift',
  tide: 'Tide',
  bloom: 'Bloom',
  constellation: 'Constellation',
  flow: 'Flow',
  plaza: 'Plaza',
  fountain: 'Fountain',
  memphis: 'Memphis',
  tunnel: 'Tunnel',
  shards: 'Shards',
  scope: 'Scope',
  mosaic: 'Mosaic',
};
const PASTELS = [330, 175, 265, 22, 195, 300]; // pink, teal, lavender, peach, sky, orchid
const TRAILS = { flow: 0.06, drift: 0.35 }; // scenes that fade rather than clear
const AUTO_BARS = 32; // auto mode changes scene at least this often (sections change it too)

// Lenses re-frame whatever scene is playing. [name, weight]
const LENSES = [['none', 4], ['tilt', 2], ['mirror', 1.2], ['kaleido', 1.2], ['wall', 1], ['pixel', 0.7], ['echo', 1.2]];
// Lenses that suit each kind of section.
const LENS_FOR = {
  breakdown: ['echo', 'none'], still: ['echo', 'none'], duo: ['none', 'tilt'], solo: ['tilt', 'none', 'echo'],
  perc: ['wall', 'pixel'], pulse: ['wall', 'pixel'], drop: ['kaleido', 'mirror', 'wall'], lift: ['kaleido', 'mirror'],
  rise: ['kaleido', 'mirror'], glimmer: ['kaleido'], tide: ['echo'], feature: ['mirror', 'tilt'], halftime: ['echo', 'tilt'],
};
// Splinter leans on the wilder lenses.
const SPLINTER_LENSES = [['slice', 2], ['kaleido', 2], ['echo', 2], ['droste', 1.5], ['wall', 1], ['pixel', 1], ['mirror', 1], ['tilt', 0.5], ['none', 0.6]];
Object.assign(LENS_FOR, {
  roller: ['slice', 'droste', 'none'], jungle: ['slice', 'wall', 'pixel'], splinter: ['pixel', 'slice', 'wall'],
  atmos: ['echo', 'none'], reese: ['droste', 'echo', 'kaleido'],
});
const hash = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const GLYPHS = '01░▒▓█<>/\\+×#=:;';
const BIG_SECTIONS = ['breakdown', 'drop', 'lift', 'still', 'rise', 'perc', 'atmos', 'splinter', 'jungle'];
const pickW = (items) => {
  let total = 0;
  for (const [, w] of items) total += w;
  let r = Math.random() * total;
  for (const [v, w] of items) if ((r -= w) <= 0) return v;
  return items[0][0];
};

export class Visuals {
  constructor(canvas, ids) {
    this.canvas = canvas;
    this.out = canvas.getContext('2d');
    this.buf = document.createElement('canvas');
    this.ctx = this.buf.getContext('2d');
    this.snap = document.createElement('canvas');
    this.snapAlpha = 0;
    this.fb = [document.createElement('canvas'), document.createElement('canvas')]; // echo feedback
    this.small = document.createElement('canvas'); // pixel lens
    this.lens = 'none';
    this.flashTile = -1;

    this.ids = ids;
    this.items = []; // short-lived note shapes
    this.waves = []; // expanding rings from kicks and chord changes
    this.stars = []; // constellation stars
    this.lastStar = {};
    this.bands = { low: 0, mid: 0, high: 0 };
    this.level = 0;
    this.kick = 0;
    this.snare = 0;
    this.hat = 0;
    this.chordGlow = 0;
    this.intensity = 0;
    this.sweepStart = 0;
    this.barDur = 4;
    this.hue = 0;
    this.hueTarget = 0;
    this.t = 0;
    this.last = performance.now();
    this.slow = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.3 : 1;

    this.readColors();
    this.style = 'ambient';
    this.sceneList = Object.keys(SCENES).filter((s) => s !== 'auto');
    this.drops = [];
    this.ripples = [];
    this.shapes = [];
    this.spawnCarry = 0;
    this.glitch = 0;
    this.audioNow = 0;
    const scan = document.createElement('canvas');
    scan.width = 1;
    scan.height = 3;
    const sc = scan.getContext('2d');
    sc.fillStyle = 'rgba(0, 0, 0, 0.55)';
    sc.fillRect(0, 2, 1, 1);
    this.scanPattern = this.out.createPattern(scan, 'repeat');
    this.field = Array.from({ length: 260 }, () => this.newStar(true));
    this.particles = [];

    this.vary('default');
    this.resize();
    addEventListener('resize', () => this.resize());
    this.setMode('auto');
  }

  readColors() {
    const css = getComputedStyle(document.body);
    this.colors = Object.fromEntries(this.ids.map((id) => [id, css.getPropertyValue(`--${id}`).trim() || '#9cf']));
  }

  // A style brings its own layers (rings, colours), palette and scene rotation.
  get lenses() {
    return this.style === 'splinter' ? SPLINTER_LENSES : LENSES;
  }

  setStyle(style, ids, scenes) {
    this.style = style;
    if (!this.lenses.some(([n]) => n === this.lens)) this.lens = pickW(this.lenses);
    this.ids = ids;
    this.sceneList = scenes;
    this.readColors();
    this.items = [];
    this.stars = [];
    this.lastStar = {};
    if (this.mode === 'auto' && !scenes.includes(this.scene)) this.switchTo(scenes[0]);
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = this.canvas.getBoundingClientRect();
    this.w = r.width;
    this.h = r.height;
    for (const c of [this.canvas, this.buf, this.snap, ...this.fb]) {
      c.width = r.width * dpr;
      c.height = r.height * dpr;
    }
    this.out.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.particles = [];
  }

  // Each seed gets its own palette, symmetry and motion.
  vary(seed) {
    const rng = makeRng(`${seed}:visuals`);
    this.v = {
      hueBase: rng.range(0, 360),
      hueSpread: rng.range(25, 70),
      symmetry: rng.pick([5, 6, 7, 8, 9, 12]),
      spin: rng.pick([-1, 1]) * rng.range(0.6, 1.4),
      flowScale: rng.range(0.0016, 0.0042),
      twist: rng.range(-1, 1),
      sat: rng.range(55, 85),
    };
    this.lens = rng.weighted(this.lenses);
    this.sv = {};
    for (const scene of ['plaza', 'fountain', 'memphis', 'tunnel', 'shards', 'scope', 'mosaic']) this.sv[scene] = this.sceneVariant(scene, rng);
  }

  // Per-seed versions of the mallwave scenes.
  sceneVariant(scene, rng = { pick: (a) => a[Math.floor(Math.random() * a.length)] }) {
    if (scene === 'plaza') return { time: rng.pick(['dusk', 'dusk', 'night', 'dawn']), palms: rng.pick([0, 2, 4, 4]), stripes: rng.pick([6, 9, 12]) };
    if (scene === 'fountain') return { cols: rng.pick([4, 6, 8]), jets: rng.pick([3, 3, 5]) };
    if (scene === 'tunnel') return { sides: rng.pick([3, 4, 5, 6, 8, 40]), twist: rng.pick([-1, 1]) * rng.pick([0.05, 0.15, 0.3]), gaps: rng.pick([0.15, 0.35, 0.55]) };
    if (scene === 'shards') return { cols: rng.pick([5, 7, 9]), rows: rng.pick([3, 5, 6]) };
    if (scene === 'scope') return { copies: rng.pick([3, 5, 6, 8]), lag: rng.pick([7, 13, 29, 61]) };
    if (scene === 'mosaic') return { cols: rng.pick([12, 18, 24]), glyphs: rng.pick([true, false]) };
    return { min: rng.pick([10, 14, 20]), bg: rng.pick(['dots', 'grid', 'stripes']) };
  }

  // A new arrangement section: maybe a new lens, palette turn or scene.
  section(sec) {
    const big = BIG_SECTIONS.includes(sec.id);
    let changed = false;
    if (big || Math.random() < 0.45) {
      const prefer = LENS_FOR[sec.id];
      const lens = prefer && Math.random() < 0.7 ? prefer[Math.floor(Math.random() * prefer.length)] : pickW(this.lenses.filter(([n]) => n !== this.lens));
      if (lens !== this.lens) {
        this.lens = lens;
        changed = true;
      }
    }
    if (big || Math.random() < 0.3) {
      const turn = this.style === 'mallwave' ? 60 : rand(40, 100); // mallwave steps through its pastels
      this.v.hueBase = (this.v.hueBase + (Math.random() < 0.5 ? -turn : turn) + 360) % 360;
      changed = true;
    }
    if (Math.random() < 0.35) this.sv[this.scene] &&= this.sceneVariant(this.scene);
    if (this.mode === 'auto' && (big ? Math.random() < 0.6 : Math.random() < 0.15)) {
      const others = this.sceneList.filter((s) => s !== this.scene);
      this.switchTo(others[Math.floor(Math.random() * others.length)]);
    } else if (changed) this.takeSnapshot();
    this.sectionFlash = 1;
    if (this.scene === 'fountain') for (let j = 0; j < (this.sv.fountain?.jets ?? 3); j++) for (let i = 0; i < 25; i++) this.spawnDrop(j, this.col(j, 85), 1.2);
    if (this.scene === 'memphis') for (let i = 0; i < 6; i++) this.addShape(['keys', 'bass', 'lead', 'vibes', 'pad', 'beat'][i], performance.now());
  }

  // A new mode: the palette swings to the mode's colour, the picture brightens or darkens,
  // and everything gets a jolt.
  modeChange({ mood }) {
    this.takeSnapshot();
    this.snapAlpha = 0.8;
    this.v.hueBase = mood.hue;
    this.hue = 0;
    this.hueTarget = 0;
    this.moodLight = Math.max(0, mood.bright / 5);
    this.moodDark = Math.max(0, -mood.bright / 7);
    this.modeFlash = 1;
    this.kick = 1;
    this.snare = 1;
    this.waves.push({ born: performance.now(), life: 2500, strength: 2, chord: true });
    this.lens = pickW(this.lenses.filter(([n]) => n !== this.lens));
    if (this.mode === 'auto') {
      const others = this.sceneList.filter((s) => s !== this.scene);
      this.switchTo(others[Math.floor(Math.random() * others.length)]);
    }
    if (this.scene === 'shards') this.shatter(1);
    if (this.scene === 'fountain') for (let j = 0; j < (this.sv.fountain?.jets ?? 3); j++) for (let i = 0; i < 40; i++) this.spawnDrop(j, this.col(j, 85), 1.4);
  }

  takeSnapshot() {
    const s = this.snap.getContext('2d');
    s.clearRect(0, 0, this.snap.width, this.snap.height);
    s.drawImage(this.canvas, 0, 0);
    this.snapAlpha = 1;
  }

  // Colour from the current palette: offset in palette steps.
  col(step, light = 65, alpha = 1) {
    if (this.style === 'splinter') {
      // Acid: fully saturated, hues spread wide and always on the move.
      const h = (this.v.hueBase + this.hue + step * 137.5 + 720) % 360;
      return `hsla(${h.toFixed(0)}, 100%, ${Math.min(75, light - 5)}%, ${alpha})`;
    }
    if (this.style === 'mallwave') {
      const i = Math.floor(Math.abs(step + this.v.hueBase / 60)) % PASTELS.length;
      const h = (PASTELS[i] + this.hue * 0.25 + 360) % 360;
      return `hsla(${h.toFixed(0)}, 90%, ${Math.min(90, light + 8)}%, ${alpha})`;
    }
    const h = (this.v.hueBase + this.hue + step * this.v.hueSpread + 720) % 360;
    return `hsla(${h.toFixed(0)}, ${this.v.sat.toFixed(0)}%, ${light}%, ${alpha})`;
  }

  setMode(mode) {
    this.mode = SCENES[mode] ? mode : 'auto';
    const next = this.mode === 'auto' ? (this.sceneList.includes(this.scene) ? this.scene : this.sceneList[0]) : this.mode;
    if (next !== this.scene) this.switchTo(next);
  }

  switchTo(scene) {
    // Keep a picture of the old scene and fade it out over the new one.
    if (this.scene) this.takeSnapshot();
    this.scene = scene;
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.particles = [];
  }

  bar(now, barDur, intensity, bar) {
    this.sweepStart = now;
    this.barDur = barDur;
    this.intensity = intensity;
    if (this.mode === 'auto' && bar > 0 && bar % AUTO_BARS === 0) {
      const others = this.sceneList.filter((s) => s !== this.scene);
      this.switchTo(others[Math.floor(Math.random() * others.length)]);
    } else if (this.style === 'splinter' && bar > 0) {
      // Splinter cuts fast: new lenses every few bars, new scenes every eight.
      if (bar % 4 === 0 && Math.random() < 0.5) {
        this.lens = pickW(this.lenses.filter(([n]) => n !== this.lens));
        this.takeSnapshot();
        this.snapAlpha = 0.6;
      }
      if (this.mode === 'auto' && bar % 8 === 0 && Math.random() < 0.5) {
        const others = this.sceneList.filter((s) => s !== this.scene);
        this.switchTo(others[Math.floor(Math.random() * others.length)]);
      }
    }
  }

  chord(chord) {
    // Each chord root leans the palette a little; a soft wave marks the change.
    this.hueTarget = ((((chord.root % 12) + 12) % 12) / 12) * 80 - 40;
    this.chordGlow = 1;
    this.waves.push({ born: performance.now(), life: 5000, strength: 0.6, chord: true });
  }

  setBands(bands, level) {
    // Fast attack, slower release, so visuals jump with hits and settle gently.
    for (const k of ['low', 'mid', 'high']) {
      const target = clamp01(bands[k]);
      const rate = target > this.bands[k] ? 0.5 : 0.08;
      this.bands[k] += (target - this.bands[k]) * rate;
    }
    this.level += (clamp01(level * 4) - this.level) * 0.12;
  }

  note(id, midi) {
    const now = performance.now();
    if (id === 'glitch') {
      // 1 stutter, 2 tape-stop, 3 crush, 4 debris
      this.glitchHit = Math.max(this.glitchHit ?? 0, midi === 4 ? 0.35 : 1);
      if (midi === 2) this.melt = 1;
      if (midi === 1 || midi === 3) this.mosh = 1;
      if (midi !== 4) return;
    }
    if (id === 'beat' && (midi === 38 || midi === 36) && this.scene === 'shards') this.shatter(midi === 38 ? 1 : 0.35);
    if (id === 'beat') {
      if (midi === 0) return; // a drum section starting
      if (midi === 36) {
        this.kick = 1;
        this.flashTile = Math.floor(Math.random() * 9);
        this.waves.push({ born: now, life: 1800, strength: 1 });
      } else if ([38, 39, 40].includes(midi)) this.snare = 1;
      else if (midi === 37 || midi === 45) this.snare = 0.6;
      else this.hat = Math.min(1, this.hat + 0.6);
      if (![36, 38, 39, 40].includes(midi)) return; // only kicks and snares become shapes
    }
    const ring = this.ids.indexOf(id);
    const big = ['drone', 'ocean', 'bass', 'mall'].includes(id);
    this.items.push({
      id, ring, midi, big, color: this.colors[id], born: now,
      life: big ? 6000 : 2600, angle: pcAngle(midi),
      x: rand(0.05, 0.95), y: rand(0.08, 0.5),
    });
    if (this.items.length > 300) this.items.splice(0, this.items.length - 300);
    if (midi && id !== 'ocean' && id !== 'beat') this.addStar(id, midi, now);
    this.recolourParticles(ring, midi);
    if (this.scene === 'fountain') this.burst(id, midi);
    if (this.scene === 'memphis') this.addShape(id, now);
  }

  draw(now, playing) {
    this.audioNow = now;
    this.playing = playing;
    const tNow = performance.now();
    const dt = Math.min(0.1, (tNow - this.last) / 1000) * this.slow;
    this.last = tNow;
    this.t += dt;

    // Envelopes decay between hits.
    this.kick *= Math.exp(-dt * 7);
    this.snare *= Math.exp(-dt * 9);
    this.hat *= Math.exp(-dt * 10);
    this.chordGlow *= Math.exp(-dt * 1.2);
    this.hue += (this.hueTarget - this.hue) * Math.min(1, dt * 0.4);

    this.items = this.items.filter((it) => tNow - it.born < it.life);
    this.waves = this.waves.filter((w) => tNow - w.born < w.life);

    const { ctx, w, h } = this;
    ctx.save();
    const trail = TRAILS[this.scene];
    if (trail) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${trail})`;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    } else ctx.clearRect(0, 0, w, h);
    this[this.scene](ctx, w, h, now, playing, tNow, dt);
    ctx.restore();

    if (this.style === 'splinter') this.hue += dt * 18 * (1 + 2 * this.intensity);
    this.composite(dt);
    if (this.style === 'mallwave') this.vhs(dt);
    if (this.style === 'splinter') this.splinterFX(dt);
  }

  // VHS look: colour ghosting on hits, scanlines, the odd tracking glitch and an OSD.
  vhs(dt) {
    const o = this.out;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = W / this.w;
    const shift = (2 + 7 * this.snare + 3 * this.kick) * dpr;
    o.globalCompositeOperation = 'screen';
    o.globalAlpha = 0.14 + 0.22 * this.snare;
    o.drawImage(this.canvas, shift, 0);
    o.globalAlpha = 0.08 + 0.1 * this.snare;
    o.drawImage(this.canvas, -shift * 0.7, 0);
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 0.28;
    o.fillStyle = this.scanPattern;
    o.fillRect(0, 0, W, H);
    o.globalAlpha = 1;

    if (this.glitch <= 0 && Math.random() < dt / 14) {
      this.glitch = rand(0.15, 0.4);
      this.glitchY = rand(0.1, 0.9) * H;
      this.glitchH = rand(0.02, 0.08) * H;
    }
    if (this.glitch > 0) {
      this.glitch -= dt;
      const off = rand(-30, 30) * dpr;
      o.drawImage(this.canvas, 0, this.glitchY, W, this.glitchH, off, this.glitchY, W, this.glitchH);
      o.fillStyle = 'rgba(255, 255, 255, 0.25)';
      for (let i = 0; i < 4; i++) o.fillRect(0, this.glitchY + rand(0, this.glitchH), W, rand(1, 2) * dpr);
    }

    const s = Math.floor(this.audioNow);
    const tc = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    o.font = `${15 * dpr}px ui-monospace, Menlo, monospace`;
    o.fillStyle = 'rgba(255, 255, 255, 0.72)';
    o.shadowColor = 'rgba(110, 243, 229, 0.8)';
    o.shadowBlur = 6 * dpr;
    o.textAlign = 'left';
    o.fillText(this.playing ? 'PLAY ▶' : 'STOP ■', 24 * dpr, 84 * dpr);
    o.textAlign = 'right';
    o.fillText(`SP ${tc}`, W - 24 * dpr, 84 * dpr);
    o.shadowBlur = 0;
  }

  composite(dt) {
    const o = this.out;
    const W = this.canvas.width;
    const H = this.canvas.height;
    o.clearRect(0, 0, W, H);

    // The whole picture breathes with the kick and the low end.
    const zoom = 1 + (this.style === 'splinter' ? 0.06 : 0.018) * this.kick + 0.01 * this.bands.low;
    o.save();
    o.translate(W / 2, H / 2);
    o.scale(zoom, zoom);
    o.translate(-W / 2, -H / 2);
    this.drawLens(o, W, H);
    o.restore();
    this.sectionFlash = (this.sectionFlash ?? 0) * Math.exp(-dt * 2.5);

    if (this.snapAlpha > 0) {
      o.globalAlpha = this.snapAlpha ** 1.5;
      o.drawImage(this.snap, 0, 0);
      o.globalAlpha = 1;
      this.snapAlpha -= dt / 3;
    }

    // The mode's mood: dark modes close in with a vignette, bright ones glow.
    this.modeFlash = (this.modeFlash ?? 0) * Math.exp(-dt * 1.5);
    if (this.moodDark > 0.01) {
      const g = o.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'transparent');
      g.addColorStop(1, `rgba(0, 0, 0, ${0.55 * this.moodDark})`);
      o.fillStyle = g;
      o.fillRect(0, 0, W, H);
    }
    if (this.moodLight > 0.01 || this.modeFlash > 0.01) {
      o.globalCompositeOperation = 'screen';
      const g = o.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.7);
      g.addColorStop(0, this.col(0, 75, 0.12 * (this.moodLight ?? 0) + 0.45 * this.modeFlash));
      g.addColorStop(1, 'transparent');
      o.fillStyle = g;
      o.fillRect(0, 0, W, H);
      o.globalCompositeOperation = 'source-over';
    }

    // Snares and chord changes wash a little colour over everything.
    const wash = 0.05 * this.snare + 0.05 * this.chordGlow;
    if (wash > 0.003) {
      const g = o.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, this.col(1, 70, wash));
      g.addColorStop(1, 'transparent');
      o.fillStyle = g;
      o.fillRect(0, 0, W, H);
    }
  }

  // ---- Lenses: ways of re-framing the scene buffer onto the screen ----
  drawLens(o, W, H) {
    const b = this.buf;
    const t = this.t;
    switch (this.lens) {
      case 'tilt': {
        // A slow, drifting camera.
        o.translate(W / 2, H / 2);
        o.rotate(Math.sin(t * 0.13) * 0.05);
        const s = 1.12 + 0.04 * Math.sin(t * 0.09);
        o.scale(s, s);
        o.drawImage(b, -W / 2 + Math.sin(t * 0.07) * W * 0.03, -H / 2);
        break;
      }
      case 'mirror':
        o.drawImage(b, 0, 0, W / 2, H, 0, 0, W / 2, H);
        o.translate(W, 0);
        o.scale(-1, 1);
        o.drawImage(b, 0, 0, W / 2, H, 0, 0, W / 2, H);
        break;
      case 'kaleido': {
        const n = this.v.symmetry % 2 ? this.v.symmetry + 1 : this.v.symmetry;
        const cx = W / 2;
        const cy = H / 2;
        const R = Math.hypot(W, H) / 2;
        const a = TAU / n;
        for (let i = 0; i < n; i++) {
          o.save();
          o.translate(cx, cy);
          o.rotate(i * a + t * 0.04 * this.v.spin);
          if (i % 2) o.scale(1, -1);
          o.beginPath();
          o.moveTo(0, 0);
          o.arc(0, 0, R, -0.002, a + 0.002);
          o.closePath();
          o.clip();
          o.drawImage(b, -cx, -cy * 0.6);
          o.restore();
        }
        break;
      }
      case 'wall': {
        // A wall of TVs in a shop window; the kick lights one up.
        const g = this.style === 'mallwave' ? 3 : 2;
        const gap = Math.min(W, H) * 0.012;
        const tw = (W - gap * (g + 1)) / g;
        const th = (H - gap * (g + 1)) / g;
        o.fillStyle = '#05010c';
        o.fillRect(0, 0, W, H);
        for (let i = 0; i < g * g; i++) {
          const x = gap + (i % g) * (tw + gap);
          const y = gap + Math.floor(i / g) * (th + gap);
          o.save();
          o.globalAlpha = 0.75 + (i === this.flashTile % (g * g) ? 0.25 * this.kick : 0);
          if (i % 2) {
            o.translate(x + tw, y);
            o.scale(-1, 1);
            o.drawImage(b, 0, 0, tw, th);
          } else o.drawImage(b, x, y, tw, th);
          o.restore();
        }
        break;
      }
      case 'pixel': {
        const size = 7 + 8 * this.kick + 4 * (1 - this.level);
        const pw = Math.max(8, Math.round(W / size));
        const ph = Math.max(6, Math.round(H / size));
        if (this.small.width !== pw || this.small.height !== ph) {
          this.small.width = pw;
          this.small.height = ph;
        }
        const s = this.small.getContext('2d');
        s.clearRect(0, 0, pw, ph);
        s.drawImage(b, 0, 0, pw, ph);
        o.imageSmoothingEnabled = false;
        o.drawImage(this.small, 0, 0, W, H);
        o.imageSmoothingEnabled = true;
        break;
      }
      case 'echo': {
        // Video feedback: the last frame, slightly zoomed and turned, under the new one.
        const [prev, next] = this.fb;
        const f = next.getContext('2d');
        f.setTransform(1, 0, 0, 1, 0, 0);
        f.clearRect(0, 0, W, H);
        f.globalAlpha = 0.84;
        f.translate(W / 2, H / 2);
        f.rotate(0.006 * this.v.spin);
        f.scale(1.025, 1.025);
        f.drawImage(prev, -W / 2, -H / 2);
        f.setTransform(1, 0, 0, 1, 0, 0);
        f.globalAlpha = 1;
        f.drawImage(b, 0, 0);
        this.fb = [next, prev];
        o.drawImage(next, 0, 0);
        break;
      }
      case 'slice': {
        // Horizontal bands slide against each other, harder on the beat.
        const n = 14;
        const bh = H / n;
        for (let i = 0; i < n; i++) {
          const off = (Math.sin(t * 1.7 + i * 1.3) * 0.03 + (hash(i + Math.floor(t * 4)) - 0.5) * 0.12 * (this.kick + this.snare)) * W;
          o.drawImage(b, 0, i * bh, W, bh, off, i * bh, W, bh);
          if (off > 0) o.drawImage(b, W - off, i * bh, off, bh, 0, i * bh, off, bh);
          else o.drawImage(b, 0, i * bh, -off, bh, W + off, i * bh, -off, bh);
        }
        break;
      }
      case 'droste': {
        // The picture inside itself, again and again, turning.
        o.drawImage(b, 0, 0);
        for (let k = 1; k < 5; k++) {
          const s = 0.62 ** k * (1 + 0.08 * this.kick);
          o.save();
          o.globalAlpha = 0.85;
          o.translate(W / 2, H / 2);
          o.rotate(k * 0.2 * Math.sin(t * 0.3) * this.v.spin);
          o.scale(s, s);
          o.drawImage(b, -W / 2, -H / 2);
          o.strokeStyle = this.col(k, 70, 0.8);
          o.lineWidth = 3 / s;
          o.strokeRect(-W / 2, -H / 2, W, H);
          o.restore();
        }
        break;
      }
      default:
        o.drawImage(b, 0, 0);
    }
  }

  // ---- Splinter overlay: torn slices, colour fringing, datamoshed blocks, rare strobes ----
  canFlash() {
    // At most ~3 full-screen flashes a second, and none if the system asks for reduced motion.
    const now = performance.now();
    if (this.slow < 1 || now - (this.lastFlash ?? 0) < 340) return false;
    this.lastFlash = now;
    return true;
  }

  splinterFX(dt) {
    const o = this.out;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dpr = W / this.w;
    this.glitchHit = (this.glitchHit ?? 0) * Math.exp(-dt * 5);
    this.mosh = (this.mosh ?? 0) * Math.exp(-dt * 2.5);
    this.melt = (this.melt ?? 0) * Math.exp(-dt * 1.2);

    // Colour fringing: offset copies added on top, wider on hits.
    const split = (3 + 14 * this.glitchHit + 6 * this.snare) * dpr;
    o.globalCompositeOperation = 'lighter';
    o.globalAlpha = 0.12 + 0.25 * this.glitchHit;
    o.drawImage(this.canvas, split, 0);
    o.drawImage(this.canvas, -split, split * 0.3);
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;

    // Torn slices on glitches and some snares.
    const tear = this.glitchHit + (this.snare > 0.8 ? 0.4 : 0);
    if (tear > 0.15) {
      for (let i = 0; i < 2 + 8 * tear; i++) {
        const y = Math.random() * H;
        const sh = (2 + Math.random() * 40 * tear) * dpr;
        o.drawImage(this.canvas, 0, y, W, sh, (Math.random() - 0.5) * 120 * tear * dpr, y, W, sh);
      }
    }

    // Datamosh: blocks of an old frame smeared over the new one.
    this.moshBuf ??= document.createElement('canvas');
    if (this.mosh > 0.08) {
      for (let i = 0; i < 12 * this.mosh; i++) {
        const bw = (20 + Math.random() * 120) * dpr;
        const bh = (10 + Math.random() * 80) * dpr;
        const x = Math.random() * (W - bw);
        const y = Math.random() * (H - bh);
        o.drawImage(this.moshBuf, x, y, bw, bh, x + (Math.random() - 0.5) * 30 * dpr, y + (Math.random() - 0.3) * 20 * dpr, bw, bh);
      }
    } else if (this.moshBuf.width !== W || this.moshBuf.height !== H || Math.random() < 0.3) {
      this.moshBuf.width = W;
      this.moshBuf.height = H;
      this.moshBuf.getContext('2d').drawImage(this.canvas, 0, 0);
    }

    // Tape-stop: the picture sags and drains.
    if (this.melt > 0.05) {
      const m = this.melt;
      for (let x = 0; x < W; x += 24 * dpr) {
        const drop = hash(x) * 80 * m * dpr;
        o.drawImage(this.canvas, x, 0, 24 * dpr, H - drop, x, drop, 24 * dpr, H - drop);
      }
      o.fillStyle = `rgba(0, 0, 0, ${0.35 * m})`;
      o.fillRect(0, 0, W, H);
    }

    // Inversion strobe on big moments, rate-limited.
    if ((this.glitchHit > 0.9 || this.sectionFlash > 0.95) && this.canFlash()) {
      o.globalCompositeOperation = 'difference';
      o.fillStyle = 'rgba(255, 255, 255, 0.85)';
      o.fillRect(0, 0, W, H);
      o.globalCompositeOperation = 'source-over';
      this.glitchHit = 0.89;
      this.sectionFlash = 0.94;
    }
  }

  glow(x, y, r, color, alpha) {
    if (alpha <= 0.005 || r <= 0) return;
    const { ctx } = this;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'transparent');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }

  // ---- Radar: one ring per layer; blips placed by pitch class ----
  radar(ctx, w, h, now, playing, tNow) {
    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.min(w, h) * 0.42 * (1 + 0.03 * this.bands.low);
    const ringR = (i) => maxR * (0.25 + (0.75 * (i + 1)) / this.ids.length);
    const drumRing = this.ids.indexOf('beat');

    this.ids.forEach((id, i) => {
      const hit = i === drumRing ? this.kick : 0;
      ctx.lineWidth = 1 + hit * 3;
      ctx.strokeStyle = hit > 0.05 ? this.colors.beat : `rgba(160, 190, 255, ${0.07 + this.level * 0.12})`;
      ctx.globalAlpha = hit > 0.05 ? 0.3 + hit * 0.6 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR(i), 0, TAU);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;

    for (const wv of this.waves) {
      const age = (tNow - wv.born) / wv.life;
      ctx.strokeStyle = wv.chord ? this.col(0, 70, (1 - age) * 0.3) : this.col(2, 70, (1 - age) ** 2 * 0.35);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * age * 1.1, 0, TAU);
      ctx.stroke();
    }

    if (playing) {
      const p = ((now - this.sweepStart) / this.barDur) % 1;
      const a = p * TAU - Math.PI / 2;
      const grad = ctx.createConicGradient(a - 0.6, cx, cy);
      const alpha = 0.08 + 0.18 * this.bands.mid;
      grad.addColorStop(0, 'rgba(140, 180, 255, 0)');
      grad.addColorStop(0.095, `rgba(140, 180, 255, ${alpha})`);
      grad.addColorStop(0.0955, 'rgba(140, 180, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, TAU);
      ctx.fill();
    }

    for (const b of this.items) {
      const age = (tNow - b.born) / b.life;
      const r = ringR(b.ring);
      const x = cx + Math.cos(b.angle) * r;
      const y = cy + Math.sin(b.angle) * r;
      const size = (b.big ? 7 : 4) * (1 + age * 1.5) * (1 + this.bands.high * 0.6);
      ctx.globalAlpha = (1 - age) ** 2;
      ctx.fillStyle = b.color;
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  // ---- Aurora: curtains of light that swell with the bass and flare on hits ----
  aurora(ctx, w, h, now, playing, tNow) {
    const t = this.t;
    const energy = 0.3 + 0.4 * this.intensity + 0.5 * this.level + 0.6 * this.kick;
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 5; k++) {
      const base = h * (0.18 + k * 0.065);
      const amp = h * (0.045 + 0.02 * k) * (1 + this.bands.low * 1.4);
      const speed = 0.1 + k * 0.03 + this.bands.mid * 0.15;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 12) {
        const y = base
          + Math.sin(x * 0.0035 + t * speed + k * 1.7) * amp
          + Math.sin(x * 0.009 - t * (0.07 + k * 0.02)) * amp * 0.4;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.lineTo(w, base + h * 0.55);
      ctx.lineTo(0, base + h * 0.55);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, base - amp, 0, base + h * 0.45);
      g.addColorStop(0, 'transparent');
      g.addColorStop(0.12, this.col(k, 60 + this.bands.high * 15, 1));
      g.addColorStop(1, 'transparent');
      ctx.globalAlpha = Math.min(0.45, 0.1 * energy);
      ctx.fillStyle = g;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Notes are stars; hats scatter faint sparkles.
    for (const s of this.items) {
      const age = (tNow - s.born) / s.life;
      this.glow(s.x * w, s.y * h, (s.big ? 40 : 16) * (1 + age), s.color, (1 - age) ** 2 * 0.85);
    }
    if (this.hat > 0.3 && Math.random() < 0.5) {
      this.items.push({ big: false, color: this.col(3, 85), born: tNow, life: 900, x: rand(0, 1), y: rand(0, 0.45) });
    }
  }

  // ---- Drift: starfield that warps forward on kicks; notes rise like embers ----
  newStar(anyZ = false) {
    return { x: rand(-1, 1), y: rand(-1, 1), z: anyZ ? rand(0.05, 1) : 1 };
  }

  drift(ctx, w, h, now, playing, tNow, dt) {
    const cx = w / 2;
    const cy = h / 2;
    const speed = (playing ? 0.015 + 0.05 * this.intensity : 0.006) * (1 + this.level * 1.5) + this.kick * 0.25;
    ctx.lineCap = 'round';
    for (const s of this.field) {
      const z0 = s.z;
      s.z -= speed * dt * 2;
      if (s.z <= 0.02) Object.assign(s, this.newStar());
      const x = cx + (s.x / s.z) * w * 0.5;
      const y = cy + (s.y / s.z) * h * 0.5;
      if (x < 0 || x > w || y < 0 || y > h) {
        Object.assign(s, this.newStar());
        continue;
      }
      const px = cx + (s.x / z0) * w * 0.5;
      const py = cy + (s.y / z0) * h * 0.5;
      ctx.globalAlpha = Math.min(1, (1 - s.z) * 1.3) * 0.85;
      ctx.strokeStyle = s.z < 0.3 ? this.col(0, 85) : '#d6deff';
      ctx.lineWidth = (1 - s.z) * 1.8 + 0.3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x + 0.1, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    const reach = Math.min(w, h) * 0.45;
    for (const e of this.items) {
      const age = (tNow - e.born) / e.life;
      const d = reach * (0.1 + age * 0.9);
      this.glow(cx + Math.cos(e.angle) * d, cy + Math.sin(e.angle) * d, (e.big ? 50 : 20) * (1 - age * 0.5), e.color, (1 - age) ** 1.5 * 0.7);
    }
    this.glow(cx, cy, Math.min(w, h) * (0.1 + 0.12 * this.bands.low), this.col(1, 70), 0.15 + 0.3 * this.kick);
  }

  // ---- Tide: a sea under a horizon; bass lifts the swell, kicks send waves ----
  tide(ctx, w, h, now, playing, tNow) {
    const t = this.t;
    const horizon = h * 0.42;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, 'transparent');
    sky.addColorStop(1, this.col(0, 60, 0.08 + 0.12 * this.level));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon);
    this.glow(w / 2, horizon, w * (0.3 + 0.08 * this.bands.low), this.col(1, 75), 0.35 + 0.35 * this.intensity + 0.2 * this.kick);

    const swell = 0.6 + 1.2 * this.bands.low + 0.4 * this.intensity;
    ctx.lineWidth = 1;
    for (let i = 0; i < 24; i++) {
      const p = i / 23;
      const y0 = horizon + (h - horizon) * p ** 1.8;
      const amp = (2 + 16 * p ** 2) * swell;
      ctx.strokeStyle = this.col(p * 1.5, 70, 0.05 + 0.2 * (1 - p) + 0.1 * this.bands.mid);
      ctx.beginPath();
      for (let x = 0; x <= w; x += 10) {
        const y = y0 + Math.sin(x * (0.012 - p * 0.008) + t * (0.5 + p * 0.4) + i) * amp;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    for (const wv of this.waves) {
      const age = (tNow - wv.born) / wv.life;
      const y = horizon + (h - horizon) * age ** 1.6;
      ctx.strokeStyle = this.col(2, 80, (1 - age) * 0.4 * wv.strength);
      ctx.lineWidth = 1 + 2 * (1 - age);
      ctx.beginPath();
      ctx.ellipse(w / 2, y, w * (0.1 + age * 0.7), 6 + age * 30, 0, 0, TAU);
      ctx.stroke();
    }
    for (const r of this.items) {
      const age = (tNow - r.born) / r.life;
      const depth = 0.15 + r.y * 1.5;
      const y = horizon + (h - horizon) * depth ** 1.8;
      const size = (r.big ? 160 : 70) * age * (0.3 + depth);
      ctx.globalAlpha = (1 - age) ** 2 * 0.8;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(r.x * w, y, size, size * 0.18, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // ---- Bloom: a slowly turning mandala; every note opens a ring of petals ----
  bloom(ctx, w, h, now, playing, tNow) {
    const cx = w / 2;
    const cy = h / 2;
    const n = this.v.symmetry;
    const maxR = Math.min(w, h) * 0.44;
    const rot = this.t * 0.05 * this.v.spin * (0.6 + this.intensity);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.globalCompositeOperation = 'lighter';

    // Frame: polygons that breathe with the bass.
    for (let k = 1; k <= 4; k++) {
      const r = maxR * (k / 4) * (1 + 0.04 * this.bands.low * k);
      ctx.strokeStyle = this.col(k, 70, 0.06 + 0.06 * this.bands.mid);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * TAU + (k % 2 ? 0 : Math.PI / n);
        i === 0 ? ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.stroke();
    }

    for (const p of this.items) {
      const age = (tNow - p.born) / p.life;
      const dist = maxR * (0.12 + 0.8 * height01(p.midi || 48)) * (0.85 + 0.3 * age);
      const len = (p.big ? 46 : 26) * (0.5 + age) * (1 + 0.5 * this.bands.high);
      const wid = len * 0.32;
      ctx.globalAlpha = (1 - age) ** 1.6 * 0.75;
      ctx.fillStyle = p.color;
      for (let i = 0; i < n; i++) {
        const a = p.angle + (i / n) * TAU;
        ctx.beginPath();
        ctx.ellipse(Math.cos(a) * dist, Math.sin(a) * dist, len, wid, a, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    for (const wv of this.waves) {
      const age = (tNow - wv.born) / wv.life;
      const r = maxR * age;
      ctx.strokeStyle = this.col(2, 75, (1 - age) ** 2 * 0.5 * wv.strength);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= n * 2; i++) {
        const a = (i / (n * 2)) * TAU;
        const rr = r * (i % 2 ? 0.86 : 1);
        i === 0 ? ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.stroke();
    }
    ctx.restore();
    this.glow(cx, cy, maxR * (0.18 + 0.15 * this.kick + 0.1 * this.bands.low), this.col(0, 75), 0.5 + 0.4 * this.kick);
  }

  // ---- Constellation: notes become stars, joined to the last note of their layer ----
  addStar(id, midi, now) {
    const pc = ((midi % 12) + 12) % 12;
    const star = {
      id, born: now, life: 14000, color: this.colors[id],
      x: 0.08 + (pc / 12) * 0.84 + rand(-0.03, 0.03),
      y: 0.88 - height01(midi) * 0.76 + rand(-0.03, 0.03),
      vx: rand(-0.004, 0.004), vy: rand(-0.004, 0.004),
      size: id === 'drone' ? 3.5 : 2.5,
    };
    const prev = this.lastStar[id];
    if (prev && now - prev.born < 6000) star.link = prev;
    this.lastStar[id] = star;
    this.stars.push(star);
    if (this.stars.length > 220) this.stars.shift();
  }

  constellation(ctx, w, h, now, playing, tNow, dt) {
    this.stars = this.stars.filter((s) => tNow - s.born < s.life);
    for (const s of this.stars) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    ctx.lineWidth = 1;
    for (const s of this.stars) {
      if (!s.link || tNow - s.link.born >= s.link.life) continue;
      const fade = Math.min(1 - (tNow - s.born) / s.life, 1 - (tNow - s.link.born) / s.link.life);
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = fade * (0.25 + 0.35 * this.bands.mid);
      ctx.beginPath();
      ctx.moveTo(s.link.x * w, s.link.y * h);
      ctx.lineTo(s.x * w, s.y * h);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const s of this.stars) {
      const age = (tNow - s.born) / s.life;
      const fresh = Math.max(0, 1 - (tNow - s.born) / 700);
      const twinkle = 0.75 + 0.25 * Math.sin(tNow * 0.004 + s.x * 40);
      const r = s.size * (1 + 2.5 * fresh + 0.8 * this.kick + 0.5 * this.hat);
      ctx.globalAlpha = (1 - age) * twinkle;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, r, 0, TAU);
      ctx.fill();
      this.glow(s.x * w, s.y * h, r * 6, s.color, (1 - age) * 0.25 + fresh * 0.4);
    }
    ctx.globalAlpha = 1;
  }

  // ---- Flow: particles carried on a shifting current; notes tint and push them ----
  recolourParticles(ring, midi) {
    if (!this.particles.length) return;
    const color = this.colors[this.ids[ring]];
    const fx = midi ? 0.1 + (((midi % 12) + 12) % 12) / 12 * 0.8 : rand(0, 1);
    const fy = rand(0.15, 0.85);
    for (let i = 0; i < 14; i++) {
      const p = this.particles[Math.floor(Math.random() * this.particles.length)];
      p.color = color;
      p.x = (fx + rand(-0.04, 0.04)) * this.w;
      p.y = (fy + rand(-0.04, 0.04)) * this.h;
      p.boost = 1;
    }
  }

  flow(ctx, w, h, now, playing, tNow, dt) {
    if (!this.particles.length) {
      this.particles = Array.from({ length: 700 }, (_, i) => ({
        x: rand(0, w), y: rand(0, h), color: this.col(i % 4, 70), boost: 0,
      }));
    }
    const s = this.v.flowScale;
    const t = this.t * 0.25;
    const speed = (25 + 90 * this.level + 70 * this.bands.low + 160 * this.kick) * dt;
    ctx.lineWidth = 1.2;
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      const a = (Math.sin(p.x * s + t) + Math.cos(p.y * s * 1.3 - t * 0.8) + this.v.twist) * Math.PI;
      const v = speed * (1 + p.boost * 2);
      const nx = p.x + Math.cos(a) * v;
      const ny = p.y + Math.sin(a) * v;
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.25 + 0.4 * p.boost + 0.15 * this.bands.high;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      p.x = nx;
      p.y = ny;
      p.boost *= Math.exp(-dt * 1.5);
      if (p.x < 0 || p.x > w || p.y < 0 || p.y > h || Math.random() < 0.002) {
        p.x = rand(0, w);
        p.y = rand(0, h);
        p.color = this.col(Math.floor(rand(0, 4)), 70);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Beat phase 0..1 within the current beat (falls back to a slow clock when stopped).
  beatPhase(now) {
    return this.playing ? (((now - this.sweepStart) / this.barDur) * 4) % 1 : (this.t * 0.4) % 1;
  }

  // ---- Plaza: a striped retro sun over a scrolling neon grid, palms either side ----
  plaza(ctx, w, h, now, playing, tNow) {
    const V = this.sv.plaza;
    const hz = h * 0.6;
    const sky = ctx.createLinearGradient(0, 0, 0, hz);
    if (V.time === 'night') {
      sky.addColorStop(0, 'rgba(4, 2, 16, 0.6)');
      sky.addColorStop(1, this.col(2, 35, 0.35 + 0.2 * this.bands.low));
    } else if (V.time === 'dawn') {
      sky.addColorStop(0, this.col(4, 60, 0.25));
      sky.addColorStop(0.6, this.col(3, 72, 0.4));
      sky.addColorStop(1, this.col(0, 78, 0.6 + 0.2 * this.bands.low));
    } else {
      sky.addColorStop(0, 'rgba(20, 8, 50, 0)');
      sky.addColorStop(0.55, this.col(2, 50, 0.22));
      sky.addColorStop(1, this.col(0, 62, 0.5 + 0.25 * this.bands.low));
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, hz);
    if (V.time === 'night') {
      // A fixed field of tiny stars, twinkling with the hi-hats.
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 90; i++) {
        const x = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
        const y = ((Math.sin(i * 78.233) * 12543.123) % 1 + 1) % 1;
        ctx.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(this.t * 0.8 + i)) + 0.3 * this.hat * (i % 3 === 0);
        ctx.fillRect(x * w, y * hz * 0.85, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
    }

    // Notes twinkle as four-point stars in the sky.
    for (const s of this.items) {
      const age = (tNow - s.born) / s.life;
      const x = s.x * w;
      const y = s.y * hz * 0.9;
      const r = (s.big ? 9 : 5) * (1 - age * 0.5);
      ctx.globalAlpha = (1 - age) ** 1.5;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(x, y - r * 2);
      ctx.quadraticCurveTo(x, y, x + r * 2, y);
      ctx.quadraticCurveTo(x, y, x, y + r * 2);
      ctx.quadraticCurveTo(x, y, x - r * 2, y);
      ctx.quadraticCurveTo(x, y, x, y - r * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // The sun: a gradient disc with bands cut out that scroll down slowly.
    const sr = Math.min(w, h) * (V.time === 'night' ? 0.13 : 0.2) * (1 + 0.075 * this.bands.low + 0.1 * this.kick);
    const sx = w / 2;
    const sy = hz - sr * (V.time === 'night' ? 2.2 : V.time === 'dawn' ? 0.75 : 0.3);
    const sunCols = { dusk: ['#fff3a8', '#ff9ad5', '#ff4f9a'], night: ['#f6f2ff', '#d6d0ff', '#9f96ff'], dawn: ['#fffbe0', '#ffd38a', '#ff8a5c'] }[V.time];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, hz);
    ctx.clip();
    this.glow(sx, sy, sr * 2.2, 'rgba(255, 120, 190, 0.5)', 0.6 + 0.3 * this.kick);
    const sun = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
    sunCols.forEach((c, i) => sun.addColorStop(i / 2, c));
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    const scroll = (this.t * 0.12) % 1;
    const n = V.time === 'night' ? 0 : V.stripes;
    for (let i = 0; i < n; i++) {
      const p = (i + scroll) / n;
      ctx.fillRect(sx - sr, sy + p * sr, sr * 2, 1 + p * sr * (0.8 / n));
    }
    ctx.restore();

    // Floor and grid: lines rush towards you, one per beat.
    const floor = ctx.createLinearGradient(0, hz, 0, h);
    floor.addColorStop(0, 'rgba(60, 10, 80, 0.85)');
    floor.addColorStop(1, 'rgba(20, 4, 40, 0.9)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, hz, w, h - hz);
    const glowLine = 0.35 + 0.5 * this.kick;
    ctx.strokeStyle = this.col(1, 70, glowLine);
    ctx.shadowColor = this.col(1, 70);
    ctx.shadowBlur = 8;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = -18; i <= 18; i++) {
      ctx.moveTo(w / 2, hz);
      ctx.lineTo(w / 2 + i * w * 0.11, h);
    }
    const p = this.beatPhase(now);
    for (let k = 0; k < 16; k++) {
      const z = k + 1 - p;
      if (z < 0.6) continue;
      const y = hz + (h - hz) / z;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = this.col(0, 75, 0.9);
    ctx.beginPath();
    ctx.moveTo(0, hz);
    ctx.lineTo(w, hz);
    ctx.stroke();

    const sway = Math.sin(this.t * 0.7) * (3 + 10 * this.bands.mid);
    const palms = [
      [0.08, 1.02, 0.62, 0.12, 1], [0.92, 1.02, 0.6, -0.12, -1],
      [0.2, 0.98, 0.42, -0.05, 0.8], [0.8, 0.98, 0.38, 0.06, -0.7],
    ].slice(0, V.palms);
    for (const [x, y, ph, lean, s] of palms) this.palm(ctx, w * x, h * y, h * ph, lean, sway * s);
  }

  palm(ctx, x, y, hgt, lean, sway) {
    const tx = x + lean * hgt + sway;
    const ty = y - hgt;
    ctx.strokeStyle = '#1a0a2e';
    ctx.fillStyle = '#1a0a2e';
    ctx.lineCap = 'round';
    ctx.lineWidth = hgt * 0.045;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + lean * hgt * 0.15, y - hgt * 0.55, tx, ty);
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI + (i / 7) * Math.PI + Math.sin(this.t * 0.9 + i) * 0.05;
      const len = hgt * (0.38 + 0.08 * Math.sin(i * 2.1));
      const ex = tx + Math.cos(a) * len;
      const ey = ty + Math.sin(a) * len * 0.35 + len * 0.45 * Math.abs(Math.cos(a)); // droop
      const cx = tx + Math.cos(a) * len * 0.5;
      const cy = ty - len * 0.25;
      ctx.lineWidth = hgt * 0.03;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.quadraticCurveTo(cx, cy, ex, ey);
      ctx.stroke();
      ctx.lineWidth = hgt * 0.012;
      for (let j = 1; j < 6; j++) {
        const q = j / 6;
        const px = (1 - q) ** 2 * tx + 2 * (1 - q) * q * cx + q * q * ex;
        const py = (1 - q) ** 2 * ty + 2 * (1 - q) * q * cy + q * q * ey;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a + 1.2) * hgt * 0.05 * (1 - q), py + hgt * 0.05 * (1 - q * 0.5));
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(a - 1.2) * hgt * 0.05 * (1 - q), py + hgt * 0.04 * (1 - q * 0.5));
        ctx.stroke();
      }
    }
    ctx.beginPath();
    ctx.arc(tx, ty, hgt * 0.025, 0, TAU);
    ctx.fill();
  }

  // ---- Fountain: a mall atrium; jets leap with the bass, notes throw coloured spray ----
  burst(id, midi) {
    const J = this.sv.fountain.jets;
    const jet = midi ? Math.floor(((((midi % 12) + 12) % 12) * J) / 12) : (J - 1) / 2;
    for (let i = 0; i < 10; i++) this.spawnDrop(jet, this.colors[id], 1.1);
  }

  spawnDrop(jet, color, power = 1) {
    if (this.drops.length > 1100) return;
    const { w, h } = this;
    const J = this.sv.fountain.jets;
    const mid = (J - 1) / 2;
    const x = w / 2 + (jet - mid) * w * (0.39 / J);
    const lift = h * (jet === mid ? 0.95 : 0.8 - 0.15 * Math.abs(jet - mid)) * (0.65 + 0.35 * this.bands.low + 0.35 * this.kick) * power;
    this.drops.push({ x, y: h * 0.8, vx: rand(-40, 40) * (1 + this.bands.mid), vy: -lift * rand(0.85, 1.05), color, jet });
  }

  fountain(ctx, w, h, now, playing, tNow, dt) {
    const hz = h * 0.62;
    // Columns and a skylight glow.
    this.glow(w / 2, 0, w * 0.5, this.col(4, 80), 0.25 + 0.15 * this.bands.mid);
    const cols = this.sv.fountain.cols;
    for (let i = 0; i < cols; i++) {
      const x = w * (0.08 + (i * 0.84) / (cols - 1));
      const g = ctx.createLinearGradient(x - w * 0.025, 0, x + w * 0.025, 0);
      g.addColorStop(0, this.col(i, 78, 0.04));
      g.addColorStop(0.5, this.col(i, 85, 0.16));
      g.addColorStop(1, this.col(i, 78, 0.04));
      ctx.fillStyle = g;
      ctx.fillRect(x - w * 0.025, h * 0.12, w * 0.05, hz - h * 0.12);
      ctx.fillRect(x - w * 0.034, h * 0.1, w * 0.068, h * 0.025);
    }
    // Chequered marble floor in perspective.
    const project = (X, z) => [w / 2 + (X * w * 0.32) / z, hz + ((h - hz) * 1.1) / z];
    for (let zi = 0; zi < 12; zi++) {
      const z1 = 1.1 + zi;
      const z2 = z1 + 1;
      for (let X = -8; X < 8; X++) {
        if ((X + zi) % 2) continue;
        const [ax, ay] = project(X, z1);
        const [bx] = project(X + 1, z1);
        const [cx, cy] = project(X + 1, z2);
        const [dx] = project(X, z2);
        ctx.fillStyle = this.col(X & 1 ? 0 : 1, 80, 0.07 + 0.08 / z1);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, ay);
        ctx.lineTo(cx, cy);
        ctx.lineTo(dx, cy);
        ctx.fill();
      }
    }
    // Basin.
    const by = h * 0.8;
    ctx.fillStyle = this.col(1, 70, 0.14);
    ctx.strokeStyle = this.col(1, 85, 0.5);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(w / 2, by, w * (this.sv.fountain.jets > 3 ? 0.28 : 0.24), h * 0.05, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();

    // Jets: steady flow plus extra on kicks and loud moments.
    this.spawnCarry += (60 + 160 * this.level + 400 * this.kick) * dt;
    while (this.spawnCarry >= 1) {
      this.spawnCarry--;
      const jet = Math.floor(rand(0, this.sv.fountain.jets));
      this.spawnDrop(jet, this.col(jet, 85));
    }
    const gravity = h * 1.15;
    ctx.globalCompositeOperation = 'lighter';
    this.drops = this.drops.filter((d) => {
      d.vy += gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.y > by && d.vy > 0) {
        if (Math.random() < 0.08) this.ripples.push({ x: d.x, born: tNow });
        return false;
      }
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x - 1.2, d.y - 1.2, 2.4, 2.4);
      return true;
    });
    ctx.globalAlpha = 1;
    this.ripples = this.ripples.filter((r) => tNow - r.born < 1200).slice(-60);
    ctx.lineWidth = 1;
    for (const r of this.ripples) {
      const age = (tNow - r.born) / 1200;
      ctx.strokeStyle = this.col(1, 85, (1 - age) * 0.5);
      ctx.beginPath();
      ctx.ellipse(r.x, by, 4 + age * 30, 1 + age * 6, 0, 0, TAU);
      ctx.stroke();
    }
    this.glow(w / 2, by, w * 0.15, this.col(0, 80), 0.2 + 0.5 * this.kick);
  }

  // ---- Memphis: bold pastel shapes that pop in with notes and bounce on the kick ----
  addShape(id, now) {
    const types = { keys: 'triangle', bass: 'circle', lead: 'squiggle', vibes: 'dots', pad: 'half', mall: 'stripes', beat: 'ring' };
    const type = types[id] ?? ['zigzag', 'cross', 'ring'][Math.floor(rand(0, 3))];
    this.shapes.push({
      type, color: this.colors[id] ?? this.col(Math.floor(rand(0, 6)), 75),
      x: rand(0.05, 0.95), y: rand(0.08, 0.92), vx: rand(-0.012, 0.012), vy: rand(-0.01, 0.01),
      rot: rand(0, TAU), vr: rand(-0.4, 0.4), size: rand(18, 46), born: now, life: rand(9000, 16000), pop: 0.6,
    });
    if (this.shapes.length > 45) this.shapes.shift();
  }

  memphis(ctx, w, h, now, playing, tNow, dt) {
    const V = this.sv.memphis;
    this.bgPatterns ??= {};
    if (!this.bgPatterns[V.bg]) {
      const c = document.createElement('canvas');
      c.width = c.height = 26;
      const g = c.getContext('2d');
      g.fillStyle = g.strokeStyle = 'rgba(255, 210, 240, 0.09)';
      if (V.bg === 'dots') {
        g.beginPath();
        g.arc(13, 13, 1.6, 0, TAU);
        g.fill();
      } else if (V.bg === 'grid') {
        g.fillRect(0, 0, 26, 1);
        g.fillRect(0, 0, 1, 26);
      } else {
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(-4, 30);
        g.lineTo(30, -4);
        g.stroke();
      }
      this.bgPatterns[V.bg] = ctx.createPattern(c, 'repeat');
    }
    ctx.fillStyle = this.bgPatterns[V.bg];
    ctx.fillRect(0, 0, w, h);
    while (this.shapes.length < V.min) this.addShape(['keys', 'bass', 'lead', 'vibes', 'pad'][Math.floor(rand(0, 5))], tNow - rand(0, 6000));
    this.shapes = this.shapes.filter((s) => tNow - s.born < s.life);
    for (const s of this.shapes) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vr * dt * (1 + this.bands.mid);
      s.pop *= Math.exp(-dt * 4);
      const age = (tNow - s.born) / s.life;
      const fade = Math.min(1, (tNow - s.born) / 700, (1 - age) * 5);
      const size = s.size * (1 + 0.15 * this.kick + s.pop) * (1 + 0.2 * this.bands.low);
      ctx.save();
      ctx.translate(s.x * w, s.y * h);
      ctx.rotate(s.rot);
      ctx.globalAlpha = fade;
      // Offset shadow, then the pastel shape with a dark outline.
      ctx.translate(5, 5);
      this.shapePath(ctx, s.type, size);
      ctx.fillStyle = 'rgba(15, 5, 30, 0.45)';
      ctx.strokeStyle = 'rgba(15, 5, 30, 0.45)';
      this.paintShape(ctx, s.type);
      ctx.translate(-5, -5);
      this.shapePath(ctx, s.type, size);
      ctx.fillStyle = s.color;
      ctx.strokeStyle = s.type === 'squiggle' || s.type === 'zigzag' || s.type === 'ring' ? s.color : '#1b0b33';
      this.paintShape(ctx, s.type);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  shapePath(ctx, type, r) {
    ctx.beginPath();
    ctx.lineWidth = type === 'squiggle' || type === 'zigzag' ? r * 0.18 : type === 'ring' ? r * 0.25 : 2.5;
    ctx.lineCap = ctx.lineJoin = 'round';
    switch (type) {
      case 'circle': ctx.arc(0, 0, r, 0, TAU); break;
      case 'ring': ctx.arc(0, 0, r * 0.8, 0, TAU); break;
      case 'half': ctx.arc(0, 0, r, Math.PI, TAU); ctx.closePath(); break;
      case 'triangle': ctx.moveTo(0, -r); ctx.lineTo(r * 0.9, r * 0.7); ctx.lineTo(-r * 0.9, r * 0.7); ctx.closePath(); break;
      case 'squiggle':
        ctx.moveTo(-r * 1.4, 0);
        for (let i = 0; i < 4; i++) ctx.quadraticCurveTo(-r * 1.05 + i * r * 0.7, i % 2 ? r * 0.6 : -r * 0.6, -r * 0.7 + i * r * 0.7, 0);
        break;
      case 'zigzag':
        ctx.moveTo(-r * 1.3, r * 0.3);
        for (let i = 0; i < 5; i++) ctx.lineTo(-r * 0.8 + i * r * 0.55, i % 2 ? r * 0.3 : -r * 0.3);
        break;
      case 'cross': ctx.rect(-r, -r * 0.22, r * 2, r * 0.44); ctx.rect(-r * 0.22, -r, r * 0.44, r * 2); break;
      case 'stripes': for (let i = 0; i < 4; i++) ctx.rect(-r, -r + i * r * 0.55, r * 2, r * 0.25); break;
      case 'dots': for (let i = 0; i < 9; i++) { const dx = ((i % 3) - 1) * r * 0.6; const dy = (Math.floor(i / 3) - 1) * r * 0.6; ctx.moveTo(dx + r * 0.14, dy); ctx.arc(dx, dy, r * 0.14, 0, TAU); } break;
    }
  }

  paintShape(ctx, type) {
    if (type === 'squiggle' || type === 'zigzag' || type === 'ring') ctx.stroke();
    else {
      ctx.fill();
      if (type !== 'dots' && type !== 'stripes') ctx.stroke();
    }
  }
  // ---- Tunnel: broken polygon rings rushing at you in time with the breaks ----
  tunnel(ctx, w, h, now, playing, tNow, dt) {
    const V = this.sv.tunnel;
    const speed = (playing ? 4 / this.barDur : 0.5) * (0.6 + 0.8 * this.intensity) + 3 * this.kick;
    this.tunnelPos = (this.tunnelPos ?? 0) + dt * speed;
    const base = Math.floor(this.tunnelPos);
    const off = this.tunnelPos - base;
    const cx = w / 2 + Math.sin(this.t * 0.7) * w * 0.08;
    const cy = h / 2 + Math.cos(this.t * 0.53) * h * 0.08;
    const R = Math.min(w, h) * 0.5;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 26; i >= 0; i--) {
      const id = base + i;
      const z = (i + 1 - off) * 0.3;
      const r = R / z;
      if (r > Math.max(w, h) * 1.6) continue;
      const fade = Math.min(1, (26 - i) / 6);
      const flash = this.snare * (hash(id) < 0.3 ? 1 : 0.2);
      const rot = id * V.twist + this.t * 0.2 * V.twist * 4;
      ctx.lineWidth = Math.max(0.6, (3 + 10 * this.kick) / z);
      ctx.strokeStyle = flash > 0.5 ? `rgba(255,255,255,${fade})` : this.col(id % 5, 60, fade * (0.5 + 0.5 * this.bands.mid));
      ctx.beginPath();
      const n = V.sides;
      for (let k = 0; k < n; k++) {
        if (hash(id * 31 + k) < V.gaps) continue; // splintered: segments missing
        const a1 = rot + (k / n) * TAU;
        const a2 = rot + ((k + 1) / n) * TAU;
        ctx.moveTo(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r);
        ctx.lineTo(cx + Math.cos(a2) * r, cy + Math.sin(a2) * r);
      }
      ctx.stroke();
    }
    // Notes streak out of the centre.
    for (const it of this.items) {
      const age = (tNow - it.born) / it.life;
      const d = (age * 1.6) ** 2 * Math.max(w, h);
      const x = cx + Math.cos(it.angle) * d;
      const y = cy + Math.sin(it.angle) * d;
      ctx.strokeStyle = it.color;
      ctx.globalAlpha = 1 - age;
      ctx.lineWidth = 2 + 4 * age;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(cx + Math.cos(it.angle) * d * 0.8, cy + Math.sin(it.angle) * d * 0.8);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    this.glow(cx, cy, R * 0.5, this.col(2, 70), 0.2 + 0.6 * this.kick);
  }

  // ---- Shards: the screen as broken glass that bursts apart on the snare ----
  makeShards() {
    const { cols, rows } = this.sv.shards;
    const pts = [];
    for (let y = 0; y <= rows; y++) {
      for (let x = 0; x <= cols; x++) {
        const edgeX = x === 0 || x === cols;
        const edgeY = y === 0 || y === rows;
        pts.push([(x + (edgeX ? 0 : rand(-0.4, 0.4))) / cols, (y + (edgeY ? 0 : rand(-0.4, 0.4))) / rows]);
      }
    }
    const at = (x, y) => pts[y * (cols + 1) + x];
    this.shardList = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const quad = [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)];
        const tris = Math.random() < 0.5 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
        for (const tri of tris) {
          const v = tri.map((i) => quad[i]);
          const c = [(v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][1] + v[1][1] + v[2][1]) / 3];
          this.shardList.push({ v, c, dx: 0, dy: 0, rot: 0, vx: 0, vy: 0, vr: 0, hue: Math.floor(rand(0, 5)), lit: 0 });
        }
      }
    }
    this.shardKey = `${cols}x${rows}`;
  }

  shatter(power) {
    if (!this.shardList) return;
    for (const s of this.shardList) {
      if (Math.random() > 0.35 + 0.6 * power) continue;
      const ax = s.c[0] - 0.5;
      const ay = s.c[1] - 0.5;
      s.vx += ax * rand(0.5, 2.2) * power;
      s.vy += ay * rand(0.5, 2.2) * power;
      s.vr += rand(-4, 4) * power;
      s.lit = Math.max(s.lit, power);
    }
  }

  shards(ctx, w, h, now, playing, tNow, dt) {
    const V = this.sv.shards;
    if (!this.shardList || this.shardKey !== `${V.cols}x${V.rows}`) this.makeShards();
    for (const it of this.items.slice(-6)) {
      const s = this.shardList[Math.floor(hash(it.born) * this.shardList.length)];
      if (s) s.lit = Math.max(s.lit, 0.7);
    }
    const k = 1 - Math.exp(-dt * 6); // spring back into place
    for (const s of this.shardList) {
      s.dx += s.vx * dt;
      s.dy += s.vy * dt;
      s.rot += s.vr * dt;
      s.vx *= 1 - k;
      s.vy *= 1 - k;
      s.vr *= 1 - k;
      s.dx -= s.dx * k * 0.6;
      s.dy -= s.dy * k * 0.6;
      s.rot -= s.rot * k * 0.6;
      s.lit *= Math.exp(-dt * 3);
      ctx.save();
      ctx.translate((s.c[0] + s.dx) * w, (s.c[1] + s.dy) * h);
      ctx.rotate(s.rot);
      ctx.beginPath();
      for (const [i, p] of s.v.entries()) {
        const x = (p[0] - s.c[0]) * w;
        const y = (p[1] - s.c[1]) * h;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
      const light = 18 + 40 * s.lit + 20 * this.bands.low * (s.hue % 2);
      ctx.fillStyle = this.col(s.hue, light, 0.55 + 0.4 * s.lit);
      ctx.fill();
      ctx.strokeStyle = this.col(s.hue + 2, 80, 0.4 + 0.6 * this.kick);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---- Scope: the actual waveform as tangled phase portraits and a spectrum floor ----
  scope(ctx, w, h, now, playing, tNow) {
    const V = this.sv.scope;
    const wave = this.wave;
    const spec = this.spec;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * (0.32 + 0.2 * this.level);
    ctx.globalCompositeOperation = 'lighter';
    if (wave && playing) {
      for (let c = 0; c < V.copies; c++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((c / V.copies) * TAU + this.t * 0.15);
        ctx.strokeStyle = this.col(c, 60, 0.55);
        ctx.lineWidth = 1.4 + 3 * this.kick;
        ctx.beginPath();
        for (let i = 0; i < 1024; i += 2) {
          const x = wave[i] * R * 2.2;
          const y = wave[i + V.lag] * R * 2.2;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
      // A ring that ripples with the waveform.
      ctx.strokeStyle = this.col(3, 70, 0.7);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= 256; i++) {
        const a = (i / 256) * TAU;
        const rr = R * 1.15 + wave[(i * 4) % 2048] * R * 0.8;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    if (spec && playing) {
      const n = 64;
      const bw = w / n;
      for (let i = 0; i < n; i++) {
        const v = spec[Math.floor(2 + i ** 1.6)] / 255;
        const bh = v * v * h * 0.35;
        ctx.fillStyle = this.col(i / 8, 55, 0.6);
        ctx.fillRect(i * bw, h - bh, bw - 2, bh);
        ctx.fillRect(w - (i + 1) * bw, 0, bw - 2, bh * 0.6);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- Mosaic: a grid of data cells flipped by hats, lit by notes, scrambled by snares ----
  mosaic(ctx, w, h, now, playing, tNow) {
    const V = this.sv.mosaic;
    const cols = V.cols;
    const cw = w / cols;
    const rows = Math.ceil(h / cw);
    const n = cols * rows;
    if (!this.cells || this.cells.length !== n) this.cells = Array.from({ length: n }, () => ({ v: 0, g: 0, hue: 0 }));
    // Events: notes light cells, hats flip a few, snares scramble a column, kicks invert a row.
    for (const it of this.items) {
      if (it.seen) continue;
      it.seen = true;
      const c = this.cells[Math.floor(hash(it.born + it.midi) * n)];
      Object.assign(c, { v: 1, g: Math.floor(hash(it.born) * GLYPHS.length), hue: it.ring });
    }
    if (this.hat > 0.5) for (let i = 0; i < 4; i++) this.cells[Math.floor(Math.random() * n)].v = Math.random() * 0.6;
    if (this.snare > 0.9) {
      const col = Math.floor(Math.random() * cols);
      for (let r = 0; r < rows; r++) this.cells[r * cols + col].v = Math.random();
    }
    if (this.kick > 0.95) {
      const row = Math.floor(Math.random() * rows);
      for (let c = 0; c < cols; c++) this.cells[row * cols + c].v = 1 - this.cells[row * cols + c].v * 0.5;
    }
    ctx.font = `${Math.floor(cw * 0.8)}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const c = this.cells[i];
      c.v *= 0.965;
      if (c.v < 0.02) continue;
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * cw;
      if (V.glyphs) {
        ctx.fillStyle = this.col(c.hue, 45 + 30 * c.v, c.v);
        ctx.fillText(GLYPHS[(c.g + Math.floor(this.t * 6 * c.v)) % GLYPHS.length], x + cw / 2, y + cw / 2);
      } else {
        ctx.fillStyle = this.col(c.hue, 30 + 40 * c.v, 0.25 + 0.75 * c.v);
        ctx.fillRect(x + 1, y + 1, cw - 2, cw - 2);
      }
    }
  }
}
