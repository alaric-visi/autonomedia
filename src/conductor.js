// Look-ahead scheduler: walks bars and steps, drives harmony, journey and layers.
import { makeRng } from './rng.js';
import { Harmony, Journey, MOODS } from './music.js';
import { STYLES } from './styles.js';

const STEPS_PER_BAR = 16;

export class Conductor {
  constructor(engine, layers, onEvent) {
    this.engine = engine;
    this.layers = layers;
    this.onEvent = onEvent;
    this.timer = null;
    this.setLayers(layers);
  }

  // Swap the whole set of layers (used when the style changes).
  setLayers(layers) {
    this.layers = layers;
    for (const l of layers) l.emit = (t, id, midi) => this.onEvent('note', t, { id, midi });
    if (this.s) for (const l of layers) l.rng = makeRng(`${this.s.seed}:${l.id}`);
    if (this.playing) for (const l of layers) l.start(this.engine.now + 0.05);
  }

  get stepDur() {
    return 60 / this.s.bpm / 4;
  }

  configure(settings) {
    this.s = { ...settings, sections: STYLES[settings.style]?.sections, modeSections: STYLES[settings.style]?.modeSections };
    this.engine.setTempo(this.s.bpm);
  }

  // Rebuild all seeded state: the same seed and settings give the same piece.
  reset() {
    const seed = this.s.seed;
    this.harmonyRng = makeRng(`${seed}:harmony`);
    this.harmony = new Harmony(this.harmonyRng, this.s.key, this.s.mode, this.s.harmony ?? 'drift');
    this.journey = new Journey(makeRng(`${seed}:journey`), this.s.journeyBars);
    for (const l of this.layers) l.rng = makeRng(`${seed}:${l.id}`);
    this.bar = -1;
    this.step = 0;
    this.shift = 0;
    this.chord = null;
    this.pendingRechord = null;
    this.pendingMode = null;
    this.landStep = null;
    const mood = MOODS[this.s.mode] ?? MOODS.Aeolian;
    this.engine.setMood(mood, this.engine.now, 0.3); // each mode has its own tone from the start
    this.onEvent('mood', this.engine.now, { mode: this.s.mode, mood });
    this.sectionRng = makeRng(`${seed}:sections`);
    this.section = null;
    this.nextSection = null;
    this.recent = [];
    this.lift = 0;
    this.liftLeft = 0;
    this.chordBars = 0;
    this.chordLen = this.s.barsPerChord;
    for (const l of this.layers) {
      l.patch = l.lockedPatch ?? null; // re-picked from the seed unless locked in Studio
      l.patchChanged?.();
      l.setSection(1, false, 0);
      l.sectionHint = null;
    }
  }

  get keyPc() {
    return (((this.s.key + this.shift + this.lift) % 12) + 12) % 12;
  }

  // Live changes that don't need a reset.
  update(partial) {
    Object.assign(this.s, partial);
    if ('bpm' in partial) this.engine.setTempo(this.s.bpm);
    if (this.harmony && ('key' in partial || 'mode' in partial)) {
      this.harmony.homeKey = this.s.key;
      this.harmony.keyPc = this.keyPc;
      this.harmony.mode = this.s.mode;
      // Make the change heard on the next beat instead of at the next chord change.
      this.pendingRechord = { showMode: 'mode' in partial || this.pendingRechord?.showMode };
      if ('mode' in partial) this.pendingMode = this.s.mode;
      this.planLanding();
    }
  }

  // Land on the next beat that is far enough ahead for a swell to build into it.
  planLanding() {
    if (!this.playing || this.nextTime == null) return;
    const now = this.engine.now;
    let land = Math.ceil(this.step / 4) * 4;
    const timeOf = (step) => this.nextTime + (step - this.step) * this.stepDur;
    if (timeOf(land) - now < 0.3) land += 4;
    this.landStep = land;
    if (this.pendingMode) this.engine.swell(Math.max(now + 0.02, this.nextTime), timeOf(land));
  }

  get playing() {
    return this.timer !== null;
  }

  // Prepare to schedule from time `at` (used directly by offline rendering).
  begin(at) {
    this.reset();
    this.nextTime = at;
    for (const l of this.layers) l.start(at);
  }

  start() {
    this.begin(this.engine.now + 0.15);
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  // Swap to a new seed without stopping: old notes ring out under the new ones.
  restart() {
    this.reset();
    this.step = 0;
  }

  // Stop scheduling new notes; sounding notes keep ringing until silence().
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  silence() {
    for (const l of this.layers) l.stop();
  }

  tick() {
    // Hidden tabs throttle timers to ~1s, so schedule further ahead then.
    const ahead = document.hidden ? 3 : 0.35;
    this.scheduleUntil(this.engine.now + ahead);
  }

  scheduleUntil(time) {
    while (this.nextTime < time) {
      this.doStep(this.nextTime);
      this.nextTime += this.stepDur;
    }
  }

  doStep(t) {
    const s = this.step % STEPS_PER_BAR;
    // A pending key / mode change lands first, so a bar's own chord change can't swallow it.
    const due = this.landStep == null ? s % 4 === 0 : this.step >= this.landStep;
    if (due && (this.pendingMode || this.pendingRechord) && this.chord) {
      this.landStep = null;
      if (this.pendingMode) this.landMode(t);
      else this.rechord(t);
    }
    if (s === 0) this.onBar(t);
    // Swing pushes every second 16th late, so the whole band grooves together.
    const swung = s % 2 ? t + (this.s.swing ?? 0) * this.stepDur : t;
    this.each((l) => l.onStep(swung, s));
    this.step++;
  }

  onBar(t) {
    this.bar++;
    const intensity = this.journey.intensity(this.bar);
    const pos = this.bar % 8;
    // Sections: decided a bar early (so drum fills can lead in), entered on the 8-bar line.
    if (pos === 7 && this.s.sections) {
      this.nextSection = this.pickSection(intensity);
      for (const l of this.layers) l.sectionHint = this.nextSection;
    }
    if (pos === 0 && this.bar > 0 && this.nextSection) this.enterSection(t, this.nextSection);
    this.each((l) => l.setIntensity(intensity, t));
    this.each((l) => {
      l.stepDur = this.stepDur;
      l.onBar(t, this.bar, this.stepDur);
    });
    const newChord = !this.chord || this.chordBars >= this.chordLen;
    this.modulate(t, newChord);

    if (newChord) {
      this.chordBars = 0;
      this.chordLen = Math.min(8, this.s.barsPerChord * (this.section?.chordRate ?? 1));
      this.chord = this.harmony.next();
      this.chord.nextRoot = this.harmony.peekRoot();
      this.chordStart = t;
      this.pendingRechord = null; // a fresh chord already uses the new key and mode
      const dur = this.chordLen * STEPS_PER_BAR * this.stepDur;
      this.each((l) => l.onChord(t, this.chord, dur));
      this.onEvent('chord', t, { chord: this.chord, keyPc: this.harmony.keyPc });
    }
    this.chordBars++;
    this.onEvent('bar', t, { bar: this.bar, intensity, phase: this.journey.phase(this.bar) });
  }

  // Weighted choice of the next section; never the same special section twice running.
  pickSection(intensity) {
    const prev = this.section?.id;
    const items = this.s.sections.map((sec) => {
      let w = typeof sec.weight === 'function' ? sec.weight(intensity) : sec.weight ?? 1;
      if (sec.id === prev && !sec.repeat) w = 0;
      if (this.recent.includes(sec.id) && !sec.repeat) w *= 0.4;
      if (sec.lift && this.lift) w = 0;
      if (sec.after) w = sec.after.includes(prev) ? w * 8 : w * 0.2;
      if (this.bar < 16 && sec.lift) w = 0;
      return [sec, Math.max(0, w)];
    });
    return this.sectionRng.weighted(items);
  }

  enterSection(t, sec) {
    this.section = sec;
    this.recent = [sec.id, ...this.recent].slice(0, 3);
    // A key lift ("truck driver" change) lasts a few sections, then drifts home.
    if (sec.lift && !this.lift) {
      this.lift = sec.lift;
      this.liftLeft = 3;
    } else if (this.lift && (sec.resetLift || --this.liftLeft <= 0)) this.lift = 0;
    this.harmony.keyPc = this.keyPc;
    this.each((l) => {
      l.setSection(sec.mute?.includes(l.id) ? 0 : sec.boost?.[l.id] ?? 1, !!sec.force?.includes(l.id), t);
      l.onSection(sec, t);
    });
    this.chordBars = Infinity; // every section starts on a fresh chord
    const byId = Object.fromEntries(this.layers.map((l) => [l.id, l]));
    const name = sec.name.replace(/\{(\w+)\}/g, (_, id) => byId[id]?.patchLabel ?? byId[id]?.name ?? id);
    this.onEvent('section', t, { id: sec.id, name, lift: this.lift, mute: sec.mute ?? [], force: sec.force ?? [] });
  }

  // A new mode arrives with a bang: its own sound (tone and space), a crash, the chord that
  // shows the mode off, a scale run through it, and an arrangement section that suits it.
  landMode(t) {
    const mode = this.pendingMode;
    this.pendingMode = null;
    this.pendingRechord = null;
    const mood = MOODS[mode] ?? MOODS.Aeolian;
    this.engine.setMood(mood, t, 0.25);
    this.engine.crash(t);

    const ids = this.s.modeSections?.[mode];
    const sec = ids && this.s.sections?.find((x) => x.id === this.sectionRng.pick(ids));
    if (sec) {
      this.enterSection(t, sec);
      this.nextSection = null; // the mode's section runs until the next 8-bar line
      this.each((l) => l.forceDrums?.(sec.drums, t));
    }
    // Hold the mode's chord for the rest of this bar and one full chord length after it.
    this.chordBars = 0;
    this.chordLen = Math.min(8, this.s.barsPerChord * (sec?.chordRate ?? 1));
    this.chordStart = t;
    this.chord = this.harmony.rechord(true);
    this.chord.nextRoot = this.harmony.peekRoot();
    const pos = this.step % STEPS_PER_BAR;
    const dur = ((pos ? STEPS_PER_BAR - pos : 0) + this.chordLen * STEPS_PER_BAR) * this.stepDur;
    this.each((l) => l.releaseHeld(t));
    this.each((l) => l.onChord(t, this.chord, dur, { quick: true }));
    this.onEvent('chord', t, { chord: this.chord, keyPc: this.harmony.keyPc });
    this.reveal(t, mood);
    this.onEvent('mode', t, { mode, mood });
  }

  // Up the new scale in quick notes, landing long on the note that defines the mode.
  reveal(t, mood) {
    const id = ['lead', 'blips', 'bells', 'vibes', 'keys'].find((x) => this.layers.some((l) => l.id === x)) ?? this.layers[0]?.id;
    const step = this.stepDur * (this.s.bpm > 130 ? 1 : 0.5) * 1.0;
    const root = Harmony.place(this.harmony.degreeToSemis(0), 67);
    const at = (d) => root + (this.harmony.degreeToSemis(d) - this.harmony.degreeToSemis(0));
    const run = [0, 1, 2, 3, 4, 5, 6, 7];
    run.forEach((d, i) => {
      const accent = d % 7 === mood.signature;
      this.engine.bell(t + i * step, at(d), accent ? 0.11 : 0.06, accent ? 0.9 : 0.35);
      this.onEvent('note', t + i * step, { id, midi: at(d) });
    });
    const end = t + run.length * step;
    const sig = at(mood.signature + 7);
    this.engine.bell(end, sig, 0.12, 2.2);
    this.engine.bell(end, at(7), 0.07, 2.2);
    this.onEvent('note', end, { id, midi: sig });
  }

  // Re-voice the current chord in the new key / mode for the rest of its length.
  rechord(t) {
    const { showMode } = this.pendingRechord;
    this.pendingRechord = null;
    if (!this.chord) return;
    const total = this.chordLen * STEPS_PER_BAR * this.stepDur;
    const remaining = this.chordStart + total - t;
    this.chord = this.harmony.rechord(showMode);
    this.chord.nextRoot = this.harmony.peekRoot();
    this.each((l) => l.releaseHeld(t));
    this.each((l) => l.onChord(t, this.chord, Math.max(remaining, this.stepDur * 4), { quick: true }));
    this.onEvent('chord', t, { chord: this.chord, keyPc: this.harmony.keyPc });
  }

  // A fault in one layer is logged once and skipped, so the music never stops.
  each(fn) {
    for (const l of this.layers) {
      try {
        fn(l);
      } catch (err) {
        if (!l.faulted) console.error(`Layer "${l.id}" failed:`, err);
        l.faulted = true;
      }
    }
  }

  // Near the peak of the journey, sometimes move to a related key; return home later.
  modulate(t, atChord) {
    const phase = this.journey.phase(this.bar);
    if (!atChord) return;
    if (this.shift === 0 && phase >= 0.42 && phase < 0.6 && !this.triedShift) {
      this.triedShift = true;
      if (this.harmonyRng.chance(0.6)) this.shift = this.harmonyRng.pick([5, 7]);
    } else if (this.shift !== 0 && phase >= 0.82) {
      this.shift = 0;
    }
    if (phase < 0.1) this.triedShift = false;
    this.harmony.keyPc = this.keyPc;
  }

  // A layer switched on mid-chord joins straight away instead of waiting.
  retrigger(layer) {
    if (!this.playing || !this.chord) return;
    const t = this.engine.now + 0.05;
    const total = this.chordLen * STEPS_PER_BAR * this.stepDur;
    const remaining = this.chordStart + total - t;
    if (remaining > 2) layer.onChord(t, this.chord, remaining);
  }
}
