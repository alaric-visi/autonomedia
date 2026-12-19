// Harmony (keys, modes, chord walks) and the long-form "journey" arc.

export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export const MODES = {
  Aeolian: [0, 2, 3, 5, 7, 8, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Phrygian: [0, 1, 3, 5, 7, 8, 10],
  Lydian: [0, 2, 4, 6, 7, 9, 11],
  Mixolydian: [0, 2, 4, 5, 7, 9, 10],
  Ionian: [0, 2, 4, 5, 7, 9, 11],
};

export const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

// How much each scale degree is favoured as the next chord (0 = home).
const DEGREE_WEIGHTS = [3, 1, 1.2, 2.5, 1.5, 2.5, 1];

// Smooth-jazz / city-pop progressions as scale degrees (0 = I), with weights.
const PROGRESSIONS = [
  [[1, 4, 0, 0], 3], // ii V I I
  [[3, 4, 2, 5], 3], // IV V iii vi: the "royal road"
  [[0, 5, 1, 4], 2.5], // I vi ii V
  [[3, 2, 1, 0], 2], // IV iii ii I
  [[5, 1, 4, 0], 2], // vi ii V I
  [[0, 3, 0, 3], 1.5], // I IV vamp
  [[3, 4, 0, 5], 1.5], // IV V I vi
  [[1, 2, 3, 4], 1], // ii iii IV V climb
  [[1, 4, 2, 5], 2], // ii V iii vi turnaround
  [[5, 3, 0, 4], 2], // vi IV I V
  [[0, 2, 3, 4], 1.5], // I iii IV V
  [[3, 0, 3, 4], 1.2], // IV I IV V
  [[0, 3, 1, 4], 2], // I IV ii V
  [[3, 3, 2, 5], 1.2], // IV IV iii vi
  [[1, 1, 4, 4, 0, 0, 3, 3], 1], // slow ii V I IV
];

// Chords borrowed from a parallel mode: degree -> mode to take it from.
// Major-ish keys get the minor iv, flat VI, flat VII and flat II; minor keys get V7, IV7, major I.
const BORROW_MAJOR = { 3: 'Aeolian', 5: 'Aeolian', 6: 'Mixolydian', 1: 'Phrygian' };
const BORROW_MINOR = { 4: 'Ionian', 3: 'Dorian', 0: 'Ionian' };

// Each mode's personality. bright / low: tone tilt in dB; reverb: space; hue: picture colour;
// signature: the scale degree (0-based) that defines the mode, accented in the reveal run.
export const MOODS = {
  Lydian: { label: 'dreamy', bright: 5, low: -2, reverb: 1.45, hue: 55, signature: 3 },
  Ionian: { label: 'bright', bright: 3, low: 0, reverb: 1.05, hue: 28, signature: 6 },
  Mixolydian: { label: 'bluesy', bright: 1.5, low: 2, reverb: 0.85, hue: 100, signature: 6 },
  Dorian: { label: 'cool', bright: 0, low: 1.5, reverb: 1, hue: 195, signature: 5 },
  Aeolian: { label: 'melancholy', bright: -3, low: 2.5, reverb: 1.25, hue: 250, signature: 5 },
  Phrygian: { label: 'dark', bright: -7, low: 5, reverb: 1.35, hue: 345, signature: 1 },
};

// The chord that best shows off each mode's characteristic note.
const CHARACTER = { Ionian: 4, Dorian: 3, Phrygian: 1, Lydian: 1, Mixolydian: 6, Aeolian: 5 };

export class Harmony {
  // style 'drift' wanders freely; 'jazz' follows classic progressions with 7th/9th chords.
  constructor(rng, keyPc, mode, style = 'drift') {
    this.rng = rng;
    this.homeKey = keyPc;
    this.keyPc = keyPc;
    this.mode = mode;
    this.style = style;
    this.degree = 0;
    this.first = true;
    this.queue = [];
    this.borrowChance = style === 'jazz' ? 0.14 : 0.07;
  }

  get scale() {
    return MODES[this.mode] ?? MODES.Aeolian;
  }

  // Semitone offset (from C) of a scale degree, which may run past 7.
  degreeToSemis(deg) {
    const s = this.scale;
    const oct = Math.floor(deg / 7);
    return this.keyPc + s[((deg % 7) + 7) % 7] + 12 * oct;
  }

  quality(deg) {
    const r = this.degreeToSemis(deg);
    const third = this.degreeToSemis(deg + 2) - r;
    const fifth = this.degreeToSemis(deg + 4) - r;
    if (fifth === 6) return 'dim';
    return third === 3 ? 'm' : '';
  }

  // Full jazz name from the stacked 3rd, 5th, 7th and 9th.
  jazzName(deg) {
    const r = this.degreeToSemis(deg);
    const [third, fifth, seventh, ninth] = [2, 4, 6, 8].map((i) => this.degreeToSemis(deg + i) - r);
    const nine = ninth === 14; // a minor 9th clashes, so it is left out (see chord())
    if (fifth === 6) return seventh === 10 ? 'm7♭5' : '°7';
    if (third === 4) return seventh === 11 ? (nine ? 'maj9' : 'maj7') : nine ? '9' : '7';
    return seventh === 10 ? (nine ? 'm9' : 'm7') : 'm(maj7)';
  }

  pickDegree() {
    if (this.style === 'jazz') {
      if (!this.queue.length) {
        this.queue = this.rng.chance(0.85) ? [...this.rng.weighted(PROGRESSIONS)] : [this.rng.int(0, 5)];
      }
      return this.queue.shift();
    }
    const items = DEGREE_WEIGHTS.map((w, d) => {
      let weight = w;
      if (d === this.degree) weight *= 0.15;
      if (this.quality(d) === 'dim') weight = 0; // too tense for ambient
      return [d, weight];
    });
    return this.rng.weighted(items);
  }

  next() {
    if (this.first) {
      this.first = false;
      if (this.style === 'jazz') this.queue = [...this.rng.weighted(PROGRESSIONS)];
      this.degree = this.style === 'jazz' ? this.queue.shift() : 0;
    } else {
      this.degree = this.pickDegree();
    }
    return this.maybeBorrow(this.degree);
  }

  // Now and then colour a chord with one from the parallel major / minor.
  maybeBorrow(deg) {
    const major = this.scale[2] === 4;
    const from = (major ? BORROW_MAJOR : BORROW_MINOR)[deg];
    if (!from || from === this.mode || !this.rng.chance(this.borrowChance)) return this.chord(deg);
    const home = this.mode;
    this.mode = from;
    const c = this.chord(deg);
    this.mode = home;
    c.borrowed = true;
    return c;
  }

  // Jump straight to a chord (used when the key or mode changes mid-chord).
  // With `showMode`, pick the chord that makes the new mode audible.
  rechord(showMode) {
    if (showMode) this.degree = CHARACTER[this.mode] ?? this.degree;
    return this.chord(this.degree);
  }

  // The next chord's root, when it is already known (jazz progressions), for walking bass.
  peekRoot() {
    return this.queue.length ? this.degreeToSemis(this.queue[0]) : null;
  }

  chord(deg) {
    const pcs = [0, 2, 4, 6].map((i) => this.degreeToSemis(deg + i));
    const rootPc = ((pcs[0] % 12) + 12) % 12;
    const q = this.quality(deg);
    const jazz = this.style === 'jazz';
    return {
      degree: deg,
      root: pcs[0], // semitones from C, may be >= 12
      tones: pcs, // root, 3rd, 5th, 7th
      ninth: this.degreeToSemis(deg + 8) - pcs[0] === 14 ? this.degreeToSemis(deg + 8) : null,
      name: `${NOTE_NAMES[rootPc]}${jazz ? this.jazzName(deg) : q === 'dim' ? '°' : q}`,
      scale: [0, 1, 2, 3, 4, 5, 6].map((d) => this.degreeToSemis(d)),
    };
  }

  // Fit a semitone value into a midi range [lo, hi).
  static place(semis, lo) {
    let m = lo + ((((semis - lo) % 12) + 12) % 12);
    return m;
  }
}

// A slow arc over `lengthBars` bars: starts sparse, swells, thins out, loops.
export class Journey {
  constructor(rng, lengthBars) {
    this.lengthBars = lengthBars;
    this.wobblePhase = rng.range(0, Math.PI * 2);
    this.peak = rng.range(0.4, 0.6); // where the swell peaks within the arc
  }

  phase(bar) {
    return (bar % this.lengthBars) / this.lengthBars;
  }

  intensity(bar) {
    const p = this.phase(bar);
    const shaped = p < this.peak ? p / this.peak : 1 - (p - this.peak) / (1 - this.peak);
    const arc = Math.sin((shaped * Math.PI) / 2); // ease
    const wobble = 0.08 * Math.sin(bar * 0.37 + this.wobblePhase);
    return Math.min(1, Math.max(0, 0.12 + 0.88 * arc + wobble));
  }
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
