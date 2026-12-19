// Splinter: chopped-up breakbeats, reese bass, IDM blips and whole-mix glitches.
// Drum & bass tempo (around 170 bpm), 16 steps per bar. Everything is synthesised live.
import { Layer, DrumLayer, PadLayer } from './layers.js';
import { EPianoLayer } from './mall.js';
import { Harmony, mtof } from './music.js';

const euclid = (k, n) => Array.from({ length: n }, (_, i) => Math.floor(((i + 1) * k) / n) > Math.floor((i * k) / n));

// ---------- Breaks: a synthesised break, re-cut every bar ----------

// x accent, o ghost. These are our own patterns, written for this app.
const BREAKS = [
  { kick: 'x.........x.....', snare: '....x..o....x..o', hat: 'x.x.x.x.x.x.x.x.' }, // two-step
  { kick: 'x.....x...x.....', snare: '....x.o..o..x...', hat: '..x...x...x...x.', ride: 'x.x.x.x.x.x.x.x.' }, // roller
  { kick: 'x.x.......x..x..', snare: '....x..o.o..x.ox', hat: 'xxx.xx.xxxx.xx.x' }, // jungle
  { kick: 'x..x......x.....', snare: '....x.......x..o', hat: '..x...x...x...x.' }, // steppa
  { kick: 'x......x..x...x.', snare: '...ox.o.....x.o.', hat: 'x.xxx.x.x.xxx.x.' }, // broken
  { kick: 'x.........x..x..', snare: '....x..oo...x.oo', hat: 'x.x.x.x.x.x.x.x.' }, // skitter
];
const PARTS = ['kick', 'snare', 'hat', 'ride'];
const vel = (c) => (c === 'x' ? 1 : c === 'o' ? 0.35 : 0);

export class BreakLayer extends DrumLayer {
  onBar(t, bar) {
    const r = this.rng;
    this.pos = bar % 8;
    if (this.pos === 7) {
      const a = this.activity;
      this.next = this.sectionHint?.drums ?? r.weighted([['full', 4 + 2 * a], ['half', 1], ['roll', 0.5 + a], ['glitch', 0.4 + a], ['out', this.mode === 'out' ? 0.1 : 0.5 * (1 - a)]]);
    } else if (this.pos === 0) {
      this.mode = this.next ?? 'full';
      if (!this.break || r.chance(0.5)) this.break = r.pick(this.mode === 'roll' ? [BREAKS[2], BREAKS[4], BREAKS[5]] : BREAKS);
      if (this.mode !== 'out') this.emit(t, this.id, 0);
    }
    this.slots = this.mode === 'out' ? null : this.cut();
  }

  forceDrums(mode) {
    if (!mode) return;
    this.mode = this.next = mode;
    this.break = this.rng.pick(mode === 'roll' ? [BREAKS[2], BREAKS[4], BREAKS[5]] : BREAKS);
    this.slots = mode === 'out' ? null : this.cut();
  }

  // Turn the break into 16 slots, then splinter it: re-ordered slices, ratchets,
  // reversed and re-pitched hits, gaps, and a roll into the next section.
  cut() {
    const r = this.rng;
    const b = this.break;
    const slots = Array.from({ length: 16 }, (_, i) => {
      const s = {};
      for (const p of PARTS) if (b[p] && vel(b[p][i])) s[p] = vel(b[p][i]);
      return s;
    });
    if (this.mode === 'half') {
      for (const s of slots) delete s.snare;
      slots[8].snare = 1;
      if (r.chance(0.5)) slots[14].snare = 0.35;
      for (const [i, s] of slots.entries()) if (i !== 0 && i !== 10 && s.kick) delete s.kick;
    }
    const chop = { full: 0.15, half: 0.1, roll: 0.35, glitch: 0.8 }[this.mode] * (0.5 + this.activity);
    const copy = (s) => ({ ...s });
    for (let i = 1; i < 16; i++) {
      if (!r.chance(chop)) continue;
      const op = r.weighted([['swap', 4], ['ratchet', 3], ['reverse', 1], ['pitch', 2], ['gap', 1.2]]);
      if (op === 'swap') slots[i] = copy(slots[r.int(0, 15)]);
      else if (op === 'ratchet') slots[i] = { ...slots[i], snare: slots[i].snare ?? 0.5, rat: r.pick([2, 2, 3, 4, 6]) };
      else if (op === 'reverse' && slots[i].snare) slots[i].rev = true;
      else if (op === 'pitch') slots[i] = { ...copy(slots[i]), pitch: r.pick([0.6, 0.75, 1.33, 1.5, 2]) };
      else if (op === 'gap') slots[i] = {};
    }
    if (this.mode === 'roll') {
      for (let i = 0; i < 16; i += 2) if (r.chance(0.5)) slots[i + 1].snare ??= 0.3;
    }
    // Roll (or stutter-fill) into the next section.
    if (this.pos === 7 && r.chance(0.7)) {
      const from = r.pick([8, 12]);
      for (let i = from; i < 16; i++) slots[i] = { snare: 0.5 + ((i - from) / (16 - from)) * 0.5, rat: i >= 14 ? 4 : r.pick([1, 2]), pitch: 1 + (i - from) * 0.04 };
    }
    return slots;
  }

  onStep(t, step) {
    if (!this.audible || !this.slots) return;
    const s = this.slots[step];
    const rat = s.rat ?? 1;
    const sub = this.stepDur / rat;
    for (let k = 0; k < rat; k++) {
      const at = t + k * sub + this.rng.range(-0.003, 0.003) * (k === 0);
      const fade = 1 - (k / rat) * 0.4;
      const p = (s.pitch ?? 1) * (rat > 1 ? 1 + k * 0.03 : 1);
      if (s.kick && k === 0) this.bkick(at, s.kick);
      if (s.snare) s.snare < 0.5 ? this.ghost(at, s.snare * fade, p) : this.bsnare(at, s.snare * fade, p, s.rev);
      if (s.hat) this.bhat(at, s.hat * fade, p);
      if (s.ride && k === 0) this.ride(at, s.ride);
    }
  }

  bkick(t, v) {
    this.pitchHit(t, { from: 190, to: 48, glide: 0.07, gain: 0.85 * v, decay: 0.32 });
    this.noiseHit(t, { type: 'highpass', freq: 2500, gain: 0.09 * v, decay: 0.01 });
    this.emit(t, this.id, 36);
  }

  bsnare(t, v, p = 1, rev = false) {
    if (rev) {
      // A reversed snare: swells up and stops dead.
      this.noiseHit(t - 0.12, { type: 'bandpass', freq: 2300 * p, Q: 0.8, gain: 0.32 * v, attack: 0.13, decay: 0.015 });
    } else {
      this.pitchHit(t, { type: 'triangle', from: 260 * p, to: 190 * p, glide: 0.04, gain: 0.24 * v, decay: 0.1 });
      this.noiseHit(t, { type: 'bandpass', freq: 2300 * p, Q: 0.8, gain: 0.34 * v, decay: 0.16 });
      this.noiseHit(t, { type: 'highpass', freq: 5200, gain: 0.12 * v, decay: 0.07 });
    }
    this.emit(t, this.id, 38);
  }

  ghost(t, v, p = 1) {
    this.noiseHit(t, { type: 'bandpass', freq: 2600 * p, Q: 1.1, gain: 0.3 * v, decay: 0.06 });
    this.emit(t, this.id, 37);
  }

  bhat(t, v, p = 1) {
    this.noiseHit(t, { type: 'highpass', freq: 8500 * Math.min(p, 1.2), gain: 0.07 * v, decay: 0.03, pan: this.rng.range(-0.3, 0.3) });
    this.emit(t, this.id, 42);
  }

  ride(t, v) {
    this.noiseHit(t, { type: 'bandpass', freq: 5200, Q: 3, gain: 0.05 * v, decay: 0.22, pan: -0.25 });
    this.emit(t, this.id, 51);
  }
}

// ---------- Bass: reese, neuro growl or clean sub, following the kicks ----------

// R root, O octave, F fifth, N approach to next chord, - hold
const BASS_LINES = [
  ['R-------..R-----', 0.3],
  ['R---..R---R-----', 0.5],
  ['R-..R-..R---F---', 0.7],
  ['R-------O---R---', 0.4],
  ['..R-----R-..R-N-', 0.8],
  ['R---------------', 0],
];
const BASS_PATCHES = [['reese', 3, 'Reese bass'], ['neuro', 2, 'Neuro bass'], ['sub', 1.5, 'Sub bass']];

export class ReeseLayer extends Layer {
  get patches() {
    return BASS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.root = Harmony.place(chord.root, 28);
    this.line = this.rng.weighted(BASS_LINES.map(([p, busy]) => [p, Math.max(0.15, 1.2 - Math.abs(busy - this.activity))]));
  }

  onBar() {
    if (this.chord && this.rng.chance(0.3)) this.onChord(0, this.chord);
  }

  note(c) {
    const { root, chord } = this;
    if (c === 'O') return root + 12;
    if (c === 'F') return root + 7;
    if (c === 'N' && chord.nextRoot != null) {
      const target = Harmony.place(chord.nextRoot, root - 5);
      return target + (target > root ? -1 : 1);
    }
    return root;
  }

  onStep(t, step) {
    if (!this.audible || !this.line) return;
    const c = this.line[step];
    if (c === '.' || c === '-') return;
    let len = 1;
    while (this.line[step + len] === '-') len++;
    const m = this.note(c);
    const dur = len * this.stepDur * 0.95;
    const patch = this.usePatch();
    this[patch](t, m, dur);
    this.lastF = mtof(m);
    this.emit(t, this.id, m);
  }

  // Glide in from the last note, like a mono synth.
  pitch(osc, t, f) {
    osc.frequency.setValueAtTime(this.lastF ?? f, t);
    osc.frequency.exponentialRampToValueAtTime(f, t + 0.045);
  }

  amp(t, dur, peak) {
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.008);
    g.gain.setValueAtTime(peak, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.03);
    return g;
  }

  drive() {
    this.curve ??= this.engine.softClip(3.5);
    return new WaveShaperNode(this.ctx, { curve: this.curve });
  }

  sub(t, m, dur, gain = 0.34) {
    const o = new OscillatorNode(this.ctx, { frequency: mtof(m) });
    this.pitch(o, t, mtof(m));
    o.connect(this.amp(t, dur, gain)).connect(this.input);
    this.track(o, t, t + dur + 0.05);
  }

  // Two detuned saws beating against each other, through a slowly moving filter.
  reese(t, m, dur) {
    const f = mtof(m + 12);
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: 3.5 });
    const lfo = new OscillatorNode(this.ctx, { frequency: this.rng.pick([0.25, 0.5, 1]) / (this.stepDur * 4) }); // in time with the beat
    filter.frequency.value = 650;
    lfo.connect(new GainNode(this.ctx, { gain: 420 })).connect(filter.frequency);
    const out = this.amp(t, dur, 0.1);
    filter.connect(this.drive()).connect(out).connect(this.input);
    for (const d of [-17, 17, 0]) {
      const o = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: f, detune: d });
      this.pitch(o, t, f);
      o.connect(filter);
      this.track(o, t, t + dur + 0.05);
    }
    this.track(lfo, t, t + dur + 0.05);
    this.sub(t, m, dur, 0.26);
  }

  // FM growl: a modulator whose depth wobbles in time.
  neuro(t, m, dur) {
    const f = mtof(m + 12);
    const car = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: f });
    const mod = new OscillatorNode(this.ctx, { frequency: f * this.rng.pick([0.5, 1.5, 2]) });
    const index = new GainNode(this.ctx, { gain: f * 0.8 });
    const wob = new OscillatorNode(this.ctx, { type: 'triangle', frequency: 1 / (this.stepDur * this.rng.pick([2, 3, 4])) });
    wob.connect(new GainNode(this.ctx, { gain: f * 1.6 })).connect(index.gain);
    this.pitch(car, t, f);
    mod.connect(index).connect(car.frequency);
    const bp = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: 900, Q: 2.5 });
    wob.connect(new GainNode(this.ctx, { gain: 600 })).connect(bp.frequency);
    const out = this.amp(t, dur, 0.13);
    car.connect(this.drive()).connect(bp).connect(out).connect(this.input);
    for (const o of [car, mod, wob]) this.track(o, t, t + dur + 0.05);
    this.sub(t, m, dur, 0.26);
  }
}

// ---------- Blips: IDM micro-melodies in odd tuplets, grain clouds ----------

const BLIP_PATCHES = [['fm', 3, 'FM blips'], ['chip', 1.5, 'Chip blips'], ['pluck', 2, 'Plucks']];

export class BlipLayer extends Layer {
  get patches() {
    return BLIP_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    const pcs = new Set([...chord.tones, chord.ninth ?? chord.tones[0], chord.scale[1], chord.scale[4]].map((s) => ((s % 12) + 12) % 12));
    this.pool = [];
    for (let m = 60; m <= 98; m++) if (pcs.has(m % 12)) this.pool.push(m);
  }

  // Each bar gets its own grid: 3, 5, 7… notes across the bar, an euclidean pattern on top.
  onBar(t) {
    if (!this.audible || !this.pool) return;
    const r = this.rng;
    const a = this.activity;
    const bar = this.stepDur * 16;
    const n = r.weighted([[3, 1], [5, 1.5], [6, 1], [7, 1.5], [9, 1], [12, 1], [16, 1]]);
    const k = Math.max(1, Math.round(n * r.range(0.25, 0.4 + 0.5 * a)));
    const hits = euclid(k, n);
    const rot = r.int(0, n - 1);
    let idx = r.int(0, this.pool.length - 1);
    for (let i = 0; i < n; i++) {
      if (!hits[(i + rot) % n]) continue;
      idx = Math.max(0, Math.min(this.pool.length - 1, idx + r.weighted([[-7, 0.5], [-2, 2], [-1, 2], [1, 2], [2, 2], [7, 0.5]])));
      const at = t + (i * bar) / n;
      this.blip(at, this.pool[idx], r.range(0.5, 1));
    }
    if (r.chance(0.15 + 0.35 * a)) this.cloud(t + r.int(0, 15) * this.stepDur);
  }

  blip(t, m, v, short = 1) {
    const f = mtof(m);
    const patch = this.usePatch();
    const out = new GainNode(this.ctx, { gain: 0 });
    const decay = (patch === 'pluck' ? 0.22 : this.rng.range(0.04, 0.16)) * short;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime((patch === 'chip' ? 0.13 : 0.34) * v, t + 0.002);
    out.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    out.connect(new StereoPannerNode(this.ctx, { pan: this.rng.range(-0.8, 0.8) })).connect(this.input);
    const car = new OscillatorNode(this.ctx, { type: patch === 'chip' ? 'square' : 'sine', frequency: f });
    car.connect(out);
    this.track(car, t, t + decay + 0.01);
    if (patch === 'fm') {
      const mod = new OscillatorNode(this.ctx, { frequency: f * this.rng.pick([1, 2, 3.5, 7.1, 0.5, 1.41]) });
      const index = new GainNode(this.ctx, { gain: 0 });
      index.gain.setValueAtTime(f * this.rng.range(1, 4), t);
      index.gain.exponentialRampToValueAtTime(1, t + decay);
      mod.connect(index).connect(car.frequency);
      this.track(mod, t, t + decay + 0.01);
    } else if (patch === 'pluck') {
      car.frequency.setValueAtTime(f * 2, t);
      car.frequency.exponentialRampToValueAtTime(f, t + 0.012);
    } else if (this.rng.chance(0.3)) {
      car.frequency.setValueAtTime(f, t); // chip arpeggio: octave flicks
      car.frequency.setValueAtTime(f * 2, t + 0.02);
      car.frequency.setValueAtTime(f, t + 0.04);
    }
    this.emit(t, this.id, m);
  }

  // A burst of tiny grains, scattered over a fraction of a second.
  cloud(t) {
    const r = this.rng;
    const n = r.int(10, 28);
    const span = r.range(0.1, 0.35);
    for (let i = 0; i < n; i++) this.blip(t + r.range(0, span), r.pick(this.pool), r.range(0.2, 0.6), 0.25);
  }
}

// ---------- Glitch: stutters, tape-stops, bit-crush and digital debris ----------

export class GlitchLayer extends Layer {
  onBar(t, bar) {
    this.pos = bar % 8;
  }

  onStep(t, step) {
    if (!this.audible) return;
    const r = this.rng;
    const a = this.activity * (this.forced ? 1.8 : 1);
    const late = step >= 12 ? 3 : 1; // glitches cluster at the ends of bars
    const sectionEnd = this.pos === 7 && step === 8;
    const e = this.engine;
    const sd = this.stepDur;
    if (sectionEnd && r.chance(0.25 + 0.2 * a)) {
      if (e.tapeStop(t, sd * 8)) this.emit(t, this.id, 2);
      return;
    }
    if (r.chance((0.006 + 0.03 * a) * late)) {
      const steps = r.pick([1, 2, 2, 4]);
      const slice = sd / r.pick([1, 2, 4, 8, 16]);
      if (step + steps <= 16 && e.stutter(t, slice, steps * sd, r.chance(0.3))) this.emit(t, this.id, 1);
      return;
    }
    if (r.chance((0.004 + 0.02 * a) * late)) {
      e.crush(t, sd * r.pick([1, 2, 4]), r.range(0.4, 0.8));
      this.emit(t, this.id, 3);
      return;
    }
    if (r.chance(0.02 + 0.1 * a)) this.debris(t);
  }

  // Digital debris: chirps, clicks and data bursts.
  debris(t) {
    const r = this.rng;
    const kind = r.pick(['chirp', 'click', 'data']);
    const g = new GainNode(this.ctx, { gain: 0 });
    g.connect(new StereoPannerNode(this.ctx, { pan: r.range(-1, 1) })).connect(this.input);
    if (kind === 'chirp') {
      const o = new OscillatorNode(this.ctx, { frequency: r.range(3000, 9000) });
      o.frequency.exponentialRampToValueAtTime(r.range(80, 400), t + 0.05);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(g);
      this.track(o, t, t + 0.07);
    } else if (kind === 'click') {
      for (let i = 0; i < r.int(2, 6); i++) {
        const at = t + i * r.range(0.008, 0.02);
        const n = new AudioBufferSourceNode(this.ctx, { buffer: this.engine.noiseBuffer });
        const cg = new GainNode(this.ctx, { gain: 0.12 });
        cg.gain.setValueAtTime(0.12, at);
        cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.004);
        n.connect(cg).connect(g);
        this.track(n, at, at + 0.006, r.range(0, 3));
      }
      g.gain.value = 1;
    } else {
      const o = new OscillatorNode(this.ctx, { type: 'square', frequency: r.range(400, 3000) });
      for (let i = 1; i < 6; i++) o.frequency.setValueAtTime(r.range(200, 4000), t + i * 0.012);
      g.gain.setValueAtTime(0.05, t);
      g.gain.setValueAtTime(0, t + 0.075);
      o.connect(g);
      this.track(o, t, t + 0.08);
    }
    this.emit(t, this.id, 4);
  }
}

export const SPLINTER_LAYERS = [
  { Cls: PadLayer, id: 'pad', name: 'Pad', threshold: 0, level: 0.42, space: 0.7, echo: 0.2 },
  { Cls: EPianoLayer, id: 'keys', name: 'Keys', threshold: 0.25, level: 0.55, space: 0.5, echo: 0.35 },
  { Cls: BreakLayer, id: 'beat', name: 'Breaks', threshold: 0.12, level: 0.5, space: 0.12, echo: 0.04, tone: 0.95 },
  { Cls: ReeseLayer, id: 'bass', name: 'Bass', threshold: 0.2, level: 0.5, space: 0.04, echo: 0, tone: 0.9 },
  { Cls: BlipLayer, id: 'blips', name: 'Blips', threshold: 0.3, level: 0.5, space: 0.45, echo: 0.45, tone: 0.95 },
  { Cls: GlitchLayer, id: 'glitch', name: 'Glitch', threshold: 0.35, level: 0.5, space: 0.2, echo: 0.2, tone: 0.95 },
];
