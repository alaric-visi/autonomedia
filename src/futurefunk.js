// Future Funk layers: upbeat French-touch / disco-house synthesis, octave slap bass,
// muted funk guitar, filtered disco chops, punchy brass hits, and four-on-the-floor drums.
// Everything is synthesised live: no samples.
import { Layer, PadLayer, DrumLayer } from './layers.js';
import { EPianoLayer } from './mall.js';
import { Harmony, mtof } from './music.js';

// Subtle sidechain-style ducking bus on a layer's output so pads/chops breathe with the kick.
function attachPump(layer, ctx) {
  const pump = new GainNode(ctx, { gain: 1 });
  // Disconnect layer.input -> layer.toneFilter and insert pump right before toneFilter.
  layer.input.disconnect();
  layer.input.connect(pump).connect(layer.toneFilter);
  layer.pump = pump;
  return pump;
}

function triggerPump(layer, t, depth = 0.55, release = 0.22) {
  if (!layer.pump) return;
  const g = layer.pump.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(1 - depth, t);
  g.linearRampToValueAtTime(1, t + release);
}

// Rootless upbeat disco voicing stacked from `lo`.
function discoVoicing(chord, lo) {
  const pcs = [chord.tones[1], chord.tones[2], chord.tones[3], chord.ninth ?? chord.tones[0]];
  let prev = lo - 1;
  return pcs.map((pc) => (prev = Harmony.place(pc, prev + 1)));
}

// ---------- Disco Drums: punchy four-on-the-floor, claps, bright offbeat hats ----------

const DISCO_PATTERNS = [
  { name: 'four', kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.', clap: '....x.......x...' },
  { name: 'french', kick: 'x...x...x...x..o', snare: '....x.......x...', hat: 'x.o.x.o.x.o.x.oo', clap: '....x.......x...' },
  { name: 'bounce', kick: 'x...x...x...x.o.', snare: '....x..o....x...', hat: 'xxoxxxoxxxoxxxox', clap: '....x.......x...' },
  { name: 'nu-disco', kick: 'x...x...x..ox...', snare: '....x.......x..o', hat: 'x.o.x.o.x.o.x.ox', clap: '....x.......x...' },
];

export class DiscoDrumLayer extends DrumLayer {
  constructor(engine, def) {
    super(engine, def);
    this.discoPat = DISCO_PATTERNS[0];
    this.drumMode = 'full';
  }

  onBar(t, bar) {
    super.onBar(t, bar);
    if (bar % 8 === 0 || this.rng.chance(0.18)) {
      this.discoPat = this.rng.pick(DISCO_PATTERNS);
    }
    this.isFillBar = bar % 8 === 7 && !!this.sectionHint;
  }

  onSection(sec) {
    this.drumMode = sec.drums ?? 'full';
  }

  forceDrums(mode) {
    if (mode) this.drumMode = mode;
  }

  onStep(t, step) {
    if (!this.audible || this.drumMode === 'out') return;
    const p = this.discoPat;
    const m = this.drumMode;

    // Disco fill on the last beat of a section transition bar
    if (this.isFillBar && step >= 12) {
      this.discoSnare(t, step === 15 ? 1 : 0.72);
      if (step % 2 === 0) this.discoKick(t, 0.75);
      this.emit(t, this.id, 38);
      return;
    }

    if (m === 'half') {
      if (step === 0 || step === 10) {
        this.discoKick(t, 1);
        this.emit(t, this.id, 36);
      }
      if (step === 8) this.discoClap(t, 0.9);
      if (step % 4 === 2) this.discoHat(t, true, 0.55);
      return;
    }

    if (m === 'perc') {
      if (p.hat[step] === 'o') this.discoHat(t, true, 0.6);
      else if (p.hat[step] === 'x') this.discoHat(t, false, 0.42);
      if (step % 4 === 2) this.discoClap(t, 0.35);
      return;
    }

    // Full / roll / glitch disco groove
    const kickHit = p.kick[step];
    if (kickHit === 'x' || (kickHit === 'o' && this.activity > 0.35)) {
      this.discoKick(t, kickHit === 'x' ? 1 : 0.65);
      this.emit(t, this.id, 36);
    }

    const snareHit = p.snare[step];
    if (snareHit === 'x') {
      this.discoSnare(t, 0.75);
      this.discoClap(t, 0.85);
      this.emit(t, this.id, 38);
    } else if (snareHit === 'o' && this.activity > 0.4) {
      this.discoSnare(t, 0.32);
    }

    const hatHit = p.hat[step];
    if (hatHit === 'o') this.discoHat(t, true, step % 4 === 2 ? 0.78 : 0.52);
    else if (hatHit === 'x') this.discoHat(t, false, step % 2 === 0 ? 0.48 : 0.28);

    if (m === 'roll' && step >= 12 && this.rng.chance(0.55)) {
      this.discoHat(t + this.stepDur * 0.5, false, 0.35);
    }
  }

  discoKick(t, vel) {
    const ctx = this.ctx;
    const osc = new OscillatorNode(ctx, { type: 'sine', frequency: 175 });
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.065);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.22);
    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.68 * vel, t + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    osc.connect(amp).connect(this.input);
    this.track(osc, t, t + 0.3);

    // Subtle beater click for disco punch
    const click = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const hp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 2400, Q: 1.5 });
    const cg = new GainNode(ctx, { gain: 0 });
    cg.gain.setValueAtTime(0.16 * vel, t);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);
    click.connect(hp).connect(cg).connect(this.input);
    this.track(click, t, t + 0.025, this.rng.range(0, 2));
  }

  discoSnare(t, vel) {
    const ctx = this.ctx;
    const body = new OscillatorNode(ctx, { type: 'triangle', frequency: 210 });
    body.frequency.exponentialRampToValueAtTime(125, t + 0.07);
    const bg = new GainNode(ctx, { gain: 0 });
    bg.gain.setValueAtTime(0.28 * vel, t);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    body.connect(bg).connect(this.input);
    this.track(body, t, t + 0.14);

    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const bp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 1800 });
    const ng = new GainNode(ctx, { gain: 0 });
    ng.gain.setValueAtTime(0.26 * vel, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    noise.connect(bp).connect(ng).connect(this.input);
    this.track(noise, t, t + 0.19, this.rng.range(0, 2));
  }

  discoClap(t, vel) {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const off = i * 0.011;
      const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1400 + i * 250, Q: 1.4 });
      const g = new GainNode(ctx, { gain: 0 });
      g.gain.setValueAtTime(0.18 * vel, t + off);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + (i === 2 ? 0.16 : 0.03));
      noise.connect(bp).connect(g).connect(this.input);
      this.track(noise, t + off, t + off + 0.18, this.rng.range(0, 2));
    }
  }

  discoHat(t, open, vel) {
    const ctx = this.ctx;
    const noise = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer });
    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: open ? 7200 : 8800 });
    const g = new GainNode(ctx, { gain: 0 });
    const dur = open ? 0.19 : 0.045;
    g.gain.setValueAtTime(0.15 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    noise.connect(hp).connect(g).connect(this.input);
    this.track(noise, t, t + dur + 0.02, this.rng.range(0, 2));
  }
}

// ---------- Funk Bass: bouncy octave-jumping slap / French-house synth bass ----------

const FUNK_BASS_PATCHES = [
  ['slap', 3, 'Slap bass'],
  ['synth', 2.5, 'French bass'],
  ['octave', 2, 'Octave bass'],
];

const FUNK_BASS_LINES = [
  // [degree steps / octaves per 16th; 'R' root, 'O' octave, '5' fifth, '3' third, 'W' walk to next]
  'R..O..R.O..5..R.',
  'R.O.R..O..5.R.W.',
  'R..R.O..R.5.O.W.',
  'R.O...R.O.R.O.5.',
  'R...O..R..5.O.R.',
];

export class FunkBassLayer extends Layer {
  constructor(engine, def) {
    super(engine, def);
    attachPump(this, engine.ctx);
    this.line = FUNK_BASS_LINES[0];
  }

  get patches() {
    return FUNK_BASS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.root = Harmony.place(chord.root, 33);
    this.line = this.rng.pick(FUNK_BASS_LINES);
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    if (step % 4 === 0) triggerPump(this, t, 0.35, 0.16);
    const ch = this.line[step];
    if (ch === '.') return;

    let midi = this.root;
    if (ch === 'O') midi = this.root + 12;
    else if (ch === '5') midi = this.root + 7;
    else if (ch === '3') midi = Harmony.place(this.chord.tones[1], this.root);
    else if (ch === 'W') {
      const nxt = this.chord.nextRoot != null ? Harmony.place(this.chord.nextRoot, this.root) : this.root;
      midi = nxt - (this.rng.chance(0.5) ? 1 : 2);
    }

    const vel = step % 4 === 0 ? 1 : ch === 'O' ? 0.88 : 0.76;
    this.playNote(t, midi, this.stepDur * 1.45, vel);
    this.emit(t, this.id, midi);
  }

  playNote(t, midi, dur, vel) {
    const patch = this.usePatch();
    const ctx = this.ctx;
    const f = mtof(midi);

    const osc1 = new OscillatorNode(ctx, { type: patch === 'slap' ? 'sawtooth' : 'square', frequency: f });
    const osc2 = new OscillatorNode(ctx, { type: 'sine', frequency: f * 0.5 }); // sub weight
    const mix1 = new GainNode(ctx, { gain: patch === 'slap' ? 0.32 : 0.24 });
    const mix2 = new GainNode(ctx, { gain: 0.34 });

    const filt = new BiquadFilterNode(ctx, { type: 'lowpass', Q: patch === 'slap' ? 5.2 : patch === 'synth' ? 4.2 : 2.8 });
    const cutPeak = patch === 'slap' ? 2600 : patch === 'synth' ? 1900 : 1400;
    filt.frequency.setValueAtTime(cutPeak, t);
    filt.frequency.exponentialRampToValueAtTime(220, t + Math.min(dur, 0.22));

    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.46 * vel, t + 0.004);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc1.connect(mix1).connect(filt);
    osc2.connect(mix2).connect(filt);
    filt.connect(amp).connect(this.input);

    this.track(osc1, t, t + dur + 0.02);
    this.track(osc2, t, t + dur + 0.02);
  }
}

// ---------- Funk Guitar: crisp 16th-note muted "chank" disco rhythm guitar ----------

const GUITAR_PATTERNS = [
  '..x...x...x..x..',
  '..x.x.x...x.x...',
  '.x..x.x..x..x.x.',
  '..x...x..xx...x.',
];

export class FunkGuitarLayer extends Layer {
  constructor(engine, def) {
    super(engine, def);
    attachPump(this, engine.ctx);
    this.pat = GUITAR_PATTERNS[0];
  }

  onChord(t, chord) {
    this.chord = chord;
    this.notes = discoVoicing(chord, 62);
    if (this.rng.chance(0.5)) this.pat = this.rng.pick(GUITAR_PATTERNS);
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    if (step % 4 === 0) triggerPump(this, t, 0.3, 0.14);
    if (this.pat[step] !== 'x') return;

    const open = this.rng.chance(0.28 + this.activity * 0.2);
    const dur = open ? 0.14 : 0.06;
    const vel = this.rng.range(0.65, 1);
    const ctx = this.ctx;

    // Slight strum offset across strings
    this.notes.forEach((m, i) => {
      const st = t + i * 0.008;
      const f = mtof(m);
      const osc = new OscillatorNode(ctx, { type: 'sawtooth', frequency: f, detune: (i - 1.5) * 3 });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: open ? 2100 : 1650, Q: 2.2 });
      bp.frequency.setValueAtTime(open ? 2800 : 1900, st);
      bp.frequency.exponentialRampToValueAtTime(950, st + dur);
      const amp = new GainNode(ctx, { gain: 0 });
      amp.gain.setValueAtTime(0, st);
      amp.gain.linearRampToValueAtTime(0.065 * vel, st + 0.003);
      amp.gain.exponentialRampToValueAtTime(0.0001, st + dur);
      const pan = new StereoPannerNode(ctx, { pan: 0.38 - i * 0.08 });
      osc.connect(bp).connect(amp).connect(pan).connect(this.input);
      this.track(osc, st, st + dur + 0.02);
    });
    this.emit(t, this.id, this.notes[this.notes.length - 1]);
  }
}

// ---------- Disco Chops: filtered French-touch "sample" chord chops with sidechain pump ----------

const CHOP_PATCHES = [
  ['french', 3, 'Filter chops'],
  ['vocal', 2, 'Vocal chops'],
  ['phaser', 1.5, 'String chops'],
];

const CHOP_PATTERNS = [
  'x..x..x...x.x...',
  'x.x...x.x...x...',
  'x..x.x..x..x..x.',
  'x.....x.x..x....',
];

export class DiscoChopLayer extends Layer {
  constructor(engine, def) {
    super(engine, def);
    attachPump(this, engine.ctx);
    this.pat = CHOP_PATTERNS[0];
    this.filterCutoff = 1400;
  }

  get patches() {
    return CHOP_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.notes = discoVoicing(chord, 60);
    if (this.rng.chance(0.45)) this.pat = this.rng.pick(CHOP_PATTERNS);
  }

  onBar(t, bar) {
    // Slow French-house filter sweep across 8 bars
    const sweepPos = (bar % 8) / 7;
    this.filterCutoff = 650 + sweepPos * 2600;
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    if (step % 4 === 0) triggerPump(this, t, 0.72, 0.24);
    if (this.pat[step] !== 'x') return;

    const patch = this.usePatch();
    const ctx = this.ctx;
    const dur = this.stepDur * (this.rng.chance(0.3) ? 2.4 : 1.45);
    const vel = this.rng.range(0.7, 1);

    // Shared filter per chop gives the glued "sampled record" character
    const filter = new BiquadFilterNode(ctx, {
      type: patch === 'vocal' ? 'bandpass' : 'lowpass',
      frequency: Math.max(280, this.filterCutoff),
      Q: patch === 'vocal' ? 3.5 : patch === 'phaser' ? 4.8 : 2.6,
    });
    filter.frequency.setValueAtTime(Math.max(300, this.filterCutoff * 1.35), t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(250, this.filterCutoff * 0.7), t + dur);

    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.08 * vel, t + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filter.connect(amp).connect(this.input);

    for (const m of this.notes) {
      for (const det of [-8, 8]) {
        const osc = new OscillatorNode(ctx, {
          type: patch === 'vocal' ? 'triangle' : 'sawtooth',
          frequency: mtof(m),
          detune: det,
        });
        osc.connect(filter);
        this.track(osc, t, t + dur + 0.02);
      }
    }

    // Occasional micro-stutter on high intensity
    if (step === 12 && this.activity > 0.72 && this.rng.chance(0.18)) {
      this.engine.stutter(t, this.stepDur * 0.5, this.stepDur * 2, false);
    }
    this.emit(t, this.id, this.notes[2] ?? this.notes[0]);
  }
}

// ---------- Disco Brass: punchy synth-horn stabs on hits & turnarounds ----------

const BRASS_PATCHES = [
  ['horns', 3, 'Disco horns'],
  ['stab', 2, 'Synth stabs'],
  ['poly', 1.5, 'Poly brass'],
];

const BRASS_PATTERNS = [
  'x.............x.',
  'x.....x.........',
  'x..x........x...',
  '......x.......x.',
];

export class DiscoBrassLayer extends Layer {
  constructor(engine, def) {
    super(engine, def);
    attachPump(this, engine.ctx);
    this.pat = BRASS_PATTERNS[0];
  }

  get patches() {
    return BRASS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.notes = discoVoicing(chord, 64);
    this.pat = this.rng.pick(BRASS_PATTERNS);
  }

  onStep(t, step) {
    if (!this.audible || !this.chord) return;
    if (step % 4 === 0) triggerPump(this, t, 0.35, 0.16);
    if (this.pat[step] !== 'x') return;

    const patch = this.usePatch();
    const ctx = this.ctx;
    const dur = patch === 'stab' ? 0.14 : 0.28;
    const vel = this.rng.range(0.75, 1);

    const filt = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 1.8 });
    filt.frequency.setValueAtTime(520, t);
    filt.frequency.exponentialRampToValueAtTime(patch === 'stab' ? 3800 : 2900, t + 0.025);
    filt.frequency.exponentialRampToValueAtTime(880, t + dur);

    const amp = new GainNode(ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.068 * vel, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filt.connect(amp).connect(this.input);

    for (const m of this.notes) {
      const osc = new OscillatorNode(ctx, { type: 'sawtooth', frequency: mtof(m), detune: this.rng.range(-5, 5) });
      osc.connect(filt);
      this.track(osc, t, t + dur + 0.04);
    }
    this.emit(t, this.id, this.notes[this.notes.length - 1]);
  }
}

export const FUTUREFUNK_LAYERS = [
  { Cls: DiscoDrumLayer, id: 'beat', name: 'Drums', threshold: 0, level: 0.62, space: 0.16, echo: 0.04, tone: 0.92 },
  { Cls: FunkBassLayer, id: 'bass', name: 'Funk bass', threshold: 0, level: 0.62, space: 0.06, echo: 0, tone: 0.88 },
  { Cls: DiscoChopLayer, id: 'chops', name: 'Disco chops', threshold: 0.12, level: 0.56, space: 0.42, echo: 0.28, tone: 0.9 },
  { Cls: EPianoLayer, id: 'keys', name: 'Keys', threshold: 0.2, level: 0.58, space: 0.4, echo: 0.2, tone: 0.86 },
  { Cls: FunkGuitarLayer, id: 'guitar', name: 'Guitar', threshold: 0.28, level: 0.5, space: 0.28, echo: 0.18, tone: 0.92 },
  { Cls: DiscoBrassLayer, id: 'brass', name: 'Horns', threshold: 0.42, level: 0.52, space: 0.35, echo: 0.18, tone: 0.88 },
  { Cls: PadLayer, id: 'pad', name: 'Strings', threshold: 0.3, level: 0.36, space: 0.6, echo: 0.12, tone: 0.82 },
];
