// Render a piece to a WAV file, faster than real time, using an OfflineAudioContext.
import { Engine } from './engine.js';
import { createLayers } from './layers.js';
import { STYLES } from './styles.js';
import { Conductor } from './conductor.js';

const CHUNK = 5; // seconds of notes scheduled at a time, to keep memory steady

export async function renderPiece(settings, seconds, { sampleRate = 44100, onProgress } = {}) {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const engine = new Engine(ctx);
  engine.volume.gain.value = 1;
  const style = STYLES[settings.style] ?? STYLES.ambient;
  engine.setTape(style.tape);
  const layers = createLayers(engine, style.layers);
  for (const l of layers) l.apply(settings.layers[l.id], true);
  const conductor = new Conductor(engine, layers, () => {});
  conductor.configure(settings);
  conductor.begin(0.05);

  // Fade in, and fade out at the end so the file doesn't stop abruptly.
  const fadeOut = Math.min(12, seconds * 0.2);
  const g = engine.master.gain;
  g.setValueAtTime(0, 0);
  g.linearRampToValueAtTime(1, 3);
  g.setValueAtTime(1, seconds - fadeOut);
  g.linearRampToValueAtTime(0, seconds - 0.05);
  const notesEnd = seconds - fadeOut * 0.5;

  conductor.scheduleUntil(Math.min(CHUNK + 1, notesEnd));
  for (let t = CHUNK; t < notesEnd; t += CHUNK) {
    ctx.suspend(t).then(() => {
      conductor.scheduleUntil(Math.min(t + CHUNK + 1, notesEnd));
      onProgress?.(t / seconds);
      ctx.resume();
    });
  }
  const buffer = await ctx.startRendering();
  onProgress?.(1);
  return buffer;
}

// 16-bit PCM WAV, peak-normalised to about -1 dBFS.
export function toWav(buffer, targetPeak = 0.89) {
  const chans = [...Array(buffer.numberOfChannels)].map((_, i) => buffer.getChannelData(i));
  let peak = 0;
  for (const d of chans) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const gain = peak > 0 ? targetPeak / peak : 1;

  const frames = buffer.length;
  const nch = chans.length;
  const dataBytes = frames * nch * 2;
  const view = new DataView(new ArrayBuffer(44 + dataBytes));
  const str = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, nch, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * nch * 2, true);
  view.setUint16(32, nch * 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, dataBytes, true);

  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i] * gain));
      view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}
