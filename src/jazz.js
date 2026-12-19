// Jazz layers: late-night quartet/quintet synthesis — walking upright bass,
// swinging ride & brushes, Bill Evans rootless piano comping, and expressive horns.
// Everything is synthesised live: no samples.
import { Layer, PadLayer, DrumLayer } from './layers.js';
import { VibesLayer } from './mall.js';
import { Harmony, mtof } from './music.js';

// Bill Evans-style rootless voicings: Form A (3-5-7-9) and Form B (7-9-3-5).
function jazzVoicing(chord, lo, formB = false) {
  const ninth = chord.ninth ?? chord.tones[0];
  const pcs = formB
    ? [chord.tones[3], ninth, chord.tones[1], chord.tones[2]]
    : [chord.tones[1], chord.tones[2], chord.tones[3], ninth];
  let prev = lo - 1;
  return pcs.map((pc) => (prev = Harmony.place(pc, prev + 1)));
}

// ---------- Jazz Drums: swinging ride cymbal, 2&4 hi-hat chick, brushes & feather kick ----------

export class JazzDrumLayer extends DrumLayer {
  constructor(engine, def) {
    super(engine, def);
    this.drumMode = 'full';
    this.barInSection = 0;
  }

  onBar(t, bar) {
    super.onBar(t, bar);
    this.barInSection = bar % 8;
    this.isFillBar = this.barInSection === 7 && !!this.sectionHint;
  }

  onSection(sec) {
    this.drumMode = sec.drums ?? 'full';
  }

  forceDrums(mode) {
    if (mode) this.drumMode = mode;
  }

  onStep(t, step) {
    if (!this.audible || this.drumMode === 'out') return;
    const m = this.drumMode;

    // Gentle brush/snare turnaround fill on the last 2 beats before a new section
    if (this.isFillBar && step >= 10) {
      if (step % 2 === 0 || this.rng.chance(0.45)) {
        this.brushTap(t, this.rng.range(0.45, 0.85));
        this.emit(t, this.id, 38);
      }
      if (step === 14) this.jazzKick(t, 0.55);
      return;
    }

    // Ballad / half-time brushes: soft swirling snare + occasional ride shimmer
    if (m === 'half' || m === 'perc') {
      if (step === 0 || step === 8) this.brushSwirl(t, 0.55);
      if (step === 4 || step === 12) {
        this.hatChick(t, 0.52);
        this.emit(t, this.id, 42);
      }
      if (m === 'half' && step === 0) this.jazzKick(t, 0.45);
      if (step === 7 && this.rng.chance(0.4)) this.brushTap(t, 0.3);
      return;
    }

    // Classic swing ride: "ding, ding-a-ding, ding-a-ding" (steps 0, 4, 7, 8, 12, 15)
    if (step === 0 || step === 4 || step === 8 || step === 12) {
      const accent = step === 4 || step === 12 ? 0.95 : 0.72;
      this.rideHit(t, accent, step === 0 && this.rng.chance(0.25));
      if (step === 0) this.emit(t, this.id, 51);
    } else if (step === 7 || step === 15) {
      this.rideHit(t, 0.52, false);
    } else if (m === 'roll' && (step === 3 || step === 11) && this.rng.chance(0.5)) {
      this.rideHit(t, 0.45, false);
    }

    // Hi-hat pedal chick on beats 2 & 4
    if (step === 4 || step === 12) {
      this.hatChick(t, 0.75);
      this.emit(t, this.id, 42);
    }

    // Feathering kick on 1 (and occasional syncopated "bomb" on high intensity)
    if (step === 0) {
      this.jazzKick(t, 0.52);
      this.emit(t, this.id, 36);
    } else if ((step === 7 || step === 10 || step === 14) && this.activity > 0.55 && this.rng.chance(0.18)) {
      this.jazzKick(t, 0.42);
    }

    // Interactive snare comping chatter
    if ((step === 3 || step === 6 || step === 10 || step === 14) && this.rng.chance(0.16 + this.activity * 0.22)) {
      this.brushTap(t, this.rng.range(0.28, 0.62));
      this.emit(t, this.id, 38);
    }
  }

  rideHit(t, vel, bell = false) {
    const ctx = this.ctx;
    // Shimmering noise wash
    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: bell ? 5800 : 7600, Q: bell ? 2.4 : 1.3 });
    const ng = new GainNode(ctx, { gain: 0 });
    const dur = bell ? 0.55 : 0.36;
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.13 * vel, t + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const pan = new StereoPannerNode(ctx, { pan: 0.35 });
    noise.connect(bp).connect(ng).connect(pan).connect(this.input);
    this.track(noise, t, t + dur + 0.03, this.rng.range(0, 2));

    // Metallic stick ping overtones
    const freqs = bell ? [1920, 3140, 4820] : [2680, 4210];
    for (const f of freqs) {
      const osc = new OscillatorNode(ctx, { type: 'sine', frequency: f });
      const og = new GainNode(ctx, { gain: 0 });
      og.gain.setValueAtTime(0.018 * vel, t);
      og.gain.exponentialRampToValueAtTime(0.0001, t + (bell ? 0.24 : 0.09));
      osc.connect(og).connect(pan);
      this.track(osc, t, t + 0.28);
    }
  }

  hatChick(t, vel) {
    const ctx = this.ctx;
    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 6800 });
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.14 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    const pan = new StereoPannerNode(ctx, { pan: -0.3 });
    noise.connect(hp).connect(g).connect(pan).connect(this.input);
    this.track(noise, t, t + 0.07, this.rng.range(0, 2));
  }

  brushTap(t, vel) {
    const ctx = this.ctx;
    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2400, Q: 0.9 });
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.15 * vel, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    noise.connect(bp).connect(g).connect(this.input);
    this.track(noise, t, t + 0.13, this.rng.range(0, 2));
  }

  brushSwirl(t, vel) {
    const ctx = this.ctx;
    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 3200, Q: 0.7 });
    bp.frequency.setValueAtTime(2200, t);
    bp.frequency.exponentialRampToValueAtTime(4200, t + 0.28);
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.075 * vel, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    noise.connect(bp).connect(g).connect(this.input);
    this.track(noise, t, t + 0.45, this.rng.range(0, 2));
  }

  jazzKick(t, vel) {
    const ctx = this.ctx;
    const osc = new OscillatorNode(ctx, { type: 'sine', frequency: 118 });
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.09);
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.42 * vel, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(g).connect(this.input);
    this.track(osc, t, t + 0.25);
  }
}

// ---------- Upright Bass: quarter-note walking jazz bass with chromatic approach notes ----------

const UPRIGHT_PATCHES = [
  ['upright', 3.5, 'Upright bass'],
  ['fretless', 1.5, 'Fretless bass'],
  ['arco', 1, 'Bowed bass'],
];

export class UprightBassLayer extends Layer {
  get patches() {
    return UPRIGHT_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.root = Harmony.place(chord.root, 31);
    this.barCount = 0;
  }

  onBar() {
    this.barCount = (this.barCount ?? 0) + 1;
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    const beat = step / 4;
    const isQuarter = step % 4 === 0;

    // Occasional swung ghost pickup on the "and" of 4
    if (step === 15 && this.activity > 0.35 && this.rng.chance(0.28)) {
      const ghost = this.root + (this.rng.chance(0.5) ? 0 : 7);
      this.pluck(t, ghost, this.stepDur * 0.9, 0.42);
      return;
    }
    if (!isQuarter) return;

    const r = this.root;
    const third = Harmony.place(this.chord.tones[1], r);
    const fifth = Harmony.place(this.chord.tones[2], r);
    const seventh = Harmony.place(this.chord.tones[3], r);
    const nextRoot = this.chord.nextRoot != null ? Harmony.place(this.chord.nextRoot, r) : r;

    let midi = r;
    if (beat === 0) {
      midi = this.barCount > 1 && this.rng.chance(0.3) ? fifth : r;
    } else if (beat === 1) {
      midi = this.rng.pick([third, fifth, r + 2]);
    } else if (beat === 2) {
      midi = this.rng.pick([fifth, seventh, third + 2]);
    } else {
      // Beat 4: chromatic leading tone half-step above or below the next chord's root
      const dir = this.rng.chance(0.55) ? -1 : 1;
      midi = nextRoot + dir;
      if (midi < 29) midi += 12;
      if (midi > 52) midi -= 12;
    }

    const dur = this.stepDur * (this.usePatch() === 'arco' ? 3.8 : 3.2);
    const vel = beat === 0 ? 0.95 : beat === 2 ? 0.85 : 0.78;
    this.pluck(t, midi, dur, vel);
    this.emit(t, this.id, midi);
  }

  pluck(t, midi, dur, vel) {
    const patch = this.usePatch();
    const ctx = this.ctx;
    const f = mtof(midi);

    const osc1 = new OscillatorNode(ctx, { type: 'triangle', frequency: f });
    const osc2 = new OscillatorNode(ctx, { type: 'sine', frequency: f });
    // Subtle organic finger pitch settle on upright attack
    if (patch === 'upright') {
      osc1.frequency.setValueAtTime(f * 1.012, t);
      osc1.frequency.exponentialRampToValueAtTime(f, t + 0.045);
    }

    const filt = new BiquadFilterNode(ctx, { type: 'lowpass', Q: patch === 'upright' ? 1.8 : 1.2 });
    filt.frequency.setValueAtTime(patch === 'arco' ? 680 : 1200, t);
    filt.frequency.exponentialRampToValueAtTime(patch === 'arco' ? 420 : 290, t + Math.min(dur, 0.32));

    const amp = new GainNode(ctx, { gain: 0 });
    const atk = patch === 'arco' ? 0.14 : 0.012;
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(0.46 * vel, t + atk);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const m1 = new GainNode(ctx, { gain: 0.55 });
    const m2 = new GainNode(ctx, { gain: 0.65 });
    osc1.connect(m1).connect(filt);
    osc2.connect(m2).connect(filt);
    filt.connect(amp).connect(this.input);

    // Subtle wooden finger-pluck thump for upright
    if (patch === 'upright') {
      const thump = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 420, Q: 2.2 });
      const tg = new GainNode(ctx, { gain: 0 });
      tg.gain.setValueAtTime(0.14 * vel, t);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
      thump.connect(bp).connect(tg).connect(this.input);
      this.track(thump, t, t + 0.035, this.rng.range(0, 2));
    }

    this.track(osc1, t, t + dur + 0.04);
    this.track(osc2, t, t + dur + 0.04);
  }
}

// ---------- Jazz Piano: rootless Bill Evans comping (Grand, Rhodes, Organ) ----------

const JAZZ_KEYS_PATCHES = [
  ['grand', 3, 'Acoustic piano'],
  ['rhodes', 2.5, 'Rhodes'],
  ['organ', 1.5, 'Jazz organ'],
];

const JAZZ_COMP_RHYTHMS = [
  ['x.....x.........', 0.2], // classic Charleston rhythm
  ['x.........x.....', 0.3],
  ['...x......x.....', 0.45], // anticipated & of 1 and 3
  ['x..x....x.....x.', 0.65],
  ['..x...x.....x...', 0.7],
  ['x.............x.', 0.35],
];

export class JazzPianoLayer extends Layer {
  get patches() {
    return JAZZ_KEYS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.formB = this.rng.chance(0.5);
    this.notes = jazzVoicing(chord, 55, this.formB);
    this.pickRhythm();
  }

  onBar() {
    if (this.chord && this.rng.chance(0.4)) this.pickRhythm();
  }

  pickRhythm() {
    this.rhythm = this.rng.weighted(
      JAZZ_COMP_RHYTHMS.map(([p, busy]) => [p, Math.max(0.15, 1.2 - Math.abs(busy - this.activity))]),
    );
  }

  onStep(t, step) {
    if (!this.audible || !this.chord || this.rhythm[step] !== 'x') return;
    const short = this.rng.chance(0.42);
    const dur = short ? this.stepDur * 2.2 : this.stepDur * 6.5;
    const vel = this.rng.range(0.62, 0.92);

    this.notes.forEach((m, i) => {
      this.playVoice(t + i * 0.009, m, dur, vel, -0.25 + i * 0.16);
    });
    this.emit(t, this.id, this.notes[this.notes.length - 1]);
  }

  playVoice(t, midi, dur, vel, pan) {
    const patch = this.usePatch();
    const ctx = this.ctx;
    const f = mtof(midi);
    const out = new StereoPannerNode(ctx, { pan });
    out.connect(this.input);

    if (patch === 'organ') {
      // Warm Hammond B3 drawbars (8', 4', 2 2/3')
      for (const [ratio, gain] of [[1, 0.06], [2, 0.032], [3, 0.015]]) {
        const osc = new OscillatorNode(ctx, { type: 'sine', frequency: f * ratio });
        const g = new GainNode(ctx, { gain: 0 });
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gain * vel, t + 0.015);
        g.gain.setValueAtTime(gain * vel * 0.85, t + Math.max(0.05, dur - 0.06));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(g).connect(out);
        this.track(osc, t, t + dur + 0.03);
      }
      return;
    }

    // Acoustic grand or Rhodes via FM + decaying harmonic warmth
    const car = new OscillatorNode(ctx, { type: 'sine', frequency: f });
    const mod = new OscillatorNode(ctx, { type: 'sine', frequency: f * (patch === 'grand' ? 2 : 1) });
    const idx = new GainNode(ctx, { gain: 0 });
    idx.gain.setValueAtTime(f * (patch === 'grand' ? 1.55 : 2.2) * vel, t);
    idx.gain.exponentialRampToValueAtTime(f * 0.14, t + (patch === 'grand' ? 0.22 : 0.4));
    mod.connect(idx).connect(car.frequency);

    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime((patch === 'grand' ? 0.085 : 0.09) * vel, t + 0.005);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.15);

    car.connect(amp).connect(out);
    this.track(car, t, t + dur + 0.18);
    this.track(mod, t, t + dur + 0.18);
  }
}

// ---------- Jazz Horn: expressive muted trumpet, tenor sax, clarinet, flugelhorn ----------

const HORN_PATCHES = [
  ['trumpet', 3, 'Muted trumpet'],
  ['sax', 3, 'Tenor sax'],
  ['flugel', 2, 'Flugelhorn'],
  ['clarinet', 1.5, 'Clarinet'],
];

const HORN_SOUNDS = {
  trumpet: { osc: 'sawtooth', formant: [1550, 9, 1.9], cut: [1100, 1950, 1250], breath: 0.025, vib: 11, gain: 0.1, range: [60, 79] },
  sax: { osc: 'sawtooth', formant: [1100, 6.5, 1.3], cut: [900, 1750, 1150], breath: 0.055, vib: 16, gain: 0.105, range: [57, 76] },
  flugel: { osc: 'triangle', formant: [950, 4, 1.1], cut: [850, 1450, 950], breath: 0.03, vib: 13, gain: 0.125, range: [58, 77] },
  clarinet: { osc: 'square', formant: [1400, 4.5, 1.0], cut: [1200, 2100, 1400], breath: 0.035, vib: 10, gain: 0.072, range: [62, 82] },
};

export class JazzHornLayer extends Layer {
  get patches() {
    return HORN_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.restSteps = this.rng.int(2, 6);
    this.lastMidi = null;
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    if (this.restSteps > 0) {
      this.restSteps--;
      return;
    }

    // Musical breathing: pause between phrases
    if (!this.rng.chance(0.28 + this.activity * 0.35)) return;

    const patch = this.usePatch();
    const P = HORN_SOUNDS[patch];
    const [lo, hi] = P.range;

    // Pick a melodic chord tone or step-wise scale neighbor
    const pool = [...this.chord.tones, this.chord.ninth ?? this.chord.tones[0], ...this.chord.scale];
    let target = Harmony.place(this.rng.pick(pool), lo);
    if (this.lastMidi != null) {
      // Favor smooth jazz voice-leading intervals within a fifth
      const candidates = pool
        .map((pc) => Harmony.place(pc, Math.max(lo, this.lastMidi - 5)))
        .filter((m) => m >= lo && m <= hi && Math.abs(m - this.lastMidi) <= 7);
      if (candidates.length) target = this.rng.pick(candidates);
    }
    this.lastMidi = target;

    const lenSteps = this.rng.weighted([[2, 2], [3, 2.5], [4, 2], [6, 1.2], [8, 0.8]]);
    const dur = lenSteps * this.stepDur * 0.94;
    this.restSteps = lenSteps + (this.rng.chance(0.45) ? this.rng.int(2, 6) : 0);

    this.playHorn(t, target, dur, P);
    this.emit(t, this.id, target);
  }

  playHorn(t, midi, dur, P) {
    const ctx = this.ctx;
    const f = mtof(midi);

    const osc = new OscillatorNode(ctx, { type: P.osc, frequency: f });
    // Classic jazz scoop up into the note
    if (this.rng.chance(0.45)) {
      osc.frequency.setValueAtTime(f * 0.96, t);
      osc.frequency.exponentialRampToValueAtTime(f, t + 0.055);
    }

    // Delayed warm vibrato
    const vibLfo = new OscillatorNode(ctx, { frequency: 5.2 });
    const vibAmt = new GainNode(ctx, { gain: 0 });
    vibAmt.gain.setValueAtTime(0, t);
    vibAmt.gain.linearRampToValueAtTime(P.vib, t + Math.min(dur * 0.6, 0.35));
    vibLfo.connect(vibAmt).connect(osc.detune);

    // Body lowpass + formant peak
    const lp = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.9 });
    lp.frequency.setValueAtTime(P.cut[0], t);
    lp.frequency.exponentialRampToValueAtTime(P.cut[1], t + Math.min(0.14, dur * 0.35));
    lp.frequency.exponentialRampToValueAtTime(P.cut[2], t + dur);

    const [fHz, fQ, fGain] = P.formant;
    const formant = new BiquadFilterNode(ctx, { type: 'peaking', frequency: fHz, Q: fQ, gain: fGain * 4 });

    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(P.gain, t + 0.045);
    amp.gain.setValueAtTime(P.gain * 0.88, t + Math.max(0.06, dur - 0.08));
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);

    const pan = new StereoPannerNode(ctx, { pan: 0.14 });
    osc.connect(lp).connect(formant).connect(amp).connect(pan).connect(this.input);

    // Subtle air/breath sound
    if (P.breath > 0) {
      const br = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2400, Q: 1.5 });
      const bg = new GainNode(ctx, { gain: 0 });
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(P.breath, t + 0.04);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      br.connect(bp).connect(bg).connect(pan);
      this.track(br, t, t + dur + 0.04, this.rng.range(0, 2));
    }

    this.track(osc, t, t + dur + 0.12);
    this.track(vibLfo, t, t + dur + 0.12);
  }
}

export const JAZZ_LAYERS = [
  { Cls: UprightBassLayer, id: 'bass', name: 'Upright bass', threshold: 0, level: 0.68, space: 0.14, echo: 0, tone: 0.85 },
  { Cls: JazzDrumLayer, id: 'beat', name: 'Brushes & ride', threshold: 0, level: 0.56, space: 0.24, echo: 0.03, tone: 0.9 },
  { Cls: JazzPianoLayer, id: 'keys', name: 'Piano', threshold: 0.08, level: 0.72, space: 0.36, echo: 0.12, tone: 0.86 },
  { Cls: JazzHornLayer, id: 'horn', name: 'Horn', threshold: 0.28, level: 0.64, space: 0.44, echo: 0.18, tone: 0.88 },
  { Cls: VibesLayer, id: 'vibes', name: 'Vibes', threshold: 0.38, level: 0.54, space: 0.48, echo: 0.22, tone: 0.85 },
  { Cls: PadLayer, id: 'pad', name: 'Strings', threshold: 0.45, level: 0.32, space: 0.62, echo: 0.1, tone: 0.75 },
];
