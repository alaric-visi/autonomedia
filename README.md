# Autonomedia

> Endless generative music, synthesized and visualized live in the browser with zero dependencies, zero samples, and zero build step.

Autonomedia is a Progressive Web App (PWA) that composes and synthesizes continuous, evolving music in real time using the Web Audio API and renders audio-reactive 2D Canvas visuals across multiple musical styles. Every piece is deterministically reproducible from a shareable seed and URL hash, and can be exported offline as a normalized 16-bit stereo WAV file.

---

## Screenshots

### Jazz — *Constellation* scene
![Autonomedia Jazz style showing the Constellation scene with midnight blue and warm brass palette and chord readout Fm9 in Ab Ionian](docs/screenshots/jazz-constellation.png)

### Future Funk — *Memphis* scene
![Autonomedia Future Funk style showing the Memphis scene with neon geometric shapes and chord readout Bbm9 in Ab Mixolydian](docs/screenshots/futurefunk-memphis.png)

### Splinter (IDM / DnB) — *Tunnel* scene
![Autonomedia Splinter style showing the Tunnel scene with horizontal slice glitch and chord readout Ab9 in Bb Dorian](docs/screenshots/splinter-tunnel.png)

### Mallwave — *Plaza* scene
![Autonomedia Mallwave style showing the Plaza sunset grid scene with VHS overlay and chord readout A9 in E Dorian](docs/screenshots/mallwave-plaza.png)

### Ambient — *Idle* interface
![Autonomedia Ambient style showing the minimal controls, seed input, and D Dorian configuration](docs/screenshots/ambient-idle.png)

---

## Highlights

- **100% live synthesis** — no audio samples, no external libraries, no bundler; pure ES modules running directly in the browser.
- **Deterministic seeding** — a string seed (`adjective-noun-NNN`) drives independent PRNG streams for settings, harmony, journey arc, arrangement sections, and every instrument layer.
- **Multiple musical styles** — each with its own band of synthesized layers, harmonic engine, tempo/swing range, tape saturation amount, section rules, color palette, and visual scene pool.
- **Long-form arrangement** — a slow `Journey` intensity arc modulates layer density and triggers 8-bar sections (breakdowns, solos, key lifts, drops, half-time switches) with automatic patch swaps.
- **Whole-mix glitch DSP** — beat-repeat stutter (with optional halving "staircase" pitch climb), quadratic tape-stop delay warp, and parallel 5-bit staircase wave-shaper bit-crusher.
- **Audio-reactive visuals** — 14 procedural 2D Canvas scenes rendered offscreen and composited through post-processing lenses (`mirror`, `kaleido`, `wall`, `pixel`, `echo`, `slice`, `droste`, `tilt`).
- **Offline WAV export** — faster-than-real-time rendering via `OfflineAudioContext` with chunked look-ahead scheduling and peak normalization to approximately −1 dBFS.
- **Live video recording (MP4 / WebM)** — records the live `#scene` canvas and Web Audio output simultaneously via `MediaRecorder`, preferring native H.264/AAC MP4 where supported with automatic WebM fallback.
- **Offline-capable PWA** — network-first service worker (`sw.js`) caches all source modules for offline playback.

---

## Quick Start

Because Autonomedia uses ES modules and a service worker, serve it over HTTP rather than `file://`:

```bash
git clone https://github.com/alaric-visi/autonomedia.git
cd autonomedia
python3 -m http.server 8080
```

Open `http://localhost:8080` and press **Play** (or `Space`).

### Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / Stop |
| `R` | Randomise seed |
| `H` | Toggle hidden UI (visuals only) |
| `F` | Toggle fullscreen |

### Shareable URL Hash

All state is synced to `localStorage` (`autonomedia:settings`) and reflected in the URL fragment:

```
#style=splinter&seed=drifting-glow-660&key=10&mode=Aeolian&bpm=169&bars=2&layers=pad,beat,bass,blips,glitch
```

---

## Architecture Overview

```text
index.html
├── style.css                 # Theme tokens per style (ambient, mallwave, splinter) & Studio mode
├── manifest.webmanifest      # Standalone PWA metadata
├── sw.js                     # Network-first offline cache (autonomedia-v4)
└── src/
    ├── main.js               # App bootstrap, URL/localStorage persistence, UI bindings, rAF loop
    ├── rng.js                # Murmur-style string hash + Mulberry32 seeded PRNG
    ├── music.js              # Modes, harmonic progressions, modal borrowing, Journey arc
    ├── styles.js             # Style definitions (Splinter, Mallwave, Ambient) & section rules
    ├── engine.js             # Shared Web Audio graph (reverb, ping-pong echo, glitch bus, tape, EQ)
    ├── conductor.js          # Look-ahead 16th-note scheduler, modulation, mode transitions
    ├── layers.js             # Base Layer class + Ambient layers & shared Pad/Drum layers
    ├── mall.js               # Mallwave instrument layers (Keys, Bass, Lead, Vibes, Mall ambience, Drums)
    ├── splinter.js           # Splinter instrument layers (BreakLayer, ReeseLayer, BlipLayer, GlitchLayer)
    ├── futurefunk.js         # Future Funk layers (DiscoDrum, FunkBass, DiscoChop, FunkGuitar, DiscoBrass)
    ├── jazz.js               # Jazz quartet/quintet layers (UprightBass, JazzDrum, JazzPiano, JazzHorn)
    ├── visuals.js            # Offscreen 2D Canvas scenes, adaptive FFT bands, lenses, transitions
    ├── render.js             # Chunked OfflineAudioContext renderer + 16-bit PCM WAV encoder
    └── video.js              # Live Canvas + Web Audio MediaRecorder (MP4 / WebM)
```

### Runtime Data Flow

```text
                 ┌─────────────────────┐
  URL Hash /     │   Settings & Seed   │
  localStorage ─▶│     (src/main.js)   │
                 └──────────┬──────────┘
                            │
                            ▼
                 ┌─────────────────────┐      ┌──────────────────────┐
                 │      Conductor      │─────▶│  Harmony & Journey   │
                 │  (look-ahead 25ms)  │      │    (src/music.js)    │
                 └──────────┬──────────┘      └──────────────────────┘
                            │ onBar / onChord / onStep / onSection
                            ▼
                 ┌─────────────────────┐
                 │  Active Layer Set   │  Ambient / Mallwave / Splinter
                 │ (layers/mall/splint)│
                 └──────────┬──────────┘
                            │ audio + note/chord/bar events
                            ▼
                 ┌─────────────────────┐      ┌──────────────────────┐
                 │       Engine        │─────▶│      AnalyserNode    │
                 │ (FX, glitch, tape)  │      │  (FFT 2048, adaptive)│
                 └──────────┬──────────┘      └──────────┬───────────┘
                            │                            │
                            ▼                            ▼
                    Audio Destination           Visuals (src/visuals.js)
                  (or OfflineAudioContext)       (Canvas + Lens FX)
```

---

## Audio Engine & Signal Graph (`src/engine.js`)

The `Engine` class accepts either a live `AudioContext({ latencyHint: 'playback' })` or an `OfflineAudioContext` for WAV export.

```text
Layer dry ─────────────────────────────────────────────────────┐
Layer revSend ─▶ ConvolverNode (7s noise IR) ─▶ LP 4.2kHz ─────┤
Layer dlySend ─▶ Ping-Pong Delay (L→R→LP 2.6kHz→fb 0.48) ──────┤
                     └─── echo tail also feeds ConvolverNode   ▼
                                                            master
                                                               │
                 ┌─────────────── Glitch Bus ──────────────────┤
                 │  ├─ direct                                  │
                 │  ├─ beat-repeat (1s DelayNode + feedback)   │
                 │  ├─ tape-stop   (3s DelayNode curve warp)   │
                 │  └─ bit-crush   (5-bit staircase shaper)    │
                 ▼                                             │
        DynamicsCompressor (−18dB, 3:1, knee 12)               │
                 ▼                                             │
     Mood Tilt EQ (HS 3.2kHz, LS 170Hz, driven by Mode)        │
                 ├──▶ dry ─────────────────────────────────────┤
                 └──▶ wet (Tape: wow/flutter delay,            │
                           LS 180Hz +2.5dB, 2× tanh sat,       │
                           LP 8.5kHz) + filtered hiss ─────────┤
                                                               ▼
                                                            volume
                                                               ▼
                                                         AnalyserNode
                                                               ▼
                                                          destination
```

### Mode-Driven Sound Shaping
Every musical mode has a `MOODS` profile (`bright`, `low`, `reverb`, `hue`, `signature`). When the user switches mode mid-playback:
1. `Conductor.planLanding()` chooses the next beat ≥ 300 ms ahead.
2. `Engine.swell()` sweeps a bandpass noise riser (`400 Hz → 9 kHz`, `Q = 1.8`) up to that beat.
3. On arrival, `Engine.crash()` fires a high-passed cymbal burst and sub boom (`120 Hz → 38 Hz`), `Engine.setMood()` smoothly targets the tilt EQ and reverb return, the arrangement jumps to a mode-matched section, and `Conductor.reveal()` plays an FM-bell scale run accenting the mode's characteristic degree.

### Whole-Mix Glitch Processors
- **Beat-repeat (`stutter`)**: Continuously records `master` into a delay line; closing input gain while raising feedback to `1` freezes and loops a slice. Passing `stairs = true` halves the slice length repeatedly down to 12 ms for rising-pitch ratchets.
- **Tape-stop (`tapeStop`)**: Applies `setValueCurveAtTime` to a 3-second `DelayNode` using `d(x) = x² / (2·dur)`, producing a linear pitch drop from `1×` down to `0` before snapping back.
- **Bit-crush (`crush`)**: Crossfades in a parallel `WaveShaperNode` populated with a 5-bit staircase transfer curve (high-passed at `120 Hz`).

---

## Harmony, Journey & Seeding

### Deterministic PRNG (`src/rng.js`)
Seeds are hashed with a 32-bit mixing hash (Murmur-style constants) into a **Mulberry32** generator. `Conductor.reset()` partitions the seed into isolated sub-streams so tweaking one layer doesn't shift the harmony or another layer's phrasing:
- `${seed}:settings`
- `${seed}:harmony`
- `${seed}:journey`
- `${seed}:sections`
- `${seed}:${layer.id}`

### Harmony (`src/music.js`)
- **6 modes**: Aeolian, Dorian, Phrygian, Lydian, Mixolydian, Ionian.
- **`drift` harmony (Ambient)**: Weighted scale-degree random walk avoiding diminished chords (`dim`) and discouraging immediate repetition.
- **`jazz` harmony (Jazz, Future Funk, Splinter & Mallwave)**: Weighted library of 15 classic progressions (including `ii–V–I–I`, the `IV–V–iii–vi` "royal road", `I–vi–ii–V`, `vi–ii–V–I`, and slow 8-bar turnarounds) rendered with 7ths and 9ths (minor 9ths are omitted automatically to avoid clashes).
- **Modal borrowing**: Occasional parallel-mode substitutions (`borrowChance` of `0.14` for `jazz`, `0.07` for `drift`).
- **Peak modulation**: Around journey phase `0.42–0.60`, the piece may modulate by a fourth or fifth (`+5` or `+7` semitones) before returning home after phase `0.82`.

### Long-Form Journey & Arrangement (`src/styles.js`, `src/conductor.js`)
`Journey.intensity(bar)` generates a looping eased sine arc with gentle low-frequency wobble over `journeyBars` (64 for Mallwave, 96 for Ambient, 128 for Splinter). Each layer activates via `smoothstep(threshold - 0.08, threshold + 0.18, intensity)`. Every 8 bars, the conductor selects the next arrangement section a bar early (allowing drum fills to lead in), applying mutes, boosts, forced layers, drum modes (`full`, `half`, `perc`, `roll`, `glitch`, `out`), chord-rate multipliers, key lifts, and patch swaps.

---

## Styles & Synthesized Layers

| Style | Default Tempo | Harmony | Tape | Scenes |
| --- | --- | --- | --- | --- |
| **Jazz** | 88–124 BPM (range 68–150, swing 0.22–0.34) | `jazz` | `0.25` | `aurora`, `constellation`, `radar`, `drift`, `tide`, `flow` |
| **Future Funk** | 118–132 BPM (range 110–142, swing 0.02–0.12) | `jazz` | `0.35` | `memphis`, `fountain`, `plaza`, `shards`, `tunnel`, `flow` |
| **Splinter (IDM / DnB)** *(default)* | 164–176 BPM (range 140–180) | `jazz` | `0.0` | `tunnel`, `shards`, `scope`, `mosaic`, `flow`, `constellation` |
| **Mallwave** | 76–96 BPM (swing 0.05–0.20) | `jazz` | `0.85` | `plaza`, `fountain`, `memphis`, `flow`, `radar` |
| **Ambient** | 60–84 BPM | `drift` | `0.0` | `radar`, `aurora`, `drift`, `tide`, `bloom`, `constellation`, `flow` |

### Layer Signal Chain (`Layer` base class)
Every layer feeds through:
`input → toneFilter (lowpass) → journeyGain → sectionGain → levelGain → [master | revSend | dlySend]`

Layers that expose multiple patches (`layer.patches`) include a **Sound** dropdown inside their Studio card (`Auto` for seed-picked and section-swapped sounds, or a specific patch to lock it during live playback, resets, and offline WAV export).

Future Funk's harmonic layers insert an additional quarter-note sidechain-style ducking `GainNode` (`input → pump → toneFilter`) for French-house breathing.

### Instrument Layers & Patches

- **Jazz (`src/jazz.js`)**: `Upright bass` (*Upright bass, Fretless bass, Bowed bass* — quarter-note walking bass with chromatic approach tones), `Brushes & ride` (`JazzDrumLayer`: swinging ride cymbal, 2 & 4 hi-hat pedal chick, brush swirls, feathering kick), `Piano` (*Acoustic piano, Rhodes, Jazz organ* — Bill Evans-style Form A/B rootless voicings), `Horn` (*Muted trumpet, Tenor sax, Flugelhorn, Clarinet* with note scoops, breath noise, and delayed vibrato), `Vibes` (`VibesLayer`), `Strings` (`PadLayer`).
- **Future Funk (`src/futurefunk.js`)**: `Drums` (`DiscoDrumLayer`: four-on-the-floor kick, layered snare/clap, offbeat open hats, fills), `Funk bass` (*Slap bass, French bass, Octave bass* with chromatic walk-ups), `Disco chops` (*Filter chops, Vocal chops, String chops* with 8-bar filter sweeps and occasional micro-stutters), `Keys` (`EPianoLayer`), `Guitar` (`FunkGuitarLayer`: muted 16th-note disco rhythm strums), `Horns` (*Disco horns, Synth stabs, Poly brass*), `Strings` (`PadLayer`).
- **Ambient (`src/layers.js`)**: `Drone`, `Ocean air`, `Strings` (`PadLayer`: *Strings, Choir, Glass pad, Synth pad*), `Glass bells`, `Plucks` (`ArpLayer`), `Drums` (`DrumLayer` with patterns *halftime, downtempo, broken, minimal, rolling, dub*).
- **Mallwave (`src/mall.js`)**: `Mall ambience`, `Keys` (*Tine piano, Reed piano, Organ, Synth brass, Glass keys*), `Strings` (`PadLayer`), `Bass` (*Slap bass, Fretless bass, Synth bass*), `Drums` (`MallDrumLayer`), `Mallets` (*Vibraphone, Marimba, Steel drum, Kalimba*), `Lead` (*Sax, Flute, Synth, Muted trumpet*).
- **Splinter (`src/splinter.js`)**: `Pad` (`PadLayer`), `Keys` (`EPianoLayer`), `Breaks` (`BreakLayer`), `Bass` (*Reese bass, Neuro bass, Sub bass*), `Blips` (*FM blips, Chip blips, Plucks*), `Glitch` (`GlitchLayer`).

---

## Scheduler & Timing (`src/conductor.js`)

The `Conductor` uses a 25 ms `setInterval` look-ahead scheduler writing sample-accurate Web Audio timestamps (`stepDur = 60 / bpm / 4` seconds per 16th note):
- **Foreground look-ahead**: `0.35 s`
- **Hidden-tab look-ahead**: `3.0 s` (survives browser timer throttling to ~1 s; visual note events are skipped while `document.hidden`)
- **Swing**: Delays odd 16th-note steps by `swing * stepDur` so the whole band swings together.
- **Fault isolation**: Every layer call runs inside `each()`, which logs an error once and marks `layer.faulted = true` so a single voice error never stops playback.

---

## Visual Engine (`src/visuals.js`)

Visuals render into an offscreen buffer canvas and composite onto `#scene` with kick-reactive zoom breathing, scene crossfades (`snap` buffer), and post-processing lenses.

- **14 Scenes**: `radar`, `aurora`, `drift`, `tide`, `bloom`, `constellation`, `flow`, `plaza`, `fountain`, `memphis`, `tunnel`, `shards`, `scope`, `mosaic` (plus `auto` switching on sections and every 32 bars).
- **Adaptive FFT bands (`src/main.js`)**: `AnalyserNode` (`fftSize: 2048`) splits energy into low (`30–160 Hz`), mid (`200–2000 Hz`), and high (`2500–9000 Hz`) bands. Each band tracks a rolling floor/ceiling so visuals react to musical swells and transients instead of raw volume.
- **Post-processing lenses**: `none`, `tilt`, `mirror`, `kaleido`, `wall`, `pixel`, `echo`, `slice`, `droste`.
- **Reduced motion**: Respects `prefers-reduced-motion: reduce` by scaling visual speed (`this.slow = 0.3`).
- **Idle HUD**: Fades controls after 20 s of inactivity on desktop (180 s on coarse/touch pointers) while playing.

---

## Offline WAV Export (`src/render.js`)

`renderPiece(settings, seconds, { sampleRate = 44100, onProgress })`:
1. Instantiates a stereo `OfflineAudioContext`.
2. Replays the exact `Engine`, `Layer`, and `Conductor` graph from `t = 0.05`.
3. Schedules notes in 5-second chunks using `ctx.suspend(t)` / `ctx.resume()` to bound memory usage and report progress.
4. Applies a 3-second fade-in and trailing fade-out (`min(12s, 20% of duration)`).
5. `toWav(buffer, targetPeak = 0.89)` peak-normalizes the stereo channels to ~−1 dBFS and encodes a standard 44-byte RIFF/WAVE header with interleaved 16-bit signed PCM samples.

---

## Local Debug Hook

When served on `localhost`, `src/main.js` exposes internal state for inspection in DevTools:

```js
window.__ng // { engine, layers, conductor, visuals }
```

---

## PWA & Caching (`sw.js`)

The service worker (`autonomedia-v4`) precaches all HTML, CSS, manifest, icon, and JS module files on install and serves requests with a **network-first** strategy (falling back to the cache when offline) so code updates appear immediately while online.
