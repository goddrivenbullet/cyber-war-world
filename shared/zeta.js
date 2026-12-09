// First 100 nontrivial zeros of the Riemann zeta function, rho = 1/2 + i*gamma.
// Imaginary parts gamma_n, 12 decimals. Computed with mpmath.zetazero (dps=25) and
// spot-checked against Odlyzko's published tables (see test/zeta.test.js):
//   gamma_1 = 14.134725141734693790..., gamma_2 = 21.022039638771554993...,
//   gamma_100 = 236.524229665816205802...
'use strict';
const FALLBACK_ZEROS = Object.freeze([
  14.134725141735, 21.022039638772, 25.010857580146, 30.424876125860, 32.935061587739,
  37.586178158826, 40.918719012147, 43.327073280915, 48.005150881167, 49.773832477672,
  52.970321477714, 56.446247697063, 59.347044002602, 60.831778524610, 65.112544048082,
  67.079810529494, 69.546401711174, 72.067157674482, 75.704690699084, 77.144840068875,
  79.337375020249, 82.910380854086, 84.735492980517, 87.425274613125, 88.809111207634,
  92.491899270558, 94.651344040520, 95.870634228245, 98.831194218194, 101.317851005731,
  103.725538040478, 105.446623052326, 107.168611184276, 111.029535543170, 111.874659176993,
  114.320220915453, 116.226680320858, 118.790782865976, 121.370125002421, 122.946829293553,
  124.256818554346, 127.516683879596, 129.578704199956, 131.087688530933, 133.497737202998,
  134.756509753374, 138.116042054533, 139.736208952121, 141.123707404021, 143.111845807621,
  146.000982486766, 147.422765342560, 150.053520420785, 150.925257612241, 153.024693811199,
  156.112909294238, 157.597591817594, 158.849988171421, 161.188964137596, 163.030709687182,
  165.537069187900, 167.184439978175, 169.094515415569, 169.911976479412, 173.411536519592,
  174.754191523366, 176.441434297710, 178.377407776100, 179.916484020257, 182.207078484366,
  184.874467848387, 185.598783677707, 187.228922583502, 189.416158656017, 192.026656360714,
  193.079726603846, 195.265396679529, 196.876481840958, 198.015309676252, 201.264751943704,
  202.493594514141, 204.189671803105, 205.394697202163, 207.906258887806, 209.576509716856,
  211.690862595365, 213.347919359713, 214.547044783491, 216.169538508264, 219.067596349021,
  220.714918839314, 221.430705554693, 224.007000254604, 224.983324669582, 227.421444279679,
  229.337413305525, 231.250188700499, 231.987235253180, 233.693404178908, 236.524229665816,
]);

// Preferred source: data/zeta_zeros.json (1,000 zeros, 20 significant digits, provided by
// the research team). Falls back to the 100 hardcoded zeros above if the file is missing.
// Portable: an optional ZETA_ZEROS_FILE override goes through the host adapter (Node only); the bundled
// data file is a static require, so Node and the React Native bundle read the same zeros.
const HOST = require('./host');
function loadZeros() {
  const candidates = [];
  if (HOST.env.ZETA_ZEROS_FILE) candidates.push([HOST.env.ZETA_ZEROS_FILE, () => HOST.readJson(HOST.env.ZETA_ZEROS_FILE)]);
  candidates.push(['data/zeta_zeros.json', () => require('../data/zeta_zeros.json')]);
  for (const [f, get] of candidates) {
    try {
      const j = get();
      const z = j.zeros.map((e) => Number(e.t));
      if (z.length >= 100 && z.every((x, i) => i === 0 || x > z[i - 1])) return { zeros: Object.freeze(z), source: f };
    } catch (e) { /* try next */ }
  }
  return { zeros: FALLBACK_ZEROS, source: 'fallback (100 hardcoded)' };
}
const LOADED = loadZeros();
const ZETA_ZEROS = LOADED.zeros;
const ZETA_SOURCE = LOADED.source;

// Deterministic PRNG driven by the zeta zeros. The fractional digits of the zeros
// are an endless, non-repeating-looking stream; we mix them with the user's seed
// through a small hash (sfc32), so the same seed always builds the same world.
function fracBits(n) {
  const g = ZETA_ZEROS[n % 100];
  return Math.floor((g - Math.floor(g)) * 4294967296) >>> 0;
}

function zetaRng(seed, stream = 0) {
  let s = (Number(seed) >>> 0) ^ Math.imul(stream + 1, 0x9e3779b9);
  let a = fracBits(s % 100) ^ s, b = fracBits((s >>> 7) % 100) ^ 0x85ebca6b;
  let c = fracBits((s >>> 14) % 100) ^ (stream * 0xc2b2ae35), d = 1;
  function next() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11); d = (d + 1) | 0; t = (t + d) | 0; c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  for (let i = 0; i < 15; i++) next();
  return next;
}

// "Zeta spectrum" fractal noise: a sum of plane waves whose frequencies are the
// zeta zeros themselves (gamma_n / gamma_1) with amplitudes falling like 1/gamma_n
// (the same weighting as in Riemann's explicit formula). Directions and phases come
// from the seed. More terms = finer detail, so detail scales with map size.
function zetaNoise(seed, terms = 24) {
  const r = zetaRng(seed, 777);
  const waves = [];
  for (let n = 0; n < terms; n++) {
    const g = ZETA_ZEROS[n];
    const th = r() * Math.PI * 2;
    waves.push({ k: g / ZETA_ZEROS[0], cx: Math.cos(th), cy: Math.sin(th), ph: r() * Math.PI * 2, a: ZETA_ZEROS[0] / g });
  }
  let norm = 0; for (const w of waves) norm += w.a;
  return function (x, y) {
    let v = 0;
    for (const w of waves) v += w.a * Math.sin(w.k * (x * w.cx + y * w.cy) * 2.2 + w.ph);
    return v / norm; // roughly in [-1, 1]
  };
}

// Research-team layout: zero n -> nearest prime spoke (<360) to 360*frac(t_n), radius t_n/t_max.
let zeroToXY;
try { zeroToXY = require('../data/zero_wheel_layout.js').zeroToXY; } catch (e) { zeroToXY = null; }
if (typeof zeroToXY !== 'function') {
  const P = []; for (let p = 2; p < 360; p++) { let ok = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { ok = false; break; } if (ok) P.push(p); }
  zeroToXY = function (n, zeros, width = 1, height = 1) {
    const t = zeros[n - 1], target = (t % 1) * 360; let spoke = P[0], best = Infinity;
    for (const p of P) { const d = Math.min(Math.abs(p - target), 360 - Math.abs(p - target)); if (d < best) { best = d; spoke = p; } }
    const r = t / zeros[zeros.length - 1], a = (spoke * Math.PI) / 180;
    return [width / 2 + r * (width / 2) * Math.cos(a), height / 2 - r * (height / 2) * Math.sin(a)];
  };
}

module.exports = { ZETA_ZEROS, ZETA_SOURCE, FALLBACK_ZEROS, zetaRng, zetaNoise, zeroToXY };
