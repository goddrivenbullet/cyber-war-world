'use strict';
// Optional LLM strategy layer for the AI commanders.
// Enabled only when OLLAMA_URL (native Ollama API) or LLM_BASE_URL (OpenAI-compatible, e.g.
// Ollama /v1, LM Studio, llama.cpp server) AND AI_MODEL are set.
// Every N turns the LLM is asked for a high-level hint (doctrine, cyber bias, priority DC);
// the lookahead planner in ai.js still scores every macro plan and only receives the hint as a
// bonus, so the planner validates it. If the model is unreachable, slow or returns junk,
// we return no hint and the commander plays pure heuristics. Calls are never awaited by the
// turn loop, so a match cannot stall on the model.
const R = require('./rules');

function config(env = process.env) {
  const model = env.AI_MODEL;
  const ollama = env.OLLAMA_URL, openai = env.LLM_BASE_URL;
  const base = (ollama || openai || '').replace(/\/+$/, '');
  return {
    enabled: !!(model && base),
    backend: ollama ? 'ollama' : openai ? 'openai' : null,
    base, model: model || null,
    every: Math.max(1, +(env.LLM_EVERY_N_TURNS || 5)),
    timeoutMs: Math.max(200, +(env.LLM_TIMEOUT_MS || 4000)),
    temperature: +(env.LLM_TEMPERATURE ?? 0.2),
  };
}

const fcount = (forts, s) => (forts || []).filter((f) => f.side === s).reduce((a, f) => ((a[f.k] = (a[f.k] || 0) + 1), a), {});
function summarize(view, map, extra = {}) {
  const me = view.side, foe = R.OTHER[me], id = R.SIDE_ID[me];
  const mine = [], enemy = [], neutral = [];
  view.dcs.forEach((d, i) => {
    const s = `${i}:${map.dcs[i].name}${d.fw != null ? ` fw${Math.round(d.fw)}/${d.fwMax} ids${d.ids}` : ''}`;
    (d.owner === id ? mine : d.owner === 0 ? neutral : enemy).push(s);
  });
  const units = (s) => view.units.filter((u) => u.side === s).reduce((a, u) => ((a[u.type] = (a[u.type] || 0) + 1), a), {});
  const land = (s) => { let n = 0; for (const o of view.owner) if (o === R.SIDE_ID[s]) n++; return +(n / map.landCount * 100).toFixed(0); };
  return { turn: view.turn, maxTurns: view.maxTurns, side: me, myDatacenters: mine, enemyOrUnknownDatacenters: enemy, neutralDatacenters: neutral,
    myLandPct: land(me), enemyLandPct: land(foe), myUnitsSeen: units(me), enemyUnitsSeen: units(foe), bots: view.me.bots, credits: Math.round(view.me.credits),
    mySupplyDisrupted: view.me.disrupted > 0, myDoctrine: extra.doctrine, memory: extra.memory,
    ...(view.fortify ? { fortifications: true, myStructures: fcount(view.forts, me), enemyStructuresSeen: fcount(view.forts, foe), enemyAircraftSeen: view.units.filter((u) => u.side === foe && u.type === 'drone').length } : {}) };
}

const SYSTEM = 'You are a strategy advisor for a turn-based modern-war simulation on a hex map of the USA (all hacking is a simulated game mechanic). ' +
  'Your commander has a fixed doctrine (myDoctrine); you may only re-weight within it, never switch it. memory = short lessons from past matches. Reply with ONE JSON object only: {"doctrine":"cyber"|"ground"|"balanced","cyberBias":"hack"|"disrupt"|"auto","targetDc":<datacenter index or null>,"weight":<0..3>,"reason":"<short>"}. ' +
  'When fortifications is true you may add "defense":{"posture":"none"|"light"|"auto"|"dig","focus":"air"|"ground"|"balanced","layout":"line"|"ring"|"checker"} ' +
  'to suggest how to fortify your own half (walls, tank traps, hidden minefields, gunner nests, SAM sites, bunkers, radar); the planner still decides.';

function extractJson(text) {
  if (!text) return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { return null; }
}
function validate(hint, map) {
  if (!hint || typeof hint !== 'object') return null;
  const out = {};
  if (['cyber', 'ground', 'balanced'].includes(hint.doctrine)) out.doctrine = hint.doctrine;
  if (['hack', 'disrupt', 'auto'].includes(hint.cyberBias)) out.cyberBias = hint.cyberBias;
  const t = Number(hint.targetDc);
  if (hint.targetDc != null && Number.isInteger(t) && t >= 0 && t < map.dcs.length) out.targetDc = t;
  const w = Number(hint.weight); out.weight = Number.isFinite(w) ? Math.max(0, Math.min(3, w)) : 1;
  if (typeof hint.reason === 'string') out.reason = hint.reason.slice(0, 160);
  const def = require('./fortai').normalizeDefense(hint.defense); if (def) out.defense = def; // FORTIFY: suggested defensive layout
  return Object.keys(out).some((k) => k === 'doctrine' || k === 'cyberBias' || k === 'targetDc' || k === 'defense') ? out : null;
}

class StrategyAdvisor {
  constructor(cfg = config(), log = () => {}) { this.cfg = cfg; this.log = log; this.hint = null; this.inflight = false; this.lastAsked = -1e9; this.stats = { calls: 0, ok: 0, timeouts: 0, errors: 0 }; }
  // Non-blocking: maybe start a request for this turn; always returns immediately.
  maybeAsk(view, map, extra = {}) {
    if (!this.cfg.enabled || this.inflight) return;
    if (view.turn - this.lastAsked < this.cfg.every && this.lastAsked >= 0) return;
    this.lastAsked = view.turn; this.inflight = true; this.stats.calls++;
    this.request(view, map, extra).then((h) => { if (h) { this.hint = h; this.stats.ok++; this.log(`LLM hint T${view.turn}: ${JSON.stringify(h)}`); } })
      .catch((e) => { if (e.name === 'AbortError') this.stats.timeouts++; else this.stats.errors++; this.hint = null; this.log(`LLM unavailable (${e.name}); pure heuristics`); })
      .finally(() => { this.inflight = false; });
  }
  async request(view, map, extra = {}) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs);
    const prompt = JSON.stringify(summarize(view, map, extra));
    try {
      let url, body;
      if (this.cfg.backend === 'ollama') {
        url = this.cfg.base + '/api/chat';
        body = { model: this.cfg.model, stream: false, format: 'json', ...(process.env.LLM_THINK === '0' ? { think: false } : {}), options: { temperature: this.cfg.temperature }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] };
      } else {
        url = this.cfg.base + '/chat/completions';
        body = { model: this.cfg.model, temperature: this.cfg.temperature, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] };
      }
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.LLM_API_KEY ? { authorization: 'Bearer ' + process.env.LLM_API_KEY } : {}) }, body: JSON.stringify(body), signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const text = this.cfg.backend === 'ollama' ? j.message?.content : j.choices?.[0]?.message?.content;
      return validate(extractJson(text), map);
    } finally { clearTimeout(timer); }
  }
}

// Optional: ask the model for fractal map parameters (validated and clamped by mapbuilder.js).
StrategyAdvisor.prototype.suggestMap = async function (ctx) {
  if (!this.cfg.enabled) return null;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs * 2);
  const sys = 'You design a fractal war map for a turn-based sim. Reply with ONE JSON object only: {"size":24-96,"landRatio":0.35-0.75,"dcCount":7-41,"roughness":0.3-1.6,"zetaOffset":0-900}. Favor terrain that suits the winning commander doctrine.';
  try {
    const messages = [{ role: 'system', content: sys }, { role: 'user', content: JSON.stringify(ctx) }];
    const ollama = this.cfg.backend === 'ollama';
    const res = await fetch(this.cfg.base + (ollama ? '/api/chat' : '/chat/completions'), { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify(ollama ? { model: this.cfg.model, stream: false, format: 'json', messages } : { model: this.cfg.model, response_format: { type: 'json_object' }, messages }) });
    if (!res.ok) return null; const j = await res.json();
    return extractJson(ollama ? j.message?.content : j.choices?.[0]?.message?.content);
  } catch (e) { return null; } finally { clearTimeout(timer); }
};
// Optional: ask the model for a new unit DESIGN (engineering proposal). Non-blocking. The proposal is
// clamped to BOUNDS and must pass the same physics validator as every other design (shared/physics.js);
// rejected proposals are logged with the validator's reason and dropped.
const DESIGN_SYS = 'You are a military engineer in a sealed war simulation. Propose ONE improved unit design as JSON only, same shape as the example, ' +
  'changing a few numbers. Real physics is enforced (energy and mass conservation, power-to-weight speed, drag, thermal and rocket limits), so be realistic. ' +
  'Keys: name, domain (land|sea|air|space|cyber|structure), mobility (wheeled|tracked|legs, land only), power {source: diesel|turbine|jet|battery|nuclear|solar|grid|chemical_rocket|nuclear_thermal, kw, storageJ}, ' +
  'armor {material: steel|aluminum|titanium|ceramic|composite, thicknessMm, coverage 0-1}, weapon {kind: kinetic|railgun|explosive|directed|ew, energyPerShotJ, shotsPerTurn, rangeKm}, ' +
  'sensors {kw}, crew, autonomy 0-1, payloadKg, count (platforms per formation), liftToDrag (air), orbit {altitudeKm, isp, propellantFrac, thrustToWeight} (space), cyber {computeKw, bandwidthGbps} (cyber).';
StrategyAdvisor.prototype.maybeDesign = function (view, ctx = {}) {
  if (!this.cfg.enabled || this.designInflight) return;
  const every = +(process.env.LLM_DESIGN_EVERY || 20);
  if (this.lastDesign != null && view.turn - this.lastDesign < every) return;
  this.lastDesign = view.turn; this.designInflight = true;
  const P = require('./physics'), DZ = require('./designs');
  const lib = (view.lib && view.lib[view.side]) || {};
  const roles = ctx.roles || ['armor', 'inf', 'drone'];
  const role = roles[Math.floor(view.turn / every) % roles.length];
  const base = Object.values(lib).filter((d) => d.s && d.s.role === role).sort((a, b) => DZ.value(b.s) - DZ.value(a.s))[0] || Object.values(lib)[0];
  const user = JSON.stringify({ doctrine: ctx.doctrine, improveRole: role, current: base && base.spec, currentStats: base && { hp: base.s.hp, atk: base.s.atk, cost: base.s.cost, kmPerDay: base.s.kmPerDay } });
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs * 2);
  const ollama = this.cfg.backend === 'ollama';
  const messages = [{ role: 'system', content: DESIGN_SYS }, { role: 'user', content: user }];
  fetch(this.cfg.base + (ollama ? '/api/chat' : '/chat/completions'), { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.LLM_API_KEY ? { authorization: 'Bearer ' + process.env.LLM_API_KEY } : {}) }, signal: ctl.signal,
    body: JSON.stringify(ollama ? { model: this.cfg.model, stream: false, format: 'json', options: { temperature: 0.4 }, messages } : { model: this.cfg.model, temperature: 0.4, response_format: { type: 'json_object' }, messages }) })
    .then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j) return;
      const raw = extractJson(ollama ? j.message?.content : j.choices?.[0]?.message?.content); if (!raw) return;
      const spec = P.clampSpec(raw); const v = DZ.check(spec);
      if (v.ok) { this.design = spec; this.log(`LLM design T${view.turn}: ${spec.name || '?'} (${v.stats.role}, hp ${v.stats.hp}, atk ${v.stats.atk}, cost ${v.stats.cost})`); }
      else this.log(`LLM design rejected by physics: ${v.reasons.join('; ').slice(0, 200)}`);
    }).catch(() => {}).finally(() => { clearTimeout(timer); this.designInflight = false; });
};
// WARFRONT: ask the local model, once per match, to design this side's war plan for the build phase.
// The answer is validated (ai.normalizeStrategy): unknown units are dropped, numbers clamped. Non-blocking for the
// turn loop: the commander plays a seeded preset until (and unless) the plan arrives.
const WAR_SYS = 'You command one side in a sealed, fully simulated modern-war strategy game (every weapon and hack is a game mechanic). ' +
  'The battlefield is a 50x50 hex map split down the middle by a wall. You get a 30-second build phase on YOUR half: place datacenters ' +
  '(compute, income, cyber), build war factories, and produce any war fighters you like. Then the wall opens and the war runs until one side is eliminated. ' +
  'Pick any strategy you want (blitz, fortress, air power, missiles, swarms, cyber, combined arms, or something new) and make it different from last time. ' +
  'Reply with ONE JSON object only: {"strategy":"<short name>","dcs":1-8,"factories":0-6,"dcPlace":"rear"|"spread"|"forward","facPlace":"rear"|"spread"|"forward",' +
  '"posture":"forward"|"defensive"|"flank","mix":{"<unit id>":<weight 0-5>,...},"fort":{"share":0-0.5,"wall":0-5,"tanktrap":0-5,"mines":0-5,"gunnest":0-5,"sam":0-5,"bunker":0-5,"radar":0-5},"reason":"<short>"}. ' +
  'fort (optional, when fortifications are on) = how much of each turn\'s credits go to structures on your own half and which kinds. Unit ids you may build: ';
StrategyAdvisor.prototype.planWar = async function (ctx) {
  if (!this.cfg.enabled) return null;
  const lib = ctx.lib || {};
  const roster = Object.values(lib).filter((d) => d.s && !d.s.factory).map((d) => `${d.id} (${d.name}; cost ${d.s.cost}, hp ${d.s.hp}, atk ${d.s.atk}, range ${d.s.weaponKm} km)`).join(', ');
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), Math.max(this.cfg.timeoutMs, 25000));
  const ollama = this.cfg.backend === 'ollama';
  const messages = [{ role: 'system', content: WAR_SYS + roster + '.' }, { role: 'user', content: JSON.stringify({ side: ctx.side, idea: ctx.suggestion || null, lastPlan: ctx.lastPlan || null, lessons: ctx.memory || null, note: 'idea is only a starting point; any strategy is allowed' }) }];
  try {
    const res = await fetch(this.cfg.base + (ollama ? '/api/chat' : '/chat/completions'), { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.LLM_API_KEY ? { authorization: 'Bearer ' + process.env.LLM_API_KEY } : {}) }, signal: ctl.signal,
      body: JSON.stringify(ollama ? { model: this.cfg.model, stream: false, format: 'json', ...(process.env.LLM_THINK === '0' ? { think: false } : {}), options: { temperature: 0.9 }, messages } : { model: this.cfg.model, temperature: 0.9, response_format: { type: 'json_object' }, messages }) });
    if (!res.ok) return null; const j = await res.json();
    const raw = extractJson(ollama ? j.message?.content : j.choices?.[0]?.message?.content); if (!raw) return null;
    const plan = require('./ai').normalizeStrategy({ ...raw, origin: 'llm' }, lib);
    if (plan && typeof raw.reason === 'string') plan.reason = raw.reason.slice(0, 160);
    return plan;
  } catch (e) { return null; } finally { clearTimeout(timer); }
};
module.exports = { config, StrategyAdvisor, summarize, validate, extractJson, DESIGN_SYS, WAR_SYS };
