import { Engine } from './engine.js';
import { createLayers, retireLayers } from './layers.js';
import { STYLES, DEFAULT_STYLE } from './styles.js';
import { Conductor } from './conductor.js';
import { makeRng, randomSeedWord } from './rng.js';
import { MODES, NOTE_NAMES } from './music.js';
import { Visuals, SCENES } from './visuals.js';
import { renderPiece, toWav } from './render.js';
import { VideoRecorder, pickVideoFormat } from './video.js';

const $ = (sel) => document.querySelector(sel);
const STORAGE_KEY = 'autonomedia:settings';

// ---------- Settings ----------

// Everything about a piece comes from its seed and style.
function settingsFromSeed(seed, style = DEFAULT_STYLE) {
  const st = STYLES[style] ?? STYLES[DEFAULT_STYLE];
  const rng = makeRng(`${seed}:settings`);
  const layers = {};
  for (const d of st.layers) {
    layers[d.id] = { on: d.on ?? true, level: d.level, space: d.space, echo: d.echo, tone: d.tone ?? 0.85, patch: null };
  }
  // Optional layers roll; keep at least `minOn` playing.
  const optional = Object.keys(st.roll);
  for (const id of optional) layers[id].on = rng.chance(st.roll[id]);
  while (Object.values(layers).filter((l) => l.on).length < st.minOn) {
    layers[optional.find((id) => !layers[id].on)].on = true;
  }
  for (const l of Object.values(layers)) {
    l.space = clamp(l.space + rng.range(-0.15, 0.15));
    l.echo = clamp(l.echo + rng.range(-0.15, 0.15));
  }
  return {
    seed,
    style,
    key: rng.int(0, 11),
    mode: rng.weighted(st.modes),
    bpm: rng.int(...st.bpm),
    barsPerChord: rng.weighted(st.bars),
    swing: +rng.range(...st.swing).toFixed(2),
    harmony: st.harmony,
    journeyBars: st.journeyBars,
    layers,
  };
}

const clamp = (v) => Math.min(1, Math.max(0, v));

function loadSettings() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('seed')) {
    // Links from before styles existed are ambient.
    const style = STYLES[hash.get('style')] ? hash.get('style') : 'ambient';
    const s = settingsFromSeed(hash.get('seed'), style);
    if (hash.has('key')) s.key = +hash.get('key') % 12;
    if (MODES[hash.get('mode')]) s.mode = hash.get('mode');
    if (hash.has('bpm')) s.bpm = +hash.get('bpm');
    if (hash.has('bars')) s.barsPerChord = +hash.get('bars');
    if (hash.has('layers')) {
      const on = hash.get('layers').split(',');
      for (const id in s.layers) s.layers[id].on = on.includes(id);
    }
    return s;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved?.seed) {
      if (!STYLES[saved.style]) Object.assign(saved, { style: 'ambient', harmony: 'drift', swing: 0 });
      return saved;
    }
  } catch {}
  return settingsFromSeed(randomSeedWord(), DEFAULT_STYLE);
}

let settings = loadSettings();
let volume = +(localStorage.getItem(`${STORAGE_KEY}:volume`) ?? 0.8);

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  const on = Object.entries(settings.layers).filter(([, l]) => l.on).map(([id]) => id);
  const p = new URLSearchParams({
    style: settings.style, seed: settings.seed, key: settings.key, mode: settings.mode,
    bpm: settings.bpm, bars: settings.barsPerChord, layers: on.join(','),
  });
  history.replaceState(null, '', `#${p}`);
}

// ---------- Audio ----------

let engine, layers, conductor;
const events = []; // [time, type, data], shown when the audio actually reaches them

function ensureAudio() {
  if (engine) return;
  engine = new Engine();
  layers = createLayers(engine, style().layers);
  conductor = new Conductor(engine, layers, (type, t, data) => {
    // While hidden nothing is drawn, so don't let note events pile up.
    if (type === 'note' && document.hidden) return;
    events.push([t, type, data]);
  });
  engine.setVolume(volume);
  applyAll();
  debugHook();
}

function debugHook() {
  if (location.hostname === 'localhost') window.__ng = { engine, layers, conductor, visuals };
}

const style = () => STYLES[settings.style];

function applyAll() {
  if (!engine) return;
  conductor.configure(settings);
  for (const l of layers) l.apply(settings.layers[l.id]);
  engine.setTape(style().tape);
}

async function play() {
  ensureAudio();
  await engine.ctx.resume();
  applyAll();
  conductor.start();
  engine.fadeIn(3);
  document.body.classList.add('playing');
  $('#play').textContent = 'Stop';
  $('#play').setAttribute('aria-pressed', 'true');
}

function stop(fade = 1.5) {
  if (!conductor?.playing) return;
  if (videoRec?.recording) stopVideoRecording();
  engine.fadeOut(fade);
  const c = conductor;
  c.stop();
  setTimeout(() => {
    if (c.playing) return; // restarted during the fade
    c.silence();
    engine.ctx.suspend();
  }, fade * 1000 + 200);
  events.length = 0;
  document.body.classList.remove('playing', 'idle');
  $('#play').textContent = 'Play';
  $('#play').setAttribute('aria-pressed', 'false');
  clearSleep();
}

// Same seed, different style: swap the band and the look, keep playing.
function setStyle(name) {
  settings = settingsFromSeed(settings.seed, name);
  applyStyleLook();
  buildLayerCards();
  save();
  renderControls();
  if (engine) {
    const old = layers;
    layers = createLayers(engine, style().layers);
    conductor.configure(settings);
    conductor.setLayers(layers);
    retireLayers(old);
    applyAll();
    if (conductor.playing) conductor.restart();
    debugHook();
  }
}

function applyStyleLook() {
  document.body.dataset.style = settings.style;
  const [lo, hi] = style().bpmRange ?? [50, 100];
  $('#bpm').min = lo;
  $('#bpm').max = hi;
  $('#bpm').value = settings.bpm;
  visuals.setStyle(settings.style, style().layers.map((d) => d.id), style().scenes);
}

function newSeed(seed) {
  settings = settingsFromSeed(seed, settings.style);
  visuals.vary(seed);
  save();
  renderControls();
  if (engine) {
    applyAll();
    if (conductor.playing) conductor.restart();
  }
}

// ---------- Sleep timer ----------

let sleepTimer = null;
function clearSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  $('#sleep').value = '0';
}
function setSleep(minutes) {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  if (+minutes > 0) sleepTimer = setTimeout(() => stop(30), minutes * 60_000);
}

// ---------- Controls ----------

function renderControls() {
  $('#style').value = settings.style;
  $('#seed').value = settings.seed;
  $('#key').value = settings.key;
  $('#mode').value = settings.mode;
  $('#bpm').value = settings.bpm;
  $('#bpm-out').textContent = settings.bpm;
  $('#bars').value = settings.barsPerChord;
  $('#volume').value = volume;
  for (const card of document.querySelectorAll('.layer')) {
    const s = settings.layers[card.dataset.id];
    card.querySelector('[data-k=on]').checked = s.on;
    card.classList.toggle('off', !s.on);
    for (const k of ['level', 'space', 'echo', 'tone']) card.querySelector(`[data-k=${k}]`).value = s[k];
    const patchSel = card.querySelector('[data-k=patch]');
    if (patchSel && !card.querySelector('.sound-row').hidden) patchSel.value = s.patch ?? '';
  }
  $('#key-name').textContent = `${NOTE_NAMES[settings.key]} ${settings.mode}`;
}

function buildLayerCards() {
  const tpl = $('#layer-tpl');
  $('#layers').replaceChildren();
  for (const d of style().layers) {
    const card = tpl.content.firstElementChild.cloneNode(true);
    card.dataset.id = d.id;
    card.style.setProperty('--c', `var(--${d.id})`);
    card.querySelector('.name').textContent = d.name;
    card.querySelector('[data-k=on]').setAttribute('aria-label', `${d.name} on`);
    const patches = d.Cls.prototype.patches;
    if (patches?.length) {
      const row = card.querySelector('.sound-row');
      const sel = card.querySelector('[data-k=patch]');
      sel.innerHTML = `<option value="">Auto</option>${patches.map(([id, , label]) => `<option value="${id}">${label}</option>`).join('')}`;
      sel.setAttribute('aria-label', `${d.name} sound`);
      row.hidden = false;
    }
    for (const input of card.querySelectorAll('[data-k]')) {
      input.addEventListener('input', () => {
        const k = input.dataset.k;
        const s = settings.layers[d.id];
        s[k] = k === 'on' ? input.checked : k === 'patch' ? (input.value || null) : +input.value;
        card.classList.toggle('off', !s.on);
        if (engine) {
          const layer = layers.find((l) => l.id === d.id);
          layer.apply({ [k]: s[k] });
          if (k === 'on' && s.on) conductor.retrigger(layer);
        }
        save();
      });
    }
    $('#layers').append(card);
  }
}

function buildControls() {
  $('#key').innerHTML = NOTE_NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
  $('#mode').innerHTML = Object.keys(MODES).map((m) => `<option>${m}</option>`).join('');

  $('#style').innerHTML = Object.entries(STYLES).map(([v, s]) => `<option value="${v}">${s.name}</option>`).join('');
  $('#style').addEventListener('change', (e) => setStyle(e.target.value));
  buildLayerCards();

  $('#play').addEventListener('click', () => (conductor?.playing ? stop() : play()));
  $('#randomise').addEventListener('click', () => newSeed(randomSeedWord()));
  $('#seed').addEventListener('change', (e) => newSeed(e.target.value.trim() || randomSeedWord()));
  $('#copy').addEventListener('click', async () => {
    save();
    await navigator.clipboard.writeText(location.href);
    flash($('#copy'), 'Copied');
  });

  const live = (id, key, parse = Number) =>
    $(id).addEventListener('input', (e) => {
      settings[key] = parse(e.target.value);
      if (key === 'bpm') $('#bpm-out').textContent = settings.bpm;
      conductor?.update({ [key]: settings[key] });
      if (key === 'mode' && conductor?.playing) showLabel(`→ ${settings.mode}`, true);
      $('#key-name').textContent = `${NOTE_NAMES[settings.key]} ${settings.mode}`;
      save();
    });
  live('#key', 'key');
  live('#mode', 'mode', String);
  live('#bpm', 'bpm');
  live('#bars', 'barsPerChord');

  $('#volume').addEventListener('input', (e) => {
    volume = +e.target.value;
    engine?.setVolume(volume);
    localStorage.setItem(`${STORAGE_KEY}:volume`, volume);
  });
  $('#sleep').addEventListener('change', (e) => setSleep(e.target.value));
  $('#scene-select').innerHTML = Object.entries(SCENES).map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  $('#scene-select').value = scene;
  $('#scene-select').addEventListener('change', (e) => {
    scene = e.target.value;
    visuals.setMode(scene);
    localStorage.setItem(`${STORAGE_KEY}:scene`, scene);
  });
  $('#render').addEventListener('click', renderToFile);
  const fmt = pickVideoFormat();
  const recBtn = $('#record-video');
  if (fmt) recBtn.textContent = `Record ${fmt.label}`;
  else {
    recBtn.disabled = true;
    recBtn.title = 'Video recording is not supported in this browser';
  }
  recBtn.addEventListener('click', toggleVideoRecording);
  $('#studio').addEventListener('click', () => {
    const on = document.body.classList.toggle('studio');
    $('#studio').setAttribute('aria-pressed', on);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      $('#play').click();
    } else if (e.key === 'r') $('#randomise').click();
    else if (e.key === 'h') document.body.classList.toggle('hidden-ui');
    else if (e.key === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  });
}

function flash(el, text) {
  const old = el.textContent;
  el.textContent = text;
  setTimeout(() => (el.textContent = old), 1200);
}

// ---------- Display loop ----------

let scene = localStorage.getItem(`${STORAGE_KEY}:scene`) || 'auto';
const visuals = new Visuals($('#scene'), style().layers.map((d) => d.id));

visuals.vary(settings.seed);
applyStyleLook();
visuals.setMode(scene);
const levelBuf = new Float32Array(2048);
const freqBuf = new Uint8Array(1024);
visuals.wave = levelBuf; // the scope scene draws the real waveform
visuals.spec = freqBuf;
const SILENT = { low: 0, mid: 0, high: 0 };
const range = { low: { lo: 1, hi: 0 }, mid: { lo: 1, hi: 0 }, high: { lo: 1, hi: 0 } };

// The analyser reports decibels, so steady sounds sit high. Track each band's
// recent floor and ceiling (over a few seconds) and report where it sits between them:
// visuals then respond to swells and hits, not to overall loudness.
function adapt(k, v) {
  const r = range[k];
  r.lo = v < r.lo ? v : r.lo + (v - r.lo) * 0.006;
  r.hi = v > r.hi ? v : r.hi + (v - r.hi) * 0.006;
  return (v - r.lo) / Math.max(0.06, r.hi - r.lo);
}

// Overall level plus low / mid / high energy, each roughly 0..1.
function measure() {
  if (!conductor?.playing) return { level: 0, bands: SILENT };
  const a = engine.analyser;
  a.getFloatTimeDomainData(levelBuf);
  let sum = 0;
  for (const v of levelBuf) sum += v * v;
  a.getByteFrequencyData(freqBuf);
  const hz = engine.ctx.sampleRate / a.fftSize;
  const band = (lo, hi) => {
    let s = 0;
    const i0 = Math.max(1, Math.round(lo / hz));
    const i1 = Math.round(hi / hz);
    for (let i = i0; i <= i1; i++) s += freqBuf[i];
    return s / (i1 - i0 + 1) / 255;
  };
  return {
    level: Math.sqrt(sum / levelBuf.length),
    bands: { low: adapt('low', band(30, 160)), mid: adapt('mid', band(200, 2000)), high: adapt('high', band(2500, 9000)) },
  };
}

let labelHeld = 0;
function showLabel(text, big = false) {
  const el = $('#section-name');
  el.textContent = text;
  el.classList.remove('flash', 'big');
  void el.offsetWidth; // restart the animation
  el.classList.add('flash');
  if (big) {
    el.classList.add('big');
    labelHeld = performance.now(); // a mode name stays up for a moment
  }
}

function frame() {
  const now = engine?.ctx.currentTime ?? 0;
  events.sort((a, b) => a[0] - b[0]);
  while (events.length && events[0][0] <= now) {
    const [, type, data] = events.shift();
    if (type === 'note') visuals.note(data.id, data.midi);
    else if (type === 'chord') {
      $('#chord').textContent = data.chord.name;
      visuals.chord(data.chord);
      $('#key-name').textContent = `${NOTE_NAMES[data.keyPc]} ${settings.mode}`;
    } else if (type === 'mood') {
      visuals.moodLight = Math.max(0, data.mood.bright / 5);
      visuals.moodDark = Math.max(0, -data.mood.bright / 7);
    } else if (type === 'mode') {
      showLabel(`${data.mode} · ${data.mood.label}`, true);
      visuals.modeChange(data);
    } else if (type === 'section') {
      if (performance.now() - (labelHeld ?? 0) > 3000) showLabel(data.name + (data.lift ? ' ↑' : ''));
      visuals.section(data);
    } else if (type === 'bar') {
      $('#journey-fill').style.width = `${data.phase * 100}%`;
      $('#intensity-fill').style.width = `${data.intensity * 100}%`;
      visuals.bar(now, (60 / settings.bpm) * 4, data.intensity, data.bar);
    }
  }
  const { level, bands } = measure();
  visuals.setBands(bands, level);
  visuals.draw(now, conductor?.playing);
  requestAnimationFrame(frame);
}

// ---------- Hide controls when idle ----------

let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  // Phones get longer, since there is no mouse movement to bring controls back.
  const wait = matchMedia('(pointer: coarse)').matches ? 180_000 : 20_000;
  idleTimer = setTimeout(() => {
    const busy = document.activeElement?.matches('input, select') || rendering || videoRec?.recording;
    if (conductor?.playing && !busy) document.body.classList.add('idle');
  }, wait);
}
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(ev, wake, { passive: true });

// ---------- Render to WAV ----------

let rendering = false;
async function renderToFile() {
  if (rendering) return;
  rendering = true;
  const seconds = +$('#render-len').value;
  const btn = $('#render');
  const status = $('#render-status');
  btn.disabled = true;
  const t0 = performance.now();
  try {
    const buffer = await renderPiece(structuredClone(settings), seconds, {
      onProgress: (p) => (status.textContent = `Rendering… ${Math.round(p * 100)}%`),
    });
    status.textContent = 'Encoding…';
    const blob = toWav(buffer);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `autonomedia-${settings.seed}-${seconds / 60}min.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    status.textContent = `Done: ${(blob.size / 1e6).toFixed(0)} MB in ${secs}s`;
  } catch (err) {
    console.error(err);
    status.textContent = `Render failed: ${err.message}`;
  } finally {
    btn.disabled = false;
    rendering = false;
  }
}

// ---------- Record video (MP4 / WebM) ----------

let videoRec = null;
let recTimer = null;

function formatElapsed(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

async function toggleVideoRecording() {
  if (videoRec?.recording) {
    await stopVideoRecording();
    return;
  }
  const btn = $('#record-video');
  const status = $('#render-status');
  try {
    if (!conductor?.playing) await play();
    if (!videoRec) videoRec = new VideoRecorder($('#scene'), engine);
    videoRec.start({ fps: 30 });
    btn.textContent = 'Stop recording';
    btn.setAttribute('aria-pressed', 'true');
    btn.classList.add('recording');
    const label = videoRec.format?.label ?? 'Video';
    status.textContent = `Recording ${label}… 0:00`;
    recTimer = setInterval(() => {
      if (videoRec?.recording) status.textContent = `Recording ${label}… ${formatElapsed(videoRec.elapsed)}`;
    }, 500);
  } catch (err) {
    console.error(err);
    status.textContent = `Record failed: ${err.message}`;
  }
}

async function stopVideoRecording() {
  clearInterval(recTimer);
  recTimer = null;
  const btn = $('#record-video');
  const status = $('#render-status');
  btn.disabled = true;
  status.textContent = 'Finalising video…';
  try {
    const result = await videoRec.stop();
    if (result) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(result.blob);
      a.download = `autonomedia-${settings.seed}.${result.ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      status.textContent = `Saved ${result.label}: ${(result.blob.size / 1e6).toFixed(1)} MB`;
    }
  } catch (err) {
    console.error(err);
    status.textContent = `Record failed: ${err.message}`;
  } finally {
    const fmt = pickVideoFormat();
    btn.textContent = fmt ? `Record ${fmt.label}` : 'Record Video';
    btn.setAttribute('aria-pressed', 'false');
    btn.classList.remove('recording');
    btn.disabled = !fmt;
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

buildControls();
renderControls();
save();
requestAnimationFrame(frame);
