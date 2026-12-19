// Mallwave layers: 80s shopping-mall muzak, jazzy and smeared on tape.
// Everything is synthesised live: no samples.
import { Layer, PadLayer, DrumLayer } from './layers.js';
import { Harmony, mtof } from './music.js';

// Rootless jazz voicing (3rd, 5th, 7th, 9th) stacked upwards from `lo`.
function voicing(chord, lo) {
  const pcs = [chord.tones[1], chord.tones[2], chord.tones[3], chord.ninth ?? chord.tones[0]];
  let prev = lo - 1;
  return pcs.map((pc) => (prev = Harmony.place(pc, prev + 1)));
}

const nextStabLength = (pattern, step) => {
  let len = 1;
  while (step + len < 16 && pattern[step + len] !== 'x') len++;
  return len;
};

// ---------- Electric piano: FM "tine" keys comping in syncopated stabs ----------

const COMP_RHYTHMS = [
  ['x...........x...', 0], // sparse
  ['x.......x.x.....', 0.3],
  ['x.....x...x.....', 0.4],
  ['..x...x...x..x..', 0.6],
  ['x..x..x.....x...', 0.6],
  ['...x..x....x..x.', 0.8],
];

const KEYS_PATCHES = [['tine', 3, 'Tine piano'], ['reed', 2, 'Reed piano'], ['organ', 1.5, 'Organ'], ['brass', 1.2, 'Synth brass'], ['glass', 1.5, 'Glass keys']];
// FM settings: modulator ratio, index at the attack and after the decay, sustain level, bell partial, tremolo.
const KEYS_FM = {
  tine: { ratio: 1, i0: 2.4, i1: 0.35, sustain: 0.3, bell: [4, 0.012, 0.12], peak: 0.1 },
  reed: { ratio: 1, i0: 3.6, i1: 0.9, sustain: 0.2, bell: [3, 0.02, 0.06], peak: 0.12, trem: 5.6 },
  glass: { ratio: 3.5, i0: 1.4, i1: 0.1, sustain: 0.35, bell: [7, 0.02, 0.5], peak: 0.085 },
};

export class EPianoLayer extends Layer {
  get patches() {
    return KEYS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.notes = voicing(chord, 57);
    this.pickRhythm();
  }

  onBar() {
    if (this.chord && this.rng.chance(0.35)) this.pickRhythm();
  }

  pickRhythm() {
    this.rhythm = this.rng.weighted(COMP_RHYTHMS.map(([p, busy]) => [p, Math.max(0.1, 1.2 - Math.abs(busy - this.activity))]));
  }

  onStep(t, step) {
    if (!this.audible || !this.chord || this.rhythm[step] !== 'x') return;
    const dur = Math.min(nextStabLength(this.rhythm, step) * this.stepDur * 0.92, 1.8);
    const vel = this.rng.range(0.7, 1) * (step % 4 === 0 ? 1 : 0.85);
    this.notes.forEach((m, i) => this.tine(t + i * 0.007, m, dur, vel, i % 2 ? 0.25 : -0.25));
    this.emit(t, this.id, this.notes[this.notes.length - 1]);
  }

  tine(t, m, dur, vel, pan) {
    const patch = this.usePatch();
    if (patch === 'organ') return this.organ(t, m, dur, vel, pan);
    if (patch === 'brass') return this.brass(t, m, dur, vel, pan);
    const P = KEYS_FM[patch];
    const f = mtof(m);
    const car = new OscillatorNode(this.ctx, { frequency: f });
    const mod = new OscillatorNode(this.ctx, { frequency: f * P.ratio });
    const index = new GainNode(this.ctx, { gain: 0 });
    index.gain.setValueAtTime(f * P.i0 * vel, t);
    index.gain.exponentialRampToValueAtTime(f * P.i1, t + 0.35);
    mod.connect(index).connect(car.frequency);

    const [bRatio, bGain, bDecay] = P.bell;
    const bell = new OscillatorNode(this.ctx, { frequency: f * bRatio });
    const bellAmp = new GainNode(this.ctx, { gain: 0 });
    bellAmp.gain.setValueAtTime(bGain * vel, t);
    bellAmp.gain.exponentialRampToValueAtTime(0.0001, t + bDecay);

    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = P.peak * vel;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.004);
    amp.gain.exponentialRampToValueAtTime(peak * P.sustain, t + Math.max(0.06, dur));
    amp.gain.setTargetAtTime(0, t + dur, 0.07);
    const out = new StereoPannerNode(this.ctx, { pan });
    const nodes = [car, mod, bell];
    if (P.trem) {
      const trem = new GainNode(this.ctx, { gain: 0.8 });
      const lfo = new OscillatorNode(this.ctx, { frequency: P.trem });
      lfo.connect(new GainNode(this.ctx, { gain: 0.2 })).connect(trem.gain);
      car.connect(amp).connect(trem).connect(out);
      nodes.push(lfo);
    } else car.connect(amp).connect(out);
    out.connect(this.input);
    bell.connect(bellAmp).connect(out);
    const end = t + dur + 0.5;
    for (const o of nodes) this.track(o, t, end);
  }

  // Drawbar organ: stacked sine harmonics, a key click and a gentle rotary wobble.
  organ(t, m, dur, vel, pan) {
    const f = mtof(m);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = 0.045 * vel;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.008);
    amp.gain.setValueAtTime(peak, t + dur);
    amp.gain.setTargetAtTime(0, t + dur, 0.04);
    const out = new StereoPannerNode(this.ctx, { pan });
    const rot = new OscillatorNode(this.ctx, { frequency: 6.3 });
    const rotDepth = new GainNode(this.ctx, { gain: 9 });
    rot.connect(rotDepth);
    const end = t + dur + 0.3;
    for (const [ratio, g] of [[0.5, 0.5], [1, 1], [2, 0.6], [3, 0.35], [4, 0.25], [6, 0.1]]) {
      const o = new OscillatorNode(this.ctx, { frequency: f * ratio });
      rotDepth.connect(o.detune);
      o.connect(new GainNode(this.ctx, { gain: g })).connect(amp);
      this.track(o, t, end);
    }
    this.track(rot, t, end);
    amp.connect(out).connect(this.input);
    if (vel > 0.85) this.click(t, out);
  }

  click(t, dest) {
    const n = new AudioBufferSourceNode(this.ctx, { buffer: this.engine.noiseBuffer });
    const g = new GainNode(this.ctx, { gain: 0.03 });
    g.gain.setTargetAtTime(0, t + 0.004, 0.004);
    n.connect(new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: 3000, Q: 1 })).connect(g).connect(dest);
    this.track(n, t, t + 0.05, this.rng.range(0, 1));
  }

  // Synth brass: detuned saws with a filter that blooms then settles.
  brass(t, m, dur, vel, pan) {
    const f = mtof(m);
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: 2 });
    filter.frequency.setValueAtTime(350, t);
    filter.frequency.linearRampToValueAtTime(900 + 2200 * vel, t + 0.06);
    filter.frequency.setTargetAtTime(1100, t + 0.08, 0.2);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = 0.07 * vel;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.03);
    amp.gain.setTargetAtTime(peak * 0.75, t + 0.05, 0.15);
    amp.gain.setTargetAtTime(0, t + dur, 0.06);
    const end = t + dur + 0.4;
    for (const d of [-9, 9]) {
      const o = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: f, detune: d });
      o.connect(filter);
      this.track(o, t, end);
    }
    filter.connect(amp).connect(new StereoPannerNode(this.ctx, { pan })).connect(this.input);
  }
}

// ---------- Bass: slap or fretless lines that walk towards the next chord ----------

// R root, O octave pop, F fifth, S seventh, N note leading into the next chord, - tie
const BASS_PATTERNS = [
  ['R.....R.O..R.F.N', 0.2],
  ['R..O..R...R.O.F.', 0.4],
  ['R-.R..O.R..F.OS.', 0.5],
  ['R---..F.R---..FN', 0],
  ['R.ORR.O.R.O.F.ON', 0.85],
  ['R--.R..OR..R.SON', 0.65],
];

const BASS_PATCHES = [['slap', 3, 'Slap bass'], ['fretless', 2, 'Fretless bass'], ['synth', 2, 'Synth bass']];

export class BassLayer extends Layer {
  get patches() {
    return BASS_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.root = Harmony.place(chord.root, 33);
    this.pattern = this.rng.weighted(BASS_PATTERNS.map(([p, busy]) => [p, Math.max(0.1, 1.2 - Math.abs(busy - this.activity))]));
  }

  noteFor(c) {
    const { root, chord } = this;
    switch (c) {
      case 'O': return root + 12;
      case 'F': return root + 7;
      case 'S': return root + (chord.tones[3] - chord.tones[0]);
      case 'N': {
        if (chord.nextRoot == null) return root + 7;
        const target = Harmony.place(chord.nextRoot, root - 5); // nearest next root
        return target + (target > root ? -1 : 1); // chromatic approach
      }
      default: return root;
    }
  }

  onStep(t, step) {
    if (!this.audible || !this.pattern) return;
    const c = this.pattern[step];
    if (c === '.' || c === '-') return;
    let ties = 0;
    while (this.pattern[step + 1 + ties] === '-') ties++;
    const midi = this.noteFor(c);
    const pop = c === 'O';
    const dur = pop ? 0.14 : (1 + ties) * this.stepDur * 0.85;
    const vel = this.rng.range(0.8, 1) * (step % 4 === 0 ? 1 : 0.88);
    const patch = this.usePatch();
    if (patch === 'slap') this.slap(t, midi, dur, vel, pop);
    else if (patch === 'synth') this.synth(t, midi, dur, vel, pop);
    else this.fretless(t, midi, dur, vel);
    this.emit(t, this.id, midi);
  }

  slap(t, m, dur, vel, pop) {
    const f = mtof(m);
    const saw = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: f });
    const sq = new OscillatorNode(this.ctx, { type: 'square', frequency: f / 2 });
    const subAmp = new GainNode(this.ctx, { gain: 0.35 });
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: pop ? 6 : 4 });
    filter.frequency.setValueAtTime(pop ? 4000 : 2400, t);
    filter.frequency.exponentialRampToValueAtTime(pop ? 900 : 260, t + 0.16);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = (pop ? 0.2 : 0.3) * vel;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.003);
    amp.gain.exponentialRampToValueAtTime(peak * 0.55, t + Math.max(0.05, dur));
    amp.gain.setTargetAtTime(0, t + dur, 0.03);
    saw.connect(filter);
    sq.connect(subAmp).connect(filter);
    filter.connect(amp).connect(this.input);
    const end = t + dur + 0.2;
    this.track(saw, t, end);
    this.track(sq, t, end);
  }

  // Analogue synth bass: saw plus sub, a resonant filter that snaps shut.
  synth(t, m, dur, vel, pop) {
    const f = mtof(m);
    const saw = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: f });
    const sub = new OscillatorNode(this.ctx, { type: 'square', frequency: f / 2 });
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: 7 });
    filter.frequency.setValueAtTime((pop ? 2600 : 1700) * vel, t);
    filter.frequency.exponentialRampToValueAtTime(240, t + 0.18);
    const amp = new GainNode(this.ctx, { gain: 0 });
    const peak = 0.26 * vel;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + 0.004);
    amp.gain.setTargetAtTime(peak * 0.7, t + 0.02, 0.1);
    amp.gain.setTargetAtTime(0, t + dur, 0.025);
    saw.connect(filter);
    sub.connect(new GainNode(this.ctx, { gain: 0.45 })).connect(filter);
    filter.connect(amp).connect(this.input);
    const end = t + dur + 0.2;
    this.track(saw, t, end);
    this.track(sub, t, end);
  }

  fretless(t, m, dur, vel) {
    const f = mtof(m);
    const osc = new OscillatorNode(this.ctx, { type: 'triangle', frequency: f });
    const sine = new OscillatorNode(this.ctx, { frequency: f });
    for (const o of [osc, sine]) {
      o.detune.setValueAtTime(-80, t); // slide into the note
      o.detune.setTargetAtTime(0, t, 0.03);
    }
    const filter = new BiquadFilterNode(this.ctx, { type: 'lowpass', frequency: 900, Q: 2.5 });
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.14 * vel, t + 0.02);
    amp.gain.setTargetAtTime(0.09 * vel, t + 0.05, 0.2);
    amp.gain.setTargetAtTime(0, t + dur, 0.05);
    osc.connect(filter);
    sine.connect(filter);
    filter.connect(amp).connect(this.input);
    const end = t + dur + 0.3;
    this.track(osc, t, end);
    this.track(sine, t, end);
  }
}

// ---------- Sax lead: a breathy monophonic synth playing call-and-response phrases ----------

const RHYTHM_CELLS = [['x...', 3], ['x.x.', 3], ['..x.', 2], ['x..x', 1.2], ['xxx.', 0.8], ['....', 1.5]];

const LEAD_PATCHES = [['sax', 3, 'Sax'], ['flute', 1.5, 'Flute'], ['synth', 1.5, 'Synth'], ['trumpet', 1.2, 'Muted trumpet']];
const LEAD_SOUNDS = {
  sax: { osc: 'sawtooth', osc2: 'square', mix: 0.35, detune: 6, formant: [1150, 7, 1.3], breath: 0.05, cut: [1100, 1900, 1300], vib: 16, glide: 0.03, gain: 0.11, range: [62, 81] },
  flute: { osc: 'sine', osc2: 'triangle', mix: 0.4, detune: 3, formant: [2200, 3, 1], breath: 0.1, cut: [2600, 1500, 2800], vib: 12, glide: 0.025, gain: 0.105, range: [69, 88] },
  synth: { osc: 'square', osc2: 'sawtooth', mix: 0.5, detune: 12, formant: [900, 3, 1], breath: 0, cut: [1500, 3500, 1900], vib: 22, glide: 0.07, gain: 0.075, range: [62, 84] },
  trumpet: { osc: 'sawtooth', osc2: 'sawtooth', mix: 0.3, detune: -4, formant: [1500, 11, 2.2], breath: 0.025, cut: [900, 1500, 1050], vib: 10, glide: 0.02, gain: 0.115, range: [60, 79] },
};

export class LeadLayer extends Layer {
  get patches() {
    return LEAD_PATCHES;
  }

  get sound() {
    return LEAD_SOUNDS[this.usePatch()];
  }

  // A new sound is built between phrases, so no note is cut off.
  patchChanged() {
    this.rebuild = true;
  }

  start(t) {
    this.stop();
    this.build(t);
    this.phrase = null;
    this.rest = 1;
    this.lastEnd = 0;
  }

  build(t) {
    const ctx = this.ctx;
    const P = this.sound;
    this.rig = [];
    this.osc = new OscillatorNode(ctx, { type: P.osc, frequency: 440 });
    this.osc2 = new OscillatorNode(ctx, { type: P.osc2, frequency: 440, detune: P.detune });
    this.filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: P.cut[2], Q: 1.4 });
    const formant = new BiquadFilterNode(ctx, { type: 'peaking', frequency: P.formant[0], gain: P.formant[1], Q: P.formant[2] });
    this.vca = new GainNode(ctx, { gain: 0 });
    this.vib = new OscillatorNode(ctx, { frequency: 5.2 });
    this.vibDepth = new GainNode(ctx, { gain: 0 });
    this.breath = new GainNode(ctx, { gain: 0 });
    const air = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer, loop: true });

    this.vib.connect(this.vibDepth);
    this.vibDepth.connect(this.osc.detune);
    this.vibDepth.connect(this.osc2.detune);
    this.osc.connect(this.filter);
    this.osc2.connect(new GainNode(ctx, { gain: P.mix })).connect(this.filter);
    air.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1600, Q: 0.8 })).connect(this.breath).connect(this.filter);
    this.filter.connect(formant).connect(this.vca).connect(new StereoPannerNode(ctx, { pan: 0.12 })).connect(this.input);
    for (const n of [this.osc, this.osc2, this.vib, air]) {
      n.start(t);
      this.voices.add(n);
      this.rig.push(n);
    }
  }

  swapRig(t) {
    this.rebuild = false;
    for (const n of this.rig ?? []) {
      n.stop(t + 0.2);
      this.voices.delete(n);
    }
    this.build(t + 0.2);
  }

  stop() {
    super.stop();
    this.osc = null;
  }

  onChord(t, chord) {
    this.chord = chord;
    // A phrase can outlive its chord (or the key / mode can change under it):
    // move its remaining notes to the nearest notes that fit the new chord.
    if (this.phrase) {
      const pool = this.pool();
      for (const n of this.phrase.notes.values()) {
        n.midi = pool.reduce((best, m) => (Math.abs(m - n.midi) < Math.abs(best - n.midi) ? m : best), pool[0]);
      }
    }
  }

  onBar(t, bar) {
    this.bar = bar;
    if (!this.osc || !this.chord) return;
    if (this.phrase && bar >= this.phrase.endBar) {
      this.phrase = null;
      this.rest = this.rng.int(1, 2); // leave space: call and response
    }
    if (this.phrase) return;
    if (this.rebuild) this.swapRig(t);
    if (this.forced) this.rest = Math.min(this.rest, this.rng.chance(0.6) ? 0 : 1); // soloing: less waiting
    if (this.rest > 0) {
      this.rest--;
      return;
    }
    if (this.audible && this.rng.chance(this.forced ? 0.95 : 0.5 + 0.35 * this.activity)) this.phrase = this.makePhrase(bar);
  }

  // Notes to choose from: chord tones and the key's pentatonic notes, in a sax-like range.
  pool() {
    const { chord } = this;
    const pcs = new Set([chord.tones[1], chord.tones[2], chord.tones[3], chord.ninth ?? chord.tones[0], ...[0, 1, 2, 4, 5].map((d) => chord.scale[d])]
      .map((s) => ((s % 12) + 12) % 12));
    const out = [];
    const [lo, hi] = this.sound.range;
    for (let m = lo; m <= hi; m++) if (pcs.has(m % 12)) out.push(m);
    return out;
  }

  makePhrase(bar) {
    const r = this.rng;
    const bars = r.pick([1, 2, 2]);
    const pool = this.pool();
    const reuse = this.shape && r.chance(0.4); // repeat the last motif on the new chord
    const shape = reuse ? this.shape : [];
    if (!reuse) {
      const beats = bars * 4 - 1; // the last beat breathes
      for (let b = 0; b < beats; b++) {
        const cell = r.weighted(RHYTHM_CELLS);
        for (let k = 0; k < 4; k++) {
          if (cell[k] === 'x') shape.push({ step: b * 4 + k, move: r.weighted([[-2, 1], [-1, 3], [0, 0.8], [1, 3], [2, 1]]) });
        }
      }
    }
    let idx = this.lastIdx ?? Math.floor(pool.length / 2);
    if (reuse) idx = Math.floor(pool.length / 2) + r.int(-2, 2);
    const notes = new Map();
    const list = [];
    for (const { step, move } of shape) {
      idx = Math.max(0, Math.min(pool.length - 1, idx + move));
      const n = { step, midi: pool[idx], vel: r.range(0.75, 1) };
      list.push(n);
      notes.set(step, n);
    }
    list.forEach((n, i) => (n.len = Math.min(6, (list[i + 1]?.step ?? bars * 16) - n.step)));
    if (list.length) list[list.length - 1].len = Math.min(10, bars * 16 - list[list.length - 1].step);
    this.lastIdx = idx;
    this.shape = shape;
    return { startBar: bar, endBar: bar + bars, notes };
  }

  onStep(t, step) {
    if (!this.phrase || !this.audible) return;
    const n = this.phrase.notes.get((this.bar - this.phrase.startBar) * 16 + step);
    if (n) this.play(t, n.midi, n.len * this.stepDur * 0.95, n.vel);
  }

  play(t, midi, dur, vel) {
    const f = mtof(midi);
    const P = this.sound;
    const legato = t - this.lastEnd < 0.05;
    for (const o of [this.osc, this.osc2]) o.frequency.setTargetAtTime(f, t, legato ? P.glide : 0.004);
    const amp = this.vca.gain;
    amp.cancelScheduledValues(t);
    amp.setTargetAtTime(P.gain * vel, t, legato ? 0.03 : 0.012);
    amp.setTargetAtTime(0, t + dur, 0.05);
    const cut = this.filter.frequency;
    cut.cancelScheduledValues(t);
    cut.setTargetAtTime(P.cut[0] + P.cut[1] * vel, t, 0.02);
    cut.setTargetAtTime(P.cut[2], t + 0.12, 0.25);
    const vib = this.vibDepth.gain;
    vib.cancelScheduledValues(t);
    vib.setTargetAtTime(0, t, 0.02);
    if (dur > 0.35) vib.setTargetAtTime(P.vib, t + 0.22, 0.15); // vibrato blooms on long notes
    const br = this.breath.gain;
    br.cancelScheduledValues(t);
    br.setTargetAtTime(P.breath * vel, t, 0.008);
    br.setTargetAtTime(0.008, t + 0.05, 0.05);
    br.setTargetAtTime(0, t + dur, 0.05);
    this.lastEnd = t + dur;
    this.emit(t, this.id, midi);
  }
}

// ---------- Vibraphone: soft mallet notes with motor tremolo ----------

const VIBE_RHYTHMS = ['x...x...x...x...', 'x.....x.....x...', '..x...x...x...x.', 'x..x..x..x..x...'];

const MALLET_PATCHES = [['vibes', 3, 'Vibraphone'], ['marimba', 2, 'Marimba'], ['steel', 1.5, 'Steel drum'], ['kalimba', 1.5, 'Kalimba']];
// partials: [ratio, gain, decay]; decay of the body; motor tremolo; octave shift.
const MALLET_SOUNDS = {
  vibes: { partials: [[4, 0.025, 0.3]], decay: 2.6, trem: 5.5, gain: 0.16, octave: 0 },
  marimba: { partials: [[4, 0.05, 0.07], [9.9, 0.012, 0.03]], decay: 0.55, gain: 0.22, octave: -12 },
  steel: { partials: [[2, 0.07, 0.5], [3, 0.04, 0.3], [4.2, 0.02, 0.15]], decay: 1.1, gain: 0.155, octave: 0 },
  kalimba: { partials: [[5.4, 0.035, 0.06], [2, 0.03, 0.4]], decay: 1.3, gain: 0.17, octave: 0 },
};

export class VibesLayer extends Layer {
  get patches() {
    return MALLET_PATCHES;
  }

  onChord(t, chord) {
    this.chord = chord;
    this.notes = voicing(chord, 67);
    this.pattern = this.rng.pick(VIBE_RHYTHMS);
  }

  onStep(t, step) {
    if (!this.audible || !this.chord || this.pattern[step] !== 'x') return;
    if (!this.rng.chance(0.3 + 0.4 * this.activity)) return;
    const P = MALLET_SOUNDS[this.usePatch()];
    let m = this.rng.pick(this.notes) + P.octave;
    if (this.rng.chance(0.2)) m += 12;
    const f = mtof(m);
    const end = t + P.decay;
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(P.gain, t + 0.003);
    amp.gain.exponentialRampToValueAtTime(0.0001, end);
    const car = new OscillatorNode(this.ctx, { frequency: f });
    car.connect(amp);
    this.track(car, t, end);
    for (const [ratio, g, decay] of P.partials) {
      const o = new OscillatorNode(this.ctx, { frequency: f * ratio });
      const pa = new GainNode(this.ctx, { gain: 0 });
      pa.gain.setValueAtTime(g, t);
      pa.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(pa).connect(amp);
      this.track(o, t, t + decay);
    }
    const pan = new StereoPannerNode(this.ctx, { pan: this.rng.range(-0.5, 0.5) });
    if (P.trem) {
      const trem = new GainNode(this.ctx, { gain: 0.7 });
      const motor = new OscillatorNode(this.ctx, { frequency: P.trem });
      motor.connect(new GainNode(this.ctx, { gain: 0.3 })).connect(trem.gain);
      amp.connect(trem).connect(pan);
      this.track(motor, t, end);
    } else amp.connect(pan);
    pan.connect(this.input);
    this.emit(t, this.id, m);
  }
}

// ---------- Mall ambience: crowd murmur, a fountain and the odd PA chime ----------

export class MallLayer extends Layer {
  start(t) {
    this.stop();
    const ctx = this.ctx;
    this.src = new AudioBufferSourceNode(ctx, { buffer: this.engine.noiseBuffer, loop: true });
    this.voices.add(this.src);
    const bed = new GainNode(ctx, { gain: 0.06 });
    this.src.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 650 })).connect(bed).connect(this.input);
    this.fountain = new GainNode(ctx, { gain: 0.025 });
    this.src.connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 2400 })).connect(this.fountain).connect(this.input);
    // A handful of "talkers": narrow noise bands that open and close like syllables.
    this.talkers = Array.from({ length: 4 }, (_, i) => {
      const base = this.rng.range(380, 1100);
      const filter = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: base, Q: this.rng.range(2.5, 4) });
      const gain = new GainNode(ctx, { gain: 0 });
      this.src.connect(filter).connect(gain).connect(new StereoPannerNode(ctx, { pan: -0.8 + i * 0.53 })).connect(this.input);
      return { base, filter, gain, talking: this.rng.chance(0.5) };
    });
    this.src.start(t);
    this.nextChime = t + this.rng.range(15, 40);
  }

  onChord(t, chord) {
    this.chord = chord;
  }

  onBar() {
    for (const tk of this.talkers ?? []) if (this.rng.chance(0.3)) tk.talking = !tk.talking;
  }

  onStep(t, step) {
    if (!this.talkers) return;
    for (const tk of this.talkers) {
      if (!this.rng.chance(0.3)) continue;
      const level = tk.talking ? this.rng.range(0, 0.12) : 0;
      tk.gain.gain.setTargetAtTime(level, t, 0.035);
      tk.filter.frequency.setTargetAtTime(tk.base * this.rng.range(0.85, 1.2), t, 0.05);
    }
    if (step === 0) this.fountain.gain.setTargetAtTime(this.rng.range(0.018, 0.035), t, 1.5);
    if (step === 0 && t >= this.nextChime && this.chord && this.audible) {
      this.chime(t);
      this.nextChime = t + this.rng.range(45, 110);
    }
  }

  // "Ding-dong": a two-note PA chime from the current chord.
  chime(t) {
    const hi = Harmony.place(this.chord.tones[2], 76);
    const lo = Harmony.place(this.chord.tones[0], hi - 9);
    [hi, lo].forEach((m, i) => {
      const at = t + i * 0.6;
      const f = mtof(m);
      const osc = new OscillatorNode(this.ctx, { frequency: f });
      const h3 = new OscillatorNode(this.ctx, { frequency: f * 3 });
      const amp = new GainNode(this.ctx, { gain: 0 });
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(0.09, at + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + 2.2);
      osc.connect(amp);
      h3.connect(new GainNode(this.ctx, { gain: 0.15 })).connect(amp);
      amp.connect(this.input);
      this.track(osc, at, at + 2.2);
      this.track(h3, at, at + 2.2);
      this.emit(at, this.id, m);
    });
  }
}

// ---------- Drums: a generative 80s drum machine with swing, percussion and rolls ----------

const KICKS = [
  ['x......x..x.....', 0.2],
  ['x.....x.x.......', 0.3],
  ['x.....x...x.x...', 0.5],
  ['x..x....x.x.....', 0.5],
  ['x..x..x...x..x..', 0.7],
  ['x.x...x...x..x..', 0.8],
];
const euclid = (k, rot = 0, n = 16) =>
  Array.from({ length: n }, (_, i) => (((i + rot) * k) % n < k ? 'x' : '.')).join('');

export class MallDrumLayer extends DrumLayer {
  forceDrums(mode) {
    if (!mode) return;
    this.mode = this.next = mode;
    this.fill = null;
    this.groove = this.makeGroove(this.activity);
  }

  // A fresh groove: kick, backbeat with ghost notes, hats, and up to three percussion parts.
  makeGroove(c) {
    const r = this.rng;
    c = Math.min(1, Math.max(0, c));
    const sn = Array(16).fill('.');
    sn[4] = sn[12] = 'x';
    for (const i of [3, 6, 7, 10, 11, 14, 15]) if (r.chance(0.1 + 0.3 * c)) sn[i] = 'o';
    const hatStyle = r.weighted([['8', 2], ['16', 1.5 + 2.5 * c], ['off', 1]]);
    let hat = { 8: 'x.o.x.o.x.o.x.o.', 16: 'xoooxoooxoooxooo', off: '..x...x...x...x.' }[hatStyle];
    let openhat = '................';
    if (r.chance(0.5)) {
      const at = r.pick([[14], [6, 14], [10]]);
      openhat = [...openhat].map((ch, i) => (at.includes(i) ? 'x' : ch)).join('');
      hat = [...hat].map((ch, i) => (at.includes(i) ? '.' : ch)).join('');
    }
    const perc = {};
    const choices = ['conga', 'cowbell', 'clave', 'tamb', 'shaker'];
    const count = Math.max(0, Math.min(3, Math.round(c * 3 + r.range(-0.6, 0.8))));
    for (let i = 0; i < count; i++) {
      const p = choices.splice(r.int(0, choices.length - 1), 1)[0];
      perc[p] = {
        conga: () => euclid(r.pick([5, 7]), r.int(0, 15)),
        cowbell: () => r.chance(0.5) ? euclid(3, r.int(0, 4)) : '..x.....x.x.....',
        clave: () => r.pick(['x..x..x...x.x...', 'x..x...x..x.x...']),
        tamb: () => r.pick(['....x.......x...', '..x...x...x...x.']),
        shaker: () => 'xoxoxoxoxoxoxoxo',
      }[p]();
    }
    return {
      kick: r.weighted(KICKS.map(([p, b]) => [p, Math.max(0.1, 1.2 - Math.abs(b - c))])),
      snare: sn.join(''),
      snareVoice: r.weighted([['snare', 2], ['gated', 2], ['clap', 1.5], ['snareclap', 1]]),
      hat, openhat, perc,
      ratchet: 0.03 + 0.12 * c,
    };
  }

  makeFill() {
    return this.rng.weighted([
      [{ snare: '........o.o.oxox' }, 2],
      [{ tom: '........x.x.x.x.' }, 1.5],
      [{ clap: '..........x.x.xx' }, 1],
      [{ kick: '........x..x..x.', snare: '..........x..x.x' }, 1],
      [{ stop: true, openhat: '...............x' }, 0.8], // everything drops out, then lands
    ]);
  }

  onBar(t, bar) {
    const r = this.rng;
    this.pos = bar % 8;
    if (this.pos === 7) {
      const a = this.activity;
      this.next = r.weighted([
        ['full', 3 + 3 * a],
        ['half', 1],
        ['perc', 1 + (1 - a)],
        ['out', this.mode === 'out' ? 0.2 : 0.6 * (1 - a)],
      ]);
      this.next = this.sectionHint?.drums ?? this.next;
      this.tomPitch = 0;
      this.fill = this.next !== 'out' && r.chance(0.6) ? this.makeFill() : null;
    } else if (this.pos === 0) {
      this.mode = this.next ?? 'out';
      this.fill = null;
      if (!this.groove || r.chance(0.45)) this.groove = this.makeGroove(this.activity + r.range(-0.25, 0.25));
      if (this.mode !== 'out') this.emit(t, this.id, 0);
    }
    // Small per-bar variations keep long sections alive.
    this.extraKick = this.pos % 4 === 3 && r.chance(0.5) ? r.pick([13, 14, 15]) : -1;
    this.dropKick = this.pos > 0 && this.pos < 7 && r.chance(0.07);
  }

  onStep(t, step) {
    if (!this.audible || !this.groove) return;
    const g = this.groove;
    const filling = this.fill && this.pos === 7 && step >= 8;
    if (this.mode === 'out' && !filling) return;
    const parts = {};
    if (this.mode !== 'out') {
      if (this.mode === 'full') Object.assign(parts, { kick: g.kick, [g.snareVoice]: g.snare });
      if (this.mode === 'half') Object.assign(parts, { kick: 'x.........x.....', [g.snareVoice]: '........x.......' });
      Object.assign(parts, { hat: g.hat, openhat: g.openhat }, g.perc);
    }
    if (filling) {
      if (this.fill.stop) for (const k of Object.keys(parts)) delete parts[k];
      else for (const k of ['kick', 'snare', 'gated', 'clap', 'snareclap']) delete parts[k];
      const { stop, ...fillParts } = this.fill;
      Object.assign(parts, fillParts);
    }
    if (step === this.extraKick && this.mode === 'full' && !filling) this.kick(t, 0.75);

    for (const [inst, pattern] of Object.entries(parts)) {
      const c = pattern[step];
      if (c !== 'x' && c !== 'o') continue;
      if (inst === 'kick' && this.dropKick) continue;
      if (c === 'o' && this.activity < 0.45 && inst !== 'snare') continue;
      const vel = (c === 'x' ? 1 : 0.4) * this.rng.range(0.82, 1);
      const at = t + this.rng.range(0, 0.006);
      if (c === 'o' && ['gated', 'clap', 'snareclap'].includes(inst)) this.snare(at, vel); // ghosts stay soft
      else if (inst === 'hat' && this.rng.chance(g.ratchet)) this.roll(at, vel);
      else if (inst === 'conga') this.conga(at, vel, step % 4 === 0);
      else this[inst](at, vel);
    }
  }

  // A hi-hat ratchet: two or three hits squeezed into one step.
  roll(t, vel) {
    const n = this.rng.pick([2, 3]);
    for (let i = 0; i < n; i++) this.hat(t + (i * this.stepDur) / n, vel * (1 - i * 0.2));
  }

  kick(t, v) {
    this.pitchHit(t, { from: 130, to: 48, glide: 0.09, gain: 0.7 * v, decay: 0.38 });
    this.noiseHit(t, { type: 'highpass', freq: 2500, gain: 0.06 * v, decay: 0.01 });
    this.emit(t, this.id, 36);
  }

  // The big 80s snare: a burst of noise held open, then cut dead by a gate.
  gated(t, v) {
    this.pitchHit(t, { type: 'triangle', from: 200, to: 165, glide: 0.04, gain: 0.2 * v, decay: 0.12 });
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.engine.noiseBuffer });
    const f = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: 1600, Q: 0.6 });
    const g = new GainNode(this.ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.32 * v, t + 0.002);
    g.gain.linearRampToValueAtTime(0.2 * v, t + 0.2);
    g.gain.setValueAtTime(0, t + 0.21);
    src.connect(f).connect(g).connect(this.input);
    this.track(src, t, t + 0.25, this.rng.range(0, 3));
    this.emit(t, this.id, 40);
  }

  clap(t, v) {
    [0, 0.009, 0.019].forEach((d) => this.noiseHit(t + d, { type: 'bandpass', freq: 1300, Q: 1.8, gain: 0.2 * v, decay: 0.008 }));
    this.noiseHit(t + 0.028, { type: 'bandpass', freq: 1250, Q: 1.5, gain: 0.24 * v, decay: 0.16 });
    this.emit(t, this.id, 39);
  }

  snareclap(t, v) {
    this.snare(t, v * 0.8);
    this.clap(t, v * 0.8);
  }

  conga(t, v, low) {
    const f = low ? 210 : 320;
    this.pitchHit(t, { from: f * 1.15, to: f, glide: 0.02, gain: 0.28 * v, decay: 0.22 });
    this.emit(t, this.id, low ? 64 : 63);
  }

  cowbell(t, v) {
    const amp = new GainNode(this.ctx, { gain: 0 });
    amp.gain.setValueAtTime(0.07 * v, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    const bp = new BiquadFilterNode(this.ctx, { type: 'bandpass', frequency: 800, Q: 3 });
    bp.connect(amp).connect(new StereoPannerNode(this.ctx, { pan: 0.35 })).connect(this.input);
    for (const f of [545, 815]) {
      const o = new OscillatorNode(this.ctx, { type: 'square', frequency: f });
      o.connect(bp);
      this.track(o, t, t + 0.26);
    }
    this.emit(t, this.id, 56);
  }

  clave(t, v) {
    this.pitchHit(t, { from: 2500, to: 2450, glide: 0.01, gain: 0.14 * v, decay: 0.05 });
    this.emit(t, this.id, 75);
  }

  tamb(t, v) {
    this.noiseHit(t, { type: 'highpass', freq: 6500, gain: 0.06 * v, decay: 0.12, pan: -0.35 });
    this.noiseHit(t, { type: 'bandpass', freq: 9500, Q: 5, gain: 0.05 * v, decay: 0.18, pan: -0.35 });
    this.emit(t, this.id, 54);
  }
}

export const MALL_LAYERS = [
  { Cls: MallLayer, id: 'mall', name: 'Mall ambience', threshold: 0, level: 0.5, space: 0.5, echo: 0, tone: 0.75 },
  { Cls: EPianoLayer, id: 'keys', name: 'Keys', threshold: 0, level: 0.8, space: 0.45, echo: 0.25 },
  { Cls: PadLayer, id: 'pad', name: 'Strings', threshold: 0.15, level: 0.48, space: 0.6, echo: 0.1 },
  { Cls: BassLayer, id: 'bass', name: 'Bass', threshold: 0.12, level: 0.55, space: 0.06, echo: 0 },
  { Cls: MallDrumLayer, id: 'beat', name: 'Drums', threshold: 0.2, level: 0.42, space: 0.22, echo: 0.05 },
  { Cls: VibesLayer, id: 'vibes', name: 'Mallets', threshold: 0.35, level: 0.7, space: 0.55, echo: 0.35 },
  { Cls: LeadLayer, id: 'lead', name: 'Lead', threshold: 0.45, level: 0.6, space: 0.5, echo: 0.3 },
];
