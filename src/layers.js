// Sound layers. Everything is synthesised live: no samples.
import { Harmony, mtof, smoothstep } from './music.js';

export class Layer {
  // threshold: journey intensity at which this layer starts to appear
  constructor(engine, { id, name, threshold, level, space, echo, tone = 0.85, on = true }) {
    const ctx = engine.ctx;
    Object.assign(this, { engine, ctx, id, name, threshold });
    this.activity = 0;
    this.voices = new Set();
    this.held = []; // per-chord buses of sustained notes, so they can be faded early
    this.emit = () => {};

    this.input = ctx.createGain();
    this.toneFilter = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.5 });
    this.journeyGain = new GainNode(ctx, { gain: 0 });
    this.sectionGain = new GainNode(ctx, { gain: 1 }); // arrangement: mute / feature
    this.sectionMul = 1;
    this.forced = false;
    this.levelGain = ctx.createGain();
    this.revSend = ctx.createGain();
    this.dlySend = ctx.createGain();

    this.input.connect(this.toneFilter).connect(this.journeyGain).connect(this.sectionGain).connect(this.levelGain);
    this.levelGain.connect(engine.master);
    this.levelGain.connect(this.revSend).connect(engine.reverbIn);
    this.levelGain.connect(this.dlySend).connect(engine.delayIn);

    this.settings = { on, level, space, echo, tone, patch: null };
    this.lockedPatch = null;
    this.apply(this.settings, true);
  }

  apply(partial, instant = false) {
    Object.assign(this.settings, partial);
    const s = this.settings;
    const t = this.ctx.currentTime;
    const tc = instant ? 0.001 : 0.15;
    this.levelGain.gain.setTargetAtTime(s.on ? s.level : 0, t, s.on ? tc : 0.4);
    this.revSend.gain.setTargetAtTime(s.space * 1.2, t, tc);
    this.dlySend.gain.setTargetAtTime(s.echo * 0.8, t, tc);
    this.toneFilter.frequency.setTargetAtTime(250 * 2 ** (s.tone * 6.3), t, tc);
    if ('patch' in partial) {
      this.lockedPatch = partial.patch || null;
      if (this.lockedPatch) {
        this.patch = this.lockedPatch;
        this.patchChanged?.();
      }
    }
  }

  setIntensity(intensity, time) {
    this.activity = smoothstep(this.threshold - 0.08, this.threshold + 0.18, intensity);
    if (this.forced) this.activity = Math.max(this.activity, 0.85); // featured in this section
    this.journeyGain.gain.setTargetAtTime(this.activity, time, this.forced ? 0.8 : 3);
  }

  // Arrangement: 0 mutes the layer for a section, above 1 features it.
  setSection(mul, forced, t) {
    this.sectionMul = mul;
    this.forced = forced;
    this.sectionGain.gain.cancelScheduledValues(t);
    this.sectionGain.gain.setTargetAtTime(mul, t, mul ? 0.6 : 0.25);
  }

  // Sounds ("patches"): [[name, weight, label]]. Picked per seed, sometimes swapped at a section.
  get patches() {
    return null;
  }

  usePatch() {
    if (this.lockedPatch) return this.lockedPatch;
    if (!this.patch && this.patches) this.patch = this.rng.weighted(this.patches.map(([n, w]) => [n, w]));
    return this.patch;
  }

  get patchLabel() {
    const p = this.patches?.find(([n]) => n === this.usePatch());
    return p?.[2];
  }

  onSection(sec) {
    if (!this.patches || this.lockedPatch) return;
    const chance = sec.swap?.includes(this.id) ? 0.55 : 0.12;
    if (!this.rng.chance(chance)) return;
    const others = this.patches.filter(([n]) => n !== this.patch);
    this.patch = this.rng.weighted(others.map(([n, w]) => [n, w]));
    this.patchChanged?.();
  }

  get audible() {
    return this.settings.on && this.activity > 0.01 && this.sectionMul > 0.01;
  }

  // One oscillator with an attack / hold / release envelope.
  voice(t, { type = 'sine', freq, detune = 0, gain, attack, hold, release, dest = this.input, pan = 0 }) {
    const osc = new OscillatorNode(this.ctx, { type, frequency: freq, detune });
    const g = new GainNode(this.ctx, { gain: 0 });
    osc.connect(g);
    if (pan) g.connect(new StereoPannerNode(this.ctx, { pan })).connect(dest);
    else g.connect(dest);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + attack + Math.max(0, hold));
    g.gain.setTargetAtTime(0, t + attack + Math.max(0, hold), release / 4);
    const end = t + attack + Math.max(0, hold) + release;
    this.track(osc, t, end);
    return { osc, gain: g, end };
  }

  track(node, start, end, offset = 0) {
    node.start(start, offset);
    node.stop(end);
    this.voices.add(node);
    node.onended = () => this.voices.delete(node);
  }

  // A bus for one chord's sustained notes.
  holdBus(end) {
    const bus = new GainNode(this.ctx, { gain: 1 });
    bus.connect(this.input);
    const now = this.ctx.currentTime;
    this.held = this.held.filter((h) => h.end > now);
    this.held.push({ bus, end });
    return bus;
  }

  // Fade out sustained notes (when the chord is re-voiced mid-way).
  releaseHeld(t, time = 0.5) {
    for (const { bus } of this.held) {
      bus.gain.cancelScheduledValues(t);
      bus.gain.setTargetAtTime(0, t, time / 3);
    }
    this.held = [];
  }

  silence() {
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.stop(t + 0.05);
      } catch {}
    }
    this.voices.clear();
  }

  start() {}
  stop() {
    this.silence();
  }
  onChord() {}
  onBar() {}
  onStep() {}
}

// Low, slow chord roots with a breathing filter.
class DroneLayer extends Layer {
  onChord(t, chord, dur, { quick } = {}) {
    if (!this.audible) return;
    const root = Harmony.place(chord.root, 36);
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: 520, Q: 1.2 });
    const lfo = new OscillatorNode(this.ctx, { frequency: this.rng.range(0.04, 0.09) });
    const lfoDepth = new GainNode(this.ctx, { gain: 260 });
    lfo.connect(lfoDepth).connect(filter.frequency);
    const attack = quick ? 0.8 : 4;
    filter.connect(this.holdBus(t + dur + 7));
    const shape = { attack, hold: dur - attack, release: 7, dest: filter };
    for (const [m, g] of [[root, 0.11], [root + 7, 0.07]]) {
      this.voice(t, { ...shape, type: 'sawtooth', freq: mtof(m), detune: -8, gain: g, pan: -0.3 });
      this.voice(t, { ...shape, type: 'sawtooth', freq: mtof(m), detune: 8, gain: g, pan: 0.3 });
    }
    const sub = this.voice(t, { ...shape, freq: mtof(root - 12), gain: 0.16 });
    this.track(lfo, t, sub.end);
    this.emit(t, this.id, root);
  }
}

// Sustained pad holding the full chord, in one of several sounds.
const PAD_PATCHES = [['strings', 3, 'Strings'], ['choir', 2, 'Choir'], ['glass', 1.5, 'Glass pad'], ['synth', 1.5, 'Synth pad']];
const PAD_SOUNDS = {
  strings: { type: 'sawtooth', detunes: [-6, 6], gain: 0.04, attack: 3.5, cut: [500, 1700], vib: 5 },
  choir: { type: 'triangle', detunes: [-9, 0, 9], gain: 0.06, attack: 2.5, cut: [1400, 2600], vib: 4, formants: [[700, 1], [1150, 0.7], [2600, 0.25]] },
  glass: { type: 'sine', detunes: [-3, 3], gain: 0.018, attack: 1.8, cut: [3200, 4200], vib: 2, octave: 0.5 },
  synth: { type: 'square', detunes: [-10, 10], gain: 0.026, attack: 1.2, cut: [600, 2400], vib: 3 },
};

export class PadLayer extends Layer {
  get patches() {
    return PAD_PATCHES;
  }

  onChord(t, chord, dur, { quick } = {}) {
    if (!this.audible) return;
    const P = PAD_SOUNDS[this.usePatch()];
    const attack = quick ? 0.6 : P.attack;
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: 0.7 });
    filter.frequency.setValueAtTime(P.cut[0], t);
    filter.frequency.linearRampToValueAtTime(P.cut[1], t + attack + 1);
    filter.connect(this.holdBus(t + dur + 5));
    let dest = filter;
    if (P.formants) {
      // "Aah": the voices pass through vowel-like resonances.
      dest = new GainNode(this.ctx, { gain: 1 });
      for (const [f, g] of P.formants) {
        dest.connect(new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: f, Q: 4 })).connect(new GainNode(this.ctx, { gain: g * 2.2 })).connect(filter);
      }
    }
    const vib = new OscillatorNode(this.ctx, { frequency: 4.6 });
    const vibDepth = new GainNode(this.ctx, { gain: P.vib });
    vib.connect(vibDepth);

    const notes = chord.tones.map((s) => Harmony.place(s, 55));
    let end = t;
    notes.forEach((m, i) => {
      const pitches = P.octave ? [[m, 1], [m + 12, P.octave]] : [[m, 1]];
      for (const [p, level] of pitches) {
        for (const d of P.detunes) {
          const v = this.voice(t + i * 0.15, {
            type: P.type, freq: mtof(p), detune: d, gain: P.gain * level,
            attack, hold: dur - attack, release: 5, dest, pan: d < 0 ? -0.5 : d > 0 ? 0.5 : 0,
          });
          vibDepth.connect(v.osc.detune);
          end = Math.max(end, v.end);
        }
      }
      this.emit(t + i * 0.15, this.id, m);
    });
    this.track(vib, t, end);
  }
}

// Glassy FM bells scattered over the chord.
export class BellLayer extends Layer {
  onChord(t, chord) {
    this.chord = chord;
    this.ratio = this.rng.pick([2, 3.5, 2.76, 4]);
  }

  onStep(t, step) {
    if (!this.audible || !this.chord || step % 2) return;
    if (!this.rng.chance(0.04 + 0.16 * this.activity)) return;
    const pool = this.rng.chance(0.75) ? this.chord.tones.slice(0, 3) : this.chord.scale;
    let m = Harmony.place(this.rng.pick(pool), 72);
    if (this.rng.chance(0.2)) m += 12;
    const f = mtof(m);
    const decay = this.rng.range(3, 6);

    const car = new OscillatorNode(this.ctx, { frequency: f });
    const mod = new OscillatorNode(this.ctx, { frequency: f * this.ratio });
    const modGain = new GainNode(this.ctx, { gain: 0 });
    modGain.gain.setValueAtTime(f * 2.5, t);
    modGain.gain.exponentialRampToValueAtTime(f * 0.05, t + 1.2);
    mod.connect(modGain).connect(car.frequency);

    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.085, t + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    const pan = new StereoPannerNode(this.ctx, { pan: this.rng.range(-0.7, 0.7) });
    car.connect(amp).connect(pan).connect(this.input);
    this.track(car, t, t + decay);
    this.track(mod, t, t + decay);
    this.emit(t, this.id, m);
  }
}

// Gentle plucked arpeggio that speeds up as the journey rises.
class ArpLayer extends Layer {
  onChord(t, chord) {
    const base = chord.tones.slice(0, 3).map((s) => Harmony.place(s, 60)).sort((a, b) => a - b);
    const up = [...base, ...base.map((m) => m + 12)];
    const pattern = this.rng.pick(['up', 'updown', 'down', 'random']);
    this.notes =
      pattern === 'down' ? [...up].reverse()
      : pattern === 'updown' ? [...up, ...up.slice(1, -1).reverse()]
      : up;
    this.random = pattern === 'random';
    this.pos = 0;
  }

  onStep(t, step) {
    if (!this.audible || !this.notes) return;
    const every = this.activity > 0.75 ? 1 : 2;
    if (step % every) return;
    if (this.rng.chance(0.22)) return;
    const m = this.random ? this.rng.pick(this.notes) : this.notes[this.pos++ % this.notes.length];
    const f = mtof(m);
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: 2 });
    filter.frequency.setValueAtTime(f * 8, t);
    filter.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.35);
    filter.connect(this.input);
    this.voice(t, { type: 'triangle', freq: f, gain: 0.09, attack: 0.004, hold: 0, release: 1.2, dest: filter, pan: this.rng.range(-0.4, 0.4) });
    this.voice(t, { type: 'square', freq: f, gain: 0.015, attack: 0.004, hold: 0, release: 0.5, dest: filter });
    this.emit(t, this.id, m);
  }
}

// Filtered noise that swells and recedes like waves.
export class OceanLayer extends Layer {
  start(t) {
    this.stop();
    this.src = new AudioBufferSourceNode(this.ctx, { buffer: this.engine.noiseBuffer, loop: true });
    this.filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: 500, Q: 0.3 });
    this.wave = new GainNode(this.ctx, { gain: 0.05 });
    this.src.connect(this.filter).connect(this.wave).connect(this.input);
    this.src.start(t);
    this.nextWave = t;
  }

  stop() {
    try {
      this.src?.stop();
    } catch {}
    this.src = null;
    super.stop();
  }

  onStep(t, step) {
    if (step !== 0 || !this.src || t < this.nextWave) return;
    const rise = this.rng.range(3, 5.5);
    const fall = this.rng.range(5, 8);
    const peak = this.rng.range(0.25, 0.55);
    const g = this.wave.gain;
    const f = this.filter.frequency;
    g.cancelScheduledValues(t);
    f.cancelScheduledValues(t);
    g.setTargetAtTime(peak, t, rise / 3);
    f.setTargetAtTime(this.rng.range(1100, 2200), t, rise / 3);
    g.setTargetAtTime(0.04, t + rise, fall / 3);
    f.setTargetAtTime(450, t + rise, fall / 3);
    this.nextWave = t + rise + fall * this.rng.range(0.6, 1);
    this.emit(t, this.id, 0);
  }
}

// Drum grooves, 16 steps per bar. x = accent, o = ghost note.
const GROOVES = [
  { name: 'halftime', kick: 'x.........x.....', snare: '........x.......', hat: 'x.x.x.x.x.x.x.x.' },
  { name: 'downtempo', kick: 'x.....x.x.......', snare: '....x.......x...', hat: '..x...x...x...x.', shaker: 'o.o.o.o.o.o.o.o.' },
  { name: 'broken', kick: 'x..x......x..x..', snare: '....x..o....x...', hat: 'x.xox.x.x.xox.x.' },
  { name: 'minimal', kick: 'x.......x.......', rim: '....x.......x..o', hat: '..o...o...o...o.' },
  { name: 'rolling', kick: 'x.....x...x.....', snare: '....x.......x...', shaker: 'xooxooxooxooxoox', hat: '..x...x...x...x.' },
  { name: 'dub', kick: 'x.......x.......', rim: '........x.......', openhat: '..x...x...x...x.' },
];

// Fills replace the second half of the bar before (or inside) a drum section.
const FILLS = [
  { snare: '........o.o.x.xx' },
  { tom: '........x.x.x.x.' },
  { tom: '........x...x...', snare: '............oooo' },
  { kick: '........x..x..x.', snare: '..........x..x.x' },
];

// Drums come and go in 8-bar sections; more likely as the journey rises.
export class DrumLayer extends Layer {
  onBar(t, bar) {
    this.pos = bar % 8;
    if (this.pos === 7) {
      // Decide the next section now, so a fill can lead into it.
      const was = this.active;
      this.tomPitch = 0; // fills start their toms high
      const want = this.rng.chance(0.1 + 0.55 * this.activity);
      this.next = want && !(was && this.rng.chance(0.3)); // don't stay on forever
      const hint = this.sectionHint?.drums;
      if (hint) this.next = hint !== 'out';
      this.fill = this.next && (!was || this.rng.chance(0.4)) ? this.rng.pick(FILLS) : null;
    } else if (this.pos === 0) {
      this.active = !!this.next;
      this.fill = null;
      if (this.active && (!this.groove || this.rng.chance(0.5))) this.groove = this.rng.pick(GROOVES);
      if (this.active) this.emit(t, this.id, 0); // section start, for the visuals
    }
    this.dropKick = this.active && this.pos > 0 && this.pos < 7 && this.rng.chance(0.1);
  }

  forceDrums(mode) {
    if (!mode) return;
    this.active = this.next = mode !== 'out';
    this.fill = null;
    if (this.active) this.groove ??= this.rng.pick(GROOVES);
  }

  onStep(t, step) {
    if (!this.audible) return;
    const filling = this.fill && this.pos === 7 && step >= 8;
    if (!this.active && !filling) return;
    const { name, ...groove } = this.active ? this.groove : {};
    const parts = { ...groove, ...(filling ? this.fill : {}) };
    for (const [inst, pattern] of Object.entries(parts)) {
      const c = pattern[step];
      if (c !== 'x' && c !== 'o') continue;
      if (inst === 'kick' && this.dropKick) continue;
      if (c === 'o' && this.activity < 0.5 && inst !== 'snare') continue;
      const vel = (c === 'x' ? 1 : 0.45) * this.rng.range(0.82, 1);
      this[inst](t + this.rng.range(0, 0.007), vel); // a touch of human timing
    }
  }

  noiseHit(t, { type, freq, Q = 1, gain, decay, attack = 0.001, pan = 0 }) {
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.engine.noiseBuffer });
    const f = new BiquadFilterNode(this.ctx, { type, frequency: freq, Q });
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f).connect(g).connect(new StereoPannerNode(this.ctx, { pan })).connect(this.input);
    this.track(src, t, t + attack + decay + 0.02, this.rng.range(0, 3));
  }

  pitchHit(t, { type = 'sine', from, to, glide, gain, decay }) {
    const osc = new OscillatorNode(this.ctx, { type, frequency: from });
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + glide);
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(g).connect(this.input);
    this.track(osc, t, t + decay);
  }

  kick(t, v) {
    this.pitchHit(t, { from: 150, to: 44, glide: 0.16, gain: 0.75 * v, decay: 0.55 });
    this.noiseHit(t, { type: 'highpass', freq: 3000, gain: 0.05 * v, decay: 0.012 });
    this.emit(t, this.id, 36);
  }

  snare(t, v) {
    this.pitchHit(t, { type: 'triangle', from: 220, to: 170, glide: 0.05, gain: 0.18 * v, decay: 0.12 });
    this.noiseHit(t, { type: 'bandpass', freq: 1900, Q: 0.7, gain: 0.32 * v, decay: 0.2 * (0.6 + v * 0.4) });
    this.emit(t, this.id, 38);
  }

  rim(t, v) {
    this.pitchHit(t, { type: 'square', from: 820, to: 760, glide: 0.02, gain: 0.08 * v, decay: 0.05 });
    this.noiseHit(t, { type: 'bandpass', freq: 2500, Q: 3, gain: 0.12 * v, decay: 0.03 });
    this.emit(t, this.id, 37);
  }

  hat(t, v) {
    this.noiseHit(t, { type: 'highpass', freq: 7800, gain: 0.07 * v, decay: 0.045, pan: 0.25 });
    this.emit(t, this.id, 42);
  }

  openhat(t, v) {
    this.noiseHit(t, { type: 'highpass', freq: 7000, gain: 0.06 * v, decay: 0.32, pan: 0.3 });
    this.emit(t, this.id, 46);
  }

  shaker(t, v) {
    this.noiseHit(t, { type: 'bandpass', freq: 6200, Q: 1.5, gain: 0.07 * v, attack: 0.015, decay: 0.07, pan: -0.3 });
    this.emit(t, this.id, 70);
  }

  tom(t, v) {
    this.tomPitch = this.pos === 7 && this.tomPitch > 75 ? this.tomPitch * 0.88 : 140;
    this.pitchHit(t, { from: this.tomPitch * 1.4, to: this.tomPitch, glide: 0.08, gain: 0.45 * v, decay: 0.45 });
    this.emit(t, this.id, 45);
  }
}

export const AMBIENT_LAYERS = [
  { Cls: DroneLayer, id: 'drone', name: 'Drone', threshold: 0, level: 0.8, space: 0.5, echo: 0 },
  { Cls: OceanLayer, id: 'ocean', name: 'Ocean air', threshold: 0, level: 0.5, space: 0.4, echo: 0, tone: 0.7 },
  { Cls: PadLayer, id: 'pad', name: 'Strings', threshold: 0.25, level: 0.7, space: 0.6, echo: 0.1 },
  { Cls: BellLayer, id: 'bells', name: 'Glass bells', threshold: 0.35, level: 0.7, space: 0.7, echo: 0.45 },
  { Cls: ArpLayer, id: 'arp', name: 'Plucks', threshold: 0.55, level: 0.55, space: 0.4, echo: 0.55 },
  { Cls: DrumLayer, id: 'beat', name: 'Drums', threshold: 0.4, level: 0.6, space: 0.2, echo: 0.12 },
];

export function createLayers(engine, defs) {
  return defs.map(({ Cls, ...def }) => new Cls(engine, def));
}

// Disconnect a set of layers once their sound has faded.
export function retireLayers(layers, after = 2) {
  for (const l of layers) {
    l.levelGain.gain.setTargetAtTime(0, l.ctx.currentTime, after / 4);
  }
  setTimeout(() => {
    for (const l of layers) {
      l.stop();
      l.levelGain.disconnect();
    }
  }, after * 1000 + 200);
}
