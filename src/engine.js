// The shared audio graph: master bus, reverb and ping-pong echo.

export class Engine {
  // Pass an OfflineAudioContext to render to a file instead of the speakers.
  constructor(ctx = new AudioContext({ latencyHint: 'playback' })) {
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.volume = ctx.createGain();
    this.volume.gain.value = 0.8;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.03;
    comp.release.value = 0.4;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.55;

    this.buildGlitch(comp);
    this.volume.connect(this.analyser).connect(ctx.destination);

    // Tape: wow and flutter (a wobbling delay), soft saturation, dulled highs and hiss.
    // Crossfaded with the clean path by setTape(0..1).
    this.dry = new GainNode(ctx, { gain: 1 });
    this.wet = new GainNode(ctx, { gain: 0 });
    // Mood: a tilt EQ the mode sets (dark Phrygian, airy Lydian...).
    this.moodHi = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 3200, gain: 0 });
    this.moodLo = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 170, gain: 0 });
    comp.connect(this.moodHi).connect(this.moodLo);
    const moodOut = this.moodLo;
    moodOut.connect(this.dry).connect(this.volume);
    const wobble = new DelayNode(ctx, { maxDelayTime: 0.1, delayTime: 0.012 });
    const wow = new OscillatorNode(ctx, { frequency: 0.42 });
    const flutter = new OscillatorNode(ctx, { frequency: 6.8 });
    wow.connect(new GainNode(ctx, { gain: 0.0024 })).connect(wobble.delayTime);
    flutter.connect(new GainNode(ctx, { gain: 0.00022 })).connect(wobble.delayTime);
    const sat = new WaveShaperNode(ctx, { curve: this.softClip(1.6), oversample: '2x' });
    const dull = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 8500, Q: 0.4 });
    const warmth = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 180, gain: 2.5 });
    moodOut.connect(wobble).connect(warmth).connect(sat).connect(dull).connect(this.wet).connect(this.volume); // saturation catches peaks
    this.hiss = new GainNode(ctx, { gain: 0 });
    const hissSrc = new AudioBufferSourceNode(ctx, { buffer: this.makeNoise(3), loop: true });
    hissSrc.connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 4500 })).connect(this.hiss).connect(this.volume);
    wow.start();
    flutter.start();
    hissSrc.start();

    // Reverb: a long, dark convolution tail built from decaying noise.
    this.reverbIn = ctx.createGain();
    const convolver = ctx.createConvolver();
    convolver.buffer = this.makeImpulse(7, 2.6);
    const revTone = ctx.createBiquadFilter();
    revTone.type = 'lowpass';
    revTone.frequency.value = 4200;
    const revOut = ctx.createGain();
    revOut.gain.value = 0.9;
    this.revOut = revOut;
    this.reverbIn.connect(convolver).connect(revTone).connect(revOut).connect(this.master);

    // Ping-pong echo, darkening on each repeat.
    this.delayIn = ctx.createGain();
    this.delayL = ctx.createDelay(4);
    this.delayR = ctx.createDelay(4);
    const fb = ctx.createGain();
    fb.gain.value = 0.48;
    const fbTone = ctx.createBiquadFilter();
    fbTone.type = 'lowpass';
    fbTone.frequency.value = 2600;
    const panL = new StereoPannerNode(ctx, { pan: -0.8 });
    const panR = new StereoPannerNode(ctx, { pan: 0.8 });
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.7;

    this.delayIn.connect(this.delayL);
    this.delayL.connect(panL).connect(delayOut);
    this.delayL.connect(this.delayR);
    this.delayR.connect(panR).connect(delayOut);
    this.delayR.connect(fbTone).connect(fb).connect(this.delayL);
    delayOut.connect(this.master);
    delayOut.connect(this.reverbIn); // echoes bloom into the reverb

    this.noiseBuffer = this.makeNoise(4);
  }

  // Whole-mix glitch effects, idle unless a layer triggers them:
  // beat-repeat (stutter), tape-stop and bit-crush. master -> [direct | repeat | warp | crush] -> comp
  buildGlitch(out) {
    const ctx = this.ctx;
    this.direct = new GainNode(ctx, { gain: 1 });
    this.master.connect(this.direct).connect(out);

    // Beat-repeat: a delay line that is always recording; closing its input and
    // feeding it back on itself loops the last slice.
    this.repIn = new GainNode(ctx, { gain: 1 });
    this.rep = new DelayNode(ctx, { maxDelayTime: 1, delayTime: 0.1 });
    this.repFb = new GainNode(ctx, { gain: 0 });
    this.repOut = new GainNode(ctx, { gain: 0 });
    this.master.connect(this.repIn).connect(this.rep);
    this.rep.connect(this.repFb).connect(this.rep);
    this.rep.connect(this.repOut).connect(out);

    // Tape-stop: a delay whose time grows ever faster, so the pitch sinks to nothing.
    this.warp = new DelayNode(ctx, { maxDelayTime: 3, delayTime: 0 });
    this.warpOut = new GainNode(ctx, { gain: 0 });
    this.master.connect(this.warp).connect(this.warpOut).connect(out);

    // Bit-crush: a staircase wave-shaper on a parallel path.
    this.crushOut = new GainNode(ctx, { gain: 0 });
    const crusher = new WaveShaperNode(ctx, { curve: this.staircase(5) });
    this.master.connect(new GainNode(ctx, { gain: 0.9 })).connect(crusher).connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 120 })).connect(this.crushOut).connect(out);
    this.glitchBusy = 0;
  }

  staircase(bits) {
    const n = 4096;
    const steps = 2 ** bits;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.round(x * steps) / steps;
    }
    return curve;
  }

  // Loop the last `slice` seconds for `dur` seconds. Shrinking slices (`stairs`) rise in pitch.
  stutter(t, slice, dur, stairs = false) {
    if (t < this.glitchBusy) return false;
    this.glitchBusy = t + dur + 0.02;
    const ramp = 0.004;
    this.rep.delayTime.cancelScheduledValues(t - 0.001);
    this.rep.delayTime.setValueAtTime(slice, t - 0.001);
    if (stairs) {
      let s = slice;
      for (let at = t + slice * 2; at < t + dur - 0.02 && s > 0.012; at += s * 2) {
        s /= 2;
        this.rep.delayTime.setValueAtTime(s, at);
      }
    }
    this.repIn.gain.setValueAtTime(1, t - ramp);
    this.repIn.gain.linearRampToValueAtTime(0, t);
    this.repFb.gain.setValueAtTime(0, t - ramp);
    this.repFb.gain.linearRampToValueAtTime(1, t);
    this.repOut.gain.setValueAtTime(0, t - ramp);
    this.repOut.gain.linearRampToValueAtTime(1, t);
    this.direct.gain.setValueAtTime(1, t - ramp);
    this.direct.gain.linearRampToValueAtTime(0, t);
    const end = t + dur;
    this.repOut.gain.setValueAtTime(1, end - ramp);
    this.repOut.gain.linearRampToValueAtTime(0, end);
    this.direct.gain.setValueAtTime(0, end - ramp);
    this.direct.gain.linearRampToValueAtTime(1, end);
    this.repFb.gain.setValueAtTime(1, end);
    this.repFb.gain.linearRampToValueAtTime(0, end + ramp);
    this.repIn.gain.setValueAtTime(0, end);
    this.repIn.gain.linearRampToValueAtTime(1, end + ramp);
    return true;
  }

  // Slow the whole mix to a halt over `dur` seconds, then snap back.
  tapeStop(t, dur) {
    if (t < this.glitchBusy) return false;
    this.glitchBusy = t + dur + 0.05;
    const n = 64;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * dur;
      curve[i] = (x * x) / (2 * dur); // pitch falls linearly from 1 to 0
    }
    this.warp.delayTime.cancelScheduledValues(t);
    this.warp.delayTime.setValueAtTime(0, t);
    this.warp.delayTime.setValueCurveAtTime(curve, t, dur);
    this.warp.delayTime.setValueAtTime(0, t + dur + 0.03);
    this.direct.gain.setValueAtTime(1, t);
    this.direct.gain.linearRampToValueAtTime(0, t + 0.01);
    this.warpOut.gain.setValueAtTime(0, t);
    this.warpOut.gain.linearRampToValueAtTime(1, t + 0.01);
    this.warpOut.gain.setValueAtTime(1, t + dur - 0.04);
    this.warpOut.gain.linearRampToValueAtTime(0, t + dur);
    this.direct.gain.setValueAtTime(0, t + dur);
    this.direct.gain.linearRampToValueAtTime(1, t + dur + 0.01);
    return true;
  }

  // Swap part of the mix for a crushed copy.
  crush(t, dur, amount = 0.8) {
    this.crushOut.gain.setValueAtTime(0, t);
    this.crushOut.gain.linearRampToValueAtTime(amount, t + 0.005);
    this.crushOut.gain.setValueAtTime(amount, t + dur);
    this.crushOut.gain.linearRampToValueAtTime(0, t + dur + 0.01);
  }

  setMood(mood, t = this.now, glide = 0.6) {
    this.moodHi.gain.setTargetAtTime(mood.bright, t, glide);
    this.moodLo.gain.setTargetAtTime(mood.low, t, glide);
    this.revOut.gain.setTargetAtTime(0.9 * mood.reverb, t, glide);
  }

  // ---- Transition sounds for a mode change ----

  // Noise rising through a sweeping filter, cut dead at t1.
  swell(t0, t1) {
    if (t1 - t0 < 0.08) return;
    const ctx = this.ctx;
    const src = new AudioBufferSourceNode(ctx, { buffer: this.noiseBuffer });
    const f = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 400, Q: 1.8 });
    f.frequency.setValueAtTime(400, t0);
    f.frequency.exponentialRampToValueAtTime(9000, t1);
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.22, t1 - 0.01);
    g.gain.linearRampToValueAtTime(0, t1);
    src.connect(f).connect(g).connect(this.master);
    g.connect(this.reverbIn);
    src.start(t0, Math.random());
    src.stop(t1 + 0.02);
  }

  // A crash cymbal and a low thump on the landing.
  crash(t) {
    const ctx = this.ctx;
    const src = new AudioBufferSourceNode(ctx, { buffer: this.noiseBuffer });
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    src.connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 4500 })).connect(g).connect(this.master);
    g.connect(this.reverbIn);
    src.start(t, Math.random());
    src.stop(t + 2.3);
    const boom = new OscillatorNode(ctx, { frequency: 120 });
    boom.frequency.exponentialRampToValueAtTime(38, t + 0.4);
    const bg = new GainNode(ctx, { gain: 0 });
    bg.gain.setValueAtTime(0.7, t);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    boom.connect(bg).connect(this.master);
    boom.start(t);
    boom.stop(t + 1);
  }

  // A bright FM bell for the scale run that shows the new mode.
  bell(t, midi, gain = 0.08, dur = 0.6) {
    const ctx = this.ctx;
    const f = 440 * 2 ** ((midi - 69) / 12);
    const car = new OscillatorNode(ctx, { frequency: f });
    const mod = new OscillatorNode(ctx, { frequency: f * 3.5 });
    const idx = new GainNode(ctx, { gain: 0 });
    idx.gain.setValueAtTime(f * 1.5, t);
    idx.gain.exponentialRampToValueAtTime(f * 0.05, t + dur);
    mod.connect(idx).connect(car.frequency);
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    car.connect(g).connect(this.master);
    g.connect(this.reverbIn);
    g.connect(this.delayIn);
    for (const o of [car, mod]) {
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  // Lazily create a MediaStream tap for live video recording (not used in OfflineAudioContext).
  getAudioStream() {
    if (!this.streamDest) {
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.volume.connect(this.streamDest);
    }
    return this.streamDest.stream;
  }

  get now() {
    return this.ctx.currentTime;
  }

  setTempo(bpm) {
    const dottedEighth = (60 / bpm) * 0.75;
    const t = this.now;
    this.delayL.delayTime.setTargetAtTime(dottedEighth, t, 0.3);
    this.delayR.delayTime.setTargetAtTime(dottedEighth, t, 0.3);
  }

  setTape(amount) {
    const t = this.now;
    this.dry.gain.setTargetAtTime(1 - amount, t, 0.3);
    this.wet.gain.setTargetAtTime(amount, t, 0.3);
    this.hiss.gain.setTargetAtTime(amount * 0.006, t, 0.3);
  }

  softClip(drive) {
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  setVolume(v) {
    this.volume.gain.setTargetAtTime(v, this.now, 0.05);
  }

  fadeIn(seconds = 2) {
    const g = this.master.gain;
    g.cancelScheduledValues(this.now);
    g.setValueAtTime(g.value, this.now);
    g.linearRampToValueAtTime(1, this.now + seconds);
  }

  fadeOut(seconds = 2) {
    const g = this.master.gain;
    g.cancelScheduledValues(this.now);
    g.setValueAtTime(g.value, this.now);
    g.linearRampToValueAtTime(0, this.now + seconds);
  }

  makeImpulse(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // short fade-in avoids a hard initial click; exponential tail
        const env = Math.min(1, i / (rate * 0.02)) * (1 - t) ** decay;
        d[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buf;
  }

  makeNoise(seconds) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return buf;
  }
}
