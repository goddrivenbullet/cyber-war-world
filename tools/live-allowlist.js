'use strict';
// Public live feed: the ONLY shapes that may leave the desktop. Every outgoing message is REBUILT here field by field from an
// explicit allowlist; nothing from the engine is passed through as-is. Anything unknown is dropped, every string is length-capped
// and charset-checked, and the finished message is scanned once more for network/host/path/secret patterns (denyHit) before it is sent.
// Game state only: map, units, moves (events), scores (stats), match meta. No compute telemetry, no show/online status, no logs from
// the box, no prompts, no hostnames, no file paths, no tokens.

const SIDES = ['red', 'blue'];
const isInt = (v) => Number.isInteger(v);
const int = (v, lo, hi, d = 0) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
const num = (v, lo, hi, d = 0) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, +v)) : d);
const bool = (v) => !!v;
const side = (v) => (v === 'red' || v === 'blue' ? v : null);
const winner = (v) => (v === 'red' || v === 'blue' || v === 'draw' ? v : null);

// ---- text rules --------------------------------------------------------------------------------------------------------------------------
// Every string is NFKC-normalised FIRST (fullwidth letters, ligatures, circled digits... collapse to plain characters), then must fit a
// small Latin allow set, then must pass the deny checks. What leaves is the normalised text. The Worker runs the same code again.
const nfkc = (s) => String(s).normalize('NFKC');
// Latin-1 / Latin Extended letters, digits, space and light punctuation. No backslash, @, quotes other than ' and ’, angle brackets or control characters.
const TEXT_RE = /^[A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F _.,;:'’()!?&+%#·→–—\/-]*$/;
const ident = (v, n = 24) => { if (typeof v !== 'string' || v.length > n || !/^[A-Za-z0-9_-]+$/.test(v) || denyHit(v)) return null; return v; };
const word = (v, n = 24) => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = nfkc(v).slice(0, n); // NFKC first, then the length cap on the normalised text
  return TEXT_RE.test(s) && !denyHit(s) ? s : null;
};
// AI-written names (research projects) reach the public log: reduce them to plain letters, digits and single spaces, then deny-check.
const plainName = (v, n = 32) => {
  const raw = nfkc(typeof v === 'string' || typeof v === 'number' ? v : '').slice(0, 200);
  if (denyHit(raw)) return 'Design'; // judged as written first (a URL, address or host name is not rescued by stripping its punctuation)
  const s = raw.replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  return s && !denyHit(s) ? s : 'Design';
};
// R3: numbers can carry data too (an integer IPv4 has up to 10 digits). Game seeds are uint32 in the engine, so a seed is CLAMPED to
// 0..99999999 (8 digits) instead of passed through; every other number is clamped to its own game range, all below 1e8. scanTree() then
// rejects any number >= 1e8 (9+ digits) that is still present, in the publisher and in the Worker.
const NUM_LIMIT = 1e8;
const seedNum = (v) => (Number.isFinite(v) ? Math.min(NUM_LIMIT - 1, Math.max(0, Math.trunc(v))) : 0);
const ints = (a, max, lo, hi) => (Array.isArray(a) ? a.slice(0, max).map((x) => int(x, lo, hi)) : []);

// ---- deny checks (run on NFKC-normalised, decoded text; the Worker runs the same list) -------------------------------------------------------
// No real hostname, tailnet name, address or person name is written here: those come from FEED_DENY_WORDS (required at publisher start-up).
const DENY = [
  /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, // any dotted IPv4
  /\d+(?:\.\d+){2,}/, // any run of digits and dots with two or more dots (IPv4 prefixes, versions)
  /\b0x[0-9a-f]{2,}/i, /\d{9,}/, // hex or integer IPv4 forms
  /\b\d+\s*(?:dot|point)\s*\d+\s*(?:dot|point)/i,
  /\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){3,7}\b/i, // IPv6-looking
  /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.\p{L}{2,}\b/u, // domain-like token: a.b, name.net, x.co (a decimal such as 2.58 is not one)
  /\.ts\.net\b/i, /\btail[0-9a-f]{4,}\b/i, /\btailscale\b/i, /\bdesktop-[a-z0-9]{3,}\b/i, /\blaptop-[a-z0-9]{3,}\b/i, /\bwin-[a-z0-9]{4,}\b/i, /\blocalhost\b/i, /\.(local|lan|internal|home)\b/i,
  // host-name shapes: "<name>s-mac-mini", "<name>-macbook-pro", "<name>'s MacBook", "<name>-pc", "<name>-iphone" ...
  /\b[a-z0-9]+(?:'?s)?[-_](?:mac[-_]?mini|mac[-_]?studio|mac[-_]?pro|macbook(?:[-_]?(?:pro|air))?|imac|mac|pc|desktop|laptop|iphone|ipad|server|nas|box)\b/i,
  /\b[a-z0-9]+['’]s\s+(?:mac(?:\s?(?:mini|studio|pro))?|macbook(?:\s?(?:pro|air))?|imac|pc|desktop|laptop|iphone|ipad)\b/i,
  /\bmac[-_]?mini\b/i, /\bmacbook\b/i,
  /[a-z][a-z0-9+.-]*:\/\//i, /\b[A-Za-z]:\\/, /(^|[\s"'])\/(home|Users|workspace|root|etc|var|tmp|mnt|opt|srv|data)\//, /\\\\[A-Za-z0-9]/,
  /\b(bearer|password|passwd|secret|api[_-]?key|token)\b/i, /\b(sk|ghp|gho|github_pat|xox[abp])[-_][A-Za-z0-9]{8,}/,
];
let EXTRA = [];
const esc = (w) => w.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
// A private word matches case-insensitively as a whole word, also when someone spreads it out ("j.a.m.e.s", "ja mes", "j_a_m_e_s").
function setExtraDeny(list) {
  EXTRA = String(list || '').split(',').map((w) => nfkc(w).trim()).filter((w) => w.length >= 3).map((w) => {
    const letters = [...w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')];
    return letters.length >= 3 ? new RegExp('(?<![\\p{L}\\p{N}])' + letters.map(esc).join('[\\s._-]{0,2}') + '(?![\\p{L}\\p{N}])', 'iu') : new RegExp('\\b' + esc(w) + '\\b', 'i');
  });
}
const extraCount = () => EXTRA.length;
function denyHit(s) {
  s = nfkc(s);
  for (const re of DENY) if (re.test(s)) return re;
  const squashed = s.replace(/[\s_]+/g, ''); // "1 0 0 . 8 4 . 1 . 2" and friends
  if (squashed !== s) { if (/\d+(?:\.\d+){2,}/.test(squashed) || /\d{9,}/.test(squashed) || /\.ts\.?net/i.test(squashed)) return DENY[2]; }
  for (const re of EXTRA) if (re.test(s)) return re;
  return null;
}

// ---- map (sent once per match in "hello") ----
const MAX_CELLS = 20000;
function topoOf(t) { if (!t || typeof t !== 'object') return undefined; return { shape: ident(t.shape, 16), curv: num(t.curv, 0, 16), f: int(t.f, 0, 1000), N: int(t.N, 0, MAX_CELLS), stage: int(t.stage, 0, 16) }; }
function paramsOf(p) {
  if (!p || typeof p !== 'object') return null;
  const o = {}; for (const k of ['size', 'seed', 'roughness', 'scale', 'curv', 'stage', 'cells', 'landRatio', 'zetaOffset', 'dcCount']) if (Number.isFinite(p[k])) o[k] = num(p[k], 0, 1e6);
  if ('seed' in o) o.seed = seedNum(p.seed);
  if (ident(p.shape, 16)) o.shape = p.shape; return o;
}
function wheelOf(w) {
  if (!w || typeof w !== 'object') return null;
  const lanes = Array.isArray(w.lanes) ? w.lanes.slice(0, 4096).map((l) => (Array.isArray(l) ? ints(l, 4096, 0, MAX_CELLS) : int(l, 0, MAX_CELLS))) : [];
  return { lanes, rings: Array.isArray(w.rings) ? w.rings.slice(0, 16).map((x) => num(x, 0, 1)) : [], levels: ints(w.levels, 16, 0, 1e6) };
}
function wallOf(w) {
  if (!w || typeof w !== 'object') return null;
  const o = {}; if (ident(w.shape, 16)) o.shape = w.shape; if (isInt(w.q0)) o.q0 = int(w.q0, 0, 4096); if (isInt(w.q1)) o.q1 = int(w.q1, 0, 4096); return o;
}
function mapOf(m) {
  m = m && typeof m === 'object' ? m : {};
  const W = int(m.W, 1, MAX_CELLS, 1), H = int(m.H, 1, MAX_CELLS, 1);
  if (W * H > MAX_CELLS) throw new Error('map too large for the public feed');
  const n = W * H;
  const terrain = typeof m.terrain === 'string' && m.terrain.length === n && /^[.pfmdu]*$/.test(m.terrain) ? m.terrain : null;
  if (!terrain) throw new Error('map terrain missing or malformed');
  const out = {
    kind: ident(m.kind, 16), params: paramsOf(m.params), W, H, seed: seedNum(m.seed), terrain,
    region: ints(m.region, n, -1, 65535),
    regionNames: Array.isArray(m.regionNames) ? m.regionNames.slice(0, 4096).map((x) => word(x, 40) || '') : [],
    dcs: Array.isArray(m.dcs) ? m.dcs.slice(0, 512).map((d) => ({ name: word(d && d.name, 40) || 'Datacenter', t: int(d && d.t, 0, n - 1), home: side(d && d.home), ...(d && d.capital ? { capital: true } : {}), ...(d && d.built ? { built: int(d.built, 0, 1e6) } : {}), ...(d && Number.isFinite(d.zero) ? { zero: num(d.zero, 0, 1e6) } : {}), ...(d && Number.isFinite(d.spoke) ? { spoke: num(d.spoke, 0, 1e6) } : {}) })) : [],
    landCount: int(m.landCount, 0, n), homeRegions: { red: ints(m.homeRegions && m.homeRegions.red, 4096, 0, 65535), blue: ints(m.homeRegions && m.homeRegions.blue, 4096, 0, 65535) },
    wheel: wheelOf(m.wheel), wall: wallOf(m.wall), hexKm: m.hexKm == null ? null : num(m.hexKm, 0, 10000),
  };
  if (m.topo) { out.topo = topoOf(m.topo); out.econ = m.econ && typeof m.econ === 'object' ? { unitCap: int(m.econ.unitCap, 0, 100000), startCredits: num(m.econ.startCredits, 0, 1e6), terrDiv: num(m.econ.terrDiv, 0, 1e6) } : null; }
  return out;
}

// ---- match meta ----
const optNum = (v) => (Number.isFinite(v) ? num(v, 0, 1e6) : undefined);
function cardSide(s) { s = s && typeof s === 'object' ? s : {}; return { name: word(s.name, 60), short: word(s.short, 24), strength: optNum(s.strength) }; }
function scenarioOf(c) {
  if (!c || typeof c !== 'object') return undefined;
  return { id: ident(c.id, 40), name: word(c.name, 80), swapped: bool(c.swapped), era: word(c.era, 40), date: word(c.date, 40), location: word(c.location, 80),
    blurb: word(c.blurb, 280), outcome: word(c.outcome, 280), red: cardSide(c.red), blue: cardSide(c.blue), weakerSide: side(c.weakerSide), historicalWinner: winner(c.historicalWinner),
    hexKm: optNum(c.hexKm), turnDays: optNum(c.turnDays),
    objectives: Array.isArray(c.objectives) ? c.objectives.slice(0, 12).map((o) => ({ side: side(o && o.side), note: word(o && o.note, 160) })) : [] }; // commanders and sources/URLs deliberately dropped
}
function metaOf(m) {
  m = m && typeof m === 'object' ? m : {};
  const t = m.topo && typeof m.topo === 'object' ? { shape: ident(m.topo.shape, 16), stage: m.topo.stage == null ? null : int(m.topo.stage, 0, 16), curv: num(m.topo.curv, 0, 16), cells: int(m.topo.cells, 0, MAX_CELLS), size: int(m.topo.size, 0, 4096), unitCap: int(m.topo.unitCap, 0, 100000) } : undefined;
  const names = m.names && typeof m.names === 'object' ? { red: word(m.names.red) || 'Red', blue: word(m.names.blue) || 'Blue' } : undefined;
  return { wall: bool(m.wall), fortify: bool(m.fortify), matchId: ident(m.matchId, 40), seed: seedNum(m.seed), kind: ident(m.kind, 16), size: int(m.size, 0, 4096),
    topo: t, scenario: scenarioOf(m.scenario), red: word(m.red) || 'Red', blue: word(m.blue) || 'Blue', names, winner: winner(m.winner), reason: m.reason == null ? null : word(m.reason, 48), turns: int(m.turns, 0, 1e6) };
}

// ---- per-turn frame ----
const STAT_KEYS = ['terr', 'dcs', 'credits', 'bots', 'units', 'missiles', 'kills', 'disrupted', 'forts'];
const EVENT_KINDS = new Set(['attack', 'battle', 'breach', 'capture', 'collapse', 'dcbuilt', 'design', 'disrupt', 'drone', 'factory', 'fire', 'flip', 'fort', 'fortdown', 'fortfire', 'fortready',
  'hack', 'intercept', 'missile', 'scan', 'snap', 'trap', 'wallopen', 'move', 'build', 'rd', 'repair', 'kill', 'spawn']);
const EV_NUM = ['from', 'to', 't', 'dc', 'bots', 'id', 'hp', 'atk', 'kmh', 'cost', 'victim'];
const EV_WORD = ['kind', 'what', 'role', 'name'];
const EV_BOOL = ['ok', 'intercepted', 'first', 'hidden'];
function eventOf(e) {
  if (!e || typeof e !== 'object' || !EVENT_KINDS.has(e.k)) return null;
  const o = { k: e.k };
  if (side(e.side)) o.side = e.side;
  for (const k of EV_NUM) {
    if (Number.isFinite(e[k]) || e[k] === null) { const r = EV_RANGE[k]; o[k] = e[k] === null ? null : num(e[k], r[0], r[1]); }
    else if (Array.isArray(e[k])) o[k] = ints(e[k], 64, -1, 1e7); else if (k === 'id' && ident(e[k], 32)) o[k] = e[k];
  }
  for (const k of EV_WORD) { const w = k === 'name' ? plainName(e[k]) : word(e[k], 32); if (w != null && (k !== 'name' || e[k] != null)) o[k] = w; }
  for (const k of EV_BOOL) if (k in e) o[k] = typeof e[k] === 'number' ? (e[k] ? 1 : 0) : bool(e[k]); // keep 0/1 flags as numbers
  if (side(e.owner)) o.owner = e.owner; else if (Number.isFinite(e.owner)) o.owner = num(e.owner, 0, 2);
  return o;
}
// Per-field ranges for event numbers (cells are 0..MAX_CELLS = 20000; design.t is a mass in kg, up to ~19 000 in the shipped replays).
const EV_RANGE = { from: [0, MAX_CELLS], to: [0, MAX_CELLS], t: [0, 1e6], dc: [0, 4096], bots: [0, 1e4], id: [0, 1e7], hp: [0, 1e6], atk: [0, 1e6], kmh: [0, 1e6], cost: [0, 1e6], victim: [0, 1e7] };
const N3 = '(\\d{1,6}(?:\\.\\d{1,3})?)';
const DESIGN_LOG = new RegExp('^(RED|BLUE) engineers field (.{1,80}?) \\(([a-z]{1,12}), ' + N3 + ' t, ' + N3 + ' km/h, cost ' + N3 + '\\)$');
function logOf(lines) { // in-game narrative lines only ("RED army seizes Reno"); anything that is not plain game text is dropped
  if (!Array.isArray(lines)) return [];
  const out = [];
  for (const l of lines.slice(0, 40)) {
    if (typeof l !== 'string' || l.length > 200) continue;
    const t = nfkc(l);
    if (/^(RED|BLUE) engineers field\b/.test(t)) { // "<SIDE> engineers field <AI-written design name> (<role>, <n> t, <n> km/h, cost <n>)": rebuilt from a template, never passed through
      const m = DESIGN_LOG.exec(t); if (!m) continue;
      out.push(m[1] + ' engineers field ' + plainName(m[2]) + ' (' + m[3] + ', ' + m[4] + ' t, ' + m[5] + ' km/h, cost ' + m[6] + ')'); continue;
    }
    const w = t.length <= 160 ? word(t, 160) : null; if (w) out.push(w);
  }
  return out;
}
function frameOf(f, cells) {
  f = f && typeof f === 'object' ? f : {};
  const owner = typeof f.owner === 'string' && /^[0-9]*$/.test(f.owner) && (!cells || f.owner.length === cells) ? f.owner : '';
  const units = Array.isArray(f.units) ? f.units.slice(0, 20000).map((u) => (Array.isArray(u) ? [int(u[0], 0, 1e7), u[1] === 2 ? 2 : 1, ident(u[2], 16) || 'inf', int(u[3], 0, MAX_CELLS), num(u[4], 0, 1e4), ident(u[5], 16) || ''] : null)).filter(Boolean) : [];
  const dcs = Array.isArray(f.dcs) ? f.dcs.slice(0, 512).map((d) => (Array.isArray(d) ? d.slice(0, 8).map((x) => num(x, -1e6, 1e6)) : [])) : [];
  const stats = {}; for (const s of SIDES) { const src = (f.stats && f.stats[s]) || {}, o = {}; for (const k of STAT_KEYS) if (Number.isFinite(src[k])) o[k] = num(src[k], 0, 1e7); stats[s] = o; }
  const out = { turn: int(f.turn, 0, 1e6), owner, units, dcs, stats, events: Array.isArray(f.events) ? f.events.slice(0, 2000).map(eventOf).filter(Boolean) : [], log: logOf(f.log), winner: winner(f.winner), reason: f.reason == null ? null : word(f.reason, 48) };
  out.brk = Array.isArray(f.brk) ? f.brk.slice(0, 3).map((x) => num(x, -1e6, 1e6)) : 0;
  if (f.wall != null) out.wall = f.wall ? 1 : 0;
  if (f.buildLeft != null) out.buildLeft = int(f.buildLeft, 0, 86400);
  if (Array.isArray(f.forts)) out.forts = f.forts.slice(0, 4000).map((r) => (Array.isArray(r) ? [int(r[0], 0, 1e7), int(r[1], 0, 2), ident(r[2], 16) || '', int(r[3], 0, MAX_CELLS), num(r[4], 0, 1e4), int(r[5], 0, 1e6), r[6] ? 1 : 0] : null)).filter(Boolean);
  return out;
}

// ---- whole messages: engine WS message -> public message (or null = not for the public) ----
// "compute" (machine CPU/GPU/model telemetry) and "show" (fighter online status) are deliberately NOT published.
function toPublic(msg, ctx = {}) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.type === 'hello') {
    const map = mapOf(msg.map), cells = map.W * map.H;
    const frames = Array.isArray(msg.frames) ? msg.frames.slice(-(ctx.helloFrames || 30)).map((f) => frameOf(f, cells)) : [];
    ctx.cells = cells;
    return { type: 'hello', meta: metaOf(msg.meta), map, frames };
  }
  if (msg.type === 'frame') return { type: 'frame', frame: frameOf(msg.frame, ctx.cells) };
  if (msg.type === 'end') return { type: 'end', meta: metaOf(msg.meta) };
  return null;
}
// ---- whole-tree scan: used by the publisher before sending AND by the Worker on what it received and on what it will broadcast ----------------
// Walks the DECODED value (JSON.parse has already resolved every \uXXXX escape), checks every key and every string (NFKC + deny list),
// and caps nesting depth, array length, string length and node count. The two inert strings the viewer needs (terrain letters, owner digits)
// are only allowed to be exactly that and are not run through the text rules.
const LIM = { depth: 10, array: 20000, str: 2000, inert: 20000, keys: 64, nodes: 400000, keyLen: 40 };
function scanTree(v, lim = LIM) {
  let nodes = 0;
  const walk = (x, depth, key) => {
    if (++nodes > lim.nodes) return 'too many values';
    if (x === null || x === undefined || typeof x === 'boolean') return null;
    if (typeof x === 'number') { if (!Number.isFinite(x)) return 'bad number'; return Math.abs(x) >= NUM_LIMIT ? 'big number' : null; } // R3: 9+ digit integers (integer IPv4 etc.)
    if (typeof x === 'string') {
      if ((key === 'terrain' && /^[.pfmdu]*$/.test(x)) || (key === 'owner' && /^[0-9]*$/.test(x))) return x.length <= lim.inert ? null : 'string too long';
      if (x.length > lim.str) return 'string too long';
      return denyHit(x) ? 'deny pattern' : null;
    }
    if (typeof x !== 'object') return 'bad type';
    if (depth > lim.depth) return 'too deep';
    if (Array.isArray(x)) { if (x.length > lim.array) return 'array too long'; for (const y of x) { const e = walk(y, depth + 1, key); if (e) return e; } return null; }
    const ks = Object.keys(x); if (ks.length > lim.keys) return 'too many keys';
    for (const k of ks) { if (k.length > lim.keyLen || !/^[A-Za-z0-9_]+$/.test(k) || denyHit(k)) return 'bad key'; const e = walk(x[k], depth + 1, k); if (e) return e; }
    return null;
  };
  return walk(v, 0, '');
}
// Serialise and run the last-chance guard over every decoded string (a hit drops the message instead of sending it).
function serialise(pub) {
  const err = scanTree(pub);
  if (err) { const e = new Error('blocked: ' + err); e.code = 'DENY'; throw e; }
  return JSON.stringify(pub);
}
module.exports = { toPublic, serialise, scanTree, LIM, denyHit, setExtraDeny, extraCount, plainName, nfkc, TERRAIN_RE: /^[.pfmdu]*$/, mapOf, metaOf, frameOf, eventOf, EVENT_KINDS };
