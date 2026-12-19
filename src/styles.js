// Musical styles: which layers play, how harmony moves, tempo, swing, tape and scenes.
import { AMBIENT_LAYERS } from './layers.js';
import { MALL_LAYERS } from './mall.js';
import { SPLINTER_LAYERS } from './splinter.js';
import { FUTUREFUNK_LAYERS } from './futurefunk.js';

// Arrangement sections, 8 bars each. weight: number or f(intensity).
// mute / force / boost act on layer ids; drums sets the drum mode; chordRate slows the chords;
// lift moves the key up; swap makes those layers likely to change sound; {id} names a layer's sound.
const MALL_SECTIONS = [
  { id: 'groove', name: 'Groove', weight: 3, repeat: true },
  { id: 'breakdown', name: 'Breakdown', mute: ['beat', 'bass', 'lead'], boost: { keys: 1.15, pad: 1.3 }, force: ['pad'], drums: 'out', chordRate: 2, resetLift: true, weight: (a) => 0.4 + 1.2 * (1 - a) },
  { id: 'solo', name: '{lead} solo', force: ['lead'], boost: { lead: 1.2, keys: 0.8 }, mute: ['vibes'], swap: ['lead'], weight: (a) => 0.5 + 1.6 * a },
  { id: 'feature', name: '{keys} feature', mute: ['lead'], boost: { keys: 1.3, vibes: 1.15 }, force: ['vibes'], swap: ['keys'], weight: 1 },
  { id: 'perc', name: 'Percussion break', mute: ['keys', 'lead', 'vibes', 'pad'], force: ['beat', 'bass'], drums: 'perc', weight: (a) => 0.3 + 0.6 * a },
  { id: 'halftime', name: 'Half-time', drums: 'half', chordRate: 2, boost: { pad: 1.2 }, force: ['pad'], weight: 0.9 },
  { id: 'duo', name: 'Keys & bass', mute: ['beat', 'pad', 'vibes', 'lead'], force: ['bass'], drums: 'out', swap: ['bass'], weight: (a) => 0.3 + 0.6 * (1 - a) },
  { id: 'lift', name: 'Key change', lift: 2, force: ['lead', 'pad', 'beat', 'bass'], drums: 'full', weight: (a) => 0.15 + 1.1 * a },
  { id: 'drop', name: 'All together', force: ['beat', 'bass', 'keys', 'vibes'], drums: 'full', boost: { beat: 1.1 }, after: ['breakdown', 'duo', 'perc', 'halftime'], weight: 0.4 },
];

const AMBIENT_SECTIONS = [
  { id: 'flow', name: 'Flow', weight: 3, repeat: true },
  { id: 'still', name: 'Stillness', mute: ['beat', 'arp'], boost: { drone: 1.2, pad: 1.2 }, drums: 'out', chordRate: 2, resetLift: true, weight: (a) => 0.5 + 1.5 * (1 - a) },
  { id: 'glimmer', name: 'Glimmer', force: ['bells'], boost: { bells: 1.3 }, mute: ['drone'], weight: 1 },
  { id: 'tide', name: 'Tidewater', force: ['ocean'], boost: { ocean: 1.5 }, mute: ['arp', 'bells'], weight: 0.8 },
  { id: 'pulse', name: 'Pulse', force: ['arp', 'beat'], boost: { arp: 1.2 }, drums: 'full', weight: (a) => 0.3 + 1.2 * a },
  { id: 'choir', name: '{pad}', force: ['pad'], swap: ['pad'], boost: { pad: 1.3 }, mute: ['arp'], weight: 0.9 },
  { id: 'rise', name: 'Rising', lift: 5, force: ['pad', 'bells'], weight: (a) => 0.15 + 0.8 * a },
];

const SPLINTER_SECTIONS = [
  { id: 'roller', name: 'Roller', force: ['beat', 'bass'], drums: 'full', weight: 3, repeat: true },
  { id: 'atmos', name: 'Atmosphere', mute: ['beat', 'bass', 'glitch'], force: ['pad', 'keys'], drums: 'out', resetLift: true, weight: (a) => 0.3 + 1.1 * (1 - a) },
  { id: 'drop', name: 'Drop', force: ['beat', 'bass', 'blips'], drums: 'full', boost: { bass: 1.1 }, after: ['atmos', 'breakdown', 'halftime', 'reese'], weight: 0.6 },
  { id: 'jungle', name: 'Jungle', force: ['beat', 'bass'], drums: 'roll', boost: { beat: 1.1 }, weight: (a) => 0.5 + 1.2 * a },
  { id: 'halftime', name: 'Half-time', force: ['bass', 'beat'], drums: 'half', boost: { bass: 1.15 }, chordRate: 2, weight: 1 },
  { id: 'splinter', name: 'Splinter', force: ['glitch', 'blips', 'beat'], drums: 'glitch', boost: { glitch: 1.2, blips: 1.2 }, weight: (a) => 0.4 + 1.4 * a },
  { id: 'breakdown', name: 'Breakdown', mute: ['beat', 'bass'], force: ['pad', 'blips'], drums: 'out', chordRate: 2, swap: ['blips'], weight: (a) => 0.4 + (1 - a) },
  { id: 'reese', name: '{bass}', mute: ['keys', 'blips'], force: ['bass', 'beat'], swap: ['bass'], drums: 'half', boost: { bass: 1.2 }, weight: 0.8 },
  { id: 'lift', name: 'Key change', lift: 3, force: ['beat', 'bass', 'pad'], drums: 'full', weight: (a) => 0.15 + 0.8 * a },
];

const FUTUREFUNK_SECTIONS = [
  { id: 'dance', name: 'Dancefloor', force: ['beat', 'bass'], drums: 'full', weight: 3, repeat: true },
  { id: 'filter', name: 'Filter sweep', mute: ['bass', 'brass'], force: ['chops', 'beat'], drums: 'perc', boost: { chops: 1.25 }, chordRate: 2, weight: (a) => 0.4 + 0.9 * (1 - a) },
  { id: 'chop', name: '{chops}', force: ['chops', 'beat', 'bass'], mute: ['brass'], swap: ['chops'], boost: { chops: 1.25 }, drums: 'full', weight: (a) => 0.5 + 1.3 * a },
  { id: 'horns', name: '{brass} hit', force: ['brass', 'beat', 'bass'], boost: { brass: 1.25, guitar: 1.1 }, swap: ['brass'], drums: 'full', weight: (a) => 0.4 + 1.2 * a },
  { id: 'bassline', name: '{bass} break', mute: ['chops', 'keys', 'brass', 'pad'], force: ['bass', 'beat', 'guitar'], swap: ['bass'], drums: 'full', boost: { bass: 1.2, guitar: 1.15 }, weight: 0.9 },
  { id: 'breakdown', name: 'Breakdown', mute: ['beat', 'bass', 'brass'], force: ['pad', 'keys'], drums: 'out', chordRate: 2, resetLift: true, weight: (a) => 0.3 + 1.1 * (1 - a) },
  { id: 'halftime', name: 'Half-time', force: ['bass', 'beat'], drums: 'half', chordRate: 2, boost: { pad: 1.2 }, weight: 0.8 },
  { id: 'lift', name: 'Key change', lift: 2, force: ['beat', 'bass', 'chops', 'brass'], drums: 'full', weight: (a) => 0.15 + 1.1 * a },
  { id: 'drop', name: 'Full drop', force: ['beat', 'bass', 'chops', 'brass', 'guitar'], drums: 'full', boost: { beat: 1.1, chops: 1.15 }, after: ['filter', 'breakdown', 'bassline', 'halftime'], weight: 0.6 },
];

export const STYLES = {
  futurefunk: {
    name: 'Future Funk',
    layers: FUTUREFUNK_LAYERS,
    harmony: 'jazz',
    tape: 0.35,
    bpm: [118, 132],
    bpmRange: [110, 142],
    swing: [0.02, 0.12],
    bars: [[1, 1], [2, 3]],
    modes: [['Ionian', 3.5], ['Mixolydian', 2.5], ['Lydian', 2], ['Dorian', 2]],
    journeyBars: 64,
    roll: { pad: 0.7, keys: 0.8, guitar: 0.85, brass: 0.7, chops: 0.95 },
    minOn: 5,
    sections: FUTUREFUNK_SECTIONS,
    modeSections: {
      Lydian: ['breakdown'], Ionian: ['drop'], Mixolydian: ['bassline'],
      Dorian: ['dance', 'chop'], Aeolian: ['filter'], Phrygian: ['halftime'],
    },
    scenes: ['memphis', 'fountain', 'plaza', 'shards', 'tunnel', 'flow'],
  },
  splinter: {
    name: 'Splinter (IDM / DnB)',
    layers: SPLINTER_LAYERS,
    harmony: 'jazz',
    tape: 0,
    bpm: [164, 176],
    bpmRange: [140, 180],
    swing: [0, 0.04],
    bars: [[2, 2], [4, 2]],
    modes: [['Aeolian', 3], ['Dorian', 3], ['Phrygian', 1.2]],
    journeyBars: 128,
    roll: { keys: 0.6, blips: 0.9, glitch: 0.9 },
    minOn: 5,
    sections: SPLINTER_SECTIONS,
    modeSections: {
      Lydian: ['atmos', 'breakdown'], Ionian: ['drop'], Mixolydian: ['jungle'],
      Dorian: ['roller'], Aeolian: ['halftime'], Phrygian: ['reese', 'splinter'],
    },
    scenes: ['tunnel', 'shards', 'scope', 'mosaic', 'flow', 'constellation'],
  },
  mallwave: {
    name: 'Mallwave',
    layers: MALL_LAYERS,
    harmony: 'jazz',
    tape: 0.85,
    bpm: [76, 96],
    swing: [0.05, 0.2],
    bars: [[1, 1], [2, 3]], // [bars per chord, weight]
    modes: [['Ionian', 4], ['Dorian', 2], ['Lydian', 1.5], ['Mixolydian', 1]],
    journeyBars: 64,
    roll: { pad: 0.8, vibes: 0.6, lead: 0.8, mall: 0.9 }, // chance each optional layer starts on
    minOn: 5,
    sections: MALL_SECTIONS,
    modeSections: {
      Lydian: ['feature'], Ionian: ['drop'], Mixolydian: ['solo'],
      Dorian: ['groove', 'perc'], Aeolian: ['breakdown'], Phrygian: ['halftime', 'duo'],
    },
    scenes: ['plaza', 'fountain', 'memphis', 'flow', 'radar'],
  },
  ambient: {
    name: 'Ambient',
    layers: AMBIENT_LAYERS,
    harmony: 'drift',
    tape: 0,
    bpm: [60, 84],
    swing: [0, 0],
    bars: [[2, 1], [4, 2]],
    modes: [['Aeolian', 3], ['Dorian', 3], ['Lydian', 1.5], ['Mixolydian', 1], ['Phrygian', 1], ['Ionian', 1]],
    journeyBars: 96,
    roll: { bells: 0.85, pad: 0.85, ocean: 0.7, arp: 0.6, beat: 0.7 },
    minOn: 4,
    sections: AMBIENT_SECTIONS,
    modeSections: {
      Lydian: ['glimmer'], Ionian: ['flow'], Mixolydian: ['pulse'],
      Dorian: ['tide'], Aeolian: ['still'], Phrygian: ['choir'],
    },
    scenes: ['radar', 'aurora', 'drift', 'tide', 'bloom', 'constellation', 'flow'],
  },
};

export const DEFAULT_STYLE = 'splinter';
