// Live canvas + Web Audio video recorder using MediaRecorder.
// Prefers MP4 (H.264/AAC) when supported by the browser, with WebM fallback.

const CANDIDATES = [
  { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', label: 'MP4' },
  { mime: 'video/mp4;codecs=avc1,mp4a', ext: 'mp4', label: 'MP4' },
  { mime: 'video/mp4', ext: 'mp4', label: 'MP4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'WebM' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', label: 'WebM' },
  { mime: 'video/webm', ext: 'webm', label: 'WebM' },
];

export function pickVideoFormat() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const c of CANDIDATES) {
    if (MediaRecorder.isTypeSupported(c.mime)) return c;
  }
  return { mime: '', ext: 'webm', label: 'WebM' };
}

export class VideoRecorder {
  constructor(canvas, engine) {
    this.canvas = canvas;
    this.engine = engine;
    this.recorder = null;
    this.chunks = [];
    this.format = pickVideoFormat();
    this.startedAt = 0;
  }

  get recording() {
    return this.recorder?.state === 'recording';
  }

  get elapsed() {
    return this.recording ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  start({ fps = 30, videoBitsPerSecond = 6_000_000, audioBitsPerSecond = 192_000 } = {}) {
    if (this.recording) return;
    if (!this.format) throw new Error('Video recording is not supported in this browser.');

    const videoStream = this.canvas.captureStream(fps);
    const audioStream = this.engine.getAudioStream();
    const combined = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioStream.getAudioTracks(),
    ]);

    this.videoStream = videoStream;
    this.chunks = [];
    const opts = { videoBitsPerSecond, audioBitsPerSecond };
    if (this.format.mime) opts.mimeType = this.format.mime;

    this.recorder = new MediaRecorder(combined, opts);
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.startedAt = performance.now();
    this.recorder.start(1000);
  }

  stop() {
    return new Promise((resolve, reject) => {
      if (!this.recorder || this.recorder.state === 'inactive') {
        resolve(null);
        return;
      }
      const rec = this.recorder;
      const mime = rec.mimeType || this.format.mime || 'video/webm';
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      rec.onstop = () => {
        for (const t of this.videoStream?.getTracks() ?? []) t.stop();
        this.videoStream = null;
        this.recorder = null;
        const blob = new Blob(this.chunks, { type: mime });
        this.chunks = [];
        resolve({ blob, ext, mime, label: ext.toUpperCase() });
      };
      rec.onerror = (e) => reject(e.error ?? new Error('Recording error'));
      rec.stop();
    });
  }
}
