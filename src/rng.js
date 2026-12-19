// Seeded randomness: the same seed always produces the same piece.

function hashString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export function makeRng(seed) {
  let a = hashString(String(seed));
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    // items: [[value, weight], ...]
    weighted(items) {
      const total = items.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [v, w] of items) {
        if ((r -= w) <= 0) return v;
      }
      return items[items.length - 1][0];
    },
  };
}

const WORDS_A = ['amber', 'quiet', 'slow', 'pale', 'deep', 'soft', 'drifting', 'hollow', 'silver', 'distant', 'velvet', 'misty'];
const WORDS_B = ['tide', 'orbit', 'harbour', 'glow', 'shore', 'cloud', 'lantern', 'meadow', 'current', 'echo', 'horizon', 'ember'];

export function randomSeedWord() {
  const p = (arr) => arr[Math.floor(Math.random() * arr.length)];
  return `${p(WORDS_A)}-${p(WORDS_B)}-${Math.floor(Math.random() * 900 + 100)}`;
}
